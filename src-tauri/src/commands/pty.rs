use tauri::{AppHandle, State};

use crate::models::PtySessionInfo;
use crate::pty::manager::SpawnRequest;
use crate::pty::resources::ResourceUsage;
use crate::AppState;

/// The webview chooses the shell — a name `resolve_shell` looks up, or a path
/// taken as written — and the directory, which may be any directory on this
/// machine (a shell can `cd` anywhere the moment it exists); see
/// `Workspace::spawn_dir` for where it starts when that one will not do. The
/// chosen directory comes back as `PtySessionInfo::cwd`.
///
/// `strict_cwd: true` asks for that directory or no terminal: refused when it
/// is not one a terminal can start in (`Workspace::strict_spawn_dir`), and
/// the shell killed when it did not start there after all — the folder gone
/// in between. A resume from the agent session history asks this way, as
/// what it types next means "this folder's conversation". Absent or false:
/// the fallback above, as for every other terminal.
///
/// `async` here does not make the body asynchronous — it tells Tauri to run
/// this command off the IPC thread. Spawning forks a shell and writes the
/// shell-integration rc files, which is not work to do on the thread that
/// paints the window.
// Tauri takes each argument by name from the IPC call (app, state injected); one struct would change what the page sends.
#[allow(clippy::too_many_arguments)]
#[tauri::command(rename_all = "snake_case", async)]
pub fn pty_spawn(
    app: AppHandle,
    state: State<AppState>,
    cols: u16,
    rows: u16,
    cwd: Option<String>,
    // `shell` is a well-known name ("cmd", "powershell", "pwsh", "zsh", …) or a
    // path; empty or absent means the platform default.
    shell: Option<String>,
    strict_cwd: Option<bool>,
    // Settings ▸ Terminal ▸ Claude Code on the Normal Screen: whether the
    // shell gets CLAUDE_CODE_DISABLE_ALTERNATE_SCREEN=1 when it inherits no
    // such variable (src/pty/manager.rs). Absent means on.
    claude_normal_screen: Option<bool>,
    // Quiet start (bundle 7, P1): true when NexTerm will type into this shell
    // on its own — a new agent, a startup command, a resume — so it also gets
    // DISABLE_AUTO_UPDATE=true, unless inherited, and Oh My Zsh's update
    // question cannot eat what is typed (src/pty/manager.rs,
    // `quiet_start_names`). Absent means false: a plain terminal.
    auto_typed: Option<bool>,
) -> Result<PtySessionInfo, String> {
    let claude_normal_screen = claude_normal_screen != Some(false);
    let auto_typed = auto_typed == Some(true);
    if strict_cwd != Some(true) {
        let cwd = state
            .workspace
            .spawn_dir(cwd.as_deref())
            .to_string_lossy()
            .to_string();
        let request = SpawnRequest { cols, rows, cwd: Some(cwd), shell, claude_normal_screen, auto_typed };
        return state.pty_manager.spawn(app, request);
    }
    let dir = state.workspace.strict_spawn_dir(cwd.as_deref())?;
    let request = SpawnRequest { cols, rows, cwd: Some(dir.to_string_lossy().to_string()), shell, claude_normal_screen, auto_typed };
    let info = state.pty_manager.spawn(app, request)?;
    // The manager starts the shell without a directory when the one given is
    // no longer one by then, and says so with no `cwd`.
    if info.cwd.is_none() {
        let _ = state.pty_manager.kill(&info.session_id);
        return Err(format!("No terminal can start in {}: it is not a folder any more", dir.display()));
    }
    Ok(info)
}

/// Stays synchronous on purpose: the manager hands the bytes to the session's
/// writer thread and returns, so there is nothing here to block on.
#[tauri::command(rename_all = "snake_case")]
pub fn pty_write(
    state: State<AppState>,
    session_id: String,
    data: String,
) -> Result<(), String> {
    state.pty_manager.write(&session_id, &data)
}

/// The page has read `bytes` more of the session's output (src/pty/flow_gate.rs).
/// Synchronous: a lock and a notify.
#[tauri::command(rename_all = "snake_case")]
pub fn pty_ack(state: State<AppState>, session_id: String, bytes: u64) {
    state.pty_manager.ack(&session_id, bytes);
}

/// A page starting: nothing the one before it was sent is waited for.
#[tauri::command(rename_all = "snake_case")]
pub fn pty_flow_reset(state: State<AppState>) {
    state.pty_manager.flow_reset();
}

/// The terminal setting for OSC 7501, the Program Status protocol
/// (src/pty/program_status.rs): on, NexTerm answers a program's probe and
/// reports what it says as `pty-program-status`; off, it does neither. ON
/// until the page says otherwise, for every terminal, running ones included.
/// Synchronous: one store.
#[tauri::command(rename_all = "snake_case")]
pub fn pty_set_program_status(state: State<AppState>, enabled: bool) {
    state.pty_manager.set_program_status(enabled);
}

/// Reap sessions the frontend does not claim — see `PtyManager::retain_only`.
/// Async because killing a shell waits for the child in 50ms steps and a
/// reload can leave several behind.
#[tauri::command(rename_all = "snake_case", async)]
pub fn pty_retain_only(state: State<AppState>, session_ids: Vec<String>) -> Result<usize, String> {
    Ok(state.pty_manager.retain_only(&session_ids))
}

#[tauri::command(rename_all = "snake_case")]
pub fn pty_resize(
    state: State<AppState>,
    session_id: String,
    cols: u16,
    rows: u16,
) -> Result<(), String> {
    state.pty_manager.resize(&session_id, cols, rows)
}

/// Also off the IPC thread: portable-pty's `kill` waits for the child in 50ms
/// steps, and closing a group kills its terminals one after another.
#[tauri::command(rename_all = "snake_case", async)]
pub fn pty_kill(state: State<AppState>, session_id: String) -> Result<(), String> {
    state.pty_manager.kill(&session_id)
}

/// Whether the program reading a terminal has its typing hidden right now —
/// a password prompt (spec P4) — read there and then; `null` where it cannot
/// be told (Windows). What the typing guard asks right before it types on the
/// user's behalf (src/stores/terminalStore.js, `untilTypingSafe`).
#[tauri::command(rename_all = "snake_case")]
pub fn pty_input_hidden(state: State<AppState>, session_id: String) -> Result<Option<bool>, String> {
    state.pty_manager.input_hidden(&session_id)
}

/// What `pty_foreground_owner` answers.
#[derive(serde::Serialize)]
pub struct ForegroundOwner {
    /// Whether the program in the terminal's foreground runs as this user:
    /// false for `sudo`, `su` or a root shell they started; null where that
    /// cannot be told (Windows, a process gone).
    pub same_user: Option<bool>,
}

/// Who runs the program in `session_id`'s foreground, read there and then
/// (src/pty/owner.rs). What the page asks right before a control `send`
/// types into a terminal, and refuses on `same_user: false` (spec F3).
#[tauri::command(rename_all = "snake_case")]
pub fn pty_foreground_owner(state: State<AppState>, session_id: String) -> Result<ForegroundOwner, String> {
    Ok(ForegroundOwner { same_user: state.pty_manager.foreground_owner(&session_id)? })
}

/// The CPU and memory of each terminal asked about — its shell and every
/// process descended from it (src/pty/resources.rs): `{ session_id,
/// cpu_percent, memory_bytes, processes, partial }` each, `cpu_percent` null
/// on a terminal's first call and 100 for one core. A terminal that is not
/// there is left out, and so is every id past the first 1024 or longer than
/// 128 bytes (`resources::MAX_ASKED`, `MAX_ID_BYTES`). Numbers and a count
/// only: no process names, arguments or paths. The page's, not the control
/// API's.
///
/// Off the IPC thread, as listing the processes reads one file a process on
/// Linux and asks the kernel once or twice a process elsewhere.
#[tauri::command(rename_all = "snake_case", async)]
pub fn pty_resource_usage(state: State<AppState>, session_ids: Vec<String>) -> Result<Vec<ResourceUsage>, String> {
    state.pty_manager.resource_usage(&session_ids)
}

#[tauri::command(rename_all = "snake_case")]
pub fn pty_list_sessions(state: State<AppState>) -> Result<Vec<PtySessionInfo>, String> {
    Ok(state.pty_manager.list_sessions())
}
