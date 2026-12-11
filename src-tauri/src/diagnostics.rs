//! The backend's own memory of what went wrong, for Copy Diagnostics.
//!
//! Why it exists: the backend reports a problem with `eprintln!` and nothing
//! else, and a release build on Windows has no console at all
//! (`windows_subsystem` in main.rs), so there every such line goes nowhere; on
//! macOS and Linux it reaches a terminal only when the app was started from
//! one. A user who met a bug in real use had nothing to send. This module keeps
//! the most recent problems in memory — always on, never written to disk and
//! never sent anywhere (the human's choice of 2026-12-07) — and the page reads
//! them through `diagnostics_snapshot` (commands/diagnostics.rs) when the user
//! asks for Copy Diagnostics. The only way out of the process is the clipboard
//! write the user starts.
//!
//! - The ring is bounded three ways, so that a flood costs a fixed amount of
//!   memory: [`MAX_ENTRIES`] entries, [`MAX_TEXT_BYTES`] of message text and
//!   [`MAX_MESSAGE_BYTES`] per message, cut on a UTF-8 char boundary. The
//!   oldest entries go first and `dropped` counts them, so a report can say
//!   that something is missing. A message repeated back to back (same level,
//!   area and text) stays one entry with a count and the last time, so one
//!   noisy failure cannot push every other problem out.
//! - [`report`] prints exactly the line the backend printed before,
//!   `[NexTerm] <line>` on stderr (built by [`stderr_line`]), so `tauri dev`
//!   and debug builds read as they always did, and records only the site's
//!   fixed summary, a `&'static str` written in the source next to the line.
//!   The line is free text — a folder (with spaces, so no scrubber can tell
//!   where it ends), an OS error, a socket path — and none of it reaches the
//!   ring: the summary's type admits no formatted value, and `Ring::push` is
//!   private to this module, so `report` and the panic hook are the only
//!   ways in (failure-2 §1, the Queen's ruling that free text is not kept
//!   where it cannot be made safe). tests/adversarial/
//!   diagnostics_backend_sites.test.js pins every site's summary and fails
//!   on a summary that is not a string literal.
//! - [`install_panic_hook`], called from `main` alone, records a panic and
//!   then hands it to the hook that was there before, so stderr still shows it
//!   as Rust prints it. A panic in a spawned thread (a PTY reader, the control
//!   server) used to end that thread with one line nobody saw. The hook is
//!   process-wide, so `cargo test` never installs it in its own process: the
//!   tests call [`on_panic`], the hook's body, with panics they caught
//!   themselves, and one test re-runs the test binary as a child (behind an
//!   environment gate) where the real hook is installed. The ring keeps a
//!   panic's file:line:column, and its message only when the payload is a
//!   `&'static str` — a `panic!("literal")`, an `unwrap()` on `None` —
//!   as [`panic_summary`] gives it (its first line, quoted spans written
//!   `<text>`, at most [`PANIC_MESSAGE_MAX_CHARS`] characters). A `String`
//!   payload was formatted at run time — `panic!("{x}")`, `assert_eq!` with
//!   both values, a str-slicing panic quoting the string, serde quoting the
//!   bad value, `expect` on an `Err` — and can hold terminal or clipboard
//!   text with no mark where it starts, so it is kept as
//!   [`PANIC_MESSAGE_WITHHELD`] alone (failure-2 §2). The thread's name is
//!   not kept: names are set by libraries too. stderr still shows the whole
//!   panic, as Rust prints it.
//! - [`os_facts`] names the OS in words the webview cannot: its user agent
//!   freezes macOS at 10_15_7 and calls Windows 11 "Windows NT 10.0". Read
//!   without a new crate, and never an error: what cannot be read is
//!   "unknown".
//!
//! Nothing here is masked: the ring holds fixed words and source locations
//! only, and the snapshot carries the mask material (home folders, user
//! names, host name) that the page's masker — the one secret masker to keep
//! up to date — masks the whole report with. The page scrubs the ring's
//! entries again when it builds the report, as defence in depth.

use std::any::Any;
use std::borrow::Cow;
use std::collections::VecDeque;
use std::fmt::Display;
use std::panic::Location;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use parking_lot::Mutex;
use serde::Serialize;

/// The most entries the ring keeps.
pub const MAX_ENTRIES: usize = 200;
/// The most message text, in UTF-8 bytes, the ring keeps across its entries.
pub const MAX_TEXT_BYTES: usize = 64 * 1024;
/// The most UTF-8 bytes one message keeps, the cut mark included.
pub const MAX_MESSAGE_BYTES: usize = 1024;
/// Ends a message that was cut, so a reader knows there was more.
const CUT_MARK: char = '\u{2026}';
/// What a fact that could not be read says instead.
pub const UNKNOWN: &str = "unknown";
/// The most characters of a panic's message the ring keeps.
pub const PANIC_MESSAGE_MAX_CHARS: usize = 200;
/// What a quoted span of a panic's message is kept as.
const QUOTED_TEXT: &str = "<text>";
/// What the ring keeps of a panic whose payload is a `String`, after
/// `panicked` and its location: formatted at run time, so it may hold data.
pub const PANIC_MESSAGE_WITHHELD: &str = "(formatted message withheld)";
/// What the ring keeps of a panic whose payload is not text at all
/// (`std::panic::panic_any` with another type).
pub const PANIC_PAYLOAD_NOT_TEXT: &str = "(a payload that is not text)";

/// How bad an entry is. Serialised in lower case: "error", "warn", "info".
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Level {
    Error,
    Warn,
    Info,
}

/// One problem, or one run of the same problem.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Entry {
    /// Its place among every entry made since the app started, from 1. A
    /// repeat keeps the number its first time got.
    pub seq: u64,
    /// When it last happened: milliseconds since the Unix epoch, UTC.
    pub time_ms: u64,
    pub level: Level,
    /// Which part of the app, in a word: "control", "scrollback", "panic"…
    pub area: &'static str,
    /// What happened, in fixed words: the summary a [`report`] site wrote in
    /// the source, or a panic as [`on_panic`] describes it. Never the
    /// stderr line. Cut to [`MAX_MESSAGE_BYTES`].
    pub message: String,
    /// How many times in a row it happened: 1 for once.
    pub repeat: u32,
}

/// The ring as it is now: its entries, oldest first, and how many older ones
/// it let go of.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct RingSnapshot {
    pub entries: Vec<Entry>,
    pub dropped: u64,
}

/// The most recent problems, bounded as the module header says.
#[derive(Debug)]
pub struct Ring {
    entries: VecDeque<Entry>,
    /// The UTF-8 bytes of every message in `entries`.
    text_bytes: usize,
    next_seq: u64,
    dropped: u64,
}

impl Default for Ring {
    fn default() -> Self {
        Self::new()
    }
}

impl Ring {
    pub const fn new() -> Self {
        Self {
            entries: VecDeque::new(),
            text_bytes: 0,
            next_seq: 1,
            dropped: 0,
        }
    }

    /// Record `message`, or count one more of it when it is what the newest
    /// entry already says. Compared after the cut: two messages that differ
    /// only past their first KiB count as one. Private: [`report`] (a static
    /// summary) and [`on_panic`] (a location and a static payload) are the
    /// only ways into the app's ring, so no formatted value gets in.
    fn push(&mut self, time_ms: u64, level: Level, area: &'static str, message: &str) {
        let message = cut_message(message);
        if let Some(last) = self.entries.back_mut() {
            if last.level == level && last.area == area && last.message == *message {
                last.repeat = last.repeat.saturating_add(1);
                last.time_ms = time_ms;
                return;
            }
        }
        self.text_bytes += message.len();
        self.entries.push_back(Entry {
            seq: self.next_seq,
            time_ms,
            level,
            area,
            message: message.into_owned(),
            repeat: 1,
        });
        self.next_seq = self.next_seq.saturating_add(1);
        // A message is at most 1 KiB and the text may be 64, so the entry just
        // added always stays.
        while self.entries.len() > MAX_ENTRIES || self.text_bytes > MAX_TEXT_BYTES {
            let Some(oldest) = self.entries.pop_front() else {
                break;
            };
            self.text_bytes -= oldest.message.len();
            self.dropped = self.dropped.saturating_add(1);
        }
    }

    pub fn snapshot(&self) -> RingSnapshot {
        RingSnapshot {
            entries: self.entries.iter().cloned().collect(),
            dropped: self.dropped,
        }
    }
}

/// `message` as the ring keeps it: whole when it fits in
/// [`MAX_MESSAGE_BYTES`], else as much as fits on a char boundary with
/// [`CUT_MARK`] after it.
fn cut_message(message: &str) -> Cow<'_, str> {
    if message.len() <= MAX_MESSAGE_BYTES {
        return Cow::Borrowed(message);
    }
    let mut end = MAX_MESSAGE_BYTES - CUT_MARK.len_utf8();
    while !message.is_char_boundary(end) {
        end -= 1;
    }
    let mut cut = String::with_capacity(end + CUT_MARK.len_utf8());
    cut.push_str(&message[..end]);
    cut.push(CUT_MARK);
    Cow::Owned(cut)
}

/// The app's ring. Behind a lock that never poisons (parking_lot), so a panic
/// while it is held does not take Copy Diagnostics down with it.
static RING: Mutex<Ring> = Mutex::new(Ring::new());

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| u64::try_from(d.as_millis()).unwrap_or(u64::MAX))
        .unwrap_or(0)
}

/// The line the backend prints for `line`, exactly as every
/// `eprintln!("[NexTerm] …")` printed it before there was a ring.
pub fn stderr_line(line: impl Display) -> String {
    format!("[NexTerm] {line}")
}

/// Print `line` on stderr exactly as before, and keep `summary` — only
/// `summary` — for Copy Diagnostics (see the module header).
///
/// - `area` is one word for the part of the app ("control", "scrollback",
///   "window", "folder", "power", "agent-history", "startup").
/// - `summary` says what went wrong in fixed words, with no data: a string
///   literal at the call site (DBS-07 fails on anything else; the two log
///   helpers in scrollback.rs and agent_history.rs take one from their
///   callers, typed the same).
/// - `line` is what stderr gets after `[NexTerm] `, as `format_args!` or a
///   literal: the old message, byte for byte.
pub fn report(level: Level, area: &'static str, summary: &'static str, line: impl Display) {
    eprintln!("{}", stderr_line(line));
    RING.lock().push(now_ms(), level, area, summary);
}

/// What the panic hook needs to know of a panic: what it carried and where it
/// was raised. `std::panic::PanicHookInfo` in the app. A test cannot make one
/// of those without installing a process-wide hook, so it hands in a panic it
/// caught itself.
pub trait PanicFacts {
    fn payload(&self) -> &(dyn Any + Send);
    fn location(&self) -> Option<&Location<'_>>;
}

impl PanicFacts for std::panic::PanicHookInfo<'_> {
    fn payload(&self) -> &(dyn Any + Send) {
        std::panic::PanicHookInfo::payload(self)
    }

    fn location(&self) -> Option<&Location<'_>> {
        std::panic::PanicHookInfo::location(self)
    }
}

/// What the ring keeps of a panic's payload (see the module header): a
/// `&'static str` — written in the source, so no data; rustc also folds
/// literal arguments (`panic!("{}", 7)`) into one — as [`panic_summary`]
/// gives it; a `String`, formatted at run time, never: [`PANIC_MESSAGE_WITHHELD`];
/// anything else [`PANIC_PAYLOAD_NOT_TEXT`]. `Ok` for the static text and
/// `Err` for the fixed words, so the caller writes `panicked at …: text`
/// and `panicked at … (formatted message withheld)`.
pub fn panic_text(payload: &(dyn Any + Send)) -> Result<String, &'static str> {
    if let Some(text) = payload.downcast_ref::<&'static str>() {
        Ok(panic_summary(text))
    } else if payload.is::<String>() {
        Err(PANIC_MESSAGE_WITHHELD)
    } else {
        Err(PANIC_PAYLOAD_NOT_TEXT)
    }
}

/// A panic's message as the ring keeps it (see the module header): its first
/// line; from its first quote mark to its last — a backtick, a double quote,
/// or a single quote that is not inside a word (`'é'`, not "can't") — one
/// `<text>`, or to the end when there is only one mark; then at most
/// [`PANIC_MESSAGE_MAX_CHARS`] characters, an ellipsis after a cut. Everything
/// between the outermost marks goes, so a quote inside the quoted data (a
/// backtick in a sliced string) cannot end the span early: fail closed.
pub fn panic_summary(message: &str) -> String {
    let line = message.lines().next().unwrap_or("");
    let chars: Vec<(usize, char)> = line.char_indices().collect();
    let is_mark = |i: usize| match chars[i].1 {
        '`' | '"' => true,
        '\'' => {
            let word = |j: Option<usize>| j.and_then(|j| chars.get(j)).is_some_and(|&(_, c)| c.is_alphanumeric());
            !(word(i.checked_sub(1)) && word(Some(i + 1)))
        }
        _ => false,
    };
    let marks: Vec<usize> = (0..chars.len()).filter(|&i| is_mark(i)).collect();
    let kept = match (marks.first(), marks.last()) {
        (Some(&first), Some(&last)) => {
            let start = chars[first].0;
            let end = if first == last { line.len() } else { chars[last].0 + 1 };
            format!("{}{QUOTED_TEXT}{}", &line[..start], &line[end..])
        }
        _ => line.to_owned(),
    };
    match kept.char_indices().nth(PANIC_MESSAGE_MAX_CHARS) {
        Some((cut, _)) => format!("{}{CUT_MARK}", &kept[..cut]),
        None => kept,
    }
}

/// The ring's words for a panic: `panicked at <file>:<line>:<column>: <static
/// text>`, or `panicked at <file>:<line>:<column> (formatted message
/// withheld)`; without a location, `panicked: …` and `panicked (…)`. The
/// file is the source file the panic was compiled from, never the user's.
fn describe_panic(payload: &(dyn Any + Send), location: Option<&Location<'_>>) -> String {
    let at = location.map_or_else(String::new, |at| format!(" at {}:{}:{}", at.file(), at.line(), at.column()));
    match panic_text(payload) {
        Ok(text) => format!("panicked{at}: {text}"),
        Err(fixed) => format!("panicked{at} {fixed}"),
    }
}

/// The panic hook's body: record the panic in `ring` as an error in area
/// "panic" — as [`describe_panic`] writes it: the location, and the message
/// only when it is a static text — then call `previous` — the hook that was
/// installed before — so that stderr shows the panic exactly as it did.
///
/// Runs on the thread that panicked. If the ring is held — by a thread that
/// is stuck, or by this one, panicking inside `push` — it waits a moment and
/// then records nothing rather than hang: the previous hook still runs.
pub fn on_panic<I: PanicFacts + ?Sized>(ring: &Mutex<Ring>, info: &I, previous: impl FnOnce(&I)) {
    let message = describe_panic(info.payload(), info.location());
    if let Some(mut ring) = ring.try_lock_for(Duration::from_millis(100)) {
        ring.push(now_ms(), Level::Error, "panic", &message);
    }
    previous(info);
}

/// Install the hook that records every panic into the app's ring. Called once,
/// first thing in `main`, and never by a test (see the module header).
pub fn install_panic_hook() {
    let previous = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info: &std::panic::PanicHookInfo<'_>| {
        on_panic(&RING, info, |info| previous(info));
    }));
}

/// Which OS this is, for the report.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct OsFacts {
    /// "macOS", "Windows 10", "Windows 11", "Linux"…
    pub name: String,
    /// macOS's ProductVersion ("15.2"), Windows's DisplayVersion ("24H2"),
    /// or Linux's PRETTY_NAME ("Ubuntu 24.04.1 LTS").
    pub version: String,
    /// macOS's ProductBuildVersion or Windows's CurrentBuildNumber; None
    /// where the OS has no such number (Linux).
    pub build: Option<String>,
    /// The CPU architecture this build is for ("aarch64", "x86_64").
    pub arch: String,
    /// The kernel release `uname` gives, on Linux only.
    pub kernel: Option<String>,
}

fn unknown() -> String {
    UNKNOWN.to_string()
}

#[cfg(target_os = "macos")]
pub fn os_facts() -> OsFacts {
    // The real version: the webview's user agent says 10_15_7 on every macOS
    // since 11, and sw_vers reads this same file.
    let plist = std::fs::read_to_string("/System/Library/CoreServices/SystemVersion.plist").ok();
    let read = |key: &str| plist.as_deref().and_then(|text| plist_string(text, key));
    OsFacts {
        name: "macOS".to_string(),
        version: read("ProductVersion").unwrap_or_else(unknown),
        build: Some(read("ProductBuildVersion").unwrap_or_else(unknown)),
        arch: std::env::consts::ARCH.to_string(),
        kernel: None,
    }
}

#[cfg(windows)]
pub fn os_facts() -> OsFacts {
    let build = crate::commands::system::os_build();
    OsFacts {
        name: windows_name(build).to_string(),
        version: windows_display_version().unwrap_or_else(unknown),
        build: Some(build.map_or_else(unknown, |b| b.to_string())),
        arch: std::env::consts::ARCH.to_string(),
        kernel: None,
    }
}

#[cfg(target_os = "linux")]
pub fn os_facts() -> OsFacts {
    // os-release(5): /etc first, /usr/lib when /etc has none.
    let release = std::fs::read_to_string("/etc/os-release")
        .or_else(|_| std::fs::read_to_string("/usr/lib/os-release"))
        .ok();
    OsFacts {
        name: "Linux".to_string(),
        version: release
            .as_deref()
            .and_then(|text| os_release_value(text, "PRETTY_NAME"))
            .unwrap_or_else(unknown),
        build: None,
        arch: std::env::consts::ARCH.to_string(),
        kernel: Some(kernel_release().unwrap_or_else(unknown)),
    }
}

#[cfg(not(any(target_os = "macos", windows, target_os = "linux")))]
pub fn os_facts() -> OsFacts {
    OsFacts {
        name: std::env::consts::OS.to_string(),
        version: unknown(),
        build: None,
        arch: std::env::consts::ARCH.to_string(),
        kernel: None,
    }
}

/// The `<string>` right after `<key>KEY</key>` in an XML property list.
/// Enough for SystemVersion.plist, which holds nothing but such pairs.
#[cfg(any(target_os = "macos", test))]
fn plist_string(xml: &str, key: &str) -> Option<String> {
    let tag = format!("<key>{key}</key>");
    let after = &xml[xml.find(&tag)? + tag.len()..];
    let value = after.trim_start().strip_prefix("<string>")?;
    let value = value[..value.find("</string>")?].trim();
    (!value.is_empty()).then(|| value.to_string())
}

/// `KEY`'s value in an os-release(5) file: `KEY=value`, `KEY="value"` (with
/// backslash escapes) or `KEY='value'`. Comment lines start with `#`.
#[cfg(any(target_os = "linux", test))]
fn os_release_value(text: &str, key: &str) -> Option<String> {
    let raw = text.lines().find_map(|line| {
        let (name, value) = line.trim().split_once('=')?;
        (name == key).then(|| value.trim())
    })?;
    let value = if let Some(inner) = raw.strip_prefix('"').and_then(|v| v.strip_suffix('"')) {
        let mut out = String::with_capacity(inner.len());
        let mut chars = inner.chars();
        while let Some(c) = chars.next() {
            if c == '\\' {
                out.extend(chars.next());
            } else {
                out.push(c);
            }
        }
        out
    } else if let Some(inner) = raw.strip_prefix('\'').and_then(|v| v.strip_suffix('\'')) {
        inner.to_string()
    } else {
        raw.to_string()
    };
    let value = value.trim();
    (!value.is_empty()).then(|| value.to_string())
}

/// The release `uname` reports ("6.8.0-49-generic" on Linux). Built into the
/// tests on every unix, so it is tested on the machines the suite runs on.
#[cfg(all(unix, any(target_os = "linux", test)))]
fn kernel_release() -> Option<String> {
    // SAFETY: utsname is plain data, all zeroes is a valid value of it, and
    // uname fills each field with a NUL-terminated string when it answers 0.
    let mut names: libc::utsname = unsafe { std::mem::zeroed() };
    if unsafe { libc::uname(&mut names) } != 0 {
        return None;
    }
    // SAFETY: NUL-terminated within the field, as above.
    let release = unsafe { std::ffi::CStr::from_ptr(names.release.as_ptr()) };
    let release = release.to_string_lossy();
    let release = release.trim();
    (!release.is_empty()).then(|| release.to_string())
}

/// Windows's name by its build number: ProductName says "Windows 10" on
/// Windows 11 too, whose builds start at 22000.
#[cfg(any(windows, test))]
fn windows_name(build: Option<u32>) -> &'static str {
    match build {
        Some(build) if build >= 22000 => "Windows 11",
        Some(_) => "Windows 10",
        None => "Windows",
    }
}

/// "22H2", "24H2": the version Settings shows, from the registry key
/// `os_build` (commands/system.rs) reads. ReleaseId ("2004") on the Windows 10
/// releases before DisplayVersion existed.
#[cfg(windows)]
fn windows_display_version() -> Option<String> {
    use winreg::{enums::HKEY_LOCAL_MACHINE, RegKey};
    let key = RegKey::predef(HKEY_LOCAL_MACHINE)
        .open_subkey(r"SOFTWARE\Microsoft\Windows NT\CurrentVersion")
        .ok()?;
    let version: String = key
        .get_value("DisplayVersion")
        .or_else(|_| key.get_value("ReleaseId"))
        .ok()?;
    let version = version.trim();
    (!version.is_empty()).then(|| version.to_string())
}

/// What the page masks the report with. Used for masking only: the report
/// never prints any of it.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
pub struct MaskMaterial {
    /// HOME and USERPROFILE, each when set, once each.
    pub home_dirs: Vec<String>,
    /// USER, USERNAME and LOGNAME, and each home folder's last segment, once
    /// each.
    pub user_names: Vec<String>,
    /// gethostname(3), or COMPUTERNAME on Windows (commands/system.rs).
    pub host_name: Option<String>,
}

pub fn mask_material() -> MaskMaterial {
    let var = |name: &str| std::env::var(name).ok();
    let home_dirs = distinct([var("HOME"), var("USERPROFILE")]);
    let user_names = user_names_from([var("USER"), var("USERNAME"), var("LOGNAME")], &home_dirs);
    MaskMaterial {
        home_dirs,
        user_names,
        host_name: crate::commands::system::hostname(),
    }
}

/// The values that are set and not blank, trimmed, each once, in order.
fn distinct<const N: usize>(values: [Option<String>; N]) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for value in values.into_iter().flatten() {
        let value = value.trim();
        if !value.is_empty() && !out.iter().any(|seen| seen == value) {
            out.push(value.to_string());
        }
    }
    out
}

/// The user names to mask: `vars` (USER, USERNAME, LOGNAME), then the last
/// segment of each home folder, `/` or `\` separated.
fn user_names_from<const N: usize>(vars: [Option<String>; N], home_dirs: &[String]) -> Vec<String> {
    let segments = home_dirs.iter().map(|home| {
        home.trim_end_matches(['/', '\\'])
            .rsplit(['/', '\\'])
            .next()
            .map(str::to_string)
    });
    let mut all: Vec<Option<String>> = vars.into_iter().collect();
    all.extend(segments);
    let mut out: Vec<String> = Vec::new();
    for value in all.into_iter().flatten() {
        let value = value.trim();
        // A drive's root ("C:") is no user's name.
        if !value.is_empty() && !value.ends_with(':') && !out.iter().any(|seen| seen == value) {
            out.push(value.to_string());
        }
    }
    out
}

/// What `diagnostics_snapshot` answers. Field names are the page's contract
/// (src/lib/ipc.js's browser mock answers the same, and
/// tests/adversarial/ipc_contract.test.js holds both to them).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct DiagnosticsSnapshot {
    /// The ring, oldest first.
    pub entries: Vec<Entry>,
    /// How many entries the ring let go of.
    pub dropped: u64,
    pub app_version: String,
    pub debug_build: bool,
    pub os: OsFacts,
    /// The webview's version where the runtime can tell it (WebView2's,
    /// WebKitGTK's, WebKit's bundle version on macOS), else None.
    pub webview: Option<String>,
    pub mask: MaskMaterial,
}

/// Everything the backend knows for Copy Diagnostics, now.
pub fn snapshot() -> DiagnosticsSnapshot {
    let RingSnapshot { entries, dropped } = RING.lock().snapshot();
    DiagnosticsSnapshot {
        entries,
        dropped,
        app_version: env!("CARGO_PKG_VERSION").to_string(),
        debug_build: cfg!(debug_assertions),
        os: os_facts(),
        webview: tauri::webview_version()
            .ok()
            .map(|version| version.trim().to_string())
            .filter(|version| !version.is_empty()),
        mask: mask_material(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ring_with(messages: impl IntoIterator<Item = String>) -> Ring {
        let mut ring = Ring::new();
        for (i, message) in messages.into_iter().enumerate() {
            ring.push(i as u64, Level::Warn, "test", &message);
        }
        ring
    }

    fn text_bytes(snapshot: &RingSnapshot) -> usize {
        snapshot.entries.iter().map(|e| e.message.len()).sum()
    }

    #[test]
    fn diagnostics_ring_keeps_at_most_200_entries_oldest_first_and_counts_the_dropped() {
        let ring = ring_with((0..250).map(|i| format!("problem {i}")));
        let snap = ring.snapshot();
        assert_eq!(snap.entries.len(), MAX_ENTRIES);
        assert_eq!(snap.dropped, 50, "the 50 oldest were let go of, and counted");
        assert_eq!(snap.entries.first().unwrap().message, "problem 50");
        assert_eq!(snap.entries.last().unwrap().message, "problem 249");
        assert_eq!(snap.entries.first().unwrap().seq, 51, "numbered from 1 since the start");
        assert!(
            snap.entries.windows(2).all(|w| w[0].seq + 1 == w[1].seq && w[0].time_ms < w[1].time_ms),
            "oldest first, none missing in between"
        );
        assert_eq!(text_bytes(&snap), ring.text_bytes, "the running byte count matches the entries");
    }

    #[test]
    fn diagnostics_ring_keeps_at_most_64_kib_of_message_text() {
        // 1 KiB each: 64 fit, the rest push the oldest out.
        let ring = ring_with((0..100).map(|i| format!("{i:04}{}", "x".repeat(MAX_MESSAGE_BYTES - 4))));
        let snap = ring.snapshot();
        assert_eq!(snap.entries.len(), 64);
        assert_eq!(snap.dropped, 36);
        assert_eq!(text_bytes(&snap), MAX_TEXT_BYTES);
        assert!(snap.entries[0].message.starts_with("0036"));

        // Never over the cap after any push, whatever the sizes.
        let mut ring = Ring::new();
        for i in 0..400usize {
            let size = 1 + (i * 397) % (2 * MAX_MESSAGE_BYTES);
            ring.push(i as u64, Level::Error, "test", &format!("{i}:{}", "y".repeat(size)));
            let snap = ring.snapshot();
            assert!(text_bytes(&snap) <= MAX_TEXT_BYTES, "over the cap after push {i}");
            assert!(snap.entries.len() <= MAX_ENTRIES);
            assert_eq!(snap.entries.last().unwrap().seq, i as u64 + 1, "the newest always stays");
        }
        let snap = ring.snapshot();
        assert_eq!(snap.dropped as usize + snap.entries.len(), 400, "each entry kept or counted");
    }

    #[test]
    fn diagnostics_cuts_a_long_message_to_1_kib_on_a_char_boundary() {
        // 2 KiB of three-byte characters: 1021 is not a boundary of them.
        let long = "한".repeat(683);
        assert!(long.len() >= 2048);
        let mut ring = Ring::new();
        ring.push(1, Level::Error, "test", &long);
        let kept = &ring.snapshot().entries[0].message;
        assert!(kept.len() <= MAX_MESSAGE_BYTES, "{} bytes kept", kept.len());
        assert!(kept.ends_with(CUT_MARK), "a cut message says so");
        let body = kept.strip_suffix(CUT_MARK).unwrap();
        assert!(long.starts_with(body), "the kept part is the start of the message");
        assert_eq!(body.len(), 1020, "as much as fits: 340 whole characters");

        // Four-byte characters, and a cut that lands exactly on a boundary.
        let emoji = "\u{1F600}".repeat(600);
        let kept = cut_message(&emoji);
        assert!(kept.len() <= MAX_MESSAGE_BYTES && kept.ends_with(CUT_MARK));
        assert_eq!(kept.strip_suffix(CUT_MARK).unwrap().len(), 1020);
        let ascii = "a".repeat(MAX_MESSAGE_BYTES + 1);
        assert_eq!(cut_message(&ascii).len(), MAX_MESSAGE_BYTES);

        // At the limit nothing is cut.
        let exact = "b".repeat(MAX_MESSAGE_BYTES);
        assert!(matches!(cut_message(&exact), Cow::Borrowed(text) if text == exact));
        assert!(matches!(cut_message(""), Cow::Borrowed("")));
    }

    #[test]
    fn diagnostics_collapses_consecutive_identical_messages() {
        let mut ring = Ring::new();
        ring.push(10, Level::Warn, "control", "could not accept");
        ring.push(20, Level::Warn, "control", "could not accept");
        ring.push(30, Level::Warn, "control", "could not accept");
        let snap = ring.snapshot();
        assert_eq!(snap.entries.len(), 1, "three in a row are one entry");
        let only = &snap.entries[0];
        assert_eq!((only.repeat, only.time_ms, only.seq), (3, 30, 1), "a count and the last time");

        // Not in a row, or not the same level, area or text: entries of their own.
        ring.push(40, Level::Warn, "control", "something else");
        ring.push(50, Level::Warn, "control", "could not accept");
        ring.push(60, Level::Error, "control", "could not accept");
        ring.push(70, Level::Error, "window", "could not accept");
        let snap = ring.snapshot();
        let seen: Vec<(u64, u32)> = snap.entries.iter().map(|e| (e.seq, e.repeat)).collect();
        assert_eq!(seen, vec![(1, 3), (2, 1), (3, 1), (4, 1), (5, 1)]);

        // A flood of one message costs one entry and pushes nothing out.
        let mut ring = Ring::new();
        ring.push(0, Level::Info, "test", "first");
        for i in 0..10_000u64 {
            ring.push(i, Level::Warn, "test", "again");
        }
        let snap = ring.snapshot();
        assert_eq!(snap.entries.len(), 2);
        assert_eq!(snap.entries[1].repeat, 10_000);
        assert_eq!(snap.dropped, 0);
        assert_eq!(snap.entries[0].message, "first", "the older problem survived the flood");
    }

    #[test]
    fn diagnostics_stderr_line_is_the_line_printed_before() {
        // Byte for byte what `eprintln!("[NexTerm] …")` printed at the sites
        // P2 routes through `report`.
        assert_eq!(
            stderr_line("The control API closed a connection from another user"),
            "[NexTerm] The control API closed a connection from another user"
        );
        assert_eq!(
            stderr_line("Could not close the window: 접근 거부"),
            "[NexTerm] Could not close the window: 접근 거부"
        );
        assert_eq!(stderr_line(""), "[NexTerm] ");
        let raw = "multi\nline\twith {braces} and %s";
        assert_eq!(stderr_line(raw).as_bytes(), [b"[NexTerm] ".as_slice(), raw.as_bytes()].concat());
        // Run 9 (failure-2 §1): the sites hand the line as `format_args!`,
        // which prints what `eprintln!("[NexTerm] …", args)` printed.
        let root = std::path::Path::new("/Users/example/Clients/Acme Plan");
        let e = "no space left on device";
        assert_eq!(
            stderr_line(format_args!("{} is open, but changes made outside the app will not show until it is refreshed: {e}", root.display())),
            format!("[NexTerm] {} is open, but changes made outside the app will not show until it is refreshed: {e}", root.display())
        );
    }

    /// Retargeted in run 2 (P2): the 24 sites now report into this same app
    /// ring, and the scrollback, agent history and control tests running in
    /// parallel reach some of them, so another entry can land between the two
    /// calls here and keep them apart. The check stays exact: the two calls
    /// are one entry with a repeat of 2, unless a `seq` between them shows
    /// that something else came in between (a new entry always takes the next
    /// `seq`, and a repeat keeps its own), and then they are two entries of 1.
    ///
    /// Retargeted in run 9 (failure-2 §1): the ring keeps the site's static
    /// summary and never the printed line, so the entries are found by their
    /// area and must say the summary exactly; the canary, which is only in
    /// the line, must be in no entry at all. Still exact.
    #[test]
    fn diagnostics_report_records_into_the_app_ring() {
        let canary = format!("report-canary-{}", std::process::id());
        let summary = "a fixed summary for the report test";
        report(Level::Warn, "test-report", summary, format_args!("{canary} at /Users/example/Acme {canary} Plan"));
        report(Level::Warn, "test-report", summary, format_args!("{canary} at /Users/example/Acme {canary} Plan"));
        let snap = RING.lock().snapshot();
        assert!(!snap.entries.iter().any(|e| e.message.contains(&canary)), "the printed line is not kept: {:?}", snap.entries);
        let mine: Vec<&Entry> = snap.entries.iter().filter(|e| e.area == "test-report").collect();
        assert!(!mine.is_empty(), "report() keeps its summary");
        for entry in &mine {
            assert_eq!((entry.level, entry.message.as_str()), (Level::Warn, summary));
        }
        match mine.as_slice() {
            [one] => assert_eq!(one.repeat, 2, "back to back, the second call is a repeat of the first"),
            [first, second] => {
                assert_eq!((first.repeat, second.repeat), (1, 1));
                assert!(
                    second.seq > first.seq + 1,
                    "two entries for back-to-back calls with nothing between them: {mine:?}"
                );
            }
            more => panic!("two calls made {} entries: {more:?}", more.len()),
        }
        assert!(snapshot().entries.iter().any(|e| e.area == "test-report" && e.message == summary), "and the snapshot carries it");
    }

    /// A panic a test caught itself, standing in for `PanicHookInfo`.
    struct CaughtPanic {
        payload: Box<dyn Any + Send>,
        at: &'static Location<'static>,
    }

    impl PanicFacts for CaughtPanic {
        fn payload(&self) -> &(dyn Any + Send) {
            &*self.payload
        }
        fn location(&self) -> Option<&Location<'_>> {
            Some(self.at)
        }
    }

    /// This file as a panic's `Location::file()` names it, which the hook
    /// records as it is: the path cargo hands rustc, with the platform's
    /// separator, so `src\diagnostics.rs` on Windows (CI run 48244149589).
    /// A literal for each platform, so every entry is still matched exactly.
    const THIS_FILE: &str = if cfg!(windows) { r"src\diagnostics.rs" } else { "src/diagnostics.rs" };

    #[test]
    fn diagnostics_panic_hook_records_a_panic_in_a_spawned_thread_and_calls_the_previous_hook() {
        let ring = Mutex::new(Ring::new());
        let (line, column, called, recorded_first) = std::thread::scope(|scope| {
            std::thread::Builder::new()
                .name("diag-panic-test".into())
                .spawn_scoped(scope, || {
                    // A real panic in this spawned thread, caught where it was raised.
                    let (caught, at, line) = (std::panic::catch_unwind(|| panic!("pty reader canary {}", std::hint::black_box(7))), Location::caller(), line!());
                    let facts = CaughtPanic { payload: caught.expect_err("it panicked"), at };
                    let mut called = 0;
                    let mut recorded_first = false;
                    on_panic(&ring, &facts, |seen: &CaughtPanic| {
                        called += 1;
                        recorded_first = ring.lock().snapshot().entries.len() == 1;
                        assert!(std::ptr::eq(seen, &facts), "the previous hook is handed the same panic");
                    });
                    (line, at.column(), called, recorded_first)
                })
                .expect("spawn")
                .join()
                .expect("the hook itself does not panic")
        });
        assert_eq!(called, 1, "the previous hook still runs, once");
        assert!(recorded_first, "recorded before the previous hook runs");
        let snap = ring.lock().snapshot();
        assert_eq!(snap.entries.len(), 1);
        let entry = &snap.entries[0];
        assert_eq!((entry.level, entry.area), (Level::Error, "panic"));
        // Retargeted in run 9 (failure-2 §2): the panic is formatted at run
        // time (`black_box` added: rustc folds a literal argument such as `7`
        // into the format string, which makes the payload static), so its
        // message is withheld, and the thread's name is no longer kept; the
        // column is. Still the exact text.
        assert_eq!(
            entry.message,
            format!("panicked at {THIS_FILE}:{line}:{column} (formatted message withheld)"),
            "file:line:column, and the formatted message withheld"
        );
        assert!(!entry.message.contains("canary") && !entry.message.contains("diag-panic-test"), "{}", entry.message);

        // A `&'static str` payload, a `String` one, any other payload, and no location.
        let words = std::panic::catch_unwind(|| panic!("plain words")).expect_err("it panicked");
        let other = std::panic::catch_unwind(|| std::panic::panic_any(42u8)).expect_err("it panicked");
        let formatted = std::panic::catch_unwind(|| panic!("plain {}", "words".repeat(2))).expect_err("it panicked");
        assert_eq!(panic_text(&*words), Ok("plain words".to_string()));
        assert_eq!(panic_text(&*other), Err(PANIC_PAYLOAD_NOT_TEXT));
        assert_eq!(panic_text(&*formatted), Err(PANIC_MESSAGE_WITHHELD));
        struct Nowhere(Box<dyn Any + Send>);
        impl PanicFacts for Nowhere {
            fn payload(&self) -> &(dyn Any + Send) {
                &*self.0
            }
            fn location(&self) -> Option<&Location<'_>> {
                None
            }
        }
        let ring = Mutex::new(Ring::new());
        std::thread::scope(|scope| {
            std::thread::Builder::new()
                .name("diag-nowhere".into())
                .spawn_scoped(scope, || {
                    on_panic(&ring, &Nowhere(other), |_| {});
                    on_panic(&ring, &Nowhere(words), |_| {});
                    on_panic(&ring, &Nowhere(formatted), |_| {});
                })
                .expect("spawn")
                .join()
                .expect("the hook itself does not panic");
        });
        let messages: Vec<String> = ring.lock().snapshot().entries.into_iter().map(|e| e.message).collect();
        assert_eq!(
            messages,
            ["panicked (a payload that is not text)", "panicked: plain words", "panicked (formatted message withheld)"]
        );
    }

    #[test]
    fn diagnostics_panic_message_keeps_its_first_line_with_quoted_spans_as_text_cut_to_200() {
        let cases = [
            ("called `Option::unwrap()` on a `None` value", "called <text> value"),
            ("assertion `left == right` failed\n  left: \"QCANARY\"\n right: 2", "assertion <text> failed"),
            ("invalid value \"QCANARY\" at line 1", "invalid value <text> at line 1"),
            ("never closed `QCANARY and on", "never closed <text>"),
            ("inside 'é' (bytes 0..2) of `it's QCANARY`[...]", "inside <text>[...]"),
            ("can't start: no pty", "can't start: no pty"),
            ("pty reader canary 7", "pty reader canary 7"),
            ("", ""),
        ];
        for (given, want) in cases {
            assert_eq!(panic_summary(given), want, "{given:?}");
        }
        let long = "x".repeat(300);
        assert_eq!(panic_summary(&long), format!("{}\u{2026}", "x".repeat(PANIC_MESSAGE_MAX_CHARS)));
        let wide = "é".repeat(300);
        assert_eq!(panic_summary(&wide), format!("{}\u{2026}", "é".repeat(200)), "cut on a char boundary");
        assert_eq!(PANIC_MESSAGE_MAX_CHARS, 200);
    }

    /// failure-1 R4: a str-slicing panic quotes the string it failed on — terminal or clipboard text in the app.
    /// Retargeted in run 9 (failure-2 §2): both payloads are `String`s, so
    /// both are recorded as the same withheld message — one entry, repeat 2 —
    /// where run 8 kept their words with the quoted part as `<text>`. Still
    /// exact, and still no canary.
    #[test]
    fn diagnostics_panic_hook_keeps_no_quoted_data_of_a_char_boundary_panic() {
        let canary = "SLICECANARY";
        let ring = Mutex::new(Ring::new());
        let (line, column) = std::thread::scope(|scope| {
            std::thread::Builder::new()
                .name("diag-slice".into())
                .spawn_scoped(scope, || {
                    let text = format!("é{canary} `{canary}` \"{canary}\"");
                    let (caught, at, line) = (std::panic::catch_unwind(|| text[..1].len()), Location::caller(), line!());
                    let facts = CaughtPanic { payload: caught.expect_err("slicing inside 'é' panics"), at };
                    let said = facts.payload.downcast_ref::<String>().expect("a slicing panic's payload is a String");
                    assert!(said.contains("is not a char boundary") && said.contains('é'), "a real slicing panic, quoting its data: {said}");
                    on_panic(&ring, &facts, |_| {});
                    // The same shape built by hand, with a backtick inside the quoted data.
                    let shaped = format!("byte index 1 is not a char boundary; it is inside 'é' (bytes 0..2) of `é{canary}`x{canary}`[...]");
                    let facts = CaughtPanic { payload: Box::new(shaped), at };
                    on_panic(&ring, &facts, |_| {});
                    (line, at.column())
                })
                .expect("spawn")
                .join()
                .expect("the hook itself does not panic")
        });
        let entries = ring.lock().snapshot().entries;
        let kept: Vec<(&str, u32)> = entries.iter().map(|e| (e.message.as_str(), e.repeat)).collect();
        let want = format!("panicked at {THIS_FILE}:{line}:{column} (formatted message withheld)");
        assert_eq!(kept, [(want.as_str(), 2)], "no canary, no quoted data, no words of the panic");
    }

    /// failure-2 §2: every `String` payload is formatted at run time and is
    /// withheld whole — a `panic!` with an argument, `assert_eq!`, a real
    /// char-boundary slice, `unwrap` on an `Err`, `expect` on `None`, serde
    /// quoting a bad value — while a `&'static str` (`panic!("literal")`,
    /// `unwrap()` on `None`) keeps its words as `panic_summary` gives them.
    /// Each payload is checked to really be of its kind and, for the formatted
    /// ones, to really carry the canary, so the test cannot pass on a panic
    /// that never held the data.
    #[test]
    fn diagnostics_panic_hook_withholds_every_formatted_message_and_keeps_a_static_one() {
        let canary = "FMTPANICCANARY";
        let caught = |f: &(dyn Fn() + std::panic::RefUnwindSafe)| std::panic::catch_unwind(f).expect_err("it panicked");
        let formatted: Vec<(&str, Box<dyn Any + Send>)> = vec![
            ("panic! with an argument", caught(&|| panic!("could not open {canary}"))),
            ("assert_eq!", caught(&|| assert_eq!(canary, "something else"))),
            ("a char-boundary slice", caught(&|| {
                let _ = format!("é{canary}")[..1].len();
            })),
            ("unwrap on an Err", caught(&|| std::hint::black_box(Err::<(), String>(canary.to_string())).unwrap())),
            ("expect on None", caught(&|| std::hint::black_box(None::<()>).expect(canary))),
            ("serde", caught(&|| {
                let _ = serde_json::from_str::<u8>(&format!("\"{canary}\"")).unwrap();
            })),
        ];
        let at = Location::caller();
        let recorded = |payload: Box<dyn Any + Send>| {
            let ring = Mutex::new(Ring::new());
            on_panic(&ring, &CaughtPanic { payload, at }, |_| {});
            let entries = ring.lock().snapshot().entries;
            assert_eq!(entries.len(), 1, "{entries:?}");
            entries[0].message.clone()
        };
        let place = format!("panicked at {THIS_FILE}:{}:{}", at.line(), at.column());
        for (what, payload) in formatted {
            let text = payload.downcast_ref::<String>().unwrap_or_else(|| panic!("{what}: a String payload"));
            // This toolchain's slicing panic quotes the character it cut
            // inside and no longer the string (older ones quoted up to 256
            // bytes of it): the data it carries is the `é`.
            let data = if what == "a char-boundary slice" { "inside 'é'" } else { canary };
            assert!(text.contains(data), "{what}: the payload carries the data: {text}");
            let kept = recorded(payload);
            assert_eq!(kept, format!("{place} (formatted message withheld)"), "{what}");
            assert!(!kept.contains(canary) && !kept.contains('é'), "{what}: {kept}");
        }

        let statics: Vec<(&str, Box<dyn Any + Send>, &str)> = vec![
            ("panic!(\"literal\")", caught(&|| panic!("the keep-awake thread is gone")), "the keep-awake thread is gone"),
            ("a literal with a quoted span", caught(&|| panic!("refused `a value` here")), "refused <text> here"),
            ("unwrap on None", caught(&|| {
                let _ = std::hint::black_box(None::<u8>).unwrap();
            }), "called <text> value"),
        ];
        for (what, payload, kept) in statics {
            assert!(payload.is::<&'static str>(), "{what}: a &'static str payload");
            assert_eq!(recorded(payload), format!("{place}: {kept}"), "{what}");
        }
    }

    /// Set only in the child process of the test below, where the real hook is installed.
    const HOOK_CHILD_ENV: &str = "NEXTERM_DIAGNOSTICS_HOOK_CHILD";

    /// failure-1 B4: the real `install_panic_hook`, not a stand-in. A hook is
    /// process-wide, so it is installed only in a re-run of this test binary
    /// (this one test, gated by HOOK_CHILD_ENV); the child panics in a spawned
    /// thread and prints what its ring kept.
    ///
    /// failure-4 C3: each entry must name the line of its own panic, which
    /// `line!()` takes on the panic site's line. The hook lives in this file
    /// too, so a hook that recorded its own place instead of
    /// `PanicHookInfo::location()` would still say `src/diagnostics.rs`; the
    /// line tells them apart. Parent and child build the same three sites
    /// before the gate, so the parent knows the lines without asking the child.
    #[test]
    fn diagnostics_real_panic_hook_records_a_spawned_thread_panic_in_a_child_process() {
        let canary = "HOOKCHILDCANARY";
        let text = format!("é{canary}");
        let (slice, slice_line) = (move || text[..1].len(), line!());
        let (formatted, formatted_line) = (move || panic!("value `{canary}` refused"), line!());
        let (literal, literal_line) = (|| panic!("a static hook refusal"), line!());
        if std::env::var_os(HOOK_CHILD_ENV).is_some() {
            install_panic_hook();
            let joined = std::thread::Builder::new()
                .name("diag-hook-child".into())
                .spawn(slice)
                .expect("spawn")
                .join();
            assert!(joined.is_err(), "the thread panicked");
            let quoted = std::thread::Builder::new()
                .name("diag-hook-child".into())
                .spawn(formatted)
                .expect("spawn")
                .join();
            assert!(quoted.is_err(), "the thread panicked");
            let literal = std::thread::Builder::new()
                .name("diag-hook-child".into())
                .spawn(literal)
                .expect("spawn")
                .join();
            assert!(literal.is_err(), "the thread panicked");
            for entry in RING.lock().snapshot().entries.iter().filter(|e| e.area == "panic") {
                println!("HOOK-ENTRY {}", entry.message);
            }
            return;
        }
        let name = "diagnostics::tests::diagnostics_real_panic_hook_records_a_spawned_thread_panic_in_a_child_process";
        let out = std::process::Command::new(std::env::current_exe().expect("the test binary"))
            .args([name, "--exact", "--nocapture", "--test-threads=1"])
            .env(HOOK_CHILD_ENV, "1")
            .output()
            .expect("the child runs");
        let stdout = String::from_utf8_lossy(&out.stdout);
        let stderr = String::from_utf8_lossy(&out.stderr);
        assert!(out.status.success(), "the child passed:\n{stdout}\n{stderr}");
        assert!(stdout.contains("1 passed"), "the child ran this test: {stdout}");
        // libtest may print `test <name> ... ` on the same line, before the first entry.
        let entries: Vec<&str> = stdout.lines().filter_map(|l| l.split_once("HOOK-ENTRY ").map(|(_, entry)| entry)).collect();
        // Retargeted in run 9 (failure-2 §2): the slicing panic and the
        // formatted one are `String` payloads, recorded as withheld; a third,
        // static panic keeps its words; the thread's name is no longer kept
        // and the column is. Each entry is still matched exactly.
        assert_eq!(entries.len(), 3, "the three panics recorded: {stdout}");
        let prefix = format!("panicked at {THIS_FILE}:");
        let location = |entry: &str| -> Option<(u32, u32)> {
            let rest = entry.strip_prefix(prefix.as_str())?;
            let (line, rest) = rest.split_once(':')?;
            let column: String = rest.chars().take_while(char::is_ascii_digit).collect();
            Some((line.parse().ok()?, column.parse().ok()?))
        };
        let expected = [
            (slice_line, " (formatted message withheld)"),
            (formatted_line, " (formatted message withheld)"),
            (literal_line, ": a static hook refusal"),
        ];
        for (entry, (site_line, tail)) in entries.iter().zip(expected) {
            let (line, column) = location(entry).unwrap_or_else(|| panic!("file:line:column: {entry}"));
            assert_eq!(line, site_line, "the line of the panic itself, not of the hook: {entry}");
            assert_eq!(*entry, format!("{prefix}{site_line}:{column}{tail}"), "exactly");
            assert!(!entry.contains(canary) && !entry.contains('é') && !entry.contains("diag-hook-child"), "no data, no thread name: {entry}");
        }
        assert!(stderr.contains(&format!("value `{canary}` refused")), "the previous hook still printed the whole panic: {stderr}");
        // Rust's own line names the thread (newer toolchains add its id after it).
        assert!(stderr.contains("thread 'diag-hook-child'"), "with the thread's name: {stderr}");
    }

    #[test]
    fn diagnostics_panic_hook_never_hangs_on_a_held_ring() {
        let ring = Mutex::new(Ring::new());
        let held = ring.lock();
        let payload = std::panic::catch_unwind(|| panic!("while held")).expect_err("it panicked");
        let facts = CaughtPanic { payload, at: Location::caller() };
        let started = std::time::Instant::now();
        let mut previous_ran = false;
        on_panic(&ring, &facts, |_| previous_ran = true);
        assert!(started.elapsed() < Duration::from_secs(5), "gave up on the ring instead of waiting");
        assert!(previous_ran, "the previous hook runs even when nothing could be recorded");
        drop(held);
        assert!(ring.lock().snapshot().entries.is_empty());
    }

    #[test]
    fn diagnostics_panic_hook_is_installed_by_main_alone() {
        // Built from parts, so this test's own text matches neither.
        let set_hook = concat!("set_", "hook(");
        let install_call = concat!("install_panic_", "hook();");
        let src = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("src");
        let mut set_hook_in = Vec::new();
        let mut install_in = Vec::new();
        for entry in walkdir::WalkDir::new(&src) {
            let entry = entry.expect("src is readable");
            if entry.path().extension().is_some_and(|ext| ext == "rs") {
                let text = std::fs::read_to_string(entry.path()).expect("a source file reads");
                let name = entry.path().strip_prefix(&src).unwrap().to_string_lossy().replace('\\', "/");
                for _ in text.matches(set_hook) {
                    set_hook_in.push(name.clone());
                }
                for _ in text.matches(install_call) {
                    install_in.push(name.clone());
                }
            }
        }
        assert_eq!(set_hook_in, ["diagnostics.rs"], "one panic hook, set here");
        // Retargeted in run 8 (failure-1 B4): the real hook is now also
        // installed by one test, in a child process of its own behind
        // HOOK_CHILD_ENV. Still exact: main.rs, and that one call, which must
        // sit in this file's tests right after the gate.
        install_in.sort();
        assert_eq!(install_in, ["diagnostics.rs", "main.rs"], "installed from main, and by the child-process test alone");
        let own = std::fs::read_to_string(src.join("diagnostics.rs")).unwrap().replace("\r\n", "\n");
        let at = own.find(&format!("    {install_call}\n")).expect("the child's call");
        assert!(own[..at].contains("#[cfg(test)]"), "in the tests");
        assert!(
            own[..at].ends_with(&format!("if std::env::var_os({}).is_some() {{\n        ", concat!("HOOK_CHILD", "_ENV"))),
            "right after the child-process gate"
        );
        let main = std::fs::read_to_string(src.join("main.rs")).unwrap().replace("\r\n", "\n");
        assert!(
            main.contains(&format!("fn main() {{\n    diagnostics::{install_call}\n")),
            "the first thing main does, so a panic anywhere after is recorded"
        );
    }

    #[test]
    fn diagnostics_snapshot_serialises_with_the_field_names_the_page_reads() {
        let snapshot = DiagnosticsSnapshot {
            entries: vec![Entry {
                seq: 4,
                time_ms: 1_765_000_000_000,
                level: Level::Warn,
                area: "control",
                message: "m".to_string(),
                repeat: 2,
            }],
            dropped: 3,
            app_version: "0.0.0-test".to_string(),
            debug_build: true,
            os: OsFacts {
                name: "Linux".to_string(),
                version: "Example OS 1".to_string(),
                build: None,
                arch: "x86_64".to_string(),
                kernel: Some("6.0.0-test".to_string()),
            },
            webview: None,
            mask: MaskMaterial {
                home_dirs: vec!["/home/bobcanary".to_string()],
                user_names: vec!["bobcanary".to_string()],
                host_name: Some("bobcanary-host".to_string()),
            },
        };
        let json = serde_json::to_value(&snapshot).expect("serialises");
        let keys = |value: &serde_json::Value| {
            let mut keys: Vec<String> = value.as_object().expect("an object").keys().cloned().collect();
            keys.sort();
            keys
        };
        assert_eq!(keys(&json), ["app_version", "debug_build", "dropped", "entries", "mask", "os", "webview"]);
        assert_eq!(keys(&json["entries"][0]), ["area", "level", "message", "repeat", "seq", "time_ms"]);
        assert_eq!(keys(&json["os"]), ["arch", "build", "kernel", "name", "version"]);
        assert_eq!(keys(&json["mask"]), ["home_dirs", "host_name", "user_names"]);
        assert_eq!(json["entries"][0]["level"], "warn");
        assert_eq!(json["entries"][0]["area"], "control");
        assert_eq!(json["webview"], serde_json::Value::Null, "None is sent as null, not left out");
        assert_eq!(json["os"]["build"], serde_json::Value::Null);
        let levels: Vec<serde_json::Value> = [Level::Error, Level::Warn, Level::Info]
            .iter()
            .map(|l| serde_json::to_value(l).unwrap())
            .collect();
        assert_eq!(levels, ["error", "warn", "info"]);
    }

    #[test]
    fn diagnostics_reads_the_os_version_files() {
        let plist = "<?xml version=\"1.0\"?>\n<plist version=\"1.0\">\n<dict>\n\t<key>ProductBuildVersion</key>\n\t<string>24C101</string>\n\t<key>ProductName</key>\n\t<string>macOS</string>\n\t<key>ProductVersion</key>\n\t<string> 15.2 </string>\n\t<key>Empty</key>\n\t<string></string>\n\t<key>NotAString</key>\n\t<true/>\n</dict>\n</plist>\n";
        assert_eq!(plist_string(plist, "ProductVersion").as_deref(), Some("15.2"));
        assert_eq!(plist_string(plist, "ProductBuildVersion").as_deref(), Some("24C101"));
        assert_eq!(plist_string(plist, "Empty"), None);
        assert_eq!(plist_string(plist, "NotAString"), None);
        assert_eq!(plist_string(plist, "Missing"), None);
        assert_eq!(plist_string("<key>ProductVersion</key><string>15", "ProductVersion"), None, "unterminated");

        let release = "# PRETTY_NAME=\"commented out\"\nNAME=\"Example\"\nPRETTY_NAME=\"Example OS 24.04 \\\"Canary\\\" LTS\"\nVERSION_ID=24.04\nID_LIKE='debian ubuntu'\nEMPTY=\"\"\n";
        assert_eq!(os_release_value(release, "PRETTY_NAME").as_deref(), Some("Example OS 24.04 \"Canary\" LTS"));
        assert_eq!(os_release_value(release, "VERSION_ID").as_deref(), Some("24.04"));
        assert_eq!(os_release_value(release, "ID_LIKE").as_deref(), Some("debian ubuntu"));
        assert_eq!(os_release_value(release, "EMPTY"), None);
        assert_eq!(os_release_value(release, "NAME").as_deref(), Some("Example"), "a key, not a suffix of PRETTY_NAME");
        assert_eq!(os_release_value(release, "MISSING"), None);

        assert_eq!(windows_name(Some(19045)), "Windows 10");
        assert_eq!(windows_name(Some(21999)), "Windows 10");
        assert_eq!(windows_name(Some(22000)), "Windows 11");
        assert_eq!(windows_name(Some(26100)), "Windows 11");
        assert_eq!(windows_name(None), "Windows");
    }

    #[test]
    fn diagnostics_os_facts_of_this_machine() {
        let facts = os_facts();
        assert_eq!(facts.arch, std::env::consts::ARCH);
        assert!(!facts.name.is_empty() && !facts.version.is_empty());
        #[cfg(target_os = "macos")]
        {
            assert_eq!(facts.name, "macOS");
            assert!(facts.version.starts_with(|c: char| c.is_ascii_digit()), "a version, read from SystemVersion.plist");
            assert!(facts.build.as_deref().is_some_and(|b| b != UNKNOWN));
            assert_eq!(facts.kernel, None);
        }
        #[cfg(target_os = "linux")]
        {
            assert_eq!(facts.name, "Linux");
            assert_eq!(facts.build, None);
            assert!(facts.kernel.as_deref().is_some_and(|k| k != UNKNOWN));
        }
        #[cfg(windows)]
        {
            assert!(facts.name.starts_with("Windows "));
            let build: u32 = facts.build.as_deref().unwrap().parse().expect("a build number");
            assert!(build >= 10240);
        }
        #[cfg(unix)]
        {
            let release = kernel_release().expect("uname answers");
            assert!(!release.contains('\0') && release.starts_with(|c: char| c.is_ascii_digit()));
        }
    }

    #[test]
    fn diagnostics_mask_material_names_every_user_once() {
        let homes = distinct([
            Some("/Users/alicecanary".to_string()),
            Some("C:\\Users\\Alice.Canary\\".to_string()),
            Some("/Users/alicecanary".to_string()),
            Some("  ".to_string()),
            None,
        ]);
        assert_eq!(homes, ["/Users/alicecanary", "C:\\Users\\Alice.Canary\\"]);
        let names = user_names_from(
            [Some("alicecanary".to_string()), None, Some(" alicecanary ".to_string())],
            &[homes.clone(), vec!["/".to_string(), "C:\\".to_string()]].concat(),
        );
        assert_eq!(names, ["alicecanary", "Alice.Canary"], "env names, then home segments, once each");

        let material = mask_material();
        assert_eq!(material.host_name, crate::commands::system::hostname());
        assert!(material.home_dirs.iter().chain(&material.user_names).all(|v| !v.trim().is_empty()));
    }
}
