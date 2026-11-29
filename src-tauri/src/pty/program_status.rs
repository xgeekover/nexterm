//! OSC 7501, the Program Status protocol: a program in the terminal says
//! what it is doing — idle, working, blocked, done, error — for itself (the
//! root record) or for ids beneath it (its subagents).
//!
//! Claude Code (2.1.295 and later) sends it once the terminal answers its
//! probe. Without an answer it keeps drawing a status glyph in the window
//! title, which is what src/lib/agents.js reads today; with one it stops, and
//! these reports are what tell its state. The grammar and every limit here
//! are Orca's (`stablyai/orca`, src/shared/program-status/protocol.ts and
//! osc-scanner.ts at aabafbe), which follow the spec at
//! superlogical.com/rex/docs/build/program-status.
//!
//! - **Query.** `ESC ] 7501 ; ? <ST>` — "do you take these?". The only answer
//!   a terminal ever gives is `QUERY_REPLY`, written back to the program by
//!   the PTY reader (manager.rs, `pump_output`), from live output only.
//! - **Report.** `ESC ] 7501 ; key=value:key=value… <ST>`. `state` is
//!   required (idle, working, done, blocked, error, or clear). `kind` counts
//!   only with blocked (permission, question, auth); `progress` (0–100) only
//!   with working or blocked. `app` is at most 32 characters of
//!   `[A-Za-z0-9_.+-]`; `id` at most 8 `/`-separated segments and 128
//!   characters. `msg` and `title` are base64 UTF-8, at most 2048 and 192
//!   decoded bytes. Unknown keys are ignored; a malformed pair is skipped.
//! - **Voided whole:** a body over 4087 bytes (the spec caps the sequence at
//!   4096 and `ESC ] 7501 ;` + `ESC \` take 9), a bad `id`, an over-long key
//!   or encoded value, `msg` or `title` that is not base64, not UTF-8, over
//!   its limit, or holding a C0, DEL or C1 control once decoded, and a frame
//!   a CAN or SUB aborted (as xterm aborts it).
//!
//! The OSC filter (osc.rs) finds the frames, in the same single pass over a
//! read that finds OSC 133 and the window title, and passes their bytes on
//! to xterm unchanged; xterm has no handler for 7501 and draws nothing.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, OnceLock};
use std::time::{Duration, Instant};

use base64::alphabet;
use base64::engine::general_purpose::{GeneralPurpose, GeneralPurposeConfig};
use base64::engine::DecodePaddingMode;
use base64::Engine;

use super::osc::Marker;

/// What follows `ESC ]` in every OSC 7501 frame.
pub const OSC_PREFIX: &[u8] = b"7501;";

/// The only bytes NexTerm ever writes back for OSC 7501 (Orca's
/// `PROGRAM_STATUS_QUERY_REPLY`): the states and kinds it takes, spelled out
/// so that a later revision of a program can tell exactly which. A constant
/// with no newline and nothing of the user's, host's or paths in it.
pub const QUERY_REPLY: &[u8] = b"\x1b]7501;?:states=idle,working,done,blocked,error:kinds=permission,question,auth\x1b\\";

/// The spec caps the whole sequence at 4096 bytes; `ESC ] 7501 ;` and `ESC \`
/// take 9 of them.
pub const MAX_BODY_BYTES: usize = 4087;
const MAX_KEY_BYTES: usize = 16;
const MAX_MSG_ENCODED: usize = 2732;
const MAX_MSG_DECODED: usize = 2048;
const MAX_TITLE_ENCODED: usize = 256;
const MAX_TITLE_DECODED: usize = 192;
const MAX_ID_LENGTH: usize = 128;
const MAX_ID_DEPTH: usize = 8;
const MAX_ID_SEGMENT: usize = 32;
const MAX_APP_BYTES: usize = 32;

/// At most one answer to the probe per session in this long: a program that
/// does not read the answer (`cat` of a file holding a probe) gets it on its
/// input line, once, rather than once per probe.
pub const REPLY_INTERVAL: Duration = Duration::from_secs(1);

const STATES: [&str; 5] = ["idle", "working", "done", "blocked", "error"];
const KINDS: [&str; 3] = ["permission", "question", "auth"];

/// One report, as the program gave it, every text decoded.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Report {
    /// `None` addresses the root record — the program itself.
    pub id: Option<String>,
    /// idle, working, done, blocked, error or clear.
    pub state: &'static str,
    /// permission, question or auth; only ever with `blocked`.
    pub kind: Option<&'static str>,
    /// 0–100; only ever with `working` or `blocked`.
    pub progress: Option<u8>,
    pub app: Option<String>,
    /// Decoded, no control characters; `None` when absent or empty.
    pub title: Option<String>,
    /// Decoded, no control characters; `None` when absent or empty.
    pub msg: Option<String>,
}

/// What one OSC 7501 frame said.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Message {
    Query,
    Report(Report),
}

/// JavaScript's `trim()`, which Orca's grammar uses: white space and the BOM.
fn trim(text: &str) -> &str {
    text.trim_matches(|c: char| c.is_whitespace() || c == '\u{feff}')
}

/// `^[a-z]+$`
fn is_key(key: &str) -> bool {
    !key.is_empty() && key.bytes().all(|b| b.is_ascii_lowercase())
}

/// `[A-Za-z0-9_.+-]`: what an app name and an id segment are made of.
fn is_name_byte(b: u8) -> bool {
    b.is_ascii_alphanumeric() || matches!(b, b'_' | b'.' | b'+' | b'-')
}

/// `^[A-Za-z0-9_.,+/=-]*$`
fn is_value(value: &str) -> bool {
    value.bytes().all(|b| is_name_byte(b) || matches!(b, b',' | b'/' | b'='))
}

/// At most 8 segments of 1 to 32 name characters, at most 128 in all.
fn is_valid_id(id: &str) -> bool {
    if id.len() > MAX_ID_LENGTH {
        return false;
    }
    let mut segments = 0;
    for segment in id.split('/') {
        segments += 1;
        if segments > MAX_ID_DEPTH
            || segment.is_empty()
            || segment.len() > MAX_ID_SEGMENT
            || !segment.bytes().all(is_name_byte)
        {
            return false;
        }
    }
    true
}

/// `^0*(\d{1,3})$`, then at most 100.
fn progress_of(value: &str) -> Option<u8> {
    if value.is_empty() || !value.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    let digits = value.trim_start_matches('0');
    let digits = if digits.is_empty() { "0" } else { digits };
    if digits.len() > 3 {
        return None;
    }
    let number: u16 = digits.parse().ok()?;
    u8::try_from(number).ok().filter(|n| *n <= 100)
}

/// Standard base64 with the padding taken off first, and trailing bits
/// allowed: what the browser's `atob` accepts, which is what Orca decodes
/// with.
const BASE64: GeneralPurpose = GeneralPurpose::new(
    &alphabet::STANDARD,
    GeneralPurposeConfig::new()
        .with_decode_padding_mode(DecodePaddingMode::RequireNone)
        .with_decode_allow_trailing_bits(true),
);

/// C0, DEL or C1: any of them voids a decoded text.
fn is_control(c: char) -> bool {
    matches!(c, '\u{0}'..='\u{1f}' | '\u{7f}'..='\u{9f}')
}

/// A `msg` or `title` decoded, or `None` when the whole report must go.
fn decode_text(encoded: &str, max_decoded: usize) -> Option<String> {
    // ^[A-Za-z0-9+/]*={0,2}$
    let unpadded = encoded.trim_end_matches('=');
    if encoded.len() - unpadded.len() > 2
        || !unpadded.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'+' || b == b'/')
        || unpadded.len() % 4 == 1
    {
        return None;
    }
    let bytes = BASE64.decode(unpadded).ok()?;
    if bytes.len() > max_decoded {
        return None;
    }
    let text = String::from_utf8(bytes).ok()?;
    (!text.chars().any(is_control)).then_some(text)
}

/// The body of one frame — what came between `ESC ] 7501 ;` and its end —
/// read as Orca reads it. `None` means ignore it: no state, a limit broken,
/// or a frame CAN or SUB aborted.
pub fn parse_body(body: &[u8]) -> Option<Message> {
    // Checked on the raw bytes first so that nothing below ever works on
    // more than one frame's worth; then on the text, as Orca does.
    if body.len() > MAX_BODY_BYTES || body.iter().any(|&b| b == 0x18 || b == 0x1a) {
        return None;
    }
    let text = String::from_utf8_lossy(body);
    if text.len() > MAX_BODY_BYTES {
        return None;
    }
    if trim(&text) == "?" {
        return Some(Message::Query);
    }

    let mut state = None;
    let mut id = None;
    let mut kind = None;
    let mut progress = None;
    let mut app = None;
    let mut title = None;
    let mut msg = None;
    for pair in text.split(':') {
        let Some(equals) = pair.find('=') else { continue };
        let key = trim(&pair[..equals]);
        let value = trim(&pair[equals + 1..]);
        // Per occurrence and before the grammar skip: a broken cap voids the
        // report even if a good duplicate follows.
        if key.len() > MAX_KEY_BYTES
            || (key == "app" && value.len() > MAX_APP_BYTES)
            || (key == "msg" && value.len() > MAX_MSG_ENCODED)
            || (key == "title" && value.len() > MAX_TITLE_ENCODED)
            || (key == "id" && !is_valid_id(value))
        {
            return None;
        }
        // A malformed pair is skipped; the rest of the report still applies.
        if !is_key(key) || !is_value(value) {
            continue;
        }
        match key {
            // Every occurrence decoded, so a later duplicate cannot launder
            // one that is over its limit.
            "msg" => msg = Some(decode_text(value, MAX_MSG_DECODED)?),
            "title" => title = Some(decode_text(value, MAX_TITLE_DECODED)?),
            "state" => state = Some(value),
            "id" => id = Some(value),
            "kind" => kind = Some(value),
            "progress" => progress = Some(value),
            "app" => app = Some(value),
            _ => {}
        }
    }

    let state = match state? {
        "clear" => "clear",
        other => *STATES.iter().find(|s| **s == other)?,
    };
    let kind = kind
        .filter(|_| state == "blocked")
        .and_then(|k| KINDS.iter().find(|s| **s == k).copied());
    let progress = progress
        .filter(|_| state == "working" || state == "blocked")
        .and_then(progress_of);
    let app = app
        .filter(|a| !a.is_empty() && a.bytes().all(is_name_byte))
        .map(str::to_string);
    Some(Message::Report(Report {
        id: id.map(str::to_string),
        state,
        kind,
        progress,
        app,
        title: title.filter(|t| !t.is_empty()),
        msg: msg.filter(|m| !m.is_empty()),
    }))
}

/// Whether a session answers a probe now: the setting on (Settings ▸
/// Terminal, pushed through `pty_set_program_status`), and no answer in the
/// last `REPLY_INTERVAL`. One per session, kept by its PTY reader.
pub struct Probe {
    enabled: Arc<AtomicBool>,
    last_reply: Option<Instant>,
}

/// What became of one probe.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ProbeOutcome {
    Answered,
    /// The setting is off: NexTerm behaves as before it knew the protocol.
    Off,
    /// Answered less than `REPLY_INTERVAL` ago.
    TooSoon,
}

impl Probe {
    pub fn new(enabled: Arc<AtomicBool>) -> Self {
        Self { enabled, last_reply: None }
    }

    /// Decide one probe seen at `now`; an answer counts from then.
    pub fn decide(&mut self, now: Instant) -> ProbeOutcome {
        if !self.enabled.load(Ordering::Relaxed) {
            return ProbeOutcome::Off;
        }
        if self.last_reply.is_some_and(|last| now.saturating_duration_since(last) < REPLY_INTERVAL) {
            return ProbeOutcome::TooSoon;
        }
        self.last_reply = Some(now);
        ProbeOutcome::Answered
    }
}

/// What the page is told about a session's program status, as the event
/// `pty-program-status` or `pty-program-status-reset` (models.rs).
#[derive(Debug, PartialEq, Eq)]
pub enum Event<'a> {
    Report(&'a Report),
    /// `"prompt"` (OSC 133 A, a new shell prompt) or `"ris"` (`ESC c`, a full
    /// reset): what the spec ends a program's records with.
    Reset(&'static str),
}

/// Which markers become events, per session (its sender thread keeps one).
/// Nothing at all with the setting off. A reset only after a report since the
/// last one: a prompt in a terminal that never reported has nothing to end,
/// and every shell prints one per command.
#[derive(Debug, Default)]
pub struct Events {
    reported: bool,
}

impl Events {
    pub fn on_marker<'a>(&mut self, marker: &'a Marker, enabled: bool) -> Option<Event<'a>> {
        if !enabled {
            return None;
        }
        let reason = match marker {
            Marker::ProgramStatus(report) => {
                self.reported = true;
                return Some(Event::Report(report));
            }
            Marker::PromptStart => "prompt",
            Marker::FullReset => "ris",
            _ => return None,
        };
        std::mem::take(&mut self.reported).then_some(Event::Reset(reason))
    }
}

// ---- Diagnostics (NEXTERM_DEBUG_PROGRAM_STATUS=1) ---------------------------

/// Whether NexTerm was started with `NEXTERM_DEBUG_PROGRAM_STATUS=1`: then
/// each probe, report, reset and window title is logged to stderr — lengths
/// only for a report's texts, never what they say. Off otherwise.
pub fn debug_enabled() -> bool {
    static ON: OnceLock<bool> = OnceLock::new();
    *ON.get_or_init(|| std::env::var_os("NEXTERM_DEBUG_PROGRAM_STATUS").is_some_and(|v| v == "1"))
}

/// Log one line built by one of the `*_line` functions below, when asked to.
pub fn debug(line: impl FnOnce() -> String) {
    if debug_enabled() {
        eprintln!("[NexTerm program-status] {} {}", chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true), line());
    }
}

pub fn probe_line(session_id: &str, outcome: ProbeOutcome) -> String {
    let what = match outcome {
        ProbeOutcome::Answered => "answered",
        ProbeOutcome::Off => "not answered: the setting is off",
        ProbeOutcome::TooSoon => "not answered: answered under a second ago",
    };
    format!("{session_id} probe {what}")
}

/// A report's fields, and only the length of its `msg` and `title`.
pub fn report_line(session_id: &str, report: &Report, sent: bool) -> String {
    format!(
        "{session_id} report state={} kind={} app={} id={} progress={} msg_len={} title_len={} {}",
        report.state,
        report.kind.unwrap_or("-"),
        report.app.as_deref().unwrap_or("-"),
        report.id.as_deref().unwrap_or("-"),
        report.progress.map_or_else(|| "-".to_string(), |p| p.to_string()),
        report.msg.as_deref().map_or(0, str::len),
        report.title.as_deref().map_or(0, str::len),
        if sent { "sent" } else { "dropped: the setting is off" },
    )
}

pub fn reset_line(session_id: &str, reason: &str) -> String {
    format!("{session_id} reset {reason}")
}

/// A window title by its length and the symbol it starts with, if any —
/// whether Claude Code still puts its status glyph there — and not its text.
pub fn title_line(session_id: &str, title: &str) -> String {
    let glyph = title
        .chars()
        .next()
        .filter(|c| !c.is_alphanumeric() && !c.is_whitespace())
        .map_or_else(|| "none".to_string(), |c| format!("U+{:04X}", c as u32));
    format!("{session_id} title chars={} glyph={glyph}", title.chars().count())
}

#[cfg(test)]
mod tests {
    use super::*;
    use base64::engine::general_purpose::STANDARD;

    fn report(body: &str) -> Option<Report> {
        match parse_body(body.as_bytes()) {
            Some(Message::Report(report)) => Some(report),
            Some(Message::Query) => panic!("{body:?} read as a query"),
            None => None,
        }
    }

    fn b64(text: &str) -> String {
        STANDARD.encode(text)
    }

    #[test]
    fn the_reply_is_exactly_orcas() {
        assert_eq!(
            QUERY_REPLY,
            b"\x1b]7501;?:states=idle,working,done,blocked,error:kinds=permission,question,auth\x1b\\"
        );
        assert!(!QUERY_REPLY.contains(&b'\n') && !QUERY_REPLY.contains(&b'\r'));
    }

    #[test]
    fn a_question_mark_is_the_query() {
        assert_eq!(parse_body(b"?"), Some(Message::Query));
        assert_eq!(parse_body(b" ? "), Some(Message::Query));
        // Not a query, and no state either.
        assert_eq!(parse_body(b"??"), None);
        assert_eq!(parse_body(b"?:states=idle"), None);
    }

    #[test]
    fn what_claude_code_sends_reads_whole() {
        let msg = "approve Write: src/main.rs";
        let body = format!("state=blocked:app=claude-code:kind=permission:msg={}", b64(msg));
        assert_eq!(
            report(&body),
            Some(Report {
                id: None,
                state: "blocked",
                kind: Some("permission"),
                progress: None,
                app: Some("claude-code".to_string()),
                title: None,
                msg: Some(msg.to_string()),
            })
        );
        let title = "한글 제목 ✅";
        let child = format!("state=working:app=claude-code:id=task-1/sub.2:progress=042:title={}", b64(title));
        let r = report(&child).expect("a child record");
        assert_eq!(r.id.as_deref(), Some("task-1/sub.2"));
        assert_eq!(r.progress, Some(42));
        assert_eq!(r.title.as_deref(), Some(title));
        assert_eq!(report("state=clear").map(|r| r.state), Some("clear"));
        for state in STATES {
            assert_eq!(report(&format!("state={state}")).map(|r| r.state), Some(state));
        }
    }

    #[test]
    fn no_state_or_an_unknown_one_is_nothing() {
        assert_eq!(report("app=claude-code:kind=permission"), None);
        assert_eq!(report("state=thinking"), None);
        assert_eq!(report("state="), None);
        assert_eq!(report(""), None);
        assert_eq!(report("STATE=done"), None, "keys are lower case");
    }

    #[test]
    fn kind_counts_only_when_blocked() {
        assert_eq!(report("state=blocked:kind=question").and_then(|r| r.kind), Some("question"));
        assert_eq!(report("state=blocked:kind=auth").and_then(|r| r.kind), Some("auth"));
        for state in ["idle", "working", "done", "error", "clear"] {
            let r = report(&format!("state={state}:kind=permission")).expect(state);
            assert_eq!(r.kind, None, "{state}");
        }
        // An unknown kind is dropped, the report kept.
        let r = report("state=blocked:kind=coffee").expect("still a report");
        assert_eq!((r.state, r.kind), ("blocked", None));
    }

    #[test]
    fn progress_counts_only_while_working_or_blocked() {
        assert_eq!(report("state=working:progress=0").and_then(|r| r.progress), Some(0));
        assert_eq!(report("state=blocked:progress=100").and_then(|r| r.progress), Some(100));
        assert_eq!(report("state=working:progress=0100").and_then(|r| r.progress), Some(100));
        for state in ["idle", "done", "error", "clear"] {
            assert_eq!(report(&format!("state={state}:progress=50")).expect(state).progress, None, "{state}");
        }
        for bad in ["101", "1000", "-1", "", "5a", "999"] {
            assert_eq!(report(&format!("state=working:progress={bad}")).expect(bad).progress, None, "{bad}");
        }
    }

    #[test]
    fn app_is_a_short_name_or_left_out() {
        assert_eq!(report("state=idle:app=codex_1.2+x").and_then(|r| r.app).as_deref(), Some("codex_1.2+x"));
        assert_eq!(report(&format!("state=idle:app={}", "a".repeat(32))).and_then(|r| r.app).map(|a| a.len()), Some(32));
        // One too long voids the report (a cap); a character outside the
        // name set only drops the app.
        assert_eq!(report(&format!("state=idle:app={}", "a".repeat(33))), None);
        assert_eq!(report("state=idle:app=a/b").expect("kept").app, None);
        assert_eq!(report("state=idle:app=").expect("kept").app, None);
    }

    #[test]
    fn a_bad_id_voids_the_report() {
        let eight = ["s"; 8].join("/");
        assert_eq!(report(&format!("state=idle:id={eight}")).and_then(|r| r.id), Some(eight.clone()));
        assert_eq!(report(&format!("state=idle:id={eight}/s")), None, "nine segments");
        assert_eq!(report(&format!("state=idle:id={}", "a".repeat(33))), None, "a segment over 32");
        let long = [(); 4].map(|()| "a".repeat(32)).join("/"); // 131 characters
        assert_eq!(report(&format!("state=idle:id={long}")), None, "over 128");
        assert_eq!(report("state=idle:id="), None);
        assert_eq!(report("state=idle:id=a//b"), None);
        assert_eq!(report("state=idle:id=a,b"), None);
    }

    #[test]
    fn invalid_base64_voids_the_report() {
        for bad in ["A", "Zm9v,", "Zm9v=Zm9v", "Zm9v===", "Zg==="] {
            assert_eq!(report(&format!("state=done:msg={bad}")), None, "msg={bad}");
            assert_eq!(report(&format!("state=done:title={bad}")), None, "title={bad}");
        }
        // Not UTF-8 once decoded.
        assert_eq!(report("state=done:msg=/w=="), None);
        // Unpadded and padded both read; trailing bits are tolerated as atob does.
        assert_eq!(report("state=done:msg=Zm9vYg").and_then(|r| r.msg).as_deref(), Some("foob"));
        assert_eq!(report("state=done:msg=Zm9vYg==").and_then(|r| r.msg).as_deref(), Some("foob"));
        assert_eq!(report("state=done:msg=Zm9vYh").and_then(|r| r.msg).as_deref(), Some("foob"));
        // A value outside the pair grammar is skipped, not fatal.
        assert_eq!(report("state=done:msg=@@").expect("kept").msg, None);
    }

    #[test]
    fn a_decoded_control_character_voids_the_report() {
        for control in ["\u{0}", "\u{7}", "\u{1b}[31m", "line\nbreak", "\u{7f}", "\u{85}", "\u{9b}2J"] {
            let text = format!("ok {control} ok");
            assert_eq!(report(&format!("state=done:msg={}", b64(&text))), None, "msg {control:?}");
            assert_eq!(report(&format!("state=done:title={}", b64(&text))), None, "title {control:?}");
        }
        // Bidi overrides are not controls here; the page cleans them (P2).
        assert!(report(&format!("state=done:msg={}", b64("a\u{202e}b"))).is_some());
    }

    #[test]
    fn text_over_its_limit_voids_the_report() {
        let at = "x".repeat(MAX_MSG_DECODED);
        assert_eq!(report(&format!("state=done:msg={}", b64(&at))).and_then(|r| r.msg).map(|m| m.len()), Some(2048));
        assert_eq!(report(&format!("state=done:msg={}", b64(&format!("{at}x")))), None, "2049 bytes");
        // Bytes, not characters: 683 three-byte characters are 2049 bytes.
        assert_eq!(report(&format!("state=done:msg={}", b64(&"한".repeat(683)))), None);
        let title = "t".repeat(MAX_TITLE_DECODED);
        assert!(report(&format!("state=done:title={}", b64(&title))).and_then(|r| r.title).is_some());
        assert_eq!(report(&format!("state=done:title={}", b64(&format!("{title}t")))), None, "193 bytes");
        // A later good duplicate does not launder an over-limit one.
        let body = format!("state=done:msg={}:msg={}", b64(&format!("{at}x")), b64("fine"));
        assert_eq!(report(&body), None);
    }

    #[test]
    fn an_empty_text_is_none_and_unknown_keys_are_ignored() {
        let r = report("state=done:msg=:title=:future=1,2:x=y").expect("a report");
        assert_eq!((r.msg, r.title), (None, None));
        // A key over 16 bytes voids, as in Orca; one that is not [a-z]+ is skipped.
        assert_eq!(report(&format!("state=done:{}=1", "k".repeat(17))), None);
        assert!(report("state=done:Key-1=1:noequals").is_some());
    }

    #[test]
    fn the_body_cap_is_4087_bytes() {
        let head = "state=working:pad=";
        let at = format!("{head}{}", "A".repeat(MAX_BODY_BYTES - head.len()));
        assert_eq!(at.len(), 4087);
        assert!(report(&at).is_some());
        let over = format!("{at}A");
        assert_eq!(report(&over), None);
    }

    #[test]
    fn can_or_sub_aborts_a_frame() {
        assert_eq!(parse_body(b"state=done\x18"), None);
        assert_eq!(parse_body(b"state=done:x=\x1a"), None);
    }

    #[test]
    fn the_probe_is_answered_once_a_second_and_never_while_off() {
        let on = Arc::new(AtomicBool::new(true));
        let mut probe = Probe::new(on.clone());
        let t0 = Instant::now();
        assert_eq!(probe.decide(t0), ProbeOutcome::Answered);
        assert_eq!(probe.decide(t0 + Duration::from_millis(999)), ProbeOutcome::TooSoon);
        assert_eq!(probe.decide(t0 + Duration::from_millis(1000)), ProbeOutcome::Answered);
        on.store(false, Ordering::Relaxed);
        assert_eq!(probe.decide(t0 + Duration::from_secs(5)), ProbeOutcome::Off);
        // Off does not count as an answer: on again, answered at once.
        on.store(true, Ordering::Relaxed);
        assert_eq!(probe.decide(t0 + Duration::from_millis(5001)), ProbeOutcome::Answered);
    }

    #[test]
    fn reports_and_resets_become_events_only_while_on() {
        let done = Marker::ProgramStatus(report("state=done:app=claude-code").unwrap());
        let mut events = Events::default();
        // No report yet: a prompt or a reset has nothing to end.
        assert_eq!(events.on_marker(&Marker::PromptStart, true), None);
        assert_eq!(events.on_marker(&Marker::FullReset, true), None);
        let Marker::ProgramStatus(r) = &done else { unreachable!() };
        assert_eq!(events.on_marker(&done, true), Some(Event::Report(r)));
        assert_eq!(events.on_marker(&Marker::PromptStart, true), Some(Event::Reset("prompt")));
        assert_eq!(events.on_marker(&Marker::PromptStart, true), None, "once");
        assert_eq!(events.on_marker(&done, true), Some(Event::Report(r)));
        assert_eq!(events.on_marker(&Marker::FullReset, true), Some(Event::Reset("ris")));
        // Off: nothing, whatever comes.
        let mut events = Events::default();
        assert_eq!(events.on_marker(&done, false), None);
        assert_eq!(events.on_marker(&Marker::PromptStart, false), None);
        assert_eq!(events.on_marker(&Marker::Title("x".to_string()), true), None);
        assert_eq!(events.on_marker(&Marker::ProgramStatusQuery, true), None);
    }

    #[test]
    fn the_log_gives_a_message_s_length_and_never_its_text() {
        let secret = "approve Bash: curl -H 'Authorization: Bearer sk-live-0123456789'";
        let r = report(&format!("state=blocked:kind=permission:app=claude-code:msg={}", b64(secret))).unwrap();
        let line = report_line("pty-7", &r, true);
        assert_eq!(
            line,
            format!("pty-7 report state=blocked kind=permission app=claude-code id=- progress=- msg_len={} title_len=0 sent", secret.len())
        );
        assert!(!line.contains("Bearer") && !line.contains("sk-live"));
        assert!(report_line("pty-7", &r, false).ends_with("dropped: the setting is off"));
        assert_eq!(probe_line("pty-7", ProbeOutcome::Answered), "pty-7 probe answered");
        assert_eq!(title_line("pty-7", "✳ Fix the login bug"), "pty-7 title chars=19 glyph=U+2733");
        assert_eq!(title_line("pty-7", "Fix the login bug"), "pty-7 title chars=17 glyph=none");
        assert_eq!(title_line("pty-7", ""), "pty-7 title chars=0 glyph=none");
        assert!(!title_line("pty-7", "◐ secret plan").contains("secret"));
    }
}
