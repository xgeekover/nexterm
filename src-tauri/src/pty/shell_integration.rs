//! Shell integration: make the user's shell announce command boundaries and
//! its live working directory.
//!
//! For zsh we point `ZDOTDIR` at a generated directory whose rc files first
//! source the user's real rc files and then register `preexec`/`precmd`
//! hooks that print OSC 133 markers (the same protocol VS Code, iTerm2 and
//! Warp use). The last of those files gives `ZDOTDIR` back (the user's, or
//! none), because the directory is removed when NexTerm quits and a tmux
//! server or editor started from the shell would otherwise start every later
//! zsh in a directory that is gone, with none of the user's dotfiles. So a
//! `zsh` typed inside a NexTerm terminal reads the user's files directly and
//! gets no hooks. For bash we load the hooks with `--rcfile` (an argument,
//! which nothing the shell starts inherits) plus a `trap ... DEBUG` preexec.
//! For PowerShell (the Windows default) we wrap
//! the `prompt` function and PSReadLine's line reader instead, since that
//! shell has no preexec/precmd hooks at all. The PTY reader turns those
//! markers into `pty-command-done` events, which is what lets a command
//! block close with a real exit code.
//!
//! The same `precmd`/`PROMPT_COMMAND`/`prompt` hooks also print an OSC 7
//! sequence (`ESC ] 7 ; file://<host><path> BEL`) on every prompt, reporting
//! the shell's current directory. None of the three hooks percent-encode
//! `$PWD`/`$PWD.Path` before splicing it in — they emit the raw path and let
//! the Rust-side parser (`osc.rs::parse_osc7_path`) handle decoding, since a
//! raw (unencoded) path round-trips through percent-decoding unchanged for
//! the overwhelming majority of real directory names, and doing the
//! encoding in three different shell dialects would be considerably more
//! fragile than doing the (already-implemented, already-tested) decoding
//! once in Rust. The PTY reader turns this into a `pty-cwd` event.
//!
//! cmd.exe is a special case: it has no hooks of any kind, only the `PROMPT`
//! environment variable, which it re-expands before every prompt. `$E` is an
//! escape and `$P` is the current directory, so cmd CAN report where it is —
//! and since cmd is the Windows default, without this the headline behaviour
//! on Windows was a working directory frozen at whatever it was when the tab
//! opened. A prompt being drawn also means the command before it has ended, so
//! cmd reports that too, as an OSC 133 "D" with no exit code. What it still
//! cannot report is where a command starts or what it exited with, so the
//! sticky header stays off there and a finished command is reported without a
//! verdict. That is a limit of the shell.
//!
//! Every other shell falls back to plain spawning (no markers, blocks only
//! close when the shell exits, and the tab's cwd never updates after spawn).
//!
//! `reports_first_prompt` says which shells announce their FIRST prompt with
//! a D: the four above, matched by the same file name as `for_shell`. The
//! spawn result carries it (`PtySessionInfo::reports_prompt`) because the
//! page types lines into a new shell on its own — an agent, a resume, a
//! template's startup command — once that D has come. For a shell that sends
//! one, it waits for it rather than typing at a fixed timeout into whatever
//! the user's rc file may still be asking; for one that never sends a D,
//! that wait could only end at the timeout, so the timeout stays. Windows is
//! the one case where the name is not enough: a bash there that is not an
//! absolute path, or that lives in the Windows directory, is WSL's launcher,
//! which gets the `--rcfile` arguments but cannot read a Windows path from
//! inside the distribution, so it never reports. So is a `bash.exe` under
//! `\Microsoft\WindowsApps\`: WSL from the Microsoft Store puts an
//! app-execution alias for it there, in the user's own folder. Since the page
//! holds such a line until the D comes, with no time limit, a launcher
//! counted as reporting would wait for the user every time.

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};

/// What it takes to make a shell emit our markers: extra environment
/// variables, plus extra `CommandBuilder` arguments (some shells only load a
/// custom rc/profile file when told to via a flag).
pub struct ShellIntegration {
    pub env: Vec<(String, String)>,
    pub args: Vec<String>,
    /// NexTerm's hooks went in: the generated rc files, script or prompt are
    /// in place. False for a shell we have nothing for, and for one whose
    /// files could not be written, which starts plainly (perhaps still as a
    /// login shell, so `args` alone does not say) and reports nothing.
    pub hooks: bool,
}

impl ShellIntegration {
    fn none() -> Self {
        ShellIntegration { env: Vec::new(), args: Vec::new(), hooks: false }
    }
}

/// Whether zsh and bash start as login shells: on macOS they do, as
/// Terminal.app, iTerm2 and VS Code start them.
///
/// That is where a Mac's PATH comes from. /etc/zprofile runs path_helper,
/// which adds /usr/local/bin and everything in /etc/paths.d (Homebrew's entry
/// among them), and ~/.zprofile is where Homebrew's installer puts
/// `brew shellenv` — and only a login shell reads either. An app opened from
/// the Finder or the Dock inherits launchd's bare PATH
/// (/usr/bin:/bin:/usr/sbin:/sbin), so `brew`, `node`, `opencode` and
/// `claude` were "command not found" in every terminal unless ~/.zshrc
/// happened to add them. `tauri dev`, started from a terminal, inherits a
/// full PATH, which is why development never showed it.
///
/// Linux terminals start non-login shells, the desktop session having set the
/// PATH up already, and Windows shells have no login files at all; neither
/// changes.
const LOGIN_SHELLS: bool = cfg!(target_os = "macos");

/// Build the integration payload for the shell at `shell_path`. Matches on
/// the executable's file name (case-insensitively, `.exe` suffix ignored)
/// so it works the same whether the caller passed a bare name or a full
/// path.
pub fn for_shell(shell_path: &str) -> ShellIntegration {
    for_shell_as(shell_path, LOGIN_SHELLS)
}

/// `for_shell`, told whether zsh and bash start as login shells instead of
/// asking the platform — so that both kinds can be tested on any machine.
fn for_shell_as(shell_path: &str, login: bool) -> ShellIntegration {
    match shell_stem(shell_path).as_str() {
        "zsh" => zsh_integration(login),
        "bash" => bash_integration(login),
        "pwsh" | "powershell" => pwsh_integration(),
        "cmd" => cmd_integration(),
        _ => ShellIntegration::none(),
    }
}

/// The executable's file name as `for_shell` and `reports_first_prompt`
/// match it: lower-cased, `.exe` left off.
fn shell_stem(shell_path: &str) -> String {
    let file_name = Path::new(shell_path)
        .file_name()
        .map(|n| n.to_string_lossy().to_lowercase())
        .unwrap_or_default();
    match file_name.strip_suffix(".exe") {
        Some(stem) => stem.to_string(),
        None => file_name,
    }
}

/// Whether the shell at `shell_path`, started with `for_shell`'s
/// integration, sends a D (OSC 133) as it draws its first prompt: zsh, bash,
/// PowerShell and cmd do — zsh's and bash's precmd hooks run before the first
/// prompt, PowerShell's `prompt` and cmd's `PROMPT` are that prompt — and
/// every other shell never does. Matched like `for_shell`, so the two cannot
/// disagree about a name.
///
/// On Windows a bash only counts as an absolute path outside the Windows
/// directory (`windows_bash_reports`). The caller also needs the hooks to
/// have gone in (`ShellIntegration::hooks`); this asks only about the shell.
pub fn reports_first_prompt(shell_path: &str) -> bool {
    match shell_stem(shell_path).as_str() {
        "zsh" | "pwsh" | "powershell" | "cmd" => true,
        "bash" => !cfg!(windows) || windows_bash_reports(shell_path, &windows_system_root()),
        _ => false,
    }
}

/// Windows: whether the bash at `shell_path` is one NexTerm's `--rcfile`
/// reaches — Git Bash, MSYS2, Cygwin — rather than WSL's launcher. That
/// launcher is `bash.exe` in System32, and a bare `bash` is looked up on the
/// PATH, where System32 usually comes first; it starts a Linux bash that
/// cannot open the Windows path it is given, so no D ever comes. The
/// Microsoft Store's WSL adds the same launcher as an app-execution alias
/// under `%LOCALAPPDATA%\Microsoft\WindowsApps`, outside `system_root`, so
/// any path through a `\Microsoft\WindowsApps\` folder does not count
/// either. Only an absolute path outside both counts. A plain string check,
/// so that it means the same on every machine the tests run on.
fn windows_bash_reports(shell_path: &str, system_root: &str) -> bool {
    let path = shell_path.trim().replace('/', "\\").to_lowercase();
    let path = path.strip_prefix(r"\\?\").unwrap_or(&path);
    let bytes = path.as_bytes();
    let on_a_drive = bytes.len() > 2 && bytes[0].is_ascii_alphabetic() && bytes[1] == b':' && bytes[2] == b'\\';
    if !on_a_drive && !path.starts_with(r"\\") {
        return false;
    }
    if path.contains(r"\microsoft\windowsapps\") {
        return false;
    }
    let root = system_root.trim().replace('/', "\\").to_lowercase();
    let root = root.trim_end_matches('\\');
    !(path.starts_with(root) && path[root.len()..].starts_with('\\'))
}

/// Where Windows keeps its own programs: `%SystemRoot%`, normally
/// `C:\Windows`, which holds System32 and SysWOW64.
fn windows_system_root() -> String {
    ["SystemRoot", "windir"]
        .iter()
        .find_map(|name| std::env::var(name).ok().filter(|v| !v.trim().is_empty()))
        .unwrap_or_else(|| r"C:\Windows".to_string())
}

// ---------------------------------------------------------------------
// zsh
// ---------------------------------------------------------------------

const ZSHENV: &str = r#"# NexTerm shell integration (zsh) — generated file, do not edit.
# Source the user's own .zshenv, then make sure our rc directory stays active
# even if that file re-points ZDOTDIR (a common dotfiles pattern).
if [[ -z "$NEXTERM_USER_ZDOTDIR" ]]; then
  NEXTERM_USER_ZDOTDIR="$HOME"
fi
if [[ -f "$NEXTERM_USER_ZDOTDIR/.zshenv" ]]; then
  ZDOTDIR="$NEXTERM_USER_ZDOTDIR"
  builtin source "$NEXTERM_USER_ZDOTDIR/.zshenv"
  if [[ "$ZDOTDIR" != "$NEXTERM_USER_ZDOTDIR" ]]; then
    NEXTERM_USER_ZDOTDIR="$ZDOTDIR"
    # The user's own file chose this ZDOTDIR, so it is the one they keep
    # once start-up is over, as in any other terminal.
    NEXTERM_ORIGINAL_ZDOTDIR="$ZDOTDIR"
  fi
fi
ZDOTDIR="$NEXTERM_ZDOTDIR"
export NEXTERM_USER_ZDOTDIR

# ZDOTDIR points at this folder only while zsh starts: it is how zsh finds
# these files. The folder is NexTerm's, removed when NexTerm quits, so the
# last of these files zsh reads gives ZDOTDIR back — the one NexTerm was
# started with, or the one the user's .zshenv set, or none at all — and drops
# the variables naming this folder. A tmux server, an editor or a daemon
# started from this shell then starts zsh with the user's own files, and a
# login shell's .zlogout is the user's again.
__nexterm_restore_zdotdir() {
  if [[ -n "$NEXTERM_ORIGINAL_ZDOTDIR" ]]; then
    export ZDOTDIR="$NEXTERM_ORIGINAL_ZDOTDIR"
  else
    unset ZDOTDIR
  fi
  unset NEXTERM_ORIGINAL_ZDOTDIR NEXTERM_ZDOTDIR NEXTERM_USER_ZDOTDIR
  unfunction __nexterm_restore_zdotdir
}
# This is the last file for a shell that is neither interactive nor a login
# shell, and for any shell once the user's .zshenv has unset RCS.
if [[ ! -o rcs ]] || [[ ! -o interactive && ! -o login ]]; then
  __nexterm_restore_zdotdir
fi
"#;

const ZPROFILE: &str = r#"# NexTerm shell integration (zsh) — generated file, do not edit.
if [[ -f "$NEXTERM_USER_ZDOTDIR/.zprofile" ]]; then
  ZDOTDIR="$NEXTERM_USER_ZDOTDIR"
  builtin source "$NEXTERM_USER_ZDOTDIR/.zprofile"
  ZDOTDIR="$NEXTERM_ZDOTDIR"
fi
# The last file only if the user's .zprofile unset RCS (see .zshenv).
if [[ ! -o rcs ]]; then
  __nexterm_restore_zdotdir
fi
"#;

const ZSHRC: &str = r#"# NexTerm shell integration (zsh) — generated file, do not edit.
if [[ -f "$NEXTERM_USER_ZDOTDIR/.zshrc" ]]; then
  ZDOTDIR="$NEXTERM_USER_ZDOTDIR"
  builtin source "$NEXTERM_USER_ZDOTDIR/.zshrc"
  ZDOTDIR="$NEXTERM_ZDOTDIR"
fi

# Keep history where the user expects it: /etc/zshrc defaults HISTFILE to
# $ZDOTDIR/.zsh_history, which would now be our generated directory.
if [[ -z "$HISTFILE" || "$HISTFILE" == "$NEXTERM_ZDOTDIR"/* ]]; then
  HISTFILE="$NEXTERM_USER_ZDOTDIR/.zsh_history"
fi
# The inverse-video "%" zsh prints after output without a trailing newline
# would end up inside command blocks; the block UI shows status itself.
PROMPT_EOL_MARK=''

# OSC 133: A = prompt start, C = command output starts, D;<code> = command done
# OSC 7: report the live working directory on every prompt (raw path, see
# the module doc comment in shell_integration.rs for why this is not
# percent-encoded here).
__nexterm_preexec() {
  builtin printf '\e]133;C\a'
}
__nexterm_precmd() {
  local __nexterm_status=$?
  builtin printf '\e]133;D;%d\a' "$__nexterm_status"
  builtin printf '\e]7;file://%s%s\a' "$HOST" "$PWD"
  builtin printf '\e]133;A\a'
}
autoload -Uz add-zsh-hook
add-zsh-hook preexec __nexterm_preexec
add-zsh-hook precmd __nexterm_precmd

# The last file for a shell that is not a login shell (a login shell reads
# .zlogin next), or once the user's .zshrc has unset RCS (see .zshenv). The
# hooks above stay: they are this shell's own and name nothing in the folder.
if [[ ! -o login || ! -o rcs ]]; then
  __nexterm_restore_zdotdir
fi
"#;

const ZLOGIN: &str = r#"# NexTerm shell integration (zsh) — generated file, do not edit.
if [[ -f "$NEXTERM_USER_ZDOTDIR/.zlogin" ]]; then
  ZDOTDIR="$NEXTERM_USER_ZDOTDIR"
  builtin source "$NEXTERM_USER_ZDOTDIR/.zlogin"
  ZDOTDIR="$NEXTERM_ZDOTDIR"
fi
# Always the last file a login shell reads (see .zshenv).
__nexterm_restore_zdotdir
"#;


/// Where this process keeps the rc files it generates for the shell.
///
/// Two things made a single fixed `$TMPDIR/nexterm-shell-integration` wrong:
///
///   * On Linux `temp_dir()` is `/tmp`, which is world-writable. Another local
///     user could pre-create the directory (or a symlink in its place) and
///     every terminal NexTerm opened would source their code as the victim.
///     macOS and Windows hand each user a private temp directory, so only
///     Linux was exposed — but the fix costs nothing anywhere.
///   * One path shared by every process meant the test suite raced itself:
///     two tests generating the same rc file at once, under cargo's parallel
///     harness, read a file another was halfway through writing.
///
/// Both go away with a directory that belongs to this user AND this process —
/// on unix, one this process made itself (see `process_dir`).
fn integration_dir(shell: &str) -> Result<PathBuf, String> {
    // Unique per call: the counter keeps two threads of one process (cargo's
    // test harness) from writing the same file at once.
    static SEQ: AtomicU64 = AtomicU64::new(0);
    let name = format!("{shell}-{}", SEQ.fetch_add(1, Ordering::Relaxed));

    #[cfg(unix)]
    let dir = {
        let dir = process_dir()?.join(name);
        create_private_dir(&dir)
            .map_err(|e| format!("cannot create the shell-integration directory {}: {e}", dir.display()))?;
        dir
    };
    #[cfg(not(unix))]
    let dir = {
        let dir = process_dir_path().join(name);
        fs::create_dir_all(&dir)
            .map_err(|e| format!("cannot create the shell-integration directory {}: {e}", dir.display()))?;
        dir
    };
    Ok(dir)
}

/// This process's own directory on Windows, `%TEMP%\nexterm-<pid>`: the user's
/// temp directory there is their own, so the name needs no random part.
#[cfg(not(unix))]
fn process_dir_path() -> PathBuf {
    std::env::temp_dir().join(format!("nexterm-{}", std::process::id()))
}

/// This process's own directory in the temp directory, made the first time
/// it is needed.
///
/// It used to be `nexterm-<uid>-<pid>`, made with `create_dir_all`, and on
/// Linux that was not enough. The uid is public and pids are handed out in
/// order, so another user of a shared /tmp could make that directory first —
/// or a symlink to one of theirs — and `create_dir_all` took whatever was
/// there; the chmod after it failed quietly on a directory that was not
/// ours. Their files were then sourced as this user. So the name now ends in
/// a random part nobody can make first, the directory is made by a mkdir that
/// refuses to take over anything already there, and what was made is checked
/// before anything goes in it.
///
/// Checked again on every use, too: a temp cleaner may remove it during a
/// long session, and then another is made.
///
/// Nothing used to remove it, so every start of the app (and every
/// `cargo test` run) left one behind: a Mac that had run NexTerm for a while
/// had hundreds in $TMPDIR, each full of rc files nobody would read again.
/// Now the app removes its own as it exits (`remove_process_dir`, from
/// main.rs's `RunEvent::Exit`), and since a crash, a kill or a power cut
/// still leaves one, the first time a process asks for its own it also
/// sweeps away those of dead processes, on a thread of its own
/// (`sweep_stale`, started by `ProcessDir::get`).
#[cfg(unix)]
fn process_dir() -> Result<PathBuf, String> {
    PROCESS_DIR.get(&std::env::temp_dir())
}

/// The directory `process_dir` hands out.
///
/// It sweeps the temp directory when its first folder is asked for, except
/// in this crate's own unit tests: they make their rc files through it too,
/// and a test run must not delete what other runs and apps left in the
/// developer's real temp directory. The sweep's tests use private
/// directories of their own, with a `ProcessDir` of their own that does
/// sweep.
#[cfg(unix)]
static PROCESS_DIR: ProcessDir = ProcessDir::new(!cfg!(test));

/// A process's own rc-file directory: made when first asked for, made again
/// if it has gone, and removed on request.
#[cfg(unix)]
struct ProcessDir {
    dir: std::sync::Mutex<Option<PathBuf>>,
    /// Whether the next `get` starts a sweep of the parent. Only the first
    /// does: a process's dead predecessors are gone after that.
    sweep: std::sync::atomic::AtomicBool,
    /// The thread that sweep runs on, so that a test can wait for it. The
    /// app never does.
    sweeper: std::sync::Mutex<Option<std::thread::JoinHandle<()>>>,
}

#[cfg(unix)]
impl ProcessDir {
    const fn new(sweep: bool) -> ProcessDir {
        ProcessDir {
            dir: std::sync::Mutex::new(None),
            sweep: std::sync::atomic::AtomicBool::new(sweep),
            sweeper: std::sync::Mutex::new(None),
        }
    }

    fn get(&self, parent: &Path) -> Result<PathBuf, String> {
        // The first call starts the sweep on a thread of its own, before it
        // takes the lock. It is called from `pty_spawn`, an async command on
        // a tokio worker, and the first sweep after an upgrade removes every
        // folder earlier versions left (hundreds on a Mac that ran them a
        // while): run here, it held up the first terminal, every other
        // terminal waiting on the lock, and the worker. Nothing waits for it
        // now. It can run beside the mkdir below because it never takes a
        // folder named for this process's own pid.
        if self.sweep.swap(false, Ordering::Relaxed) {
            self.start_sweep(parent);
        }
        let mut dir = self.dir.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
        if let Some(existing) = dir.as_ref() {
            if check_private_dir(existing).is_ok() {
                return Ok(existing.clone());
            }
        }
        let made = make_process_dir(parent)?;
        *dir = Some(made.clone());
        Ok(made)
    }

    /// `sweep_stale(parent)` on a new thread. If no thread can be started,
    /// nothing is swept: the next start's sweep takes what is left, and a
    /// shell starts either way.
    fn start_sweep(&self, parent: &Path) {
        let parent = parent.to_path_buf();
        let started = std::thread::Builder::new()
            .name("nexterm-rc-sweep".to_string())
            .spawn(move || sweep_stale(&parent));
        if let Ok(handle) = started {
            *self.sweeper.lock().unwrap_or_else(|poisoned| poisoned.into_inner()) = Some(handle);
        }
    }

    /// Remove the directory, if one was made and it is still ours, and
    /// forget it, so that a shell started after this gets a new one.
    fn remove(&self) {
        let mut dir = self.dir.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
        if let Some(made) = dir.take() {
            // Nothing to tell anyone at exit; whatever stays, the next
            // start's sweep takes.
            let _ = remove_dir_of(&made);
        }
    }
}

/// Remove this process's rc-file directory with everything in it. Called as
/// the app exits (main.rs's `RunEvent::Exit`), when the shells it started are
/// ending too: they read their rc files when they started.
pub(crate) fn remove_process_dir() {
    #[cfg(unix)]
    PROCESS_DIR.remove();
    #[cfg(not(unix))]
    {
        let _ = remove_dir_of(&process_dir_path());
    }
}

/// Remove `dir`, a directory a process made for its rc files, with
/// everything in it, if it is still one of ours: a real directory, never a
/// symlink to one, and on unix this user's own and private
/// (`check_private_dir`). `remove_dir_all` follows no symlink inside it.
fn remove_dir_of(dir: &Path) -> std::io::Result<()> {
    #[cfg(unix)]
    check_private_dir(dir)?;
    #[cfg(not(unix))]
    if !fs::symlink_metadata(dir)?.file_type().is_dir() {
        return Err(std::io::Error::other(format!("{}: not a directory", dir.display())));
    }
    fs::remove_dir_all(dir)
}

/// Remove from `parent` the directories that dead NexTerm processes of this
/// user left there: a crash, a kill or a power cut ends a process before it
/// can remove its own, and before NexTerm removed them at exit, every process
/// left one.
///
/// A directory goes only when every one of these holds:
///
///   * its name is exactly what `make_process_dir` gives one,
///     `nexterm-<this uid>-<pid>-<12 lowercase hex digits>`;
///   * that pid is not this process's, and no process has it now:
///     `kill(pid, 0)` fails with ESRCH. EPERM means a process of another
///     user's has it, and any other answer is not a clear "no one", so the
///     directory stays;
///   * it is a real directory, not a symlink (`symlink_metadata`), owned by
///     this uid, with mode 0700 exactly, as `create_private_dir` leaves it.
///
/// Only `parent`'s own entries are looked at, nothing is followed, and
/// anything that fails is left as it is: a shell starts either way.
///
/// `kill(pid, 0)` only knows the processes of its own pid namespace on its
/// own machine. On Linux, a NexTerm of the same user in a container or
/// sandbox with a pid namespace of its own (toolbox without `--pid host`,
/// for one) that shares this `/tmp`, or a `$TMPDIR` on a network file system
/// that several machines share, has a pid no process here has: ESRCH, and
/// its live folder is swept. That NexTerm notices the folder is gone the
/// next time it starts a shell (`ProcessDir::get` checks it on every use)
/// and makes a new one, so only a shell starting at that very moment can
/// miss its rc files; its shells already running read theirs at start-up,
/// and since ZDOTDIR is given back then (ZSHENV), nothing they start points
/// into the folder. Such setups are best given a `$TMPDIR` of their own; the
/// README says so too.
#[cfg(unix)]
fn sweep_stale(parent: &Path) {
    // SAFETY: as in `make_process_dir`.
    sweep_stale_as(parent, unsafe { libc::getuid() }, std::process::id());
}

/// `sweep_stale` as the process `own_pid` of the user `uid`.
#[cfg(unix)]
fn sweep_stale_as(parent: &Path, uid: libc::uid_t, own_pid: u32) {
    let Ok(entries) = fs::read_dir(parent) else {
        return;
    };
    for entry in entries.flatten() {
        let name = entry.file_name();
        let Some(pid) = name.to_str().and_then(|name| process_dir_pid(name, uid)) else {
            continue;
        };
        if pid == own_pid || pid_is_alive(pid) {
            continue;
        }
        let dir = parent.join(&name);
        if is_swept_kind_of_dir(&dir, uid) {
            let _ = fs::remove_dir_all(&dir);
        }
    }
}

/// The pid in `name` when `name` is exactly a process directory's of the
/// user `uid`: `nexterm-<uid>-<pid>-<12 lowercase hex digits>`, the pid
/// written as `{}` writes it (no sign, no leading zero) and one `kill` can
/// take. 0 and negative numbers would name process groups there.
#[cfg(unix)]
fn process_dir_pid(name: &str, uid: libc::uid_t) -> Option<u32> {
    let rest = name.strip_prefix(&format!("nexterm-{uid}-"))?;
    let (pid, random) = rest.split_once('-')?;
    let plain_number = !pid.is_empty() && !pid.starts_with('0') && pid.bytes().all(|b| b.is_ascii_digit());
    let random_part = random.len() == 12 && random.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'));
    if !plain_number || !random_part {
        return None;
    }
    let pid: u32 = pid.parse().ok()?;
    libc::pid_t::try_from(pid).ok().filter(|pid| *pid > 0)?;
    Some(pid)
}

/// Whether a process has `pid` now. Only ESRCH says no one does.
#[cfg(unix)]
fn pid_is_alive(pid: u32) -> bool {
    let Some(pid) = libc::pid_t::try_from(pid).ok().filter(|pid| *pid > 0) else {
        return true;
    };
    // SAFETY: signal 0 sends nothing; it only asks whether `pid` exists.
    if unsafe { libc::kill(pid, 0) } == 0 {
        return true;
    }
    std::io::Error::last_os_error().raw_os_error() != Some(libc::ESRCH)
}

/// Whether `dir` itself, not what a symlink there points at, is a directory
/// owned by `uid` with mode 0700 exactly.
#[cfg(unix)]
fn is_swept_kind_of_dir(dir: &Path, uid: libc::uid_t) -> bool {
    use std::os::unix::fs::MetadataExt;
    let Ok(meta) = fs::symlink_metadata(dir) else {
        return false;
    };
    meta.file_type().is_dir() && meta.uid() == uid && meta.mode() & 0o7777 == 0o700
}

/// A new directory of this process's own in `parent`, named
/// `nexterm-<uid>-<pid>-<random>`.
#[cfg(unix)]
fn make_process_dir(parent: &Path) -> Result<PathBuf, String> {
    // SAFETY: `getuid` only reads this process's own uid and cannot fail.
    let uid = unsafe { libc::getuid() };
    let pid = std::process::id();
    // A random name that is taken is someone else's; another one is tried
    // rather than spawning shells without their integration.
    let mut taken = Vec::new();
    for _ in 0..8 {
        let random = uuid::Uuid::new_v4().simple().to_string();
        let dir = parent.join(format!("nexterm-{uid}-{pid}-{}", &random[..12]));
        match create_private_dir(&dir) {
            Ok(()) => return Ok(dir),
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => taken.push(dir),
            Err(e) => return Err(format!("cannot create {}: {e}", dir.display())),
        }
    }
    Err(format!("every directory name tried in {} was taken: {taken:?}", parent.display()))
}

/// Make `dir`, which must not exist yet, as a directory only this user can
/// enter — and check that this is what is there now.
#[cfg(unix)]
fn create_private_dir(dir: &Path) -> std::io::Result<()> {
    use std::os::unix::fs::{DirBuilderExt, PermissionsExt};
    // Fails, rather than taking it over, on anything already at `dir`: a
    // directory, or a symlink to one.
    fs::DirBuilder::new().mode(0o700).create(dir)?;
    // The umask can take our own bits away from 0700, though never add any.
    fs::set_permissions(dir, fs::Permissions::from_mode(0o700))?;
    check_private_dir(dir)
}

/// Whether `dir` is a real directory, not a symlink to one, that belongs to
/// this user and lets nobody else in.
#[cfg(unix)]
fn check_private_dir(dir: &Path) -> std::io::Result<()> {
    use std::os::unix::fs::MetadataExt;
    let meta = fs::symlink_metadata(dir)?;
    // SAFETY: as in `make_process_dir`.
    let uid = unsafe { libc::getuid() };
    let refuse = |why: String| Err(std::io::Error::other(format!("{}: {why}", dir.display())));
    if !meta.file_type().is_dir() {
        return refuse("not a directory".to_string());
    }
    if meta.uid() != uid {
        return refuse(format!("owned by uid {}, not {uid}", meta.uid()));
    }
    if meta.mode() & 0o077 != 0 {
        return refuse(format!("mode {:o} lets other users in", meta.mode() & 0o777));
    }
    Ok(())
}

fn zsh_integration(login: bool) -> ShellIntegration {
    // A login zsh also reads .zprofile and .zlogin from ZDOTDIR, and the
    // generated ones hand each to the user's own, like the other two. zsh
    // reads the four in order — .zshenv, .zprofile, .zshrc, .zlogin — so the
    // user's run once each, in the order they always did.
    let args = if login { vec!["-l".to_string()] } else { Vec::new() };
    match prepare_zsh_dir() {
        Ok(dir) => ShellIntegration {
            env: zsh_env(&dir, std::env::var("ZDOTDIR").ok(), std::env::var("HOME").ok()),
            args,
            hooks: true,
        },
        // If we cannot write the rc files, spawn the shell plainly rather than
        // fail — still a login shell where it should be one.
        Err(_) => ShellIntegration { env: Vec::new(), args, hooks: false },
    }
}

/// The environment a zsh gets to read the generated files in `dir`, given the
/// ZDOTDIR and HOME NexTerm itself was started with (`received`, `home`).
///
/// `ZDOTDIR` sends zsh to `dir`, and `NEXTERM_ZDOTDIR` remembers it while the
/// user's files are read with ZDOTDIR theirs. `NEXTERM_USER_ZDOTDIR` is where
/// those files are: the received ZDOTDIR, or HOME, as zsh itself would look.
/// `NEXTERM_ORIGINAL_ZDOTDIR` is what ZDOTDIR goes back to at the end of
/// start-up (see ZSHENV): the received one, or empty when there was none —
/// an empty ZDOTDIR counts as none, as above — and then ZDOTDIR is unset.
fn zsh_env(dir: &Path, received: Option<String>, home: Option<String>) -> Vec<(String, String)> {
    let dir = dir.to_string_lossy().to_string();
    let received = received.filter(|v| !v.is_empty());
    let user_zdotdir = received.clone().or(home).unwrap_or_default();
    vec![
        ("ZDOTDIR".to_string(), dir.clone()),
        ("NEXTERM_ZDOTDIR".to_string(), dir),
        ("NEXTERM_USER_ZDOTDIR".to_string(), user_zdotdir),
        ("NEXTERM_ORIGINAL_ZDOTDIR".to_string(), received.unwrap_or_default()),
    ]
}

/// Write (or refresh) the generated zsh rc directory and return its path.
pub fn prepare_zsh_dir() -> Result<PathBuf, String> {
    let dir = integration_dir("zsh")?;
    write_zsh_files(&dir)?;
    Ok(dir)
}

/// The four generated zsh files, written into `dir`.
fn write_zsh_files(dir: &Path) -> Result<(), String> {
    for (name, body) in [
        (".zshenv", ZSHENV),
        (".zprofile", ZPROFILE),
        (".zshrc", ZSHRC),
        (".zlogin", ZLOGIN),
    ] {
        let path = dir.join(name);
        // Only rewrite when the content changed, so the shell does not see a
        // fresh mtime on every spawn.
        if fs::read_to_string(&path).map(|cur| cur == body).unwrap_or(false) {
            continue;
        }
        fs::write(&path, body).map_err(|e| format!("cannot write {}: {e}", path.display()))?;
    }
    Ok(())
}

// ---------------------------------------------------------------------
// bash (Linux / Git Bash / macOS)
// ---------------------------------------------------------------------

/// The start of the generated rcfile for an interactive non-login bash: what
/// bash itself would have read in its place.
const BASH_STARTUP: &str = r#"# NexTerm shell integration (bash) — generated file, do not edit.
if [[ -f "$HOME/.bashrc" ]]; then
  source "$HOME/.bashrc"
fi
"#;

/// The start of the generated rcfile for a login bash (see `LOGIN_SHELLS`).
/// bash reads no --rcfile as a login shell, so it is started as an
/// interactive one and this reads what a login shell would have — /etc/profile,
/// then the first of the three profile files there is — and not ~/.bashrc,
/// which a login shell leaves to ~/.bash_profile. VS Code does the same.
const BASH_LOGIN_STARTUP: &str = r#"# NexTerm shell integration (bash) — generated file, do not edit.
# A login shell's startup files, read here because bash reads no --rcfile in
# a login shell: /etc/profile (on macOS, path_helper builds PATH there), then
# the first of the user's three that is there.
if [[ -r /etc/profile ]]; then
  source /etc/profile
fi
if [[ -r "$HOME/.bash_profile" ]]; then
  source "$HOME/.bash_profile"
elif [[ -r "$HOME/.bash_login" ]]; then
  source "$HOME/.bash_login"
elif [[ -r "$HOME/.profile" ]]; then
  source "$HOME/.profile"
fi
"#;

/// The rest of the generated rcfile, the same for both.
const BASH_HOOKS: &str = r#"
# OSC 133: A = prompt start, C = command output starts, D;<code> = command done
#
# bash has no preexec/precmd hooks, so we build them out of two primitives:
#   - PROMPT_COMMAND runs right before every prompt is drawn (our precmd).
#   - `trap ... DEBUG` runs before every top-level simple command (our
#     preexec). It also fires for each command PROMPT_COMMAND runs, and
#     once per simple command in a compound line (`a; b; c`), so a guard
#     flag (set in precmd, cleared by the first command after it) makes
#     sure the C marker prints exactly once per typed command rather than
#     once per simple command inside it.
#
# Neither primitive is ours alone. ~/.bashrc has just run, and it is where
# direnv, zoxide and starship put their hooks in PROMPT_COMMAND, where
# `history -a` keeps a shared history, and where a DEBUG trap times
# commands. Assigning ours over them switched all of that off without a
# word, so ours are added to what is there:
#   - PROMPT_COMMAND keeps the user's commands, between two of ours. The
#     first takes the exit status before anything can change it and returns
#     it again, so their commands see it as they always did; the last
#     prints the markers. They stay in PROMPT_COMMAND itself rather than
#     being run from a copy, so an installer that looks for its hook there
#     still finds it when ~/.bashrc is read again. starship's, not finding
#     it, would keep ours and run it from its own hook — and a copy run by
#     ours holds starship's hook, so each would run the other forever. In
#     an array (bash 5.1+) the first of ours goes in front of the user's
#     commands in the first element, the one `$PROMPT_COMMAND` reads, and
#     the last is an element of its own at the end.
#   - The DEBUG trap that was there runs from ours, with the exit status and
#     $_ of the command it fired for, and returns what it returns (under
#     extdebug, non-zero skips the command). It does not run for our two
#     PROMPT_COMMAND commands, which it would never have seen.
#   - bash-preexec (atuin, bash-it) owns both primitives already and calls
#     hook functions from two arrays, so ours join the arrays instead.

__nexterm_preexec() {
  if [[ "${__nexterm_pending_preexec-}" != 1 ]]; then
    return 0
  fi
  __nexterm_pending_preexec=0
  builtin printf '\e]133;C\a'
}

# OSC 7: report the live working directory on every prompt (raw path, see
# the module doc comment above for why this is not percent-encoded here).
# bash's hostname variable is $HOSTNAME (zsh/csh use $HOST instead).
# Under bash-preexec, $? is the command's exit status here. Otherwise the
# user's PROMPT_COMMAND has run in between, and __nexterm_prompt_begin kept
# the status from before it.
__nexterm_precmd() {
  local __nexterm_code=$?
  if [[ -n "${__nexterm_exit_status-}" ]]; then
    __nexterm_code=$__nexterm_exit_status
    __nexterm_exit_status=
  fi
  builtin printf '\e]133;D;%d\a' "$__nexterm_code"
  __nexterm_report_cwd
  builtin printf '\e]133;A\a'
  __nexterm_pending_preexec=1
}

# Git Bash and MSYS2 spell the directory their own way: /c/Users for
# C:\Users, but /tmp for %TEMP% and / for Git's own folder, through a mount
# table only the shell knows. The app read /c/... and nothing else, so a split
# or a git branch in a folder under %TEMP% found no folder at all (V35, V41).
# There the directory goes out as Windows spells it — `pwd -W`, a builtin of
# MSYS bash — worked out again only when it changes, since $(…) forks and a
# fork costs on MSYS. Git for Windows 2.56 (MSYS2's bash 5.3) calls itself
# `cygwin`, not `msys`, so it is `pwd -W` that decides: Cygwin's own bash, and
# every other, refuses the option and reports $PWD as it always has.
if [[ "${OSTYPE-}" == msys* || "${OSTYPE-}" == cygwin* ]] && builtin pwd -W >/dev/null 2>&1; then
  __nexterm_cwd_of=
  __nexterm_cwd_win=
  __nexterm_report_cwd() {
    if [[ "$PWD" != "$__nexterm_cwd_of" ]]; then
      __nexterm_cwd_win=$(builtin pwd -W)
      __nexterm_cwd_of=$PWD
    fi
    builtin printf '\e]7;file://%s/%s\a' "$HOSTNAME" "$__nexterm_cwd_win"
  }
else
  __nexterm_report_cwd() {
    builtin printf '\e]7;file://%s%s\a' "$HOSTNAME" "$PWD"
  }
fi

# First in PROMPT_COMMAND, as `__nexterm_prompt_begin "$_" && __nexterm_return
# 0 "$_"`. Every call leaves $_ holding its last argument, so $_ is still what
# the user's command left, and the status this returns is the one the user's
# commands see. Under `set -e` that status can be a failure the shell let
# pass — `[ -f x ] && …`, a line given up with Ctrl+C — and returned by a
# command on its own it ended the shell. The first command of an && list is
# one `set -e` lets fail, as in plain bash.
__nexterm_prompt_begin() {
  __nexterm_exit_status=$?
  __nexterm_pending_preexec=0
  return "$__nexterm_exit_status"
}

# Sets $? to $1, and — given a second argument — $_ to that.
__nexterm_return() {
  return "$1"
}

# The DEBUG trap. $? is still the command's own on entry; $_ is passed in,
# because it was still the command's own where the trap called this.
__nexterm_debug() {
  local __nexterm_code=$? __nexterm_last=${1-} __nexterm_verdict=0
  case "$BASH_COMMAND" in
    __nexterm_*) return 0 ;;
  esac
  # extdebug traces into functions, ours included; nothing in them is the
  # user's, or the start of a command.
  case "${FUNCNAME[1]-}" in
    __nexterm_*) return 0 ;;
  esac
  if [[ -n "${__nexterm_user_debug_trap-}" ]]; then
    # Between our two PROMPT_COMMAND commands, the user's trap is shown the
    # command it fired for as PROMPT_COMMAND, as when the variable held only
    # theirs: `[ "$BASH_COMMAND" = "$PROMPT_COMMAND" ]` is how a hand-written
    # preexec tells the prompt's own command from the user's.
    if [[ -n "${__nexterm_exit_status-}" ]]; then
      local PROMPT_COMMAND=$BASH_COMMAND
    fi
    # In an && list for `set -e`, as in __nexterm_prompt_begin's caller.
    __nexterm_return "$__nexterm_code" "$__nexterm_last" && __nexterm_return 0 "$__nexterm_last"
    builtin eval -- "$__nexterm_user_debug_trap"
    __nexterm_verdict=$?
  fi
  __nexterm_preexec
  return "$__nexterm_verdict"
}

# The DEBUG trap set before ours. `trap -p` prints it quoted for reuse, and
# reading that back as words gives the action exactly. If it is ours (this
# file read twice), the one ours already runs is the answer: ours running
# ours would never end.
__nexterm_debug_trap_before() {
  local -a __nexterm_words
  builtin eval "__nexterm_words=( $(builtin trap -p DEBUG) )"
  if [[ "${__nexterm_words[2]-}" == '__nexterm_debug "$_"' ]]; then
    builtin printf '%s' "${__nexterm_user_debug_trap-}"
  else
    builtin printf '%s' "${__nexterm_words[2]-}"
  fi
}

# The user's PROMPT_COMMAND between ours. An array stays one on bash 5.1+,
# which runs every element; anywhere else it is the string bash runs (an
# older bash only ever ran an array's first element). Both ways ours comes
# first in what `$PROMPT_COMMAND` reads — the string, or an array's first
# element — followed by `;` and the user's commands that were there:
# starship looks for its hook in `$PROMPT_COMMAND`, and direnv for
# `;_direnv_hook;` in all of it, and a hook either does not find there is
# installed again whenever ~/.bashrc is read again, to run twice. In a
# string the last of ours follows a newline, which ends any trailing
# comment; in an array it is the last element. An array's other elements
# stay as they are, systemd's prompt hook among them: its
# 80-systemd-osc-context.sh leaves the first element empty for a ~/.bashrc
# to assign, and adds its hook after it.
__nexterm_wrap_prompt_command() {
  if [[ "${PROMPT_COMMAND[*]-}" == *__nexterm_precmd* ]]; then
    return 0
  fi
  local __nexterm_begin='__nexterm_prompt_begin "$_" && __nexterm_return 0 "$_"'
  # `PROMPT_COMMAND="$PROMPT_COMMAND;history -a"`, run while it was empty,
  # leaves a `;` first. After ours that is `;;`, a syntax error, and bash
  # skips the rest of a string that has one — the markers with it. (bash
  # on its own complains before every prompt; here the command runs.) An
  # array's first element is run the same way, so it loses the `;` too.
  # Any other syntax error on the user's first line takes the first of ours
  # with it, in an array's first element as in a string, where the last goes
  # too: bash runs nothing of a line that does not parse, nor what follows.
  local __nexterm_user=${PROMPT_COMMAND-}
  __nexterm_user=${__nexterm_user#"${__nexterm_user%%[![:space:];]*}"}
  if [[ "$(builtin declare -p PROMPT_COMMAND 2>/dev/null)" == "declare -a"* ]] &&
    (( BASH_VERSINFO[0] > 5 || (BASH_VERSINFO[0] == 5 && BASH_VERSINFO[1] >= 1) )); then
    PROMPT_COMMAND[0]="$__nexterm_begin;$__nexterm_user"
    PROMPT_COMMAND+=(__nexterm_precmd)
  else
    PROMPT_COMMAND="$__nexterm_begin;$__nexterm_user"$'\n'"__nexterm_precmd"
  fi
}

if [[ -n "${bash_preexec_imported-}${__bp_imported-}" ]]; then
  if [[ " ${precmd_functions[*]-} " != *" __nexterm_precmd "* ]]; then
    precmd_functions+=(__nexterm_precmd)
  fi
  if [[ " ${preexec_functions[*]-} " != *" __nexterm_preexec "* ]]; then
    preexec_functions+=(__nexterm_preexec)
  fi
else
  # Read and set out here: bash 3.2 puts back, as a function returns, the
  # DEBUG trap it was called with, undoing one the function set.
  __nexterm_user_debug_trap=$(__nexterm_debug_trap_before)
  builtin trap '__nexterm_debug "$_"' DEBUG
  __nexterm_wrap_prompt_command
fi
"#;

fn bash_integration(login: bool) -> ShellIntegration {
    match prepare_bash_rcfile(login) {
        Ok(path) => ShellIntegration {
            env: Vec::new(),
            args: vec![
                "--rcfile".to_string(),
                path.to_string_lossy().to_string(),
                "-i".to_string(),
            ],
            hooks: true,
        },
        // Without the rcfile, a plain login shell still reads the profile.
        Err(_) if login => ShellIntegration { env: Vec::new(), args: vec!["-l".to_string()], hooks: false },
        Err(_) => ShellIntegration::none(),
    }
}

/// The generated bash rcfile: the user's startup files as this kind of shell
/// reads them, then the hooks.
fn bash_rcfile(login: bool) -> String {
    [if login { BASH_LOGIN_STARTUP } else { BASH_STARTUP }, BASH_HOOKS].concat()
}

/// Write (or refresh) the generated bash rc file and return its path.
pub fn prepare_bash_rcfile(login: bool) -> Result<PathBuf, String> {
    let dir = integration_dir("bash")?;
    let path = dir.join("bashrc");
    let body = bash_rcfile(login);
    if fs::read_to_string(&path).map(|cur| cur == body).unwrap_or(false) {
        return Ok(path);
    }
    fs::write(&path, body).map_err(|e| format!("cannot write {}: {e}", path.display()))?;
    Ok(path)
}

// ---------------------------------------------------------------------
// PowerShell (pwsh / Windows PowerShell)
// ---------------------------------------------------------------------

const PWSH_INTEGRATION: &str = r#"# NexTerm shell integration (PowerShell) — generated file, do not edit.
# OSC 133: A = prompt start, C = command output starts, D;<code> = command done
# OSC 7: report the live working directory on every prompt (raw path — see
# the module doc comment in shell_integration.rs for why this is not
# percent-encoded here). No host is reported (an empty host is valid OSC 7);
# a Windows drive-letter path is given a leading '/' (e.g. "/C:/Users/dev")
# so it parses the same way a POSIX path does on the Rust side.
#
# PowerShell has no preexec/precmd hooks either, so — following VS Code's
# shell integration pattern — we wrap two functions instead:
#   - `prompt` runs every time PowerShell is about to draw a prompt. Its
#     *return value* becomes the prompt text, so we splice the D/A/OSC7
#     markers onto the front of whatever the original prompt would have
#     printed.
#   - PSReadLine's `PSConsoleHostReadLine` runs once per line the user
#     submits (after Enter, before it executes) — the closest thing to a
#     preexec hook — so we wrap it to print C as a side effect via
#     Write-Host. It must be a side effect and not part of the return
#     value: the return value IS the command line PowerShell is about to
#     run, so smuggling escape codes into it would corrupt the command.

if (-not (Test-Path Variable:Global:__NextermOriginalPrompt)) {
    $Global:__NextermOriginalPrompt = $function:prompt
}

function Global:prompt {
    # $? is set by EVERY statement, an assignment included, so it has to be
    # read inside the first one. Capturing it on a later line only ever
    # reported that the preceding assignment succeeded, which made every
    # command look like it exited 0.
    $__nextermCode = if ($?) { 0 } elseif ($LASTEXITCODE) { $LASTEXITCODE } else { 1 }
    $__nextermPath = $PWD.Path -replace '\\', '/'
    if ($__nextermPath -notmatch '^/') { $__nextermPath = "/$__nextermPath" }
    $__nextermMarker = "$([char]27)]133;D;$__nextermCode$([char]7)$([char]27)]7;file://$__nextermPath$([char]7)$([char]27)]133;A$([char]7)"
    "$__nextermMarker$(& $Global:__NextermOriginalPrompt)"
}

if (Get-Module -Name PSReadLine) {
    if (-not (Test-Path Variable:Global:__NextermOriginalReadLine)) {
        $Global:__NextermOriginalReadLine = $function:PSConsoleHostReadLine
    }
    function Global:PSConsoleHostReadLine {
        $__nextermLine = & $Global:__NextermOriginalReadLine
        Write-Host -NoNewline "$([char]27)]133;C$([char]7)"
        $__nextermLine
    }
}
"#;

// ---------------------------------------------------------------------
// cmd.exe
// ---------------------------------------------------------------------

/// cmd.exe: that the last command has ended, and the live working directory.
///
/// The only hook cmd offers is `PROMPT`, re-expanded before every prompt.
/// `$E` is an escape and `$P` is the current directory, which is exactly
/// enough for OSC 7. And since a prompt is drawn when the command before it
/// has ended, an OSC 133 "D" in the same `PROMPT` reports that end — the same
/// "D" the other shells send from their prompt hooks, minus the exit code:
/// `PROMPT` is read as written and never expands `%ERRORLEVEL%`, so there is
/// no code to give, and a constant one would be a lie about every command.
/// The frontend reads a D with no code as "finished", never as a success.
/// Nothing in cmd runs when a command STARTS, so there is no "C".
///
/// Details that are not obvious:
///
/// - The terminator is ST (`$E\`), not BEL. `PROMPT` has no escape for a
///   BEL byte at all, and `osc.rs` accepts both.
/// - A `file://` URI path is absolute, so the drive letter gets a `/` in
///   front of it (`file:///C:\Users\dev`). `osc.rs::as_native_path` takes it
///   back off. `$P` already uses backslashes and needs no other translation.
/// - The markers go in FRONT of the visible prompt. ConPTY forwards a
///   sequence that paints nothing only with the next frame that paints
///   something; in front, that is the prompt's own text, so the end arrives
///   when the prompt does rather than whenever the user next types.
/// - A batch file run with echo on draws this prompt before each line it
///   echoes, and each of those reports an end. Most scripts begin with
///   `@echo off` — npm's shims for `claude` and `opencode` do.
///
/// The user's own `PROMPT` is kept and drawn after the markers, so their
/// prompt still looks like theirs. `$P$G` — `C:\dir>` — is cmd's default and
/// the fallback when they have not set one.
fn cmd_integration() -> ShellIntegration {
    cmd_integration_with_prompt(&std::env::var("PROMPT").unwrap_or_default())
}

/// The env-free half, so a test can pin the prompt without writing to the
/// process environment — which every other test in this file would then see.
fn cmd_integration_with_prompt(user: &str) -> ShellIntegration {
    let visible = if user.trim().is_empty() { "$P$G" } else { user };
    ShellIntegration {
        env: vec![("PROMPT".to_string(), format!("$E]133;D$E\\$E]7;file:///$P$E\\{visible}"))],
        args: Vec::new(),
        hooks: true,
    }
}

fn pwsh_integration() -> ShellIntegration {
    match prepare_pwsh_integration() {
        Ok(path) => {
            // Dot-source (". path", no `& { ... }` wrapper) rather than
            // `-File path`: `-File` (and `&`) invoke the script in a child
            // scope that is torn down once the script returns, so
            // `function prompt { ... }` and the PSReadLine override would
            // vanish the instant the script finished and never affect the
            // interactive session that `-NoExit` drops into. Dot-sourcing
            // runs the script's body directly in the caller's (global)
            // scope, so the overridden functions persist for the rest of
            // the session — this is also how VS Code injects its own
            // PowerShell shell integration script.
            let quoted = path.to_string_lossy().replace('\'', "''");
            ShellIntegration {
                env: Vec::new(),
                args: vec![
                    "-NoLogo".to_string(),
                    "-NoExit".to_string(),
                    "-ExecutionPolicy".to_string(),
                    "Bypass".to_string(),
                    "-Command".to_string(),
                    format!(". '{quoted}'"),
                ],
                hooks: true,
            }
        }
        Err(_) => ShellIntegration::none(),
    }
}

/// Write (or refresh) the generated PowerShell integration script and
/// return its path.
pub fn prepare_pwsh_integration() -> Result<PathBuf, String> {
    let dir = integration_dir("pwsh")?;
    let path = dir.join("integration.ps1");
    if fs::read_to_string(&path).map(|cur| cur == PWSH_INTEGRATION).unwrap_or(false) {
        return Ok(path);
    }
    fs::write(&path, PWSH_INTEGRATION).map_err(|e| format!("cannot write {}: {e}", path.display()))?;
    Ok(path)
}

#[cfg(test)]
mod tests {
    use super::*;
    // A test's own scratch folder in the temp directory, removed when the
    // test ends: when an assertion fails too, which used to leave it there.
    // `Scratch::at` clears what a killed run left and makes nothing.
    use crate::test_scratch::Scratch;

    /// cmd is the Windows default, so this is the path most Windows users are
    /// actually on. It round-trips the real `PROMPT` value through the real
    /// filter rather than asserting on the string.
    #[test]
    fn cmd_reports_its_directory_and_still_draws_the_users_prompt() {
        use crate::pty::osc::{Marker, OscFilter};

        // A backslash path is only split by `Path` on Windows, so the
        // full-path case is written the way the pwsh test writes it.
        for name in ["cmd.exe", "cmd", "CMD.EXE", "C:/Windows/System32/cmd.exe"] {
            assert!(
                for_shell(name).env.iter().any(|(k, _)| k == "PROMPT"),
                "{name} was not recognised as cmd"
            );
            let integration = cmd_integration_with_prompt("");
            let (_, prompt) = integration.env.iter().find(|(k, _)| k == "PROMPT").unwrap();

            // What cmd itself prints, expanding its own codes.
            let emitted = prompt
                .replace("$E", "\x1b")
                .replace("$P", "C:\\Users\\dev\\project")
                .replace("$G", ">");

            let mut filter = OscFilter::new();
            let filtered = filter.feed(emitted.as_bytes());

            assert_eq!(
                filtered.markers,
                vec![
                    Marker::CommandFinished(None),
                    Marker::WorkingDirectory("C:\\Users\\dev\\project".to_string()),
                ],
                "{name}: no end marker and usable cwd came out of its prompt"
            );
            assert_eq!(
                filtered.output, "C:\\Users\\dev\\project>",
                "{name}: the markers must be invisible and the prompt untouched"
            );
        }
    }

    /// The markers are added to the user's prompt, not put in place of it —
    /// and they go in FRONT of it. ConPTY forwards a sequence that paints
    /// nothing only with the next frame that does paint something. In front,
    /// that frame is the prompt's own text, drawn at the same moment; after
    /// it, the end of a command would be reported only once the user typed.
    #[test]
    fn cmd_keeps_a_prompt_the_user_set() {
        let integration = cmd_integration_with_prompt("[mine]$P$G");
        let (_, prompt) = integration.env.iter().find(|(k, _)| k == "PROMPT").unwrap();
        assert!(prompt.ends_with("[mine]$P$G"), "the user's prompt is gone, or not last: {prompt}");
        assert!(prompt.starts_with("$E]133;D$E\\"), "no end marker in front: {prompt}");
        assert!(prompt.contains("$E]7;file:///$P$E\\"), "no cwd marker: {prompt}");

        // Nothing set: cmd's own default is drawn, so the prompt looks normal.
        let (_, default) = cmd_integration_with_prompt("   ").env.into_iter().next().unwrap();
        assert!(default.ends_with("$P$G"), "{default}");
    }

    /// Every prompt cmd draws reports that the command before it has ended:
    /// the one boundary cmd can report, since `PROMPT` is its only hook. With
    /// no code — `PROMPT` is read as written and never expands `%ERRORLEVEL%`,
    /// so a number there would be the same number after every command, a
    /// verdict no command gave. And nothing marks where a command starts.
    #[test]
    fn cmd_reports_an_end_at_every_prompt_and_never_a_code() {
        use crate::pty::osc::{Marker, OscFilter};

        let integration = cmd_integration_with_prompt("");
        let (_, prompt) = integration.env.iter().find(|(k, _)| k == "PROMPT").unwrap();
        assert!(!prompt.contains("133;D;"), "an exit code cmd cannot know: {prompt}");

        let draw = |dir: &str| prompt.replace("$E", "\x1b").replace("$P", dir).replace("$G", ">");
        // The first prompt, `dir` and what it printed, then the next prompt.
        let session = format!("{}dir\r\n file.txt\r\n\r\n{}", draw("C:\\work"), draw("C:\\work"));

        let mut filter = OscFilter::new();
        let filtered = filter.feed(session.as_bytes());
        assert_eq!(
            filtered.markers,
            vec![
                Marker::CommandFinished(None),
                Marker::WorkingDirectory("C:\\work".to_string()),
                Marker::CommandFinished(None),
                Marker::WorkingDirectory("C:\\work".to_string()),
            ],
            "one end, and no code, per prompt"
        );
        assert_eq!(filtered.output, "C:\\work>dir\r\n file.txt\r\n\r\nC:\\work>");
    }

    /// A shell we have nothing for must be left completely alone.
    #[test]
    fn an_unknown_shell_gets_no_environment_at_all() {
        let integration = for_shell("fish");
        assert!(integration.env.is_empty());
        assert!(integration.args.is_empty());
    }

    #[test]
    fn generates_all_four_rc_files() {
        let dir = prepare_zsh_dir().unwrap();
        for name in [".zshenv", ".zprofile", ".zshrc", ".zlogin"] {
            let body = fs::read_to_string(dir.join(name)).unwrap();
            assert!(body.contains("NexTerm shell integration"), "{name} missing header");
        }
        let zshrc = fs::read_to_string(dir.join(".zshrc")).unwrap();
        assert!(zshrc.contains("133;D;%d"));
        assert!(zshrc.contains("]7;file://"));
    }

    #[test]
    fn only_zsh_and_bash_and_powershell_get_integration() {
        assert!(for_shell("/usr/local/bin/fish").env.is_empty());
        assert!(for_shell("/usr/local/bin/fish").args.is_empty());
        assert!(for_shell("/bin/sh").env.is_empty());

        let zsh = for_shell("/bin/zsh");
        assert!(zsh.env.iter().any(|(k, _)| k == "ZDOTDIR"));
        assert!(zsh.env.iter().any(|(k, _)| k == "NEXTERM_USER_ZDOTDIR"));
        assert!(zsh.env.iter().any(|(k, _)| k == "NEXTERM_ORIGINAL_ZDOTDIR"));
        // Nothing but the login flag, and that only on macOS.
        assert!(zsh.args.iter().all(|a| a == "-l") && zsh.args.len() <= 1, "{:?}", zsh.args);
    }

    /// What a zsh is given to give back at the end of start-up: the ZDOTDIR
    /// NexTerm was started with, or nothing when it had none (an empty one
    /// counts as none), which the rc files turn into an unset ZDOTDIR. The
    /// user's files are looked for in that ZDOTDIR, or in HOME.
    #[test]
    fn zsh_is_given_the_zdotdir_nexterm_was_started_with_to_give_back() {
        let dir = Path::new("/tmp/nexterm-rc/zsh-0");
        let env = |received: Option<&str>| -> std::collections::BTreeMap<String, String> {
            zsh_env(dir, received.map(str::to_string), Some("/home/u".to_string())).into_iter().collect()
        };

        let set = env(Some("/home/u/.config/zsh"));
        assert_eq!(set.len(), 4, "{set:?}");
        assert_eq!(set["ZDOTDIR"], "/tmp/nexterm-rc/zsh-0");
        assert_eq!(set["NEXTERM_ZDOTDIR"], "/tmp/nexterm-rc/zsh-0");
        assert_eq!(set["NEXTERM_USER_ZDOTDIR"], "/home/u/.config/zsh");
        assert_eq!(set["NEXTERM_ORIGINAL_ZDOTDIR"], "/home/u/.config/zsh");

        for none in [None, Some("")] {
            let unset = env(none);
            assert_eq!(unset["ZDOTDIR"], "/tmp/nexterm-rc/zsh-0", "{none:?}");
            assert_eq!(unset["NEXTERM_USER_ZDOTDIR"], "/home/u", "{none:?}: the user's files are in HOME");
            assert_eq!(unset["NEXTERM_ORIGINAL_ZDOTDIR"], "", "{none:?}: no ZDOTDIR to give back, so none");
        }
    }

    /// The page waits for a reporting shell's first D before it types an
    /// agent, a resume or a startup command into it, with no timeout; a
    /// shell wrongly listed here would make it wait until the user steps in,
    /// and one wrongly left out would be typed into at 3 s as before. Every
    /// spelling the name matching takes — bare, a path, any case, `.exe` —
    /// and, for each shell that reports, that `for_shell` really gives it the
    /// hooks that print the D, as a login shell and as a plain one.
    #[test]
    fn exactly_the_shells_whose_hooks_print_a_d_report_their_first_prompt() {
        // On Windows a bash that is not an absolute path outside the Windows
        // directory is WSL's launcher; see the next test.
        let bash = !cfg!(windows);
        let table: &[(&str, bool)] = &[
            ("zsh", true),
            ("ZSH", true),
            ("zsh.exe", true),
            ("/bin/zsh", true),
            ("/opt/homebrew/bin/Zsh.EXE", true),
            ("bash", bash),
            ("Bash.exe", bash),
            ("/bin/bash", bash),
            ("/usr/bin/BASH", bash),
            ("C:/Windows/System32/bash.exe", bash),
            ("C:/Program Files/Git/bin/bash.exe", true),
            ("C:/msys64/usr/bin/BASH.EXE", true),
            ("pwsh", true),
            ("PWSH.EXE", true),
            ("C:/Program Files/PowerShell/7/pwsh.exe", true),
            ("powershell", true),
            ("PowerShell.exe", true),
            ("C:/Windows/System32/WindowsPowerShell/v1.0/powershell.exe", true),
            ("cmd", true),
            ("CMD.EXE", true),
            ("C:/Windows/System32/cmd.exe", true),
            ("fish", false),
            ("/usr/local/bin/fish", false),
            ("sh", false),
            ("/bin/sh", false),
            ("nu", false),
            ("/opt/homebrew/bin/nu", false),
            ("wsl", false),
            ("wsl.exe", false),
            ("WSL.EXE", false),
            ("C:/Windows/System32/wsl.exe", false),
            ("/bin/ksh", false),
            ("zshell", false),
            ("bash5", false),
            ("", false),
        ];
        for &(shell, reports) in table {
            assert_eq!(reports_first_prompt(shell), reports, "reports_first_prompt({shell:?})");
            if reports {
                for login in [false, true] {
                    assert!(
                        for_shell_as(shell, login).hooks,
                        "{shell:?} reports its first prompt but gets no hooks (login: {login})"
                    );
                }
            }
        }
        // And a shell with no hooks never claims any.
        assert!(!for_shell("fish").hooks);
        assert!(!for_shell("/bin/sh").hooks);
        assert!(!ShellIntegration::none().hooks);
    }

    /// The Windows rule, as a plain string check so that it runs on every
    /// machine: Git Bash, MSYS2 and Cygwin by their full paths report; WSL's
    /// launcher — System32's bash.exe, or a bare `bash` that the PATH lookup
    /// usually sends there — does not, nor does anything else under the
    /// Windows directory, in any spelling, nor the Microsoft Store's alias
    /// for it under `\Microsoft\WindowsApps\`.
    #[test]
    fn on_windows_only_a_bash_outside_the_windows_directory_reports() {
        let root = r"C:\Windows";
        for shell in [
            r"C:\Program Files\Git\bin\bash.exe",
            r"C:\Program Files\Git\usr\bin\bash.exe",
            "C:/Program Files/Git/bin/bash.exe",
            r"c:\msys64\usr\bin\bash.exe",
            r"D:\cygwin64\bin\bash.exe",
            r"\\?\C:\Program Files\Git\bin\bash.exe",
            r"\\server\tools\git\bin\bash.exe",
            // Only the directory itself counts, not a name that starts like it.
            r"C:\WindowsApps\bash.exe",
            // Nor is a WindowsApps folder that is not Microsoft's the Store's.
            r"C:\Tools\WindowsApps\bash.exe",
            r"C:\Users\me\AppData\Local\Microsoft\WindowsAppsX\bash.exe",
        ] {
            assert!(windows_bash_reports(shell, root), "{shell:?} should report");
        }
        for shell in [
            "bash",
            "bash.exe",
            r"bin\bash.exe",
            "/usr/bin/bash",
            r"C:\Windows\System32\bash.exe",
            r"c:\windows\system32\BASH.EXE",
            "C:/Windows/System32/bash.exe",
            r"C:\Windows\Sysnative\bash.exe",
            r"C:\Windows\SysWOW64\bash.exe",
            r"\\?\C:\Windows\System32\bash.exe",
            // The Microsoft Store's WSL: an app-execution alias in the user's
            // folder, outside the Windows directory, in any spelling.
            r"C:\Users\me\AppData\Local\Microsoft\WindowsApps\bash.exe",
            r"c:\users\me\appdata\local\microsoft\windowsapps\BASH.EXE",
            "C:/Users/me/AppData/Local/Microsoft/WindowsApps/bash.exe",
            r"\\?\C:\Users\me\AppData\Local\Microsoft\WindowsApps\bash.exe",
            r"C:\Program Files\WindowsApps\Microsoft\WindowsApps\bash.exe",
        ] {
            assert!(!windows_bash_reports(shell, root), "{shell:?} should not report");
        }
        // A Windows installed elsewhere, and a root given with a slash at the end.
        assert!(!windows_bash_reports(r"D:\WINNT\System32\bash.exe", r"D:\WINNT\"));
        assert!(windows_bash_reports(r"C:\Windows\System32\bash.exe", r"D:\WINNT"));
    }

    /// Where the matching is the platform's own, on Windows itself.
    #[cfg(windows)]
    #[test]
    fn on_windows_the_wsl_launcher_never_reports_and_git_bash_does() {
        assert!(!reports_first_prompt("bash"));
        assert!(!reports_first_prompt("bash.exe"));
        let system32 = std::path::Path::new(&windows_system_root()).join("System32").join("bash.exe");
        assert!(!reports_first_prompt(&system32.to_string_lossy()));
        assert!(reports_first_prompt(r"C:\Program Files\Git\bin\bash.exe"));
    }

    /// Runs a real interactive zsh with the generated ZDOTDIR and checks that
    /// the hooks emit the C and D markers around a command. Skipped when zsh
    /// is not installed.
    #[cfg(unix)]
    #[test]
    fn real_zsh_emits_markers_around_a_command() {
        use std::io::Write;
        use std::process::{Command, Stdio};

        if Command::new("zsh").arg("--version").output().is_err() {
            eprintln!("zsh not installed; skipping");
            return;
        }
        let dir = prepare_zsh_dir().unwrap();
        // Isolated fake HOME so the developer's real dotfiles are not sourced.
        let scratch = Scratch::at(format!("nexterm-si-home-{}", std::process::id()));
        let home = scratch.path();
        fs::create_dir_all(home).unwrap();
        fs::write(home.join(".zshrc"), "export NEXTERM_TEST_USER_RC=loaded\n").unwrap();

        // `-d` (NO_GLOBAL_RCS): no /etc/zprofile, /etc/zshrc or /etc/zlogin,
        // as in manager.rs's quiet-start test. Ubuntu's /etc/zsh/zshrc runs
        // compinit, which can stop to ask about insecure directories.
        let mut child = Command::new("zsh")
            .arg("-d")
            .arg("-i")
            .env_clear()
            .env("PATH", std::env::var("PATH").unwrap_or_default())
            .env("HOME", home)
            .env("TERM", "xterm-256color")
            .env("ZDOTDIR", &dir)
            .env("NEXTERM_ZDOTDIR", &dir)
            .env("NEXTERM_USER_ZDOTDIR", home)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .expect("spawn zsh");
        child
            .stdin
            .take()
            .unwrap()
            .write_all(b"echo marker-test-$NEXTERM_TEST_USER_RC\nfalse\nexit\n")
            .unwrap();
        let out = child.wait_with_output().expect("zsh output");
        let combined = format!(
            "{}{}",
            String::from_utf8_lossy(&out.stdout),
            String::from_utf8_lossy(&out.stderr)
        );

        assert!(combined.contains("marker-test-loaded"), "user rc not sourced: {combined:?}");
        assert!(combined.contains("\x1b]133;C\x07"), "no C marker: {combined:?}");
        assert!(combined.contains("\x1b]133;D;0\x07"), "no D;0 marker: {combined:?}");
        assert!(combined.contains("\x1b]133;D;1\x07"), "no D;1 marker after `false`: {combined:?}");
        assert!(combined.contains("\x1b]133;A\x07"), "no A marker: {combined:?}");
        assert!(combined.contains("\x1b]7;file://"), "no OSC 7 cwd marker: {combined:?}");
    }

    /// On macOS, zsh and bash start as login shells, as Terminal.app, iTerm2
    /// and VS Code start them; nowhere else does anything change. bash reads
    /// no --rcfile as a login shell, so for bash it is the rcfile that reads
    /// what a login shell would.
    #[test]
    fn zsh_and_bash_are_login_shells_on_macos_and_nowhere_else() {
        let zsh = for_shell("/bin/zsh");
        let bash = for_shell("/bin/bash");
        let bashrc = fs::read_to_string(&bash.args[1]).unwrap();
        if cfg!(target_os = "macos") {
            assert_eq!(zsh.args, ["-l"], "zsh on macOS must be a login shell");
            assert!(
                bashrc.contains("source /etc/profile") && bashrc.contains("source \"$HOME/.bash_profile\""),
                "bash on macOS must read what a login shell reads:\n{bashrc}"
            );
            assert!(!bashrc.contains("source \"$HOME/.bashrc\""), "a login shell does not read ~/.bashrc itself");
        } else {
            assert!(zsh.args.is_empty(), "zsh off macOS starts as it always did: {:?}", zsh.args);
            assert!(bashrc.contains("source \"$HOME/.bashrc\""), "{bashrc}");
            assert!(!bashrc.contains("/etc/profile"), "bash off macOS is not a login shell:\n{bashrc}");
        }
        // The rcfile a non-login bash gets, checked on every OS as off macOS
        // above, so that /etc/profile named anywhere in it, a comment
        // included, fails on a Mac too.
        let non_login = bash_rcfile(false);
        assert!(!non_login.contains("/etc/profile"), "a non-login bash reads no /etc/profile:\n{non_login}");
    }

    /// A zsh started the way NexTerm starts one on macOS, from an app opened in
    /// the Finder — that is, with launchd's PATH and nothing else. It has to
    /// end up with the PATH /etc/zprofile's path_helper builds, and read the
    /// user's own four files once each, in zsh's order, through the
    /// generated ZDOTDIR. Skipped when zsh is not installed.
    #[cfg(target_os = "macos")]
    #[test]
    fn real_zsh_on_macos_gets_the_login_path() {
        let integration = for_shell("/bin/zsh");
        // With the system's rc files: /etc/zprofile running is what this
        // checks. It runs on macOS only, where none of them asks anything.
        let Some(combined) = run_real_zsh(&integration, "/usr/bin:/bin:/usr/sbin:/sbin", true) else {
            eprintln!("zsh not installed; skipping");
            return;
        };
        assert_eq!(
            startup_files_read(&combined),
            [".zshenv", ".zprofile", ".zshrc", ".zlogin"],
            "{combined:?}"
        );
        let path = printed_path(&combined);
        assert!(
            path.split(':').any(|dir| dir == "/usr/local/bin"),
            "/etc/zprofile never ran: a Finder-launched terminal is left with PATH={path}"
        );
        assert!(combined.contains("\x1b]133;D;0\x07"), "no D marker: {combined:?}");
    }

    /// The value a `PATH=$PATH` line in `output` gave, after the C marker
    /// that comes ahead of it on the same line.
    #[cfg(target_os = "macos")]
    fn printed_path(output: &str) -> &str {
        let start = output.find("PATH=").unwrap_or_else(|| panic!("no PATH printed: {output:?}")) + 5;
        let rest = &output[start..];
        &rest[..rest.find('\n').unwrap_or(rest.len())]
    }

    /// The generated ZDOTDIR on any machine with zsh, whatever its platform
    /// starts: a login zsh reads .zshenv, .zprofile, .zshrc and .zlogin in
    /// that order, and the generated ones must hand each to the user's own
    /// exactly once; a non-login zsh reads only the two it always read.
    /// Skipped when zsh is not installed.
    #[cfg(unix)]
    #[test]
    fn real_zsh_reads_each_user_file_once_in_order() {
        let path = std::env::var("PATH").unwrap_or_default();
        for (login, expected) in [
            (true, &[".zshenv", ".zprofile", ".zshrc", ".zlogin"][..]),
            (false, &[".zshenv", ".zshrc"][..]),
        ] {
            let integration = for_shell_as("/bin/zsh", login);
            // No system rc files (see `run_real_zsh`).
            let Some(combined) = run_real_zsh(&integration, &path, false) else {
                eprintln!("zsh not installed; skipping");
                return;
            };
            assert_eq!(startup_files_read(&combined), expected, "login={login}: {combined:?}");
            assert!(combined.contains("\x1b]133;C\x07"), "login={login}: no C marker: {combined:?}");
            assert!(combined.contains("\x1b]133;D;0\x07"), "login={login}: no D marker: {combined:?}");
            assert!(combined.contains("\x1b]133;A\x07"), "login={login}: no A marker: {combined:?}");
        }
    }

    /// What `print -r -- startup-file:<name>` lines in the user's startup
    /// files reported, in order.
    #[cfg(unix)]
    fn startup_files_read(output: &str) -> Vec<&str> {
        output.lines().filter_map(|l| l.strip_prefix("startup-file:")).collect()
    }

    /// A real zsh started with `integration` and `path`, its user dotfiles in
    /// an isolated fake HOME, each saying when it is read. `None` when zsh is
    /// not installed.
    ///
    /// Without `system_rc_files` it runs as `zsh -d` (NO_GLOBAL_RCS), as in
    /// manager.rs's quiet-start test: no /etc/zprofile, /etc/zshrc or
    /// /etc/zlogin (/etc/zshenv is always read). Ubuntu's /etc/zsh/zshrc runs
    /// compinit, which can stop to ask about insecure directories.
    #[cfg(unix)]
    fn run_real_zsh(integration: &ShellIntegration, path: &str, system_rc_files: bool) -> Option<String> {
        use std::io::Write;
        use std::process::{Command, Stdio};

        let zsh = ["/bin/zsh", "/usr/bin/zsh"].into_iter().find(|p| Path::new(p).exists())?;
        static SEQ: AtomicU64 = AtomicU64::new(0);
        let scratch = Scratch::at(format!(
            "nexterm-si-zsh-home-{}-{}",
            std::process::id(),
            SEQ.fetch_add(1, Ordering::Relaxed)
        ));
        let home = scratch.path();
        fs::create_dir_all(home).unwrap();
        for name in [".zshenv", ".zprofile", ".zshrc", ".zlogin"] {
            fs::write(home.join(name), format!("print -r -- startup-file:{name}\n")).unwrap();
        }

        let mut command = Command::new(zsh);
        command.args(&integration.args);
        if !system_rc_files {
            command.arg("-d");
        }
        // A pty makes NexTerm's zsh interactive; pipes do not.
        command.arg("-i").env_clear();
        for (key, value) in &integration.env {
            // for_shell named this machine's real home as the user's; the
            // fake one stands in for it, with no ZDOTDIR of its own.
            if key == "NEXTERM_USER_ZDOTDIR" {
                command.env(key, home);
            } else if key == "NEXTERM_ORIGINAL_ZDOTDIR" {
                command.env(key, "");
            } else {
                command.env(key, value);
            }
        }
        let mut child = command
            .env("PATH", path)
            .env("HOME", home)
            .env("TERM", "xterm-256color")
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .expect("spawn zsh");
        child
            .stdin
            .take()
            .unwrap()
            .write_all(b"print -r -- \"PATH=$PATH\"\nexit\n")
            .unwrap();
        let out = child.wait_with_output().expect("zsh output");
        Some(format!(
            "{}{}",
            String::from_utf8_lossy(&out.stdout),
            String::from_utf8_lossy(&out.stderr)
        ))
    }

    /// One way a zsh is started, for the ZDOTDIR tests below.
    #[cfg(unix)]
    struct ZdotdirCase {
        name: &'static str,
        login: bool,
        /// With `-i`; otherwise the command is given with `-c`.
        interactive: bool,
        /// NexTerm itself was started with a ZDOTDIR: the case's `dots`.
        received: bool,
        /// Lines added to the end of the fake HOME's `.zshenv`; `{repoint}`
        /// is the case's `repoint` folder.
        home_zshenv: &'static str,
        /// The folder ZDOTDIR names once start-up is over, None for unset.
        expect: Option<&'static str>,
        /// The generated .zshrc runs, so the hooks are in.
        hooks: bool,
    }

    #[cfg(unix)]
    const ZDOTDIR_CASES: &[ZdotdirCase] = &[
        ZdotdirCase { name: "login, no ZDOTDIR", login: true, interactive: true, received: false, home_zshenv: "", expect: None, hooks: true },
        ZdotdirCase { name: "non-login, no ZDOTDIR", login: false, interactive: true, received: false, home_zshenv: "", expect: None, hooks: true },
        ZdotdirCase { name: "login, ZDOTDIR set", login: true, interactive: true, received: true, home_zshenv: "", expect: Some("dots"), hooks: true },
        ZdotdirCase { name: "non-login, ZDOTDIR set", login: false, interactive: true, received: true, home_zshenv: "", expect: Some("dots"), hooks: true },
        ZdotdirCase {
            name: "login, ~/.zshenv points ZDOTDIR elsewhere",
            login: true,
            interactive: true,
            received: false,
            home_zshenv: "export ZDOTDIR='{repoint}'\n",
            expect: Some("repoint"),
            hooks: true,
        },
        ZdotdirCase {
            name: "non-login, ~/.zshenv points ZDOTDIR elsewhere",
            login: false,
            interactive: true,
            received: false,
            home_zshenv: "export ZDOTDIR='{repoint}'\n",
            expect: Some("repoint"),
            hooks: true,
        },
        ZdotdirCase { name: "-c, not a login shell", login: false, interactive: false, received: false, home_zshenv: "", expect: None, hooks: false },
        ZdotdirCase { name: "-c, a login shell, ZDOTDIR set", login: true, interactive: false, received: true, home_zshenv: "", expect: Some("dots"), hooks: false },
        ZdotdirCase { name: "~/.zshenv unsets RCS", login: false, interactive: true, received: false, home_zshenv: "unsetopt rcs\n", expect: None, hooks: false },
    ];

    /// What a `ZdotdirCase` run left: the environment a process the shell
    /// started after its start-up got, and what the shell printed.
    #[cfg(unix)]
    struct ZdotdirRun {
        child_env: std::collections::BTreeMap<String, String>,
        output: String,
    }

    /// The zsh to run, or None when none is installed.
    #[cfg(unix)]
    fn installed_zsh() -> Option<&'static str> {
        ["/bin/zsh", "/usr/bin/zsh"].into_iter().find(|p| Path::new(p).exists())
    }

    /// Starts `case`'s zsh as NexTerm does, with `-d` and everything in
    /// `root`, a folder of the test's own: the generated files in `root/rc`
    /// (with `zsh_env`'s variables), the fake HOME in `root/home`, a user
    /// ZDOTDIR in `root/dots` and another in `root/repoint`, each of their
    /// files saying when it is read. Once started, the shell runs `env`, a
    /// process of its own, which writes its environment to `root/child-env`.
    #[cfg(unix)]
    fn run_zdotdir_case(zsh: &str, root: &Path, case: &ZdotdirCase) -> ZdotdirRun {
        use std::io::Write;
        use std::process::{Command, Stdio};

        let rc = root.join("rc");
        fs::create_dir_all(&rc).unwrap();
        write_zsh_files(&rc).unwrap();
        for tag in ["home", "dots", "repoint"] {
            let dir = root.join(tag);
            fs::create_dir_all(&dir).unwrap();
            for name in [".zshenv", ".zprofile", ".zshrc", ".zlogin", ".zlogout"] {
                fs::write(dir.join(name), format!("print -r -- startup-file:{tag}/{name}\n")).unwrap();
            }
        }
        let home = root.join("home");
        let extra = case.home_zshenv.replace("{repoint}", &root.join("repoint").to_string_lossy());
        let zshenv = fs::read_to_string(home.join(".zshenv")).unwrap() + &extra;
        fs::write(home.join(".zshenv"), zshenv).unwrap();

        let env_file = root.join("child-env");
        let run_env = format!("command env > '{}'", env_file.display());
        let received = case.received.then(|| root.join("dots").to_string_lossy().to_string());
        let mut command = Command::new(zsh);
        if case.login {
            command.arg("-l");
        }
        command.arg("-d");
        if case.interactive {
            command.arg("-i");
        } else {
            command.arg("-c").arg(&run_env);
        }
        let mut child = command
            .env_clear()
            .envs(zsh_env(&rc, received, Some(home.to_string_lossy().to_string())))
            .env("PATH", std::env::var("PATH").unwrap_or_default())
            .env("HOME", &home)
            .env("TERM", "xterm-256color")
            .current_dir(root)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .expect("spawn zsh");
        let input = if case.interactive {
            format!("{run_env}\nprint -r -- \"histfile=$HISTFILE\"\nexit\n")
        } else {
            String::new()
        };
        child.stdin.take().unwrap().write_all(input.as_bytes()).unwrap();
        let out = child.wait_with_output().expect("zsh output");
        let output = format!("{}{}", String::from_utf8_lossy(&out.stdout), String::from_utf8_lossy(&out.stderr));
        let env_text = fs::read_to_string(&env_file)
            .unwrap_or_else(|e| panic!("{}: the child wrote no environment ({e}): {output:?}", case.name));
        // `KEY=value` lines; no value here holds a newline.
        let child_env = env_text
            .lines()
            .filter_map(|line| line.split_once('='))
            .map(|(key, value)| (key.to_string(), value.to_string()))
            .collect();
        ZdotdirRun { child_env, output }
    }

    /// R1: NexTerm's folder is removed when NexTerm quits, so once zsh has
    /// started, nothing it starts may be told to find zsh's files there. A
    /// process started after start-up sees the ZDOTDIR NexTerm was started
    /// with, or the one the user's .zshenv set, or none at all — and no
    /// variable that names the folder. The hooks are in all the same, and
    /// the history stays in the user's folder. In every way zsh can start:
    /// login or not, interactive or `-c`, and with RCS unset early.
    #[cfg(unix)]
    #[test]
    fn after_start_up_zsh_gives_zdotdir_back_and_names_nexterms_folder_nowhere() {
        let Some(zsh) = installed_zsh() else {
            eprintln!("zsh not installed; skipping");
            return;
        };
        let scratch = Scratch::at(format!("nexterm-si-zdotdir-{}", std::process::id()));
        for (i, case) in ZDOTDIR_CASES.iter().enumerate() {
            let root = scratch.path().join(i.to_string());
            let run = run_zdotdir_case(zsh, &root, case);
            let (name, output) = (case.name, &run.output);

            let expected = case.expect.map(|tag| root.join(tag).to_string_lossy().to_string());
            assert_eq!(run.child_env.get("ZDOTDIR"), expected.as_ref(), "{name}: the child's ZDOTDIR: {output:?}");
            let rc = root.join("rc").to_string_lossy().to_string();
            for (key, value) in &run.child_env {
                assert!(!value.contains(&rc), "{name}: the child got {key}={value}, inside NexTerm's folder");
            }
            for key in ["NEXTERM_ZDOTDIR", "NEXTERM_USER_ZDOTDIR", "NEXTERM_ORIGINAL_ZDOTDIR"] {
                assert!(!run.child_env.contains_key(key), "{name}: the child got {key}");
            }
            assert!(run.child_env.contains_key("HOME"), "{name}: setup: env printed nothing: {:?}", run.child_env);

            if case.hooks {
                assert!(output.contains("\x1b]133;D;0\x07"), "{name}: no D marker: {output:?}");
                assert!(output.contains("\x1b]133;A\x07"), "{name}: no A marker: {output:?}");
                assert!(output.contains("\x1b]133;C\x07"), "{name}: no C marker: {output:?}");
                let start = output.find("histfile=").unwrap_or_else(|| panic!("{name}: no HISTFILE: {output:?}")) + 9;
                let histfile = output[start..].lines().next().unwrap_or_default();
                let folder = root.join(case.expect.unwrap_or("home"));
                assert_eq!(histfile, folder.join(".zsh_history").to_string_lossy(), "{name}: {output:?}");
            }
            // A login shell reads $ZDOTDIR/.zlogout as it exits: the user's
            // own now, not a file NexTerm's folder never had. (`exit`'s C
            // marker comes ahead of it on its line.)
            if case.login && case.interactive {
                let zlogout = format!("startup-file:{}/.zlogout\n", case.expect.unwrap_or("home"));
                assert!(output.contains(&zlogout), "{name}: no {zlogout:?}: {output:?}");
            }
        }
    }

    /// R1, the harm itself: a process that outlives NexTerm (a tmux server,
    /// an editor, a daemon) starts zsh after NexTerm's folder is gone, with
    /// the environment it inherited from a NexTerm shell. That zsh must read
    /// the user's own files: those in the ZDOTDIR given back, or in HOME.
    #[cfg(unix)]
    #[test]
    fn a_zsh_started_after_nexterms_folder_is_gone_reads_the_users_files() {
        use std::process::Command;

        let Some(zsh) = installed_zsh() else {
            eprintln!("zsh not installed; skipping");
            return;
        };
        let scratch = Scratch::at(format!("nexterm-si-zdotdir-gone-{}", std::process::id()));
        // Not the RCS case: there the user's own .zshenv stops every zsh
        // after itself, in NexTerm or not.
        for (i, case) in ZDOTDIR_CASES.iter().enumerate().filter(|(_, case)| !case.home_zshenv.contains("unsetopt rcs")) {
            let root = scratch.path().join(i.to_string());
            let run = run_zdotdir_case(zsh, &root, case);
            // The test's own copy of the folder, in its own scratch folder.
            fs::remove_dir_all(root.join("rc")).unwrap();

            let out = Command::new(zsh)
                .args(["-d", "-i", "-c", "print -r -- child-done"])
                .env_clear()
                .envs(&run.child_env)
                .current_dir(&root)
                .output()
                .expect("spawn the later zsh");
            let output = format!("{}{}", String::from_utf8_lossy(&out.stdout), String::from_utf8_lossy(&out.stderr));
            let tag = case.expect.unwrap_or("home");
            assert_eq!(
                startup_files_read(&output),
                [format!("{tag}/.zshenv"), format!("{tag}/.zshrc")],
                "{}: the later zsh did not read the user's files: {output:?}",
                case.name
            );
            assert!(output.contains("child-done"), "{}: {output:?}", case.name);
        }
    }

    /// The same question for bash: the generated rcfile reaches bash as an
    /// argument, which nothing bash starts inherits, and no variable names
    /// NexTerm's folder. A bash started later, the folder gone, reads the
    /// user's ~/.bashrc as it always would.
    #[cfg(unix)]
    #[test]
    fn a_child_of_bash_inherits_nothing_that_names_nexterms_folder() {
        let folder = process_dir().unwrap().to_string_lossy().to_string();
        for login in [false, true] {
            let Some(output) = run_real_bash(login, &[(".bashrc", "")], "command env\nexit\n") else {
                eprintln!("bash not installed; skipping");
                return;
            };
            assert!(output.contains("HOME="), "login={login}: setup: env printed nothing: {output:?}");
            let inside: Vec<&str> = output.lines().filter(|line| line.contains(&folder)).collect();
            assert!(inside.is_empty(), "login={login}: a child of bash got {inside:?}, inside NexTerm's folder {folder}");
        }
    }

    #[test]
    fn for_shell_bash_has_expected_arg_shape_and_generates_rcfile() {
        let result = for_shell("/bin/bash");
        assert!(result.env.is_empty());
        assert_eq!(result.args.len(), 3);
        assert_eq!(result.args[0], "--rcfile");
        assert!(result.args[1].ends_with("bashrc"), "unexpected rcfile path: {}", result.args[1]);
        assert_eq!(result.args[2], "-i");

        let contents = fs::read_to_string(&result.args[1]).unwrap();
        assert!(contents.contains("133;C"));
        assert!(contents.contains("133;D;"));
        assert!(contents.contains("]7;file://"));
        assert!(contents.contains("PROMPT_COMMAND"));
        // Git Bash reports Windows' spelling of its directory (see below) —
        // as `cygwin` too, which Git for Windows 2.56 says it is.
        assert!(contents.contains("builtin pwd -W"));
        assert!(contents.contains(r#""${OSTYPE-}" == cygwin*"#));
    }

    /// Git Bash in a folder under %TEMP% is in /tmp/…, a mount only it knows,
    /// and the app could not turn that back into a folder: a split there
    /// opened at the workspace root and no git branch was shown (V35, V41).
    /// It reports the directory as Windows spells it now. Run with the Git
    /// for Windows the machine has; skipped without one.
    #[cfg(windows)]
    #[test]
    fn git_bash_reports_its_directory_as_windows_spells_it() {
        use std::io::Write;
        use std::process::{Command, Stdio};

        let bash = Path::new(r"C:\Program Files\Git\bin\bash.exe");
        if !bash.exists() {
            return;
        }
        let integration = bash_integration(false);
        // Under %TEMP%, so Git Bash starts in /tmp/…; a space in the name, as
        // in "My Pics".
        let scratch = Scratch::at(format!("nexterm-si-gitbash-{}", std::process::id()));
        let dir = scratch.path();
        let home = dir.join("home");
        fs::create_dir_all(dir.join("sub dir")).unwrap();
        fs::create_dir_all(&home).unwrap();
        let mut child = Command::new(bash)
            .args(&integration.args)
            .current_dir(dir)
            .env("HOME", &home)
            .env("TERM", "xterm-256color")
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .expect("spawn Git Bash");
        // What decides the hook's branch, printed for a failure to show.
        child
            .stdin
            .take()
            .unwrap()
            .write_all(b"cd 'sub dir'\nbuiltin pwd\nbuiltin printf 'probe OSTYPE=%s MSYSTEM=%s BASH_VERSION=%s\\n' \"$OSTYPE\" \"$MSYSTEM\" \"$BASH_VERSION\"\nbuiltin pwd -W; builtin echo \"probe pwd-W status=$?\"\nexit\n")
            .unwrap();
        let out = child.wait_with_output().expect("Git Bash output");
        let text = format!("{}{}", String::from_utf8_lossy(&out.stdout), String::from_utf8_lossy(&out.stderr));

        // Each OSC 7's path, after its host.
        let reported: Vec<&str> = text
            .split("\x1b]7;file://")
            .skip(1)
            .map(|rest| rest.split('\x07').next().unwrap_or(""))
            .map(|uri| uri.find('/').map_or("", |at| &uri[at..]))
            .collect();
        assert!(text.contains("/tmp/"), "precondition: Git Bash calls the folder /tmp/…: {text:?}");
        assert!(
            reported.iter().any(|p| p.ends_with("/sub dir") && p.as_bytes().get(2) == Some(&b':')),
            "the directory after `cd` goes out as /C:/…/sub dir: {reported:?}\n{}",
            text.lines().filter(|l| l.contains("probe") || l.contains(':')).collect::<Vec<_>>().join("\n")
        );
        assert!(!reported.iter().any(|p| p.starts_with("/tmp")), "never as /tmp/…: {reported:?}");
    }

    /// What a real bash prints, stdout and stderr together, started the way
    /// NexTerm starts one — as a login shell or not — in an isolated fake
    /// HOME holding `files`, and given `input` to run. `None` when bash is
    /// not installed.
    ///
    /// Unless `files` brings a login file of its own, the fake HOME gets a
    /// ~/.bash_profile that sources ~/.bashrc, as a Mac user's does: a login
    /// shell reads only the former.
    ///
    /// A login shell reads an empty /etc/profile of the test's own, not the
    /// machine's (see `SystemProfile`). A Debian or Ubuntu bash still reads
    /// /etc/bash.bashrc before any --rcfile, the machine's; nothing here
    /// changes that. Where that file adds to PROMPT_COMMAND for an xterm
    /// TERM, as Arch's reportedly does, the exact elements a test expects can
    /// differ on that machine; Ubuntu's, as on CI, adds none.
    #[cfg(unix)]
    fn run_real_bash(login: bool, files: &[(&str, &str)], input: &str) -> Option<String> {
        run_real_bash_with_path(
            login,
            SystemProfile::Fixture(""),
            files,
            input,
            &std::env::var("PATH").unwrap_or_default(),
        )
    }

    /// The /etc/profile a login bash run by these tests reads.
    #[cfg(unix)]
    enum SystemProfile<'a> {
        /// A file of the test's own in the fake HOME, holding this text —
        /// nothing unless the test brings something. What the machine's
        /// /etc/profile does is not the test's to depend on: on GitHub's
        /// Ubuntu 26.04 runner it installs systemd's OSC 3008 prompt hook, an
        /// array PROMPT_COMMAND and a PS0, and three of these tests failed
        /// there and nowhere else. A non-login bash reads no /etc/profile, so
        /// its text has to be empty.
        Fixture(&'a str),
        /// The machine's own, for the test that is about what it does — on
        /// macOS only, where /etc/profile builds the PATH.
        #[cfg_attr(not(target_os = "macos"), allow(dead_code))]
        Machine,
    }

    #[cfg(unix)]
    fn run_real_bash_with_path(
        login: bool,
        profile: SystemProfile,
        files: &[(&str, &str)],
        input: &str,
        path: &str,
    ) -> Option<String> {
        use std::io::Write;
        use std::process::{Command, Stdio};

        if Command::new("bash").arg("--version").output().is_err() {
            return None;
        }
        let integration = bash_integration(login);
        assert!(!integration.args.is_empty(), "bash integration produced no args");

        // Isolated fake HOME so the developer's real dotfiles are not sourced;
        // one per call, since these cases run in parallel.
        static SEQ: AtomicU64 = AtomicU64::new(0);
        let scratch = Scratch::at(format!(
            "nexterm-si-bash-home-{}-{}",
            std::process::id(),
            SEQ.fetch_add(1, Ordering::Relaxed)
        ));
        let home = scratch.path();
        fs::create_dir_all(home).unwrap();
        let login_files = [".bash_profile", ".bash_login", ".profile"];
        if !files.iter().any(|(name, _)| login_files.contains(name)) {
            let sources_bashrc = "if [[ -f \"$HOME/.bashrc\" ]]; then source \"$HOME/.bashrc\"; fi\n";
            fs::write(home.join(".bash_profile"), sources_bashrc).unwrap();
        }
        for (name, body) in files {
            fs::write(home.join(name), body).unwrap();
        }

        let mut args = integration.args;
        if let SystemProfile::Fixture(text) = profile {
            assert!(login || text.is_empty(), "a non-login bash reads no /etc/profile: {text:?}");
            // The generated rcfile, as NexTerm wrote it, with the fixture read
            // in place of /etc/profile: the same text and the same arguments
            // otherwise.
            assert_eq!(args.len(), 3, "bash integration args: {args:?}");
            assert_eq!((args[0].as_str(), args[2].as_str()), ("--rcfile", "-i"), "{args:?}");
            let generated = fs::read_to_string(&args[1]).unwrap();
            assert_eq!(generated, bash_rcfile(login), "the rcfile NexTerm wrote");
            let fixture = home.join("etc-profile");
            fs::write(&fixture, text).unwrap();
            let fixture = fixture.to_string_lossy().to_string();
            assert!(!fixture.contains('\''), "setup: the fixture's path quotes as-is: {fixture}");
            let quoted = format!("'{fixture}'");
            let copy: String = generated
                .split_inclusive('\n')
                .map(|line| {
                    if line.trim_start().starts_with('#') {
                        line.to_string()
                    } else {
                        line.replace("/etc/profile", &quoted)
                    }
                })
                .collect();
            let reads_the_real_one =
                |rc: &str| rc.lines().any(|l| !l.trim_start().starts_with('#') && l.contains("/etc/profile"));
            assert!(!reads_the_real_one(&copy), "the rcfile copy still reads /etc/profile:\n{copy}");
            assert_eq!(
                copy.contains(&format!("source {quoted}\n")),
                login,
                "login={login}: a login rcfile reads the fixture in place of /etc/profile, and only \
                 a login one reads either:\n{copy}"
            );
            let rcfile = home.join("nexterm-rcfile");
            fs::write(&rcfile, copy).unwrap();
            args[1] = rcfile.to_string_lossy().to_string();
        }

        let mut child = Command::new("bash")
            .args(&args)
            .env_clear()
            .env("PATH", path)
            .env("HOME", home)
            .env("TERM", "xterm-256color")
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .expect("spawn bash");
        child.stdin.take().unwrap().write_all(input.as_bytes()).unwrap();
        let out = child.wait_with_output().expect("bash output");
        Some(format!(
            "{}{}",
            String::from_utf8_lossy(&out.stdout),
            String::from_utf8_lossy(&out.stderr)
        ))
    }

    /// The prompt hook and the DEBUG trap a user's ~/.bashrc sets up — where
    /// direnv, zoxide, starship and `history -a` live — each reporting the
    /// exit status it saw.
    #[cfg(unix)]
    const USER_BASHRC: &str = r#"
__user_prompt() { builtin printf 'user-prompt-command:%s\n' "$?"; }
PROMPT_COMMAND=__user_prompt
__user_trap() {
  case "$BASH_COMMAND" in
    "echo x") builtin printf 'user-debug-trap:%s\n' "$?" ;;
  esac
}
trap '__user_trap' DEBUG
"#;

    /// Runs a real bash with the generated rcfile and checks that the DEBUG
    /// trap / PROMPT_COMMAND pair emits the C and D markers around a
    /// command — and that the PROMPT_COMMAND and DEBUG trap ~/.bashrc set
    /// up still run, seeing the exit status they always saw. Assigning ours
    /// over them used to switch direnv, zoxide and shared history off
    /// without a word. Both kinds of shell, whichever this platform starts.
    /// Skipped when bash is not installed.
    #[cfg(unix)]
    #[test]
    fn real_bash_emits_markers_around_commands() {
        for login in [false, true] {
            let Some(combined) = run_real_bash(
                login,
                &[(".bashrc", USER_BASHRC)],
                "false\necho x\necho lastarg foo\necho \"dollar-underscore:[$_]\"\nfalse\nexit\n",
            ) else {
                eprintln!("bash not installed; skipping");
                return;
            };

            assert!(combined.contains("\x1b]133;C\x07"), "login={login}: no C marker: {combined:?}");
            assert!(combined.contains("\x1b]133;D;0\x07"), "login={login}: no D;0 marker: {combined:?}");
            assert!(
                combined.contains("\x1b]133;D;1\x07"),
                "login={login}: no D;1 marker after `false`: {combined:?}"
            );
            assert!(combined.contains("\x1b]133;A\x07"), "login={login}: no A marker: {combined:?}");
            assert!(combined.contains("\x1b]7;file://"), "login={login}: no OSC 7 cwd marker: {combined:?}");

            assert!(
                combined.contains("user-prompt-command:1\n") && combined.contains("user-prompt-command:0\n"),
                "login={login}: the PROMPT_COMMAND ~/.bashrc set no longer runs, or not with the \
                 command's exit status: {combined:?}"
            );
            assert!(
                combined.contains("user-debug-trap:1\n"),
                "login={login}: the DEBUG trap ~/.bashrc set no longer runs, or not with the exit \
                 status before it: {combined:?}"
            );
            // A DEBUG trap leaves $_ holding the last word it ran, and the
            // command it fired for sees that unless the trap puts $_ back.
            assert!(
                combined.contains("dollar-underscore:[foo]"),
                "login={login}: the trap changed what $_ holds for the command after it: {combined:?}"
            );
        }
    }

    /// bash 5.1 runs every element of an array PROMPT_COMMAND, and an older
    /// bash only the first. Either way the user's elements run as they did,
    /// and the markers still come out.
    #[cfg(unix)]
    #[test]
    fn real_bash_keeps_an_array_prompt_command() {
        use std::process::Command;

        let bashrc = r#"
__first() { builtin printf 'first-element:%s\n' "$?"; }
__second() { builtin printf 'second-element\n'; }
PROMPT_COMMAND=(__first __second)
"#;
        for login in [false, true] {
            let Some(combined) = run_real_bash(login, &[(".bashrc", bashrc)], "false\nexit\n") else {
                eprintln!("bash not installed; skipping");
                return;
            };
            let version = Command::new("bash")
                .args(["-c", "echo $(( BASH_VERSINFO[0] * 100 + BASH_VERSINFO[1] ))"])
                .output()
                .ok()
                .and_then(|out| String::from_utf8_lossy(&out.stdout).trim().parse::<u32>().ok())
                .expect("bash says its version");

            assert!(
                combined.contains("first-element:1\n"),
                "login={login}: the first element no longer runs: {combined:?}"
            );
            assert_eq!(
                combined.contains("second-element\n"),
                version >= 501,
                "login={login}, bash {version}: the second element must run exactly when this bash \
                 runs arrays: {combined:?}"
            );
            assert!(
                combined.contains("\x1b]133;D;1\x07"),
                "login={login}: no D;1 marker after `false`: {combined:?}"
            );
            assert!(combined.contains("\x1b]133;C\x07"), "login={login}: no C marker: {combined:?}");
        }
    }

    /// bash-preexec (atuin, bash-it) owns PROMPT_COMMAND and the DEBUG trap
    /// and calls hook functions from two arrays. Ours join those arrays and
    /// leave both primitives to it. This stands in for it with the same
    /// contract.
    ///
    /// Without systemd's prompt hook (`SYSTEMD_PROMPT_HOOK`): bash-preexec
    /// tells its own prompt command from the user's by `$PROMPT_COMMAND`,
    /// which in an array is the first element only, so it takes another
    /// element's command for one the user typed. That is between it and the
    /// array; NexTerm, joined to its arrays, touches neither.
    #[cfg(unix)]
    #[test]
    fn real_bash_joins_bash_preexec_instead_of_replacing_it() {
        let bashrc = r#"
bash_preexec_imported=defined
precmd_functions=()
preexec_functions=()
__bp_ret() { return "$1"; }
__bp_precmd() {
  local status=$? f
  for f in "${precmd_functions[@]}"; do __bp_ret "$status"; "$f"; done
  __bp_ready=1
}
__bp_preexec() {
  [[ -n "${__bp_ready-}" && "$BASH_COMMAND" != "$PROMPT_COMMAND" ]] || return 0
  __bp_ready=
  local f
  for f in "${preexec_functions[@]}"; do "$f" "$BASH_COMMAND"; done
}
trap '__bp_preexec' DEBUG
PROMPT_COMMAND=__bp_precmd
__user_precmd() { builtin printf 'precmd-function:%s\n' "$?"; }
__user_preexec() { builtin printf 'preexec-function:%s\n' "$1"; }
precmd_functions+=(__user_precmd)
preexec_functions+=(__user_preexec)
"#;
        for login in [false, true] {
            let Some(combined) = run_real_bash(
                login,
                &[(".bashrc", bashrc)],
                "false\necho x\necho \"[$PROMPT_COMMAND][$(trap -p DEBUG)]\"\nexit\n",
            ) else {
                eprintln!("bash not installed; skipping");
                return;
            };

            assert!(
                combined.contains("precmd-function:1\n"),
                "login={login}: bash-preexec's precmd functions stopped: {combined:?}"
            );
            assert!(
                combined.contains("preexec-function:echo x\n"),
                "login={login}: bash-preexec's preexec functions stopped: {combined:?}"
            );
            assert!(
                combined.contains("[__bp_precmd][trap -- '__bp_preexec' DEBUG]"),
                "login={login}: bash-preexec's own PROMPT_COMMAND and DEBUG trap were replaced: {combined:?}"
            );
            assert!(combined.contains("\x1b]133;C\x07"), "login={login}: no C marker: {combined:?}");
            assert!(
                combined.contains("\x1b]133;D;1\x07"),
                "login={login}: no D;1 marker after `false`: {combined:?}"
            );
            assert!(combined.contains("\x1b]133;D;0\x07"), "login={login}: no D;0 marker: {combined:?}");
            assert!(combined.contains("\x1b]133;A\x07"), "login={login}: no A marker: {combined:?}");
        }
    }

    /// The DEBUG trap preexec written by hand before bash-preexec existed —
    /// still in plenty of ~/.bashrc files — tells its own prompt command from
    /// the user's by `[ "$BASH_COMMAND" = "$PROMPT_COMMAND" ]`. With the
    /// user's commands between NexTerm's in PROMPT_COMMAND that no longer
    /// held, and its preexec ran for the prompt itself at every prompt.
    #[cfg(unix)]
    #[test]
    fn real_bash_keeps_a_debug_trap_that_looks_for_prompt_command() {
        let bashrc = r#"
preexec() { builtin printf 'preexec:[%s]\n' "$1"; }
precmd() { builtin printf 'precmd\n'; }
preexec_invoke_exec() {
  [ -n "${COMP_LINE-}" ] && return
  [ "$BASH_COMMAND" = "$PROMPT_COMMAND" ] && return
  preexec "$BASH_COMMAND"
}
trap 'preexec_invoke_exec' DEBUG
PROMPT_COMMAND=precmd
"#;
        for login in [false, true] {
            let Some(combined) = run_real_bash(login, &[(".bashrc", bashrc)], "false\necho x\nexit\n") else {
                eprintln!("bash not installed; skipping");
                return;
            };
            assert!(
                combined.contains("preexec:[false]\n") && combined.contains("preexec:[echo x]\n"),
                "login={login}: the preexec no longer runs for the user's commands: {combined:?}"
            );
            assert!(
                !combined.contains("preexec:[precmd]"),
                "login={login}: the preexec ran for the prompt's own command: {combined:?}"
            );
            assert_eq!(combined.matches("precmd\n").count(), 3, "login={login}: {combined:?}");
            assert!(combined.contains("\x1b]133;D;1\x07"), "login={login}: {combined:?}");
        }
    }

    /// starship's and direnv's PROMPT_COMMAND installers, as a ~/.bashrc runs
    /// them: each adds its hook unless it finds it there already — starship
    /// in `$PROMPT_COMMAND`, direnv as `;_direnv_hook;` in all of it.
    #[cfg(unix)]
    const STARSHIP_AND_DIRENV_BASHRC: &str = r#"
starship_precmd() {
  local status=$?
  builtin printf 'starship-precmd:%s\n' "$status"
  __ret "$status"
  eval "${_PRESERVED_PROMPT_COMMAND-}"
}
__ret() { return "$1"; }
if [[ -z "${PROMPT_COMMAND-}" ]]; then
  PROMPT_COMMAND="starship_precmd"
elif [[ "${PROMPT_COMMAND-}" != *"starship_precmd"* ]]; then
  _PRESERVED_PROMPT_COMMAND="$PROMPT_COMMAND"
  PROMPT_COMMAND="starship_precmd"
fi
_direnv_hook() { local previous_exit_status=$?; builtin printf 'direnv-hook\n'; return $previous_exit_status; }
if [[ ";${PROMPT_COMMAND[*]:-};" != *";_direnv_hook;"* ]]; then
  PROMPT_COMMAND="_direnv_hook${PROMPT_COMMAND:+;$PROMPT_COMMAND}"
fi
"#;

    /// ~/.bashrc read a second time — `source ~/.bashrc` after editing it —
    /// runs every installer in it again. starship's, finding its hook gone
    /// from PROMPT_COMMAND, keeps whatever is there and runs it from its own
    /// hook; had ours run a saved copy of the user's PROMPT_COMMAND (which
    /// holds starship's hook), each would have run the other forever. direnv's
    /// only checks for `;_direnv_hook;`.
    #[cfg(unix)]
    #[test]
    fn real_bash_survives_bashrc_being_read_again() {
        let bashrc = STARSHIP_AND_DIRENV_BASHRC;
        for login in [false, true] {
            let Some(combined) =
                run_real_bash(login, &[(".bashrc", bashrc)], "source ~/.bashrc\nfalse\nexit\n")
            else {
                eprintln!("bash not installed; skipping");
                return;
            };

            assert!(
                combined.contains("\x1b]133;D;1\x07"),
                "login={login}: the shell did not live to report `false` — the prompt hooks ran \
                 each other forever?: {combined:?}"
            );
            // Every prompt ran each hook once: not lost, not doubled, not looping.
            let prompts = combined.matches("\x1b]133;A\x07").count();
            assert_eq!(prompts, 3, "login={login}: startup, after `source`, after `false`: {combined:?}");
            assert_eq!(combined.matches("direnv-hook\n").count(), prompts, "login={login}: {combined:?}");
            assert_eq!(combined.matches("starship-precmd:").count(), prompts, "login={login}: {combined:?}");
            assert!(combined.contains("starship-precmd:1\n"), "login={login}: {combined:?}");
        }
    }

    /// `set -e` in ~/.bashrc. A failure the shell lets pass — the first
    /// command of an && list, or a line given up with Ctrl+C — still reaches
    /// the prompt with its status, and the hooks that hand it on to the
    /// user's PROMPT_COMMAND and DEBUG trap ended the shell there. Plain bash
    /// lives on. A string PROMPT_COMMAND and an array one.
    #[cfg(unix)]
    #[test]
    fn real_bash_with_errexit_lives_through_a_failure_it_lets_pass() {
        let as_array = USER_BASHRC.replace("PROMPT_COMMAND=__user_prompt", "PROMPT_COMMAND=(__user_prompt)");
        assert_ne!(as_array, USER_BASHRC, "setup: the user's PROMPT_COMMAND as an array");
        for user in [USER_BASHRC, as_array.as_str()] {
            let bashrc = format!("set -e\n{user}");
            for login in [false, true] {
                let Some(combined) = run_real_bash(
                    login,
                    &[(".bashrc", &bashrc)],
                    "[ -f /nonexistent ] && echo x\necho alive-after-prompt\n\
                     [ -f /nonexistent ] && echo x; echo alive-after-trap\nexit\n",
                ) else {
                    eprintln!("bash not installed; skipping");
                    return;
                };

                assert!(
                    combined.contains("alive-after-prompt\n"),
                    "login={login}: the prompt hook ended the shell: {combined:?}"
                );
                assert!(
                    combined.contains("alive-after-trap\n"),
                    "login={login}: the DEBUG trap ended the shell: {combined:?}"
                );
                assert!(combined.contains("\x1b]133;D;1\x07"), "login={login}: {combined:?}");
                assert!(
                    combined.contains("user-prompt-command:1\n"),
                    "login={login}: the user's PROMPT_COMMAND no longer sees the status: {combined:?}"
                );
            }
        }
    }

    /// `PROMPT_COMMAND="$PROMPT_COMMAND; …"`, which leaves a `;` first when it
    /// runs while PROMPT_COMMAND is empty.
    #[cfg(unix)]
    const LEADING_SEMICOLON_BASHRC: &str =
        "PROMPT_COMMAND=\"$PROMPT_COMMAND; builtin printf 'user-prompt-command\\n'\"\n";

    /// `PROMPT_COMMAND="$PROMPT_COMMAND; …"` run while it was empty leaves a
    /// `;` first, which after ours made `;;` — a syntax error that cost every
    /// marker, and the user's command with them.
    #[cfg(unix)]
    #[test]
    fn real_bash_takes_a_prompt_command_that_starts_with_a_semicolon() {
        let bashrc = LEADING_SEMICOLON_BASHRC;
        for login in [false, true] {
            let Some(combined) = run_real_bash(login, &[(".bashrc", bashrc)], "false\nexit\n") else {
                eprintln!("bash not installed; skipping");
                return;
            };

            assert!(!combined.contains("syntax error"), "login={login}: {combined:?}");
            assert!(combined.contains("\x1b]133;D;1\x07"), "login={login}: no D;1 marker: {combined:?}");
            let prompts = combined.matches("\x1b]133;A\x07").count();
            assert_eq!(prompts, 2, "login={login}: startup, after `false`: {combined:?}");
            assert_eq!(combined.matches("user-prompt-command\n").count(), prompts, "login={login}: {combined:?}");
        }
    }

    /// Stands in for systemd's /etc/profile.d/80-systemd-osc-context.sh (OSC
    /// 3008), which Ubuntu 26.04 ships and every login bash on GitHub's
    /// runner reads — and which a ~/.bashrc that reads /etc/profile.d, as
    /// Fedora's does, brings to a non-login one. As there: PROMPT_COMMAND
    /// becomes an array whose first element is left empty, for a ~/.bashrc
    /// that assigns the variable as a string, with the hook after it; and PS0
    /// runs a command substitution. Here the hook prints the status it saw,
    /// and PS0 that it ran.
    #[cfg(unix)]
    const SYSTEMD_PROMPT_HOOK: &str = r#"
__systemd_osc_context_precmdline() { builtin printf 'systemd-prompt-hook:%s\n' "$?"; }
__systemd_osc_context_ps0() { builtin printf 'systemd-ps0;'; }
[ -n "$(declare -p PROMPT_COMMAND 2>/dev/null)" ] || PROMPT_COMMAND+=('')
PROMPT_COMMAND+=(__systemd_osc_context_precmdline)
PS0='$(__systemd_osc_context_ps0)'"${PS0:-}"
"#;

    /// Whether the bash here runs every element of an array PROMPT_COMMAND,
    /// as 5.1 and later do. When it does not, `test` is skipped, and says so
    /// and which bash it found.
    #[cfg(unix)]
    fn bash_runs_every_prompt_command_element(test: &str) -> bool {
        use std::process::Command;

        let Ok(out) = Command::new("bash")
            .args(["-c", "echo \"$(( BASH_VERSINFO[0] * 100 + BASH_VERSINFO[1] )) $BASH_VERSION\""])
            .output()
        else {
            eprintln!("{test}: bash not installed; skipping");
            return false;
        };
        let said = String::from_utf8_lossy(&out.stdout);
        let (number, version) = said.trim().split_once(' ').expect("bash says its version");
        if number.parse::<u32>().expect("bash says its version") < 501 {
            eprintln!(
                "{test}: skipping, bash {version} runs only the first element of an array \
                 PROMPT_COMMAND; this needs bash 5.1 or later"
            );
            return false;
        }
        true
    }

    /// `run_real_bash` with systemd's prompt hook (`SYSTEMD_PROMPT_HOOK`) read
    /// before the user's ~/.bashrc: from /etc/profile by a login shell, as on
    /// the runner, and from the top of ~/.bashrc by a non-login one — once,
    /// however often ~/.bashrc is read, as Fedora's /etc/bashrc reads
    /// /etc/profile.d. (Read again, the hook would be added a second time,
    /// after ours; NexTerm leaves elements added after it as they are.)
    #[cfg(unix)]
    fn run_real_bash_after_systemds_hook(login: bool, bashrc: &str, input: &str) -> String {
        let (profile, bashrc) = if login {
            (SYSTEMD_PROMPT_HOOK, bashrc.to_string())
        } else {
            ("", format!("if [ -z \"${{BASHRCSOURCED-}}\" ]; then\nBASHRCSOURCED=Y\n{SYSTEMD_PROMPT_HOOK}fi\n{bashrc}"))
        };
        run_real_bash_with_path(
            login,
            SystemProfile::Fixture(profile),
            &[(".bashrc", &bashrc)],
            input,
            &std::env::var("PATH").unwrap_or_default(),
        )
        .expect("bash is installed")
    }

    /// What follows each `marker` in `text`, up to `end`, in order.
    #[cfg(unix)]
    fn each_after<'a>(text: &'a str, marker: &str, end: char) -> Vec<&'a str> {
        text.split(marker).skip(1).map(|rest| rest.split(end).next().unwrap_or("")).collect()
    }

    /// systemd's prompt hook in PROMPT_COMMAND's array, after the first
    /// element a ~/.bashrc then assigns. It runs once a prompt, with the
    /// status of the command before, and so do the user's PROMPT_COMMAND and
    /// DEBUG trap; each command typed starts once and ends with its status,
    /// and each prompt starts once.
    #[cfg(unix)]
    #[test]
    fn real_bash_keeps_systemds_prompt_hook_and_marks_each_command_once() {
        if !bash_runs_every_prompt_command_element("real_bash_keeps_systemds_prompt_hook_and_marks_each_command_once") {
            return;
        }
        for login in [false, true] {
            let combined = run_real_bash_after_systemds_hook(login, USER_BASHRC, "false\necho x\nexit\n");

            // Three commands typed; a prompt at startup, after `false` and after `echo x`.
            assert_eq!(combined.matches("\x1b]133;C\x07").count(), 3, "login={login}: {combined:?}");
            assert_eq!(combined.matches("\x1b]133;A\x07").count(), 3, "login={login}: {combined:?}");
            assert_eq!(each_after(&combined, "\x1b]133;D;", '\x07'), ["0", "1", "0"], "login={login}: {combined:?}");
            assert_eq!(
                each_after(&combined, "systemd-prompt-hook:", '\n'),
                ["0", "1", "0"],
                "login={login}: systemd's hook, once a prompt with the status before it: {combined:?}"
            );
            assert_eq!(combined.matches("systemd-ps0;").count(), 3, "login={login}: PS0: {combined:?}");
            assert_eq!(
                each_after(&combined, "user-prompt-command:", '\n'),
                ["0", "1", "0"],
                "login={login}: the user's PROMPT_COMMAND: {combined:?}"
            );
            assert!(combined.contains("user-debug-trap:1\n"), "login={login}: the user's DEBUG trap: {combined:?}");
        }
    }

    /// `real_bash_survives_bashrc_being_read_again` with systemd's prompt hook
    /// making PROMPT_COMMAND an array. With ours an element of its own in
    /// front, starship's check no longer found its hook in the first element,
    /// nor direnv's `;_direnv_hook;`, and reading ~/.bashrc again ran both
    /// twice a prompt.
    #[cfg(unix)]
    #[test]
    fn real_bash_with_systemds_prompt_hook_survives_bashrc_being_read_again() {
        if !bash_runs_every_prompt_command_element("real_bash_with_systemds_prompt_hook_survives_bashrc_being_read_again")
        {
            return;
        }
        for login in [false, true] {
            let combined =
                run_real_bash_after_systemds_hook(login, STARSHIP_AND_DIRENV_BASHRC, "source ~/.bashrc\nfalse\nexit\n");

            assert!(combined.contains("\x1b]133;D;1\x07"), "login={login}: {combined:?}");
            let prompts = combined.matches("\x1b]133;A\x07").count();
            assert_eq!(prompts, 3, "login={login}: startup, after `source`, after `false`: {combined:?}");
            assert_eq!(combined.matches("\x1b]133;C\x07").count(), 3, "login={login}: {combined:?}");
            assert_eq!(combined.matches("direnv-hook\n").count(), prompts, "login={login}: {combined:?}");
            assert_eq!(combined.matches("starship-precmd:").count(), prompts, "login={login}: {combined:?}");
            assert!(combined.contains("starship-precmd:1\n"), "login={login}: {combined:?}");
            assert_eq!(
                each_after(&combined, "systemd-prompt-hook:", '\n'),
                ["0", "0", "1"],
                "login={login}: {combined:?}"
            );
        }
    }

    /// `real_bash_takes_a_prompt_command_that_starts_with_a_semicolon` with
    /// systemd's prompt hook: the `;` the user's assignment leaves first is in
    /// the array's first element, and is dropped there too.
    #[cfg(unix)]
    #[test]
    fn real_bash_with_systemds_prompt_hook_takes_a_prompt_command_that_starts_with_a_semicolon() {
        if !bash_runs_every_prompt_command_element(
            "real_bash_with_systemds_prompt_hook_takes_a_prompt_command_that_starts_with_a_semicolon",
        ) {
            return;
        }
        for login in [false, true] {
            let combined = run_real_bash_after_systemds_hook(login, LEADING_SEMICOLON_BASHRC, "false\nexit\n");

            assert!(!combined.contains("syntax error"), "login={login}: {combined:?}");
            assert!(combined.contains("\x1b]133;D;1\x07"), "login={login}: no D;1 marker: {combined:?}");
            let prompts = combined.matches("\x1b]133;A\x07").count();
            assert_eq!(prompts, 2, "login={login}: startup, after `false`: {combined:?}");
            assert_eq!(combined.matches("\x1b]133;C\x07").count(), 2, "login={login}: {combined:?}");
            assert_eq!(combined.matches("user-prompt-command\n").count(), prompts, "login={login}: {combined:?}");
            assert_eq!(each_after(&combined, "systemd-prompt-hook:", '\n'), ["0", "1"], "login={login}: {combined:?}");
        }
    }

    /// An array PROMPT_COMMAND is wrapped the way a string is: ours first in
    /// the first element, then `;` and what the user had there without a
    /// leading `;`, and ours last as the last element. The elements between
    /// stay as they were, and the installed-already checks of starship
    /// (`$PROMPT_COMMAND`, the first element) and direnv (`;_direnv_hook;`)
    /// still find their hooks.
    #[cfg(unix)]
    #[test]
    fn real_bash_wraps_an_array_prompt_command_as_it_wraps_a_string() {
        if !bash_runs_every_prompt_command_element("real_bash_wraps_an_array_prompt_command_as_it_wraps_a_string") {
            return;
        }
        const BEGIN: &str = r#"__nexterm_prompt_begin "$_" && __nexterm_return 0 "$_""#;
        // The printf formats keep the typed lines, which bash echoes, from
        // reading as what they print.
        let input = "builtin declare -p PROMPT_COMMAND\n\
                     for i in \"${!PROMPT_COMMAND[@]}\"; do builtin printf 'prompt-command[%d]=%s\\n' \"$i\" \"${PROMPT_COMMAND[i]}\"; done\n\
                     [[ \"${PROMPT_COMMAND-}\" == *starship_precmd* ]] && builtin printf '%s-finds-its-hook\\n' starship\n\
                     [[ \";${PROMPT_COMMAND[*]:-};\" == *\";_direnv_hook;\"* ]] && builtin printf '%s-finds-its-hook\\n' direnv\n\
                     exit\n";
        for (bashrc, users_first) in [
            (STARSHIP_AND_DIRENV_BASHRC, "_direnv_hook;starship_precmd"),
            (LEADING_SEMICOLON_BASHRC, "builtin printf 'user-prompt-command\\n'"),
        ] {
            for login in [false, true] {
                let combined = run_real_bash_after_systemds_hook(login, bashrc, input);
                let elements: Vec<(usize, &str)> = combined
                    .split("prompt-command[")
                    .skip(1)
                    .filter_map(|rest| {
                        let (index, value) = rest.split_once("]=")?;
                        Some((index.parse().ok()?, value.split('\n').next().unwrap_or("")))
                    })
                    .collect();

                let first = format!("{BEGIN};{users_first}");
                assert_eq!(
                    elements,
                    [(0, first.as_str()), (1, "__systemd_osc_context_precmdline"), (2, "__nexterm_precmd")],
                    "login={login}: {combined:?}"
                );
                if bashrc == STARSHIP_AND_DIRENV_BASHRC {
                    assert!(combined.contains("starship-finds-its-hook\n"), "login={login}: {combined:?}");
                    assert!(combined.contains("direnv-finds-its-hook\n"), "login={login}: {combined:?}");
                }
            }
        }
    }

    /// A login bash reads /etc/profile, then the first of ~/.bash_profile,
    /// ~/.bash_login and ~/.profile that is there — and not ~/.bashrc, unless
    /// that file sources it. bash reads no --rcfile as a login shell, so the
    /// generated rcfile does that reading, and has to pick the same one.
    #[cfg(unix)]
    #[test]
    fn real_bash_as_a_login_shell_reads_the_first_profile_file() {
        let say = |name: &str, more: &str| format!("echo startup-file:{name}\n{more}");
        let bash_profile = say(".bash_profile", "source \"$HOME/.bashrc\"\n");
        let bash_login = say(".bash_login", "");
        let profile = say(".profile", "");
        let bashrc = say(".bashrc", "");
        let all = [
            (".bash_profile", bash_profile.as_str()),
            (".bash_login", bash_login.as_str()),
            (".profile", profile.as_str()),
            (".bashrc", bashrc.as_str()),
        ];

        let Some(combined) = run_real_bash(true, &all, "exit\n") else {
            eprintln!("bash not installed; skipping");
            return;
        };
        assert_eq!(startup_files_read(&combined), [".bash_profile", ".bashrc"], "{combined:?}");

        // No ~/.bash_profile or ~/.bash_login: ~/.profile is the one.
        let only_profile = [(".profile", profile.as_str()), (".bashrc", bashrc.as_str())];
        let combined = run_real_bash(true, &only_profile, "exit\n").unwrap();
        assert_eq!(startup_files_read(&combined), [".profile"], "{combined:?}");

        // Not a login shell: ~/.bashrc, as before.
        let combined = run_real_bash(false, &all, "exit\n").unwrap();
        assert_eq!(startup_files_read(&combined), [".bashrc"], "{combined:?}");
    }

    /// bash on macOS, started from an app opened in the Finder — launchd's
    /// PATH and nothing else — still ends up with the PATH /etc/profile's
    /// path_helper builds.
    #[cfg(target_os = "macos")]
    #[test]
    fn real_bash_on_macos_gets_the_login_path() {
        let Some(combined) = run_real_bash_with_path(
            LOGIN_SHELLS,
            SystemProfile::Machine,
            &[],
            "echo \"PATH=$PATH\"\nexit\n",
            "/usr/bin:/bin:/usr/sbin:/sbin",
        ) else {
            eprintln!("bash not installed; skipping");
            return;
        };
        let path = printed_path(&combined);
        assert!(
            path.split(':').any(|dir| dir == "/usr/local/bin"),
            "/etc/profile never ran: a Finder-launched terminal is left with PATH={path}"
        );
    }

    #[test]
    fn for_shell_pwsh_generates_script_and_dot_sources_it() {
        for name in ["pwsh.exe", "pwsh", "powershell.exe", "PowerShell.exe"] {
            let result = for_shell(name);
            assert!(result.env.is_empty(), "{name}: expected no env vars");
            assert_eq!(result.args.len(), 6, "{name}: unexpected args shape: {:?}", result.args);
            assert_eq!(result.args[0], "-NoLogo");
            assert_eq!(result.args[1], "-NoExit");
            assert_eq!(result.args[2], "-ExecutionPolicy");
            assert_eq!(result.args[3], "Bypass");
            assert_eq!(result.args[4], "-Command");

            let command = &result.args[5];
            assert!(command.starts_with(". '"), "{name}: expected a dot-source command, got {command}");
            assert!(command.ends_with('\''), "{name}: expected a dot-source command, got {command}");

            let script_path = command.trim_start_matches(". '").trim_end_matches('\'');
            let contents = fs::read_to_string(script_path).unwrap();
            assert!(contents.contains("133;C"));
            assert!(contents.contains("133;D;"));
            assert!(contents.contains("]7;file://"));
            assert!(contents.contains("function Global:prompt"));
            assert!(contents.contains("PSConsoleHostReadLine"));
        }
    }

    #[test]
    fn for_shell_matches_case_insensitively_and_ignores_exe_suffix() {
        let a = for_shell("/usr/bin/BASH");
        assert!(!a.args.is_empty());
        // `std::path::Path` only treats `\` as a separator when actually
        // compiled for Windows, so a backslash path can't be exercised here
        // — use `/`, which both Windows and Unix accept, to stay
        // cfg-portable while still covering path-with-directory matching.
        let b = for_shell("C:/Program Files/PowerShell/7/PWSH.EXE");
        assert!(!b.args.is_empty());
    }

    /// The generated rc files used to live in one fixed
    /// `$TMPDIR/nexterm-shell-integration/<shell>`. On Linux that is inside a
    /// world-writable /tmp, so another local account could plant the directory
    /// and have every NexTerm terminal source their code; and one path shared
    /// by every caller is what made this very suite race itself under cargo's
    /// parallel harness.
    #[test]
    fn integration_dirs_are_private_and_never_shared_between_calls() {
        let a = integration_dir("zsh").unwrap();
        let b = integration_dir("zsh").unwrap();
        assert_ne!(a, b, "two calls handed out the same directory");
        assert!(a.exists() && b.exists());

        let pid = std::process::id().to_string();
        for dir in [&a, &b] {
            let parent = dir.parent().unwrap().file_name().unwrap().to_string_lossy().to_string();
            assert!(parent.starts_with("nexterm-"), "unexpected parent: {parent}");
            // Followed, on unix, by a random part (see `process_dir`).
            assert!(
                parent.ends_with(&pid) || parent.contains(&format!("-{pid}-")),
                "the directory is not per-process: {parent}"
            );
        }

        #[cfg(unix)]
        {
            use std::os::unix::fs::{MetadataExt, PermissionsExt};
            // Owner-only, and this user's own real directory — at BOTH
            // levels. The per-process one sits in a shared /tmp on Linux, and
            // whoever can write in it can swap a whole <shell>-N directory,
            // rc files and all, before the shell reads them.
            let uid = unsafe { libc::getuid() };
            for dir in [&a, a.parent().unwrap()] {
                let meta = fs::symlink_metadata(dir).unwrap();
                assert!(meta.file_type().is_dir(), "{} is not a directory of its own", dir.display());
                assert_eq!(meta.uid(), uid, "{} belongs to someone else", dir.display());
                let mode = meta.permissions().mode() & 0o777;
                assert_eq!(mode, 0o700, "{} is {mode:o}, not 700", dir.display());
            }

            // and it really is per-user
            let parent = a.parent().unwrap().file_name().unwrap().to_string_lossy().to_string();
            assert!(parent.contains(&uid.to_string()), "the directory is not per-user: {parent}");
        }

        // Clean up only the two directories this case made. `a.parent()` is
        // the per-PROCESS directory every test in this run shares, and
        // removing it deleted rc files a parallel test had just written and
        // was about to read — a ~5%-of-runs flake in
        // `generates_all_four_rc_files`.
        let _ = fs::remove_dir_all(&a);
        let _ = fs::remove_dir_all(&b);
    }

    /// What another user of a shared /tmp could have put where the directory
    /// goes is refused: something already there is never taken over, and
    /// nothing passes that is not this user's own real directory with
    /// nobody else let in.
    #[cfg(unix)]
    #[test]
    fn a_directory_that_is_not_ours_alone_is_never_used() {
        use std::os::unix::fs::PermissionsExt;

        let scratch = Scratch::at(format!("nexterm-si-private-{}", std::process::id()));
        let base = scratch.path();
        create_private_dir(base).expect("a new directory is made");
        check_private_dir(base).expect("and passes the check");

        // Made by this call or not at all: one already there is refused, even
        // a private one of this user's. `create_dir_all` accepted any.
        let again = create_private_dir(base).expect_err("an existing directory was taken over");
        assert_eq!(again.kind(), std::io::ErrorKind::AlreadyExists, "{again}");

        // A symlink to a private directory — what would be planted — is
        // neither made through nor accepted.
        let target = base.join("target");
        create_private_dir(&target).unwrap();
        let link = base.join("link");
        std::os::unix::fs::symlink(&target, &link).unwrap();
        assert_eq!(create_private_dir(&link).unwrap_err().kind(), std::io::ErrorKind::AlreadyExists);
        assert!(check_private_dir(&link).is_err(), "a symlink passed for a directory");

        // Open to other users.
        let open = base.join("open");
        fs::create_dir(&open).unwrap();
        fs::set_permissions(&open, fs::Permissions::from_mode(0o755)).unwrap();
        assert!(check_private_dir(&open).is_err(), "a directory others can enter passed");

        // Not a directory.
        let file = base.join("file");
        fs::write(&file, "").unwrap();
        assert!(check_private_dir(&file).is_err(), "a file passed for a directory");

        // Someone else's: `/` is root's.
        if unsafe { libc::getuid() } != 0 {
            let err = check_private_dir(Path::new("/")).unwrap_err();
            assert!(err.to_string().contains("owned by"), "{err}");
        }
    }

    /// The per-process directory's name cannot be worked out in advance: uid
    /// and pid, for whoever looks, and then a part that is new every time.
    #[cfg(unix)]
    #[test]
    fn the_per_process_directory_has_a_name_nobody_can_make_first() {
        let scratch = Scratch::at(format!("nexterm-si-names-{}", std::process::id()));
        let base = scratch.path();
        create_private_dir(base).unwrap();

        let a = make_process_dir(base).unwrap();
        let b = make_process_dir(base).unwrap();
        assert_ne!(a, b);
        let prefix = format!("nexterm-{}-{}-", unsafe { libc::getuid() }, std::process::id());
        for dir in [&a, &b] {
            assert_eq!(dir.parent(), Some(base));
            check_private_dir(dir).expect("made private");
            let name = dir.file_name().unwrap().to_string_lossy().to_string();
            let random = name.strip_prefix(&prefix).unwrap_or_else(|| panic!("unexpected name {name}"));
            assert!(
                random.len() >= 12 && random.chars().all(|c| c.is_ascii_hexdigit()),
                "no random part in {name}"
            );
        }
    }

    /// The test's scratch folders are removed by `Scratch`, a failing test's
    /// as well: a panic inside one leaves nothing behind.
    #[test]
    fn a_scratch_folder_goes_when_its_test_fails() {
        let name = format!("nexterm-si-scratch-{}", std::process::id());
        let path = std::env::temp_dir().join(&name);
        let failed = std::panic::catch_unwind(|| {
            let scratch = Scratch::at(name.clone());
            fs::create_dir_all(scratch.path().join("sub")).unwrap();
            fs::write(scratch.path().join("sub").join("file"), "x").unwrap();
            assert!(path.join("sub").join("file").exists(), "setup: the folder was made");
            panic!("a failing assertion");
        });
        assert!(failed.is_err(), "the closure was meant to panic");
        assert!(fs::symlink_metadata(&path).is_err(), "{} was left behind", path.display());
    }

    /// The app removes its folder as it exits. No test can run the app's
    /// event loop, so this reads main.rs, as power.rs's
    /// `the_quit_path_calls_release` does.
    #[test]
    fn the_exit_event_removes_the_process_folder() {
        // The exit arm hands its cleanup to `release_on_exit`, which the
        // updater's Windows install runs too (commands/update.rs).
        let main = include_str!("../main.rs");
        let exit = &main[main.find("tauri::RunEvent::Exit = event").expect("the exit event")..];
        let exit = &exit[..exit.find('}').expect("the end of the exit arm")];
        assert!(
            exit.lines().any(|line| line.trim() == "release_on_exit(&control);"),
            "the exit arm no longer runs release_on_exit:\n{exit}"
        );
        let cleanup = &main[main.find("\npub fn release_on_exit(").expect("release_on_exit")..];
        let cleanup = &cleanup[..cleanup.find("\n}").expect("the end of release_on_exit")];
        assert!(
            cleanup.lines().any(|line| line.trim() == "pty::shell_integration::remove_process_dir();"),
            "release_on_exit no longer removes the shell-integration folder:\n{cleanup}"
        );
    }

    /// A pid no process has: a child's, after it has ended and been reaped.
    /// Checked with `kill` itself, so a pid already handed out again is not
    /// used.
    #[cfg(unix)]
    fn a_dead_pid() -> u32 {
        for _ in 0..20 {
            let mut child = std::process::Command::new("true").spawn().expect("spawn true");
            let pid = child.id();
            child.wait().expect("reap true");
            // SAFETY: signal 0 sends nothing; it only asks whether `pid` exists.
            let gone = unsafe { libc::kill(pid as libc::pid_t, 0) } == -1
                && std::io::Error::last_os_error().raw_os_error() == Some(libc::ESRCH);
            if gone {
                return pid;
            }
        }
        panic!("the pid of every reaped child was in use again");
    }

    /// A folder at `base/name` as a process and its first shell leave one: a
    /// zsh-0 folder in it with an rc file, the folder then given `mode`.
    #[cfg(unix)]
    fn plant(base: &Path, name: &str, mode: u32) -> PathBuf {
        use std::os::unix::fs::PermissionsExt;
        let dir = base.join(name);
        create_private_dir(&dir).unwrap();
        let rc = dir.join("zsh-0");
        create_private_dir(&rc).unwrap();
        fs::write(rc.join(".zshrc"), "# rc\n").unwrap();
        fs::set_permissions(&dir, fs::Permissions::from_mode(mode)).unwrap();
        dir
    }

    /// Whether `path` itself is there, a symlink included.
    #[cfg(unix)]
    fn there(path: &Path) -> bool {
        fs::symlink_metadata(path).is_ok()
    }

    /// AC10: the folder the app's shells got their rc files from is removed
    /// with everything in it, and the cache forgets it, so a shell started
    /// after that gets a new one.
    #[cfg(unix)]
    #[test]
    fn the_process_folder_is_removed_with_everything_in_it() {
        let scratch = Scratch::at(format!("nexterm-si-exit-{}", std::process::id()));
        let base = scratch.path();
        create_private_dir(base).unwrap();
        let fill = |dir: &Path| {
            let rc = dir.join("zsh-0");
            create_private_dir(&rc).unwrap();
            fs::write(rc.join(".zshrc"), "# rc\n").unwrap();
        };

        let made = make_process_dir(base).unwrap();
        fill(&made);
        remove_dir_of(&made).expect("the folder is removed");
        assert!(!there(&made), "{} is still there", made.display());

        // Through the cache the app uses.
        let cache = ProcessDir::new(false);
        let first = cache.get(base).unwrap();
        fill(&first);
        assert_eq!(cache.get(base).unwrap(), first, "one folder per process");
        cache.remove();
        assert!(!there(&first), "{} is still there", first.display());
        assert!(cache.dir.lock().unwrap().is_none(), "the removed folder is still remembered");
        let second = cache.get(base).unwrap();
        assert_ne!(second, first, "a shell started after the removal gets a new folder");
        check_private_dir(&second).expect("a private folder");
        cache.remove();
        assert!(!there(&second), "{} is still there", second.display());
        cache.remove();
        assert_eq!(fs::read_dir(base).unwrap().count(), 0, "something was left in {}", base.display());
    }

    /// What is removed is a real folder of this user's alone: never a
    /// symlink in its place, nor what that points at, nor a folder that lets
    /// others in.
    #[cfg(unix)]
    #[test]
    fn only_a_real_private_folder_is_removed() {
        let scratch = Scratch::at(format!("nexterm-si-remove-{}", std::process::id()));
        let base = scratch.path();
        create_private_dir(base).unwrap();

        let target = plant(base, "target", 0o700);
        let link = base.join("link");
        std::os::unix::fs::symlink(&target, &link).unwrap();
        assert!(remove_dir_of(&link).is_err(), "a symlink was taken for the folder");
        let is_symlink = fs::symlink_metadata(&link).is_ok_and(|meta| meta.file_type().is_symlink());
        assert!(is_symlink, "the symlink went");
        assert!(target.join("zsh-0").join(".zshrc").exists(), "what the symlink points at went");

        let open = plant(base, "open", 0o755);
        assert!(remove_dir_of(&open).is_err(), "a folder others can enter was removed");
        assert!(open.join("zsh-0").join(".zshrc").exists());
    }

    /// On Windows the folder is `%TEMP%\nexterm-<pid>`; it goes the same way,
    /// and a file in its place is left alone.
    #[cfg(windows)]
    #[test]
    fn on_windows_the_process_folder_is_removed_with_everything_in_it() {
        let scratch = Scratch::at(format!("nexterm-si-exit-{}", std::process::id()));
        let dir = scratch.path().join(format!("nexterm-{}", std::process::id()));
        fs::create_dir_all(dir.join("pwsh-0")).unwrap();
        fs::write(dir.join("pwsh-0").join("nexterm.ps1"), "# rc\n").unwrap();
        remove_dir_of(&dir).expect("the folder is removed");
        assert!(fs::symlink_metadata(&dir).is_err(), "{} is still there", dir.display());

        fs::write(&dir, "").unwrap();
        assert!(remove_dir_of(&dir).is_err(), "a file was taken for the folder");
        assert!(dir.exists());
    }

    /// AC11: the sweep takes the folder of a process that is gone, and
    /// nothing else: not a live process's (nor one whose pid belongs to
    /// another user: `kill` says EPERM), not a symlink with such a name or
    /// what it points at, not a file, not a name that is not exactly a
    /// process folder's, not a folder whose mode is not 0700, and nothing
    /// outside the folder it sweeps.
    #[cfg(unix)]
    #[test]
    fn the_sweep_removes_only_folders_of_dead_processes_of_this_user() {
        use std::os::unix::fs::PermissionsExt;

        let scratch = Scratch::at(format!("nexterm-si-sweep-{}", std::process::id()));
        let base = scratch.path();
        create_private_dir(base).unwrap();
        let outside = Scratch::at(format!("nexterm-si-sweep-outside-{}", std::process::id()));
        create_private_dir(outside.path()).unwrap();

        // SAFETY: both only read this process's own ids.
        let (uid, parent) = unsafe { (libc::getuid(), libc::getppid() as u32) };
        let own = std::process::id();
        let dead = a_dead_pid();
        let name = |pid: &dyn std::fmt::Display, random: &str| format!("nexterm-{uid}-{pid}-{random}");

        let stale = [plant(base, &name(&dead, "0123456789ab"), 0o700), plant(base, &name(&dead, "fedcba987654"), 0o700)];

        let live = [own, parent, 1].map(|pid| plant(base, &name(&pid, "0123456789ab"), 0o700));
        if uid != 0 {
            // SAFETY: as in `a_dead_pid`.
            let refused = unsafe { libc::kill(1, 0) } == -1
                && std::io::Error::last_os_error().raw_os_error() == Some(libc::EPERM);
            assert!(refused, "setup: pid 1 is another user's, so kill says EPERM");
        }

        let target = plant(outside.path(), "target", 0o700);
        let link = base.join(name(&dead, "aaaaaaaaaaaa"));
        std::os::unix::fs::symlink(&target, &link).unwrap();
        let file = base.join(name(&dead, "bbbbbbbbbbbb"));
        fs::write(&file, "").unwrap();

        // Each unlike any other name here in more than case: macOS's file
        // system ignores case.
        let other_names = [
            format!("nexterm-{uid}-{dead}"),
            name(&dead, "0123456789a"),
            name(&dead, "0123456789abc"),
            name(&dead, "ABCDEF012345"),
            name(&dead, "0123456789ag"),
            name(&dead, "0123456789ab-x"),
            format!("{}.old", name(&dead, "0123456789ab")),
            name(&format!("0{dead}"), "0123456789ab"),
            name(&format!("+{dead}"), "0123456789ab"),
            name(&0, "0123456789ab"),
            name(&2147483648u64, "0123456789ab"),
            name(&4294967296u64, "0123456789ab"),
            format!("nexterm-{}-{dead}-0123456789ab", uid + 1),
            format!("nexterm-si-home-{dead}"),
            format!("Nexterm-{uid}-{dead}-0a1b2c3d4e5f"),
            format!("xnexterm-{uid}-{dead}-0123456789ab"),
        ]
        .map(|n| plant(base, &n, 0o700));

        let modes = [(0o750, "cccccccccc01"), (0o711, "cccccccccc02"), (0o1700, "cccccccccc03")]
            .map(|(mode, random)| plant(base, &name(&dead, random), mode));
        // Owner-only, yet not 0700. Empty: the owner cannot write in it.
        let read_only = base.join(name(&dead, "dddddddddddd"));
        create_private_dir(&read_only).unwrap();
        fs::set_permissions(&read_only, fs::Permissions::from_mode(0o500)).unwrap();

        let elsewhere = plant(outside.path(), &name(&dead, "eeeeeeeeeeee"), 0o700);

        for round in 1..=2 {
            sweep_stale(base);
            for dir in &stale {
                assert!(!there(dir), "round {round}: a dead process's folder stayed: {}", dir.display());
            }
            for dir in live.iter().chain(&other_names).chain(&modes).chain([&elsewhere]) {
                assert!(dir.join("zsh-0").join(".zshrc").exists(), "round {round}: {} was swept", dir.display());
            }
            assert!(there(&read_only), "round {round}: {} was swept", read_only.display());
            let is_symlink = fs::symlink_metadata(&link).is_ok_and(|meta| meta.file_type().is_symlink());
            assert!(is_symlink, "round {round}: the symlink went");
            assert!(target.join("zsh-0").join(".zshrc").exists(), "round {round}: the symlink was followed");
            assert!(fs::symlink_metadata(&file).is_ok_and(|meta| meta.is_file()), "round {round}: the file went");
        }
    }

    /// The owner and the own-pid rules on their own. A folder another user
    /// owns cannot be made without root, so the sweep runs as if this
    /// process were that user: the name says that uid, the folder is this
    /// one's. And a process keeps its own folder even if `kill` said no one
    /// had its pid.
    #[cfg(unix)]
    #[test]
    fn the_sweep_keeps_another_users_folder_and_its_own() {
        let scratch = Scratch::at(format!("nexterm-si-sweep-as-{}", std::process::id()));
        let base = scratch.path();
        create_private_dir(base).unwrap();
        // SAFETY: as in `make_process_dir`.
        let uid = unsafe { libc::getuid() };
        let own = std::process::id();
        let dead = a_dead_pid();

        let other = uid + 1;
        let not_theirs = plant(base, &format!("nexterm-{other}-{dead}-0123456789ab"), 0o700);
        sweep_stale_as(base, other, own);
        assert!(there(&not_theirs), "a folder the sweeping user does not own was swept");

        let own_folder = plant(base, &format!("nexterm-{uid}-{dead}-0123456789ab"), 0o700);
        sweep_stale_as(base, uid, dead);
        assert!(there(&own_folder), "the sweeping process's own folder was swept");

        // Swept as itself, by any other process, it goes; the other uid's stays.
        sweep_stale_as(base, uid, own);
        assert!(!there(&own_folder), "the control folder stayed");
        assert!(there(&not_theirs));
    }

    // Test-only, so it lives here and not in `impl ProcessDir` above: an
    // attribute `#[cfg(test)]` above production code would end
    // fs::git's console-window spawn scan there (its
    // `nothing_but_tests_follows_the_first_cfg_test`).
    #[cfg(unix)]
    impl ProcessDir {
        /// Wait for the sweep this cache started, if it started one, and say
        /// which thread it ran on.
        fn wait_for_sweep(&self) -> Option<std::thread::ThreadId> {
            let handle = self.sweeper.lock().unwrap().take()?;
            let thread = handle.thread().id();
            handle.join().expect("the sweep thread panicked");
            Some(thread)
        }
    }

    /// Only the first folder a process asks for starts a sweep, and it runs
    /// on a thread of its own, not the caller's: the caller is `pty_spawn`,
    /// on a tokio worker, with other terminals waiting on the cache's lock.
    /// One asked for without the sweep (as `cargo test`'s own are) sweeps
    /// nothing. The sweep can run beside the mkdir: it never takes a folder
    /// named for the sweeping process's own pid.
    #[cfg(unix)]
    #[test]
    fn only_the_first_folder_a_process_makes_sweeps() {
        let scratch = Scratch::at(format!("nexterm-si-sweep-once-{}", std::process::id()));
        let base = scratch.path();
        create_private_dir(base).unwrap();
        // SAFETY: as in `make_process_dir`.
        let uid = unsafe { libc::getuid() };
        let dead = a_dead_pid();
        let stale = |random: &str| plant(base, &format!("nexterm-{uid}-{dead}-{random}"), 0o700);

        let first_stale = stale("0123456789ab");
        let cache = ProcessDir::new(true);
        let first = cache.get(base).unwrap();
        check_private_dir(&first).expect("the folder was made");
        let sweeper = cache.wait_for_sweep().expect("the first folder asked for started no sweep");
        assert_ne!(sweeper, std::thread::current().id(), "the sweep ran on the caller's thread");
        assert!(!there(&first_stale), "the first folder made did not sweep");
        check_private_dir(&first).expect("the sweep took the process's own folder");

        let later_stale = stale("fedcba987654");
        assert_eq!(cache.get(base).unwrap(), first);
        cache.remove();
        let second = cache.get(base).unwrap();
        assert_ne!(second, first);
        assert!(cache.wait_for_sweep().is_none(), "a folder asked for after the first started a sweep");
        assert!(there(&later_stale), "a folder made after the first swept again");

        let quiet = ProcessDir::new(false);
        quiet.get(base).unwrap();
        assert!(quiet.wait_for_sweep().is_none(), "a cache made not to sweep started a sweep");
        assert!(there(&later_stale), "a cache made not to sweep swept");

        // The next process's cache: its first folder sweeps the stale one and
        // keeps the live process's.
        let next = ProcessDir::new(true);
        let made = next.get(base).unwrap();
        next.wait_for_sweep().expect("a new sweeping cache started no sweep");
        assert!(!there(&later_stale), "a new sweeping cache did not sweep");
        check_private_dir(&made).expect("and made its folder");
        assert!(there(&second), "a live process's folder was swept");
    }
}
