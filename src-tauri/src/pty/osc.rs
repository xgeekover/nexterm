//! OSC 133 / OSC 7 shell-integration filter.
//!
//! The injected shell hooks (see `shell_integration.rs`) print
//! `ESC ] 133 ; <marker> [; exit] BEL` around every prompt/command:
//!
//! - `A` prompt start
//! - `B` command start
//! - `C` command executed
//! - `D;<exit>` command done → reported to the frontend as `pty-command-done`
//!
//! The same hooks also print `ESC ] 7 ; file://<host><path> BEL` (OSC 7,
//! the same "report the live working directory" convention VS Code, iTerm2
//! and Warp use) on every prompt, so the app always knows where the shell
//! actually is — not just where it was originally spawned. `<path>` is
//! percent-encoded per RFC 3986; this filter percent-decodes it before
//! reporting it as `Marker::WorkingDirectory` → the frontend sees it as a
//! `pty-cwd` event (see `manager.rs`). `<host>` is accepted but ignored —
//! only the path is meaningful here.
//!
//! This is a *real terminal*: every byte the shell writes — prompts, the
//! echo of what you type, command output — is forwarded to the screen
//! unchanged. The only bytes this filter ever removes are the OSC 133/OSC 7
//! marker sequences themselves (so neither `\e]133;...` nor `\e]7;...` ever
//! reaches xterm), while still reporting the markers it recognised so the
//! app can react to command boundaries and cwd changes.
//!
//! Everything else in the byte stream passes through untouched, including
//! other OSC sequences (window title, hyperlinks) and CSI colour codes. A
//! window title (OSC 0 / OSC 2) is the one of those that is also REPORTED,
//! as `Marker::Title` → `pty-title`, while still reaching xterm unchanged:
//! opencode names the conversation it is showing there, which is how a
//! terminal learns which one to resume (src/lib/agents.js). Read here rather
//! than from xterm, because xterm only parses a terminal's output once the
//! terminal has been shown, and a background tab's agent has a title too.
//! Sequences may be split across `read()` chunks, so an incomplete escape
//! tail is held back until the next chunk completes it.
//!
//! OSC 7501, the Program Status protocol (program_status.rs), is reported the
//! same way and for the same reason: a probe as `Marker::ProgramStatusQuery`,
//! which the reader answers, and a report as `Marker::ProgramStatus`, both
//! passed on to xterm byte for byte. So is a full reset, `ESC c` (RIS), as
//! `Marker::FullReset`: with a new prompt (OSC 133 A) it is what ends a
//! program's status records. All of it is found in the one pass this filter
//! makes over a read anyway — a read without an ESC is one search for it and
//! one copy — and a frame is held back no more than any other escape
//! (MAX_PENDING), so the bytes carried between reads stay bounded.

use super::program_status::{self, Message};

const ESC: u8 = 0x1b;
const BEL: u8 = 0x07;
/// Upper bound for a held-back partial sequence; beyond this it is flushed as text.
const MAX_PENDING: usize = 4096;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Marker {
    PromptStart,
    CommandStart,
    CommandExecuted,
    /// The exit code as the shell gave it: negative for PowerShell's NTSTATUS
    /// codes (a Ctrl+C'd native program is -1073741510), `None` when the
    /// marker carried none — cmd's never does.
    CommandFinished(Option<i32>),
    /// OSC 7: the shell's live working directory, percent-decoded, host
    /// component (if any) stripped — never one on another machine.
    WorkingDirectory(String),
    /// OSC 0 or OSC 2: the window title a program set, as it set it ('' when
    /// it cleared it). Reported, but NOT removed from the output — unlike
    /// every other marker here, this one is the program's, not ours.
    Title(String),
    /// OSC 7501 `?`: a program asking whether this terminal takes Program
    /// Status reports. Passed on like a title; answered by the reader.
    ProgramStatusQuery,
    /// OSC 7501 with a valid report (program_status.rs). Passed on like a
    /// title; the marker sits after the sequence.
    ProgramStatus(program_status::Report),
    /// `ESC c`, RIS: the program reset the terminal. Passed on (xterm does
    /// the reset); reported because it ends a program's status records.
    FullReset,
}

#[derive(Debug, Default, PartialEq, Eq)]
pub struct Filtered {
    /// All non-marker output bytes from this chunk, as lossy UTF-8 — prompts,
    /// typed-input echo and command output alike.
    pub output: String,
    pub markers: Vec<Marker>,
    /// Where each marker was in the stream: `marker_at[k]` bytes of `output`
    /// came before `markers[k]` (for a title, the sequence it came in
    /// included). Non-decreasing, and always a character boundary of
    /// `output` — a marker never splits a UTF-8 sequence. `into_ordered`
    /// cuts the output there, so a read holding "C, output, D, prompt" is
    /// delivered in that order rather than all its output and then its
    /// markers.
    pub marker_at: Vec<usize>,
}

/// One piece of a read, in stream order (`Filtered::into_ordered`).
#[derive(Debug, PartialEq, Eq)]
pub enum Piece {
    Output(String),
    Marker(Marker),
}

impl Filtered {
    /// The read as it came: the output before each marker, the marker, and
    /// so on, then what followed the last one. Joined, the output pieces are
    /// `output` byte for byte; no piece is empty.
    pub fn into_ordered(self) -> Vec<Piece> {
        let Filtered { output, markers, marker_at } = self;
        if markers.is_empty() {
            // The usual read: no copy.
            return if output.is_empty() { Vec::new() } else { vec![Piece::Output(output)] };
        }
        let mut pieces = Vec::with_capacity(markers.len() * 2 + 1);
        let mut from = 0;
        for (marker, at) in markers.into_iter().zip(marker_at) {
            // Never out of range or mid-character (see `marker_at`); clamped
            // all the same, so a slip is a late marker and never a panic.
            let mut at = at.clamp(from, output.len());
            while !output.is_char_boundary(at) {
                at += 1;
            }
            if at > from {
                pieces.push(Piece::Output(output[from..at].to_string()));
                from = at;
            }
            pieces.push(Piece::Marker(marker));
        }
        if from < output.len() {
            pieces.push(Piece::Output(output[from..].to_string()));
        }
        pieces
    }
}

/// `raw` offsets into `bytes` (non-decreasing), moved to the same places in
/// `String::from_utf8_lossy(bytes)`: by the U+FFFD that replaced an invalid
/// run, and up to the end of a character an offset fell inside (an escape
/// in the middle of one — never sent by a shell, but never split either).
fn lossy_offsets(bytes: &[u8], raw: &[usize]) -> Vec<usize> {
    const REPLACEMENT: usize = '\u{FFFD}'.len_utf8();
    let mut mapped = Vec::with_capacity(raw.len());
    let mut k = 0;
    let (mut from, mut to) = (0usize, 0usize); // bytes read, output written
    for chunk in bytes.utf8_chunks() {
        let valid = chunk.valid();
        let valid_end = from + valid.len();
        while k < raw.len() && raw[k] <= valid_end {
            let mut o = raw[k].saturating_sub(from).min(valid.len());
            while !valid.is_char_boundary(o) {
                o += 1;
            }
            mapped.push(to + o);
            k += 1;
        }
        from = valid_end;
        to += valid.len();
        if !chunk.invalid().is_empty() {
            let invalid_end = from + chunk.invalid().len();
            // Inside the invalid run (its start was taken above): after its
            // replacement character.
            while k < raw.len() && raw[k] <= invalid_end {
                mapped.push(to + REPLACEMENT);
                k += 1;
            }
            from = invalid_end;
            to += REPLACEMENT;
        }
    }
    while k < raw.len() {
        mapped.push(to);
        k += 1;
    }
    mapped
}

#[derive(Default)]
pub struct OscFilter {
    pending: Vec<u8>,
    /// Trailing bytes of a multi-byte UTF-8 character that the last chunk cut
    /// in half. A PTY read boundary lands mid-character often — every 4 KB of
    /// output — and decoding each chunk on its own would turn both halves into
    /// U+FFFD before the frontend ever sees them.
    utf8_tail: Vec<u8>,
}

impl OscFilter {
    pub fn new() -> Self {
        Self { pending: Vec::new(), utf8_tail: Vec::new() }
    }

    /// Anything still held back, for the caller to flush at EOF.
    pub fn take_utf8_tail(&mut self) -> Vec<u8> {
        std::mem::take(&mut self.utf8_tail)
    }

    pub fn feed(&mut self, chunk: &[u8]) -> Filtered {
        let mut buf = std::mem::take(&mut self.pending);
        buf.extend_from_slice(chunk);

        let mut out: Vec<u8> = Vec::with_capacity(buf.len());
        let mut markers = Vec::new();
        // How much of `out` came before each marker (see `Filtered::marker_at`).
        let mut at = Vec::new();
        let mut i = 0;

        while i < buf.len() {
            if buf[i] != ESC {
                // Everything up to the next escape goes as it is, in one
                // copy: a read without one costs a single search.
                let next = buf[i..].iter().position(|&b| b == ESC).map_or(buf.len(), |n| i + n);
                out.extend_from_slice(&buf[i..next]);
                i = next;
                continue;
            }

            // ESC at the very end: we cannot tell what follows yet.
            if i + 1 >= buf.len() {
                self.pending = buf[i..].to_vec();
                break;
            }

            if buf[i + 1] == b'c' {
                // RIS: xterm resets the screen, and the page hears of it,
                // after the sequence.
                out.extend_from_slice(&buf[i..i + 2]);
                markers.push(Marker::FullReset);
                at.push(out.len());
                i += 2;
                continue;
            }

            if buf[i + 1] != b']' {
                // Not an OSC (CSI etc.) — forward the ESC and keep scanning.
                out.push(ESC);
                i += 1;
                continue;
            }

            // OSC: find the terminator (BEL or ESC \).
            let start = i + 2;
            let mut j = start;
            let mut end: Option<(usize, usize)> = None; // (payload_end, resume_index)
            while j < buf.len() {
                if buf[j] == BEL {
                    end = Some((j, j + 1));
                    break;
                }
                if buf[j] == ESC {
                    if j + 1 < buf.len() {
                        if buf[j + 1] == b'\\' {
                            end = Some((j, j + 2));
                        } else {
                            // A stray ESC inside an OSC: treat as malformed and
                            // resynchronise from here.
                            end = Some((j, j));
                        }
                        break;
                    }
                    // ESC is the last byte; need more data to decide.
                    break;
                }
                j += 1;
            }

            let Some((payload_end, resume)) = end else {
                if buf.len() - i > MAX_PENDING {
                    // Give up on this sequence; emit it as plain text.
                    out.extend_from_slice(&buf[i..]);
                } else {
                    self.pending = buf[i..].to_vec();
                }
                break;
            };

            let payload = &buf[start..payload_end];
            if let Some(body) = payload.strip_prefix(program_status::OSC_PREFIX) {
                // OSC 7501: passed through exactly as it came, as a title is,
                // and reported after it when it says anything valid. One over
                // the size cap is passed on and nothing more (parse_body).
                out.extend_from_slice(&buf[i..resume]);
                let marker = match program_status::parse_body(body) {
                    Some(Message::Query) => Some(Marker::ProgramStatusQuery),
                    Some(Message::Report(report)) => Some(Marker::ProgramStatus(report)),
                    None => None,
                };
                if let Some(marker) = marker {
                    markers.push(marker);
                    at.push(out.len());
                }
                i = resume;
                continue;
            }
            match parse_marker(payload) {
                Some(Marker::Title(title)) => {
                    // Observed, and passed through exactly as it came; the
                    // marker sits after the sequence that set the title.
                    markers.push(Marker::Title(title));
                    out.extend_from_slice(&buf[i..resume]);
                    at.push(out.len());
                }
                Some(marker) => {
                    // Recognised OSC 133 marker: strip it from the stream but
                    // report it — never gate the surrounding output on it —
                    // at the point of the stream it was stripped from.
                    markers.push(marker);
                    at.push(out.len());
                }
                None => {
                    // Foreign OSC (window title, hyperlinks, ...) — always
                    // pass through verbatim.
                    out.extend_from_slice(&buf[i..resume]);
                }
            }
            i = resume;
        }

        // Re-attach whatever the previous chunk could not finish, then hold
        // back a truncated character for the next one. Continuation bytes are
        // all >= 0x80, so they can never be mistaken for ESC, ']' or BEL and
        // this is safe alongside the escape scanner above.
        if !self.utf8_tail.is_empty() {
            let mut joined = std::mem::take(&mut self.utf8_tail);
            // The re-attached bytes come before everything in this read.
            for offset in &mut at {
                *offset += joined.len();
            }
            joined.extend_from_slice(&out);
            out = joined;
        }
        let mut valid_utf8 = true;
        if let Err(e) = std::str::from_utf8(&out) {
            valid_utf8 = false;
            // `error_len() == None` means "ran out of bytes", i.e. truncated
            // rather than genuinely malformed. Only that is worth waiting for;
            // real garbage still goes through the lossy conversion.
            if e.error_len().is_none() {
                let valid = e.valid_up_to();
                if out.len() - valid <= 3 {
                    self.utf8_tail = out[valid..].to_vec();
                    out.truncate(valid);
                    valid_utf8 = true;
                    // A marker after the held-back half goes before it: the
                    // half is the next read's first output.
                    for offset in &mut at {
                        *offset = (*offset).min(valid);
                    }
                }
            }
        }

        let output = String::from_utf8_lossy(&out).to_string();
        let marker_at = if valid_utf8 {
            // Nothing replaced: the same offsets, moved off a character's
            // inside should an escape have come in the middle of one.
            at.into_iter()
                .map(|o| {
                    let mut o = o.min(output.len());
                    while !output.is_char_boundary(o) {
                        o += 1;
                    }
                    o
                })
                .collect()
        } else {
            lossy_offsets(&out, &at)
        };
        Filtered { output, markers, marker_at }
    }
}

/// The exit code in a "D" marker's argument.
///
/// Only the first field is the code: shells that follow the FinalTerm spec more
/// fully add key=value parameters after it (`133;D;0;aid=1` from iTerm2's zsh
/// integration), and reading the whole argument lost the code for all of them.
/// Signed, because PowerShell reports an NTSTATUS exit as a negative
/// `$LASTEXITCODE`; and a shell that prints the same status unsigned
/// (3221225786) wraps to the same number (-1073741510), so one failure is
/// never two different codes.
fn exit_code(arg: &str) -> Option<i32> {
    let field = arg.split(';').next()?.trim();
    let value = field.parse::<i64>().ok()?;
    (i64::from(i32::MIN)..=i64::from(u32::MAX))
        .contains(&value)
        .then_some(value as i32)
}

fn parse_marker(payload: &[u8]) -> Option<Marker> {
    let text = std::str::from_utf8(payload).ok()?;

    if let Some(rest) = text.strip_prefix("133;") {
        let mut parts = rest.splitn(2, ';');
        let kind = parts.next()?;
        let arg = parts.next();
        return match kind {
            "A" => Some(Marker::PromptStart),
            "B" => Some(Marker::CommandStart),
            "C" => Some(Marker::CommandExecuted),
            "D" => Some(Marker::CommandFinished(arg.and_then(exit_code))),
            _ => None,
        };
    }

    if let Some(rest) = text.strip_prefix("7;") {
        return parse_osc7_path(rest).map(Marker::WorkingDirectory);
    }

    // OSC 1 is the icon name alone, which says nothing about what is shown.
    if let Some(title) = text.strip_prefix("0;").or_else(|| text.strip_prefix("2;")) {
        return Some(Marker::Title(title.to_string()));
    }

    None
}

/// Parse an OSC 7 payload's `file://<host><path>` URI — `<host>` is optional
/// (an empty string is fine, e.g. `file:///Users/dev`) and always discarded,
/// since only the absolute path matters to callers. Returns `None` for
/// anything that isn't a `file://` URI with an absolute path, so a foreign
/// use of OSC 7 falls through to the "pass it through unchanged" path
/// alongside every other unrecognised OSC sequence.
///
/// `None` too for a directory on another machine (`fs::is_network_path`),
/// decided once the path is decoded, so no encoding of `//host` or
/// `\\host` gets past. Anything a program prints can print an OSC 7, not
/// only the shell's hooks, and the directory reported is where a new
/// terminal starts and what Copy Path copies — and on Windows starting a
/// terminal in `\\host\share`, or only asking whether it exists, connects
/// to the host and signs in with the user's credentials. The cost is that a
/// shell really in such a directory (Git Bash after `cd //host/share`)
/// keeps the last directory it reported; cmd cannot be in one at all.
fn parse_osc7_path(rest: &str) -> Option<String> {
    let uri = rest.strip_prefix("file://")?;
    let path_start = uri.find('/')?;
    let path = as_native_path(&percent_decode(&uri[path_start..]));
    (!crate::fs::is_network_path(&path)).then_some(path)
}

/// Turn an OSC 7 URI path back into a path the OS can actually use.
///
/// A `file://` URI path is always absolute and always starts with `/`, so a
/// Windows directory travels as `/C:/Users/dev` — the shape our PowerShell
/// integration deliberately produces, and the shape cmd produces too once the
/// drive letter is spliced in. Nothing turned it back, so `tab.cwd` held
/// `/C:/Users/dev`: a string Windows cannot open. It went into the panel, into
/// *Copy Path*, and into saved sessions, where respawning a terminal at it
/// failed and silently fell back to the workspace root.
///
/// The decision is made by the SHAPE of the path, never by the host OS: a
/// `/C:/…` payload is a Windows path whichever machine parses it, which also
/// means the tests mean the same thing everywhere.
fn as_native_path(path: &str) -> String {
    let bytes = path.as_bytes();
    let is_drive = bytes.len() >= 3
        && bytes[0] == b'/'
        && bytes[1].is_ascii_alphabetic()
        && bytes[2] == b':'
        && (bytes.len() == 3 || bytes[3] == b'/' || bytes[3] == b'\\');
    if !is_drive {
        return path.to_string();
    }
    // "/C:" is the drive itself: it needs its separator back, or it reads as
    // "the current directory on C:" rather than the root of it.
    let rest = &path[1..];
    let rooted = if rest.len() == 2 { format!("{rest}\\") } else { rest.to_string() };
    rooted.replace('/', "\\")
}

/// RFC 3986 percent-decoding. Invalid/incomplete `%XX` escapes are copied
/// through literally rather than rejected outright — a real path should
/// never contain one, but there is no reason to lose the rest of an
/// otherwise-good path over it.
fn percent_decode(s: &str) -> String {
    let bytes = s.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let (Some(hi), Some(lo)) = (hex_digit(bytes[i + 1]), hex_digit(bytes[i + 2])) {
                out.push((hi << 4) | lo);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn hex_digit(b: u8) -> Option<u8> {
    match b {
        b'0'..=b'9' => Some(b - b'0'),
        b'a'..=b'f' => Some(b - b'a' + 10),
        b'A'..=b'F' => Some(b - b'A' + 10),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn feed_str(f: &mut OscFilter, s: &str) -> Filtered {
        f.feed(s.as_bytes())
    }

    #[test]
    fn passes_plain_text_before_any_marker() {
        let mut f = OscFilter::new();
        let r = feed_str(&mut f, "Last login: today\r\n");
        assert_eq!(r.output, "Last login: today\r\n");
        assert!(r.markers.is_empty());
    }

    #[test]
    fn forwards_prompt_echo_and_command_output_while_stripping_markers() {
        // Real-terminal behaviour: the prompt text and the echo of what the
        // user typed must reach the screen, exactly like every other byte —
        // only the OSC 133 marker sequences themselves are removed.
        let mut f = OscFilter::new();
        let r = feed_str(
            &mut f,
            "\x1b]133;D;0\x07\x1b]133;A\x07user@host % echo hi\r\n\x1b]133;C\x07hi\r\n\x1b]133;D;0\x07\x1b]133;A\x07user@host % ",
        );
        assert_eq!(r.output, "user@host % echo hi\r\nhi\r\nuser@host % ");
        assert_eq!(
            r.markers,
            vec![
                Marker::CommandFinished(Some(0)),
                Marker::PromptStart,
                Marker::CommandExecuted,
                Marker::CommandFinished(Some(0)),
                Marker::PromptStart,
            ]
        );
    }

    #[test]
    fn reports_non_zero_exit_codes() {
        let mut f = OscFilter::new();
        let r = feed_str(&mut f, "\x1b]133;C\x07boom\r\n\x1b]133;D;127\x07");
        assert_eq!(r.output, "boom\r\n");
        assert_eq!(r.markers.last(), Some(&Marker::CommandFinished(Some(127))));
    }

    #[test]
    fn handles_sequences_split_across_chunks() {
        let mut f = OscFilter::new();
        let a = feed_str(&mut f, "\x1b]133;C\x07out-1\x1b]13");
        assert_eq!(a.output, "out-1");
        assert_eq!(a.markers, vec![Marker::CommandExecuted]);
        let b = feed_str(&mut f, "3;D;2\x07trailing prompt");
        // Text after the (stripped) D marker is still forwarded — nothing
        // gates output based on marker kind any more.
        assert_eq!(b.output, "trailing prompt");
        assert_eq!(b.markers, vec![Marker::CommandFinished(Some(2))]);
    }

    #[test]
    fn split_on_the_escape_byte_itself() {
        let mut f = OscFilter::new();
        let a = feed_str(&mut f, "\x1b]133;C\x07abc\x1b");
        assert_eq!(a.output, "abc");
        let b = feed_str(&mut f, "]133;D;0\x07");
        assert_eq!(b.output, "");
        assert_eq!(b.markers, vec![Marker::CommandFinished(Some(0))]);
    }

    #[test]
    fn accepts_st_terminator() {
        let mut f = OscFilter::new();
        let r = feed_str(&mut f, "\x1b]133;C\x1b\\ok\x1b]133;D;0\x1b\\");
        assert_eq!(r.output, "ok");
        assert_eq!(r.markers, vec![Marker::CommandExecuted, Marker::CommandFinished(Some(0))]);
    }

    #[test]
    fn foreign_osc_and_csi_pass_through_while_forwarding() {
        let mut f = OscFilter::new();
        let r = feed_str(&mut f, "\x1b]133;C\x07\x1b]0;title\x07\x1b[31mred\x1b[0m\x1b]133;D;0\x07");
        assert_eq!(r.output, "\x1b]0;title\x07\x1b[31mred\x1b[0m");
    }

    #[test]
    fn foreign_osc_and_csi_pass_through_outside_any_command_span() {
        // Before any 133;C and after a 133;D, output used to be gated. Now a
        // foreign OSC (e.g. window-title) and CSI colour codes in the prompt
        // itself must still reach the screen.
        let mut f = OscFilter::new();
        let r = feed_str(&mut f, "\x1b]133;A\x07\x1b]0;my-title\x07\x1b[32m$\x1b[0m ");
        assert_eq!(r.output, "\x1b]0;my-title\x07\x1b[32m$\x1b[0m ");
        // The title is reported as well — and still went out above.
        assert_eq!(r.markers, vec![Marker::PromptStart, Marker::Title("my-title".to_string())]);
    }

    #[test]
    fn exit_code_missing_is_none() {
        let mut f = OscFilter::new();
        let r = feed_str(&mut f, "\x1b]133;D\x07");
        assert_eq!(r.markers, vec![Marker::CommandFinished(None)]);
    }

    #[test]
    fn a_negative_exit_code_is_kept() {
        // PowerShell's `$LASTEXITCODE` for a native program stopped with Ctrl+C.
        let mut f = OscFilter::new();
        let r = feed_str(&mut f, "\x1b]133;D;-1073741510\x07");
        assert_eq!(r.markers, vec![Marker::CommandFinished(Some(-1_073_741_510))]);
    }

    #[test]
    fn an_unsigned_status_reads_as_the_same_code() {
        let mut f = OscFilter::new();
        let r = feed_str(&mut f, "\x1b]133;D;3221225786\x07");
        assert_eq!(r.markers, vec![Marker::CommandFinished(Some(-1_073_741_510))]);
    }

    #[test]
    fn parameters_after_the_code_do_not_lose_it() {
        // iTerm2's zsh integration, and anything else that follows FinalTerm.
        let mut f = OscFilter::new();
        let r = feed_str(&mut f, "\x1b]133;D;0;aid=1\x07\x1b]133;D;2;aid=7\x07");
        assert_eq!(r.markers, vec![Marker::CommandFinished(Some(0)), Marker::CommandFinished(Some(2))]);
    }

    #[test]
    fn a_code_that_is_not_a_number_is_none() {
        let mut f = OscFilter::new();
        let r = feed_str(&mut f, "\x1b]133;D;oops\x07\x1b]133;D;99999999999\x07");
        assert_eq!(r.markers, vec![Marker::CommandFinished(None), Marker::CommandFinished(None)]);
    }

    #[test]
    fn osc7_parsed_and_stripped() {
        let mut f = OscFilter::new();
        let r = feed_str(
            &mut f,
            "\x1b]7;file://myhost/Users/dev/project\x07user@host % ",
        );
        assert_eq!(r.output, "user@host % ", "the OSC 7 sequence itself must never reach the screen");
        assert_eq!(r.markers, vec![Marker::WorkingDirectory("/Users/dev/project".to_string())]);
    }

    #[test]
    fn osc7_percent_encoded_path_is_decoded() {
        let mut f = OscFilter::new();
        // A space and a literal '%' in the directory name, percent-encoded.
        let r = feed_str(&mut f, "\x1b]7;file://myhost/Users/dev/My%20Project%2520\x07");
        assert_eq!(
            r.markers,
            vec![Marker::WorkingDirectory("/Users/dev/My Project%20".to_string())]
        );
    }

    #[test]
    fn a_windows_drive_path_comes_back_as_a_windows_path() {
        // What PowerShell and cmd actually put on the wire. `tab.cwd` used to
        // keep the URI form, which Windows cannot open.
        assert_eq!(
            parse_osc7_path("file:///C:/Users/dev/project"),
            Some("C:\\Users\\dev\\project".to_string())
        );
        // cmd's $P already uses backslashes; only the leading slash is ours.
        assert_eq!(
            parse_osc7_path("file:///C:\\Users\\dev"),
            Some("C:\\Users\\dev".to_string())
        );
        // A drive root keeps its separator: "C:" alone means "wherever I last
        // was on C:", which is not what the shell said.
        assert_eq!(parse_osc7_path("file:///C:/"), Some("C:\\".to_string()));
        assert_eq!(parse_osc7_path("file:///D:"), Some("D:\\".to_string()));
        // A percent-encoded drive path decodes first, then normalises.
        assert_eq!(
            parse_osc7_path("file:///C:/Users/my%20name"),
            Some("C:\\Users\\my name".to_string())
        );
    }

    #[test]
    fn a_posix_path_is_left_exactly_as_it_arrived() {
        assert_eq!(
            parse_osc7_path("file:///Users/dev/project"),
            Some("/Users/dev/project".to_string())
        );
        // Not a drive letter — a directory that merely starts with one.
        assert_eq!(parse_osc7_path("file:///C/notadrive"), Some("/C/notadrive".to_string()));
        assert_eq!(parse_osc7_path("file:///Cx:/nope"), Some("/Cx:/nope".to_string()));
        assert_eq!(parse_osc7_path("file:///"), Some("/".to_string()));
    }

    /// Anything a program prints can print an OSC 7, not only the shell's
    /// hooks, and the directory it reports is where a new terminal starts
    /// and what Copy Path copies. One on another machine is never reported,
    /// however it is spelled or encoded.
    #[test]
    fn a_directory_on_another_machine_is_never_reported() {
        for payload in [
            "file:////host/share",
            "file://h//host/share/dir",
            "file:///%2Fhost/share",
            "file:///%5C%5Chost%5Cshare",
            "file:///%5C%5C%3F%5CUNC%5Chost%5Cshare",
            "file:///\\\\.\\pipe\\x",
            "file:///%3F%3F/UNC/host/share",
        ] {
            assert_eq!(parse_osc7_path(payload), None, "{payload}");
        }

        // Not reported, and passed on like any OSC this filter does not
        // take: xterm has no OSC 7 handler, so nothing shows.
        let mut f = OscFilter::new();
        let r = feed_str(&mut f, "\x1b]7;file:////host/share\x07ok");
        assert!(r.markers.is_empty(), "{:?}", r.markers);
        assert_eq!(r.output, "\x1b]7;file:////host/share\x07ok");

        // What this machine's shells report is unchanged.
        assert_eq!(parse_osc7_path("file:///C:/Users/dev"), Some("C:\\Users\\dev".to_string()));
        assert_eq!(parse_osc7_path("file://host/Users/dev"), Some("/Users/dev".to_string()));
    }

    #[test]
    fn osc7_with_no_host() {
        let mut f = OscFilter::new();
        let r = feed_str(&mut f, "\x1b]7;file:///Users/dev\x07");
        assert_eq!(r.markers, vec![Marker::WorkingDirectory("/Users/dev".to_string())]);
    }

    #[test]
    fn osc7_split_across_chunks() {
        let mut f = OscFilter::new();
        let a = feed_str(&mut f, "before\x1b]7;file://host/Users/d");
        assert_eq!(a.output, "before");
        assert!(a.markers.is_empty());
        let b = feed_str(&mut f, "ev/proj\x07after");
        assert_eq!(b.output, "after");
        assert_eq!(b.markers, vec![Marker::WorkingDirectory("/Users/dev/proj".to_string())]);
    }

    #[test]
    fn osc7_alongside_osc133_markers() {
        let mut f = OscFilter::new();
        let r = feed_str(
            &mut f,
            "\x1b]133;D;0\x07\x1b]7;file://h/work\x07\x1b]133;A\x07user@host % ",
        );
        assert_eq!(r.output, "user@host % ");
        assert_eq!(
            r.markers,
            vec![
                Marker::CommandFinished(Some(0)),
                Marker::WorkingDirectory("/work".to_string()),
                Marker::PromptStart,
            ]
        );
    }

    #[test]
    fn malformed_osc7_falls_through_as_foreign_osc() {
        // Not a `file://` URI — not our marker, so it must pass through
        // untouched, same as any other unrecognised OSC sequence.
        let mut f = OscFilter::new();
        let r = feed_str(&mut f, "\x1b]7;not-a-uri\x07ok");
        assert_eq!(r.output, "\x1b]7;not-a-uri\x07ok");
        assert!(r.markers.is_empty());
    }

    /// A PTY read boundary lands mid-character roughly every 4 KB of output.
    /// Decoding each chunk on its own destroyed both halves; these walk every
    /// split point of a mixed-script string and demand a byte-exact result.
    #[test]
    fn multibyte_characters_survive_every_chunk_boundary() {
        let text = "안녕하세요 ✅ café 🚀 ─────";
        let bytes = text.as_bytes();
        for split in 0..=bytes.len() {
            let mut filter = OscFilter::new();
            let mut got = String::new();
            got.push_str(&filter.feed(&bytes[..split]).output);
            got.push_str(&filter.feed(&bytes[split..]).output);
            got.push_str(&String::from_utf8_lossy(&filter.take_utf8_tail()));
            assert_eq!(got, text, "corrupted when split at byte {split}");
            assert!(!got.contains('\u{FFFD}'), "replacement char at split {split}");
        }
    }

    #[test]
    fn a_character_split_across_three_chunks_survives() {
        // 🚀 is four bytes; feed it one byte at a time.
        let bytes = "🚀".as_bytes();
        let mut filter = OscFilter::new();
        let mut got = String::new();
        for b in bytes {
            got.push_str(&filter.feed(&[*b]).output);
        }
        assert_eq!(got, "🚀");
        assert!(filter.take_utf8_tail().is_empty());
    }

    #[test]
    fn markers_still_parse_when_a_chunk_ends_mid_character() {
        let mut filter = OscFilter::new();
        let mut payload = "한".as_bytes().to_vec();
        let tail = payload.split_off(1); // cut the first character in half
        let first = filter.feed(&payload);
        assert!(first.markers.is_empty());

        let mut rest = tail;
        rest.extend_from_slice(b"\x1b]133;D;0\x07done");
        let second = filter.feed(&rest);
        assert_eq!(second.output, "한done");
        assert_eq!(second.markers.len(), 1);
        assert!(matches!(second.markers[0], Marker::CommandFinished(Some(0))));
    }

    #[test]
    fn genuinely_invalid_bytes_are_not_held_back_forever() {
        let mut filter = OscFilter::new();
        // 0xFF can never start a UTF-8 sequence; it must go through lossily
        // instead of stalling the stream.
        let out = filter.feed(&[0xFF, b'o', b'k']);
        assert!(out.output.ends_with("ok"));
        assert!(filter.take_utf8_tail().is_empty());
    }

    #[test]
    fn a_window_title_is_reported_and_still_reaches_the_screen() {
        // opencode 1.18.34, measured: OSC 0 ended by BEL, the conversation's
        // title after `OC | `, and '' as it quits.
        let mut f = OscFilter::new();
        let shown = "\x1b]0;OC | Fix the login bug\x07";
        let r = feed_str(&mut f, &format!("before{shown}after"));
        assert_eq!(r.output, format!("before{shown}after"), "passed through byte for byte");
        assert_eq!(r.markers, vec![Marker::Title("OC | Fix the login bug".to_string())]);

        // OSC 2 ended by ST, and a title cleared.
        let r = feed_str(&mut f, "\x1b]2;vim — main.rs\x1b\\\x1b]0;\x07");
        assert_eq!(r.output, "\x1b]2;vim — main.rs\x1b\\\x1b]0;\x07");
        assert_eq!(
            r.markers,
            vec![Marker::Title("vim — main.rs".to_string()), Marker::Title(String::new())]
        );
    }

    #[test]
    fn a_title_split_across_reads_is_reported_once_whole() {
        let mut f = OscFilter::new();
        let first = feed_str(&mut f, "x\x1b]0;OC | 한글 제");
        assert_eq!(first.output, "x");
        assert!(first.markers.is_empty());
        let second = feed_str(&mut f, "목\x07y");
        assert_eq!(second.output, "\x1b]0;OC | 한글 제목\x07y");
        assert_eq!(second.markers, vec![Marker::Title("OC | 한글 제목".to_string())]);
    }

    #[test]
    fn an_icon_name_or_a_hyperlink_is_passed_on_and_not_reported() {
        let mut f = OscFilter::new();
        let text = "\x1b]1;icon\x07\x1b]8;;https://example.com\x07link\x1b]8;;\x07";
        let r = feed_str(&mut f, text);
        assert_eq!(r.output, text);
        assert!(r.markers.is_empty());
    }

    /// `before ESC ] 52 ; c ; <payload> <terminator> after`, with a payload of
    /// 200 KB of base64 — far over MAX_PENDING, which is what a program's
    /// OSC 52 copy of a large selection looks like (src/lib/osc52.js decides
    /// on it in the page; this filter only has to pass it on).
    fn big_osc52(terminator: &str) -> (String, usize, usize) {
        const ALPHABET: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
        let payload: String = (0..200 * 1024).map(|i| ALPHABET[(i * 7 + i / 64) % 64] as char).collect();
        let head = "before\x1b]52;c;";
        let text = format!("{head}{payload}{terminator}after");
        let payload_start = head.len();
        let terminator_start = payload_start + payload.len();
        (text, payload_start, terminator_start)
    }

    /// Feed `text` cut at each of `cuts` (byte offsets, ascending) and return
    /// what came out, joined, and every marker reported.
    fn feed_cut(text: &str, cuts: &[usize]) -> (String, Vec<Marker>) {
        let bytes = text.as_bytes();
        let mut f = OscFilter::new();
        let mut output = String::new();
        let mut markers = Vec::new();
        let mut from = 0;
        for &cut in cuts.iter().chain(std::iter::once(&bytes.len())) {
            let r = f.feed(&bytes[from..cut]);
            output.push_str(&r.output);
            markers.extend(r.markers);
            from = cut;
        }
        assert!(f.take_utf8_tail().is_empty(), "nothing is left held back");
        (output, markers)
    }

    #[test]
    fn a_200_kb_osc_52_passes_byte_for_byte_wherever_a_read_cuts_it() {
        for terminator in ["\x07", "\x1b\\"] {
            let (text, payload_start, terminator_start) = big_osc52(terminator);
            let esc = "before".len();
            let after = terminator_start + terminator.len();
            let mut cuts = vec![
                esc + 1,                      // between ESC and ']'
                esc + 2,                      // right after ESC ]
                esc + 3,                      // inside the number: ESC ] 5 | 2
                payload_start - 1,            // between `c` and its ';'
                payload_start,                // right before the payload
                payload_start + 1,            // inside the payload, at its start
                payload_start + MAX_PENDING - 10, // still within what is held back
                esc + MAX_PENDING,            // at the hold-back limit
                esc + MAX_PENDING + 1,        // one past it
                payload_start + 100_000,      // in the middle
                terminator_start - 1,         // one byte before the terminator
                terminator_start,             // right before BEL / ST
                after,                        // right after it
            ];
            if terminator.len() == 2 {
                cuts.push(terminator_start + 1); // between ST's ESC and '\\'
            }
            for &cut in &cuts {
                let (output, markers) = feed_cut(&text, &[cut]);
                assert!(output == text, "cut at {cut}, terminator {terminator:?}: not byte-identical");
                assert!(markers.is_empty(), "cut at {cut}: {markers:?}");
            }
            // Every cut at once, and the 4 KB reads a PTY really hands over.
            cuts.sort_unstable();
            cuts.dedup();
            let (output, markers) = feed_cut(&text, &cuts);
            assert!(output == text, "every cut at once, terminator {terminator:?}");
            assert!(markers.is_empty());
            let reads: Vec<usize> = (1..).map(|n| n * 4096).take_while(|&n| n < text.len()).collect();
            let (output, markers) = feed_cut(&text, &reads);
            assert!(output == text, "4 KB reads, terminator {terminator:?}");
            assert!(markers.is_empty());
            // And whole, in one read.
            let (output, markers) = feed_cut(&text, &[]);
            assert!(output == text, "one read, terminator {terminator:?}");
            assert!(markers.is_empty());
        }
    }

    #[test]
    fn markers_around_a_big_osc_52_are_still_reported_and_stripped() {
        let (copy, _, _) = big_osc52("\x07");
        let text = format!("\x1b]133;C\x07{copy}\x1b]133;D;0\x07");
        let reads: Vec<usize> = (1..).map(|n| n * 4096).take_while(|&n| n < text.len()).collect();
        let (output, markers) = feed_cut(&text, &reads);
        assert!(output == copy, "only our own markers are removed");
        assert_eq!(markers, vec![Marker::CommandExecuted, Marker::CommandFinished(Some(0))]);
    }

    // A2 (AC12): markers in stream order. Before, a read's output went out
    // whole and its markers after it, so a prompt mark or the sticky header
    // read the cursor where the read ended, not where the marker was.

    /// The pieces' output joined: must be `output` byte for byte.
    fn joined(pieces: &[Piece]) -> String {
        pieces
            .iter()
            .filter_map(|p| match p {
                Piece::Output(text) => Some(text.as_str()),
                Piece::Marker(_) => None,
            })
            .collect()
    }

    #[test]
    fn one_read_with_a_command_comes_out_in_stream_order() {
        let mut f = OscFilter::new();
        let r = feed_str(&mut f, "\x1b]133;C\x07hi\r\n\x1b]133;D;0\x07user@host % ");
        // Forwarded bytes as before.
        assert_eq!(r.output, "hi\r\nuser@host % ");
        assert_eq!(r.marker_at, vec![0, 4]);
        assert_eq!(
            r.into_ordered(),
            vec![
                Piece::Marker(Marker::CommandExecuted),
                Piece::Output("hi\r\n".to_string()),
                Piece::Marker(Marker::CommandFinished(Some(0))),
                Piece::Output("user@host % ".to_string()),
            ]
        );
    }

    #[test]
    fn a_read_without_markers_is_one_piece_and_an_empty_read_none() {
        let mut f = OscFilter::new();
        assert_eq!(feed_str(&mut f, "plain").into_ordered(), vec![Piece::Output("plain".to_string())]);
        assert_eq!(feed_str(&mut f, "").into_ordered(), vec![]);
        // Back to back, with nothing between: no empty output piece.
        let r = feed_str(&mut f, "\x1b]133;D;1\x07\x1b]133;A\x07");
        assert_eq!(
            r.into_ordered(),
            vec![Piece::Marker(Marker::CommandFinished(Some(1))), Piece::Marker(Marker::PromptStart)]
        );
    }

    #[test]
    fn a_title_marker_comes_after_the_sequence_that_set_it() {
        let mut f = OscFilter::new();
        let r = feed_str(&mut f, "a\x1b]0;T\x07b");
        assert_eq!(r.output, "a\x1b]0;T\x07b");
        assert_eq!(
            r.into_ordered(),
            vec![
                Piece::Output("a\x1b]0;T\x07".to_string()),
                Piece::Marker(Marker::Title("T".to_string())),
                Piece::Output("b".to_string()),
            ]
        );
    }

    #[test]
    fn an_escape_held_from_the_last_read_lands_where_it_was() {
        let mut f = OscFilter::new();
        let a = f.feed(b"out\x1b");
        assert_eq!(a.into_ordered(), vec![Piece::Output("out".to_string())]);
        let b = f.feed(b"]133;D;0\x07% ");
        assert_eq!(
            b.into_ordered(),
            vec![Piece::Marker(Marker::CommandFinished(Some(0))), Piece::Output("% ".to_string())]
        );
    }

    #[test]
    fn a_marker_never_splits_a_character() {
        let han = "한".as_bytes();
        // A character cut by the read before a marker: its first half is
        // re-attached ahead of this read, and the marker goes after it whole.
        let mut f = OscFilter::new();
        let a = f.feed(&han[..1]);
        assert_eq!(a.output, "");
        let mut rest = han[1..].to_vec();
        rest.extend_from_slice(b"\x1b]133;D;0\x07%");
        let b = f.feed(&rest);
        assert_eq!(b.output, "한%");
        assert_eq!(b.marker_at, vec![3]);
        let pieces = b.into_ordered();
        assert_eq!(joined(&pieces), "한%");
        assert_eq!(pieces[1], Piece::Marker(Marker::CommandFinished(Some(0))));

        // A marker after a character the read cut in half: before the half,
        // which is the next read's.
        let mut f = OscFilter::new();
        let mut bytes = b"x\x1b]133;C\x07".to_vec();
        bytes.extend_from_slice(&han[..2]);
        let r = f.feed(&bytes);
        assert_eq!(r.output, "x");
        assert_eq!(r.marker_at, vec![1]);

        // An escape inside a character (no shell sends this): the bytes
        // still decode as before, and the marker moves past the character.
        let mut f = OscFilter::new();
        let mut bytes = han[..2].to_vec();
        bytes.extend_from_slice(b"\x1b]133;C\x07");
        bytes.push(han[2]);
        let r = f.feed(&bytes);
        assert_eq!(r.output, "한");
        assert_eq!(r.marker_at, vec![3]);
        assert_eq!(joined(&r.into_ordered()), "한");
    }

    #[test]
    fn invalid_bytes_keep_their_replacement_and_the_marker_its_place() {
        let mut f = OscFilter::new();
        let r = f.feed(b"a\xffb\x1b]133;D;2\x07\xfe");
        let output = r.output.clone();
        assert_eq!(output, String::from_utf8_lossy(b"a\xffb\xfe"));
        let pieces = r.into_ordered();
        assert_eq!(joined(&pieces), output, "forwarded bytes unchanged");
        assert_eq!(
            pieces,
            vec![
                Piece::Output("a\u{FFFD}b".to_string()),
                Piece::Marker(Marker::CommandFinished(Some(2))),
                Piece::Output("\u{FFFD}".to_string()),
            ]
        );
    }

    #[test]
    fn lossy_offsets_follow_the_replacement_characters() {
        // "a", an invalid byte, "é", a truncated 3-byte start, "z".
        let bytes = b"a\xff\xc3\xa9\xe4\xb8z";
        let lossy = String::from_utf8_lossy(bytes);
        assert_eq!(lossy, "a\u{FFFD}é\u{FFFD}z");
        // raw 0,1 → before/at the bad byte; 2 → after its U+FFFD (4);
        // 3 is inside "é" → after it (6); 5 inside the truncated run → after
        // its U+FFFD (9); 7 (the end) → 10.
        assert_eq!(lossy_offsets(bytes, &[0, 1, 2, 3, 5, 7]), vec![0, 1, 4, 6, 9, 10]);
        for o in lossy_offsets(bytes, &[0, 1, 2, 3, 4, 5, 6, 7]) {
            assert!(lossy.is_char_boundary(o), "{o}");
        }
    }

    #[test]
    fn a_long_mixed_stream_cut_anywhere_joins_to_the_same_output() {
        // Every cut of a stream with Korean, emoji, our markers and a title:
        // the ordered pieces join to what `output` was, marker by marker.
        let text = "가\x1b]133;C\x07😀 out\r\n\x1b]0;제목\x07\x1b]133;D;0\x07\x1b]7;file:///tmp\x07한 % ";
        let bytes = text.as_bytes();
        for cut in 1..bytes.len() {
            let mut f = OscFilter::new();
            let a = f.feed(&bytes[..cut]);
            let b = f.feed(&bytes[cut..]);
            let mut out = String::new();
            let mut markers = Vec::new();
            for r in [a, b] {
                let whole = r.output.clone();
                let pieces = r.into_ordered();
                assert_eq!(joined(&pieces), whole, "cut {cut}");
                for p in pieces {
                    match p {
                        Piece::Output(t) => out.push_str(&t),
                        Piece::Marker(m) => markers.push((m, out.len())),
                    }
                }
            }
            assert_eq!(out, "가😀 out\r\n\x1b]0;제목\x07한 % ", "cut {cut}");
            assert_eq!(
                markers,
                vec![
                    (Marker::CommandExecuted, 3),
                    (Marker::Title("제목".to_string()), 24),
                    (Marker::CommandFinished(Some(0)), 24),
                    (Marker::WorkingDirectory("/tmp".to_string()), 24),
                ],
                "cut {cut}"
            );
        }
    }

    // B1 (bundle 6): OSC 7501, the Program Status protocol, and RIS.

    use base64::engine::general_purpose::STANDARD;
    use base64::Engine;

    fn b64(text: &str) -> String {
        STANDARD.encode(text)
    }

    /// A permission prompt in the shape Claude Code reports it, with a
    /// progress and a title added so that every field is decoded, framed
    /// with `end`.
    fn blocked_report(end: &str) -> (String, program_status::Report) {
        let msg = "approve Write: src/main.rs";
        let title = "리뷰 작업 ✅";
        let text = format!(
            "\x1b]7501;state=blocked:app=claude-code:kind=permission:progress=40:title={}:msg={}{end}",
            b64(title),
            b64(msg)
        );
        let report = program_status::Report {
            id: None,
            state: "blocked",
            kind: Some("permission"),
            progress: Some(40),
            app: Some("claude-code".to_string()),
            title: Some(title.to_string()),
            msg: Some(msg.to_string()),
        };
        (text, report)
    }

    /// Only the program-status markers of a read.
    fn status_markers(markers: &[Marker]) -> Vec<Marker> {
        markers
            .iter()
            .filter(|m| matches!(m, Marker::ProgramStatus(_) | Marker::ProgramStatusQuery | Marker::FullReset))
            .cloned()
            .collect()
    }

    #[test]
    fn a_program_status_query_ended_by_bel_or_st_is_reported_and_passed_on() {
        for query in ["\x1b]7501;?\x07", "\x1b]7501;?\x1b\\"] {
            let mut f = OscFilter::new();
            // As Claude Code sends it: the probe, XTVERSION, then DA1.
            let text = format!("{query}\x1b[>0q\x1b[c");
            let r = feed_str(&mut f, &text);
            assert_eq!(r.output, text, "the query still reaches xterm, byte for byte");
            assert_eq!(r.markers, vec![Marker::ProgramStatusQuery], "{query:?}");
            assert_eq!(r.marker_at, vec![query.len()], "after the sequence, before DA1");
        }
    }

    #[test]
    fn a_report_is_decoded_and_its_bytes_still_reach_the_screen() {
        for end in ["\x07", "\x1b\\"] {
            let (text, report) = blocked_report(end);
            let mut f = OscFilter::new();
            let r = feed_str(&mut f, &format!("before{text}after"));
            assert_eq!(r.output, format!("before{text}after"), "passed through byte for byte");
            assert_eq!(r.markers, vec![Marker::ProgramStatus(report)]);
            assert_eq!(r.marker_at, vec!["before".len() + text.len()]);
        }
    }

    #[test]
    fn a_report_split_at_every_byte_is_reported_once_and_passed_on_whole() {
        for end in ["\x07", "\x1b\\"] {
            let (report_text, report) = blocked_report(end);
            let text = format!("a\x1b]0;✳ T\x07{report_text}\x1b]7501;?{end}z");
            let bytes = text.as_bytes();
            let want = vec![Marker::ProgramStatus(report.clone()), Marker::ProgramStatusQuery];
            // Every cut in two, the ESC of an ST included.
            for cut in 0..=bytes.len() {
                let mut f = OscFilter::new();
                let a = f.feed(&bytes[..cut]);
                let b = f.feed(&bytes[cut..]);
                assert_eq!(format!("{}{}", a.output, b.output), text, "cut {cut}, end {end:?}");
                let markers: Vec<Marker> = a.markers.iter().chain(&b.markers).cloned().collect();
                assert_eq!(status_markers(&markers), want, "cut {cut}, end {end:?}");
                assert_eq!(markers.len(), 3, "and the title, once: cut {cut}");
            }
            // And one byte at a time.
            let mut f = OscFilter::new();
            let mut output = String::new();
            let mut markers = Vec::new();
            for b in bytes {
                let r = f.feed(std::slice::from_ref(b));
                output.push_str(&r.output);
                markers.extend(r.markers);
            }
            assert_eq!(output, text);
            assert_eq!(status_markers(&markers), want);
        }
    }

    #[test]
    fn a_body_over_4087_bytes_is_passed_on_unreported_and_scanning_resumes() {
        let head = "state=working:pad=";
        let body_of = |len: usize| format!("{head}{}", "A".repeat(len - head.len()));
        let next = "\x1b]7501;state=done:app=claude-code\x07";
        for end in ["\x07", "\x1b\\"] {
            // At the cap: a report, whole sequence 4096 bytes with ST.
            let at_cap = format!("\x1b]7501;{}{end}", body_of(program_status::MAX_BODY_BYTES));
            assert!(at_cap.len() <= 4096);
            // One over, and far over.
            let one_over = format!("\x1b]7501;{}{end}", body_of(program_status::MAX_BODY_BYTES + 1));
            let far_over = format!("\x1b]7501;{}{end}", body_of(20_000));
            for (frame, reported) in [(&at_cap, true), (&one_over, false), (&far_over, false)] {
                let text = format!("x{frame}y{next}z");
                // One read, 4 KB reads, 1000-byte reads, and cut right before
                // the terminator and inside an ST.
                let term_at = 1 + frame.len() - end.len();
                let mut plans: Vec<Vec<usize>> = vec![
                    vec![],
                    (1..).map(|n| n * 4096).take_while(|&n| n < text.len()).collect(),
                    (1..).map(|n| n * 1000).take_while(|&n| n < text.len()).collect(),
                    vec![term_at],
                ];
                if end.len() == 2 {
                    plans.push(vec![term_at + 1]);
                }
                for cuts in plans {
                    let (output, markers) = feed_cut(&text, &cuts);
                    assert!(output == text, "{} B frame, cuts {cuts:?}: not byte-identical", frame.len());
                    let states: Vec<&str> = markers
                        .iter()
                        .filter_map(|m| match m {
                            Marker::ProgramStatus(r) => Some(r.state),
                            _ => None,
                        })
                        .collect();
                    let want = if reported { vec!["working", "done"] } else { vec!["done"] };
                    assert_eq!(states, want, "{} B frame, end {end:?}, cuts {cuts:?}", frame.len());
                }
            }
        }
    }

    #[test]
    fn an_unterminated_frame_never_carries_more_than_4097_bytes() {
        let mut f = OscFilter::new();
        let mut output = Vec::new();
        let opening = b"\x1b]7501;state=working:pad=".to_vec();
        output.extend_from_slice(f.feed(&opening).output.as_bytes());
        for _ in 0..200 {
            output.extend_from_slice(f.feed(&[b'A'; 512]).output.as_bytes());
            let carried = f.pending.len() + f.utf8_tail.len();
            assert!(carried <= 4097, "carried {carried} bytes");
        }
        // Then the stream goes on, and the next report is read.
        let r = f.feed(b"\x07\x1b]7501;state=idle\x07");
        output.extend_from_slice(r.output.as_bytes());
        assert_eq!(status_markers(&r.markers).len(), 1);
        assert!(matches!(&r.markers[0], Marker::ProgramStatus(rep) if rep.state == "idle"));
        assert_eq!(f.pending.len() + f.utf8_tail.len(), 0);
        let mut want = opening;
        want.extend(std::iter::repeat_n(b'A', 200 * 512));
        want.extend_from_slice(b"\x07\x1b]7501;state=idle\x07");
        assert!(output == want, "every byte passed on");
    }

    #[test]
    fn invalid_base64_a_decoded_control_or_an_over_limit_msg_voids_the_report() {
        let over = b64(&"x".repeat(2049));
        let control = b64("approve\x1b]0;pwned\x07");
        for msg in ["A", "Zm9v,", "/w==", control.as_str(), over.as_str()] {
            let text = format!("\x1b]7501;state=blocked:kind=permission:msg={msg}\x07ok");
            let mut f = OscFilter::new();
            let r = feed_str(&mut f, &text);
            assert!(r.markers.is_empty(), "msg={msg}: {:?}", r.markers);
            assert_eq!(r.output, text, "still passed on");
        }
        // The same report with a good msg is read.
        let mut f = OscFilter::new();
        let good = format!("\x1b]7501;state=blocked:kind=permission:msg={}\x07", b64("ok"));
        assert_eq!(feed_str(&mut f, &good).markers.len(), 1);
    }

    #[test]
    fn kind_and_progress_count_only_in_their_states() {
        let mut f = OscFilter::new();
        let r = feed_str(
            &mut f,
            "\x1b]7501;state=done:kind=permission:progress=50\x07\x1b]7501;state=working:kind=question:progress=50\x07\x1b]7501;state=blocked:kind=question:progress=7\x07\x1b]7501;state=idle:progress=9\x07",
        );
        let got: Vec<(&str, Option<&str>, Option<u8>)> = r
            .markers
            .iter()
            .map(|m| match m {
                Marker::ProgramStatus(rep) => (rep.state, rep.kind, rep.progress),
                other => panic!("{other:?}"),
            })
            .collect();
        assert_eq!(
            got,
            vec![("done", None, None), ("working", None, Some(50)), ("blocked", Some("question"), Some(7)), ("idle", None, None)]
        );
    }

    #[test]
    fn a_frame_aborted_by_can_or_sub_is_passed_on_and_not_reported() {
        for abort in ["\x18", "\x1a"] {
            let text = format!("\x1b]7501;state=done{abort}\x07after");
            let mut f = OscFilter::new();
            let r = feed_str(&mut f, &text);
            assert!(r.markers.is_empty(), "{abort:?}");
            assert_eq!(r.output, text);
        }
    }

    #[test]
    fn ris_is_reported_after_it_and_passed_on() {
        let mut f = OscFilter::new();
        let r = feed_str(&mut f, "a\x1bcb\x1b]133;A\x07%");
        assert_eq!(r.output, "a\x1bcb%");
        assert_eq!(r.markers, vec![Marker::FullReset, Marker::PromptStart]);
        assert_eq!(r.marker_at, vec![3, 4]);
        // Split between its ESC and its 'c'.
        let mut f = OscFilter::new();
        let a = f.feed(b"x\x1b");
        assert_eq!((a.output.as_str(), a.markers.len()), ("x", 0));
        let b = f.feed(b"cy");
        assert_eq!(b.output, "\x1bcy");
        assert_eq!(b.markers, vec![Marker::FullReset]);
    }

    #[test]
    fn other_escapes_and_a_plain_c_report_nothing_new() {
        // DA1 (`CSI c`), save/restore cursor, a hyperlink, a 'c' as text, an
        // OSC that only starts with 7501's digits, an OSC 7501 with no ';'.
        let text = "c\x1b[c\x1b[>c\x1b7\x1b8\x1b]8;;https://x\x07l\x1b]8;;\x07\x1b]75011;state=done\x07\x1b]7501\x07";
        let mut f = OscFilter::new();
        let r = feed_str(&mut f, text);
        assert_eq!(r.output, text);
        assert!(r.markers.is_empty(), "{:?}", r.markers);
    }

    #[test]
    fn titles_are_read_as_before_beside_program_status() {
        let mut f = OscFilter::new();
        let r = feed_str(&mut f, "\x1b]0;✳ Fix it\x07\x1b]7501;state=working:app=claude-code\x07\x1b]2;Fix it\x07");
        assert_eq!(r.markers.len(), 3);
        assert_eq!(r.markers[0], Marker::Title("✳ Fix it".to_string()));
        assert!(matches!(&r.markers[1], Marker::ProgramStatus(rep) if rep.state == "working"));
        assert_eq!(r.markers[2], Marker::Title("Fix it".to_string()));
    }

    // ---- What Claude Code 2.1.332 really sent (the H1 capture) -------------

    /// A capture in tests/fixtures (`claude-2.1.332-*.json`): its header and
    /// its `sequences`, in the order Claude Code wrote them.
    fn claude_capture(name: &str) -> serde_json::Value {
        let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
            .parent()
            .unwrap()
            .join("tests")
            .join("fixtures")
            .join(name);
        let text = std::fs::read_to_string(&path).unwrap_or_else(|e| panic!("{}: {e}", path.display()));
        serde_json::from_str(&text).expect("the capture is JSON")
    }

    fn captured_sequences(capture: &serde_json::Value) -> &[serde_json::Value] {
        capture["sequences"].as_array().expect("the capture's sequences")
    }

    /// One recorded sequence as the bytes Claude Code wrote: `ESC ] <osc> ;`,
    /// the report's body or the title as sent, and its terminator.
    fn captured_bytes(seq: &serde_json::Value) -> String {
        let osc = seq["osc"].as_u64().expect("osc");
        let text = if seq["kind"] == "title" { &seq["title"] } else { &seq["body"] };
        let text = text.as_str().expect("the sequence's text");
        let end = match seq["term"].as_str() {
            Some("BEL") => "\x07",
            Some("ST") => "\x1b\\",
            other => panic!("terminator {other:?}"),
        };
        format!("\x1b]{osc};{text}{end}")
    }

    /// What lies between two of Claude Code's sequences in a real stream: a
    /// redraw, in synchronized output, with a character split across reads
    /// as likely as an escape.
    const REDRAW: &str = "\x1b[?2026h\r\x1b[2K> 입력 ✻\r\n\x1b[?2026l";

    fn captured_stream(seqs: &[serde_json::Value]) -> String {
        seqs.iter().map(captured_bytes).collect::<Vec<_>>().join(REDRAW)
    }

    /// That `marker` is what `seq` says Claude Code sent: a title unchanged,
    /// the probe as the query, and a report with every field the recorder
    /// split out of it (`fields`) and decoded (`decoded`), nothing more.
    fn assert_captured(seq: &serde_json::Value, marker: &Marker, at: usize) {
        let field = |key: &str| seq["fields"][key].as_str();
        let decoded = |key: &str| seq["decoded"][key].as_str();
        match (seq["kind"].as_str().expect("kind"), marker) {
            ("title", Marker::Title(title)) => {
                assert_eq!(Some(title.as_str()), seq["title"].as_str(), "sequence {at}: the title as sent");
            }
            ("probe", Marker::ProgramStatusQuery) => {}
            ("status", Marker::ProgramStatus(r)) => {
                assert_eq!(Some(r.state), field("state"), "sequence {at}: state");
                assert_eq!(r.kind, field("kind"), "sequence {at}: kind");
                assert_eq!(r.app.as_deref(), field("app"), "sequence {at}: app");
                assert_eq!(r.id.as_deref(), field("id"), "sequence {at}: id");
                assert_eq!(r.progress.map(u64::from), field("progress").map(|p| p.parse::<u64>().unwrap()), "sequence {at}");
                assert_eq!(r.msg.as_deref(), decoded("msg"), "sequence {at}: msg decoded");
                assert_eq!(r.title.as_deref(), decoded("title"), "sequence {at}: title decoded");
            }
            (kind, other) => panic!("sequence {at} ({kind}) read as {other:?}"),
        }
    }

    /// The markers of `bytes` fed in two reads, cut at `cut`, and the output.
    fn fed_in_two(bytes: &[u8], cut: usize) -> (String, Vec<Marker>) {
        let mut f = OscFilter::new();
        let a = f.feed(&bytes[..cut]);
        let b = f.feed(&bytes[cut..]);
        (format!("{}{}", a.output, b.output), a.markers.into_iter().chain(b.markers).collect())
    }

    #[test]
    fn claude_2_1_332_answered_capture_reads_as_it_was_sent() {
        let capture = claude_capture("claude-2.1.332-osc7501.json");
        assert_eq!(capture["program"], "Claude Code 2.1.332");
        assert_eq!(
            capture["reply"].as_str().map(str::as_bytes),
            Some(program_status::QUERY_REPLY),
            "the recorder answered with NexTerm's reply"
        );
        let seqs = captured_sequences(&capture);
        let claude = captured_stream(seqs);
        // Claude Code exits and the shell's prompt comes back: NexTerm's own
        // OSC 133 marks, taken out of the output.
        let text = format!("{claude}\x1b]133;D;0\x07\x1b]133;A\x07$ ");
        let r = feed_str(&mut OscFilter::new(), &text);
        assert_eq!(r.output, format!("{claude}$ "), "every byte Claude Code sent reaches xterm unchanged");
        let (sent_by_claude, shell) = r.markers.split_at(r.markers.len() - 2);
        assert_eq!(shell, [Marker::CommandFinished(Some(0)), Marker::PromptStart]);
        assert_eq!(sent_by_claude.len(), seqs.len(), "one marker per sequence: {sent_by_claude:?}");
        for (at, (seq, marker)) in seqs.iter().zip(sent_by_claude).enumerate() {
            assert_captured(seq, marker, at);
        }

        // What the reports said, decoded here and spelled out: the probe
        // first, the start-up idle, the messages of a turn, child records,
        // the question, the done reports with none, and /exit.
        let read: Vec<String> = sent_by_claude
            .iter()
            .map(|m| match m {
                Marker::Title(t) => format!("title {t:?}"),
                Marker::ProgramStatusQuery => "probe".to_string(),
                Marker::ProgramStatus(r) => {
                    let mut s = r.state.to_string();
                    for (key, value) in [("kind", r.kind.map(str::to_string)), ("id", r.id.clone()), ("msg", r.msg.clone()), ("title", r.title.clone())] {
                        if let Some(v) = value {
                            s.push_str(&format!(" {key}={v:?}"));
                        }
                    }
                    s
                }
                other => panic!("{other:?}"),
            })
            .collect();
        let question = "answer: 다음 작업에서 결과를 어떤 형식으로 받아 보고 싶으세요? (간단한 요약 · 자세한 설명)";
        let want = [
            "title \"✳ Claude Code\"".to_string(),
            "probe".to_string(),
            "idle".to_string(),
            "title \"Claude Code\"".to_string(),
            "working".to_string(),
            "title \"sleep 12 실행\"".to_string(),
            "working msg=\"Waiting 12 seconds\"".to_string(),
            "working id=\"bqz8la63c\" title=\"Wait 12 seconds\"".to_string(),
            "working msg=\"1 shell still running\"".to_string(),
            "working".to_string(),
            "clear id=\"bqz8la63c\"".to_string(),
            "done".to_string(),
            "working".to_string(),
            format!("blocked kind=\"question\" msg={question:?}"),
            "working".to_string(),
            "done".to_string(),
            "working".to_string(),
            "working msg=\"Waiting 30 seconds\"".to_string(),
            "working id=\"b5a3o919n\" title=\"Wait 30 seconds\"".to_string(),
            "working msg=\"1 shell still running\"".to_string(),
            "working".to_string(),
            "clear id=\"b5a3o919n\"".to_string(),
            "done".to_string(),
            "working".to_string(),
            "clear".to_string(),
            "clear".to_string(),
            "title \"\"".to_string(),
        ];
        assert_eq!(read, want);

        // As the sender turns them into events: every report, child records
        // and clears included (the page's gate judges them), never the probe
        // or a title, and the prompt after /exit ends what was reported.
        let mut events = program_status::Events::default();
        let sent: Vec<String> = r
            .markers
            .iter()
            .filter_map(|m| events.on_marker(m, true))
            .map(|e| match e {
                program_status::Event::Report(rep) => rep.state.to_string(),
                program_status::Event::Reset(reason) => format!("reset {reason}"),
            })
            .collect();
        let reports = seqs.iter().filter(|s| s["kind"] == "status").count();
        assert_eq!(sent.len(), reports + 1);
        assert_eq!(sent.last().map(String::as_str), Some("reset prompt"));
        let mut off = program_status::Events::default();
        assert!(r.markers.iter().all(|m| off.on_marker(m, false).is_none()), "the setting off: no event");
    }

    #[test]
    fn claude_2_1_332_capture_cut_anywhere_reads_the_same() {
        let capture = claude_capture("claude-2.1.332-osc7501.json");
        let seqs = captured_sequences(&capture);
        // From the first title to the question: a Korean title, base64 with
        // `+` and `=`, a child record, and the redraws between them.
        let upto = seqs.iter().position(|s| s["fields"]["state"] == "blocked").expect("the question") + 1;
        let part = captured_stream(&seqs[..upto]);
        let whole = feed_str(&mut OscFilter::new(), &part).markers;
        assert_eq!(whole.len(), upto);
        let bytes = part.as_bytes();
        for cut in 0..=bytes.len() {
            let (output, markers) = fed_in_two(bytes, cut);
            assert_eq!(output, part, "cut {cut}");
            assert_eq!(markers, whole, "cut {cut}");
        }
        // And the whole capture one byte at a time.
        let text = captured_stream(seqs);
        let mut f = OscFilter::new();
        let (mut output, mut markers) = (String::new(), Vec::new());
        for b in text.as_bytes() {
            let r = f.feed(std::slice::from_ref(b));
            output.push_str(&r.output);
            markers.extend(r.markers);
        }
        assert_eq!(output, text);
        assert_eq!(markers, feed_str(&mut OscFilter::new(), &text).markers);
        for (at, (seq, marker)) in seqs.iter().zip(&markers).enumerate() {
            assert_captured(seq, marker, at);
        }
    }

    #[test]
    fn claude_2_1_332_unanswered_titles_keep_their_glyphs() {
        let capture = claude_capture("claude-2.1.332-titles-unanswered.json");
        assert_eq!(capture["answered"], false);
        let seqs = captured_sequences(&capture);
        let text = captured_stream(seqs);
        let r = feed_str(&mut OscFilter::new(), &text);
        assert_eq!(r.output, text);
        assert_eq!(r.markers.len(), seqs.len());
        for (at, (seq, marker)) in seqs.iter().zip(&r.markers).enumerate() {
            assert_captured(seq, marker, at);
        }
        let glyphs: std::collections::BTreeSet<char> = r
            .markers
            .iter()
            .filter_map(|m| match m {
                Marker::Title(t) => t.chars().next(),
                _ => None,
            })
            .collect();
        assert_eq!(glyphs, std::collections::BTreeSet::from(['✳', '◐', '◑']), "every title but the last starts with its glyph");
        assert_eq!(r.markers.last(), Some(&Marker::Title(String::new())));
    }
}
