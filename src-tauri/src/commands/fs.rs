//! Filesystem commands.
//!
//! **Every one of these that touches the disk or spawns a process is marked
//! `async`.** A plain `fn` command is `ExecutionContext::Blocking`, which
//! means it runs on the event-loop thread: while it works, the window does
//! not paint, does not scroll and does not answer. `#[tauri::command(async)]`
//! on a synchronous function moves it off that thread — onto one of the
//! async runtime's worker threads (`tokio::spawn`), not the blocking pool —
//! and that is the difference between a folder open that is instant and one
//! that looks like a crash. A body that can run for as long as a folder is
//! big (`fs_copy_path`, `fs_list_files`, `fs_read_dir`, `fs_search`,
//! `fs_delete_path`, `git_status`) or a file is (`fs_read_file`,
//! `fs_read_image`, `fs_write_file`) hands its work to the blocking pool
//! itself, so it does not hold a worker every other command shares: tokio
//! has only as many workers as the machine has cores, and once each of them
//! is held by a slow read, no other async command runs until one finishes.
//!
//! The commands that only read a `Mutex` in memory (`fs_get_root`) stay
//! blocking — dispatching those would be slower than doing them.

use crate::fs;
use crate::models::{FileNode, ImagePreview};
use crate::AppState;
use tauri::{AppHandle, State};
use tauri_plugin_dialog::DialogExt;

/// Resolve a webview-supplied path against the open folder, refusing anything
/// that escapes it (`..`, absolute paths, symlinks) — and everything while no
/// folder is open.
fn confined(state: &State<AppState>, path: &str) -> Result<String, String> {
    Ok(state.workspace.confine(path)?.to_string_lossy().to_string())
}

/// Whether `path` is the open folder itself.
fn is_root_of(workspace: &fs::Workspace, path: &std::path::Path) -> bool {
    workspace.root().is_some_and(|root| root == path)
}

/// What git says about the open folder, or `null` when it has nothing to say.
///
/// Null covers three cases that are all the same to the UI: no folder open,
/// the folder is not a repository, and `git` is not installed. None of them is
/// worth an error over a status bar decoration.
///
/// On the blocking pool, like `git_branch`: it runs `git status` and waits for
/// it, once when a folder opens and again after every burst of changes the
/// watcher sees, and a big repository or a slow drive must not hold one of
/// the async runtime's worker threads meanwhile. Only a panic of the lookup
/// itself makes it an error, which src/stores/gitStore.js reads as no status.
#[tauri::command(rename_all = "snake_case")]
pub async fn git_status(state: State<'_, AppState>) -> Result<Option<fs::git::GitStatus>, String> {
    let root = state.workspace.root();
    tauri::async_runtime::spawn_blocking(move || root.and_then(|root| fs::git::status_of(&root)))
        .await
        .map_err(|e| format!("Reading the folder's git status stopped unexpectedly: {e}"))
}

/// The branch the folder `dir` is on — a terminal's, for its row in the
/// TERMINALS side bar — as `{ branch, detached, repo }`, or `null`: not a
/// repository, no branch, or a folder that is not looked at (not absolute, on
/// another machine or a mapped network drive, through a link to either). See
/// `fs::git::branch_of`, which reads `HEAD` and never runs git.
///
/// Not confined to the open folder, for the reason `fs_path_kinds` gives:
/// a terminal can be anywhere, and its shell can read the same file. What
/// leaves here is a checked branch name and which repository folder it was
/// read in, nothing of what is in the folder.
///
/// On the blocking pool, like `fs_path_kinds`: a folder on a slow drive must
/// not hold one of the async runtime's worker threads.
#[tauri::command(rename_all = "snake_case")]
pub async fn git_branch(dir: String) -> Result<Option<fs::git::BranchInfo>, String> {
    tauri::async_runtime::spawn_blocking(move || fs::git::branch_of(&dir))
        .await
        .map_err(|e| format!("Looking up the branch stopped unexpectedly: {e}"))
}

/// The open folder's `.nexterm/commands.json`, for the command palette:
/// `{ status: "none", root? }` (no folder, or no file in it),
/// `{ status: "refused", root, reason }` (the folder is on another machine or
/// a network drive, or `.nexterm` or the file is a link),
/// `{ status: "error", root, reason }` (not a regular file, over 256 KB, not
/// UTF-8, unreadable) or `{ status: "ok", root, text, sha256 }`. `root` is the
/// folder that was read, as `fs_get_root` spells it — absent only with no
/// folder open — so the webview can drop an answer about a folder it has
/// since left. See `fs::project_commands`, which reads it the way a `HEAD` is
/// read.
///
/// No arguments: the webview cannot point it at any other file. Nothing in
/// the file is run or checked here; the webview asks before anything runs.
///
/// On the blocking pool, like `git_branch`: it runs on its own — when the
/// folder opens, when something under `.nexterm` changes, when the palette
/// opens — and a folder on a slow drive must not hold one of the async
/// runtime's worker threads.
#[tauri::command(rename_all = "snake_case")]
pub async fn project_commands_read(state: State<'_, AppState>) -> Result<fs::project_commands::ProjectCommandsFile, String> {
    let root = state.workspace.root();
    tauri::async_runtime::spawn_blocking(move || fs::project_commands::read(root.as_deref()))
        .await
        .map_err(|e| format!("Reading the folder's commands stopped unexpectedly: {e}"))
}

/// Search the open folder's files.
///
/// Confined by construction: the walk starts at the workspace root, so there
/// is no webview-supplied path to confine in the first place. Every cap lives
/// in `fs::search` and what was cut comes back in `truncated` rather than
/// being dropped quietly.
///
/// On the blocking pool, like `fs_list_files`: a search walks the folder and
/// reads its files until it reaches a cap, which takes as long as the tree is
/// big, and must not hold one of the async runtime's worker threads.
#[tauri::command(rename_all = "snake_case")]
pub async fn fs_search(
    state: State<'_, AppState>,
    query: String,
    case_sensitive: Option<bool>,
    whole_word: Option<bool>,
    regex: Option<bool>,
) -> Result<fs::search::SearchResults, String> {
    let root = fs::search::root_of(state.workspace.root())?;
    let options = fs::search::SearchOptions {
        case_sensitive: case_sensitive.unwrap_or(false),
        whole_word: whole_word.unwrap_or(false),
        regex: regex.unwrap_or(false),
    };
    tauri::async_runtime::spawn_blocking(move || fs::search::search(&root, &query, options))
        .await
        .map_err(|e| format!("The search stopped unexpectedly: {e}"))?
}

/// Every file in the open folder, for Quick Open: at most `limit` of them
/// (`DEFAULT_LIST_LIMIT` when not given), sorted, with `truncated` saying
/// whether there were more. Confined by construction, like `fs_search`: the
/// walk starts at the open folder, skips what the Explorer hides and never
/// follows a link into a folder.
///
/// Not `#[tauri::command(async)]`, for the reason `fs_copy_path` gives: a
/// walk takes as long as the tree is big, so it goes to the blocking pool
/// rather than holding one of the async runtime's worker threads, which
/// every other async command shares.
#[tauri::command(rename_all = "snake_case")]
pub async fn fs_list_files(
    state: State<'_, AppState>,
    limit: Option<usize>,
) -> Result<fs::search::FileList, String> {
    let root = fs::search::root_of(state.workspace.root())?;
    let limit = limit.unwrap_or(fs::search::DEFAULT_LIST_LIMIT);
    tauri::async_runtime::spawn_blocking(move || fs::search::list_files(&root, limit))
        .await
        .map_err(|e| format!("Listing the folder stopped unexpectedly: {e}"))
}

/// Whether a terminal asked to start in `path` would start there — the one
/// question the Settings field for a custom directory needs answered. It goes
/// through `Workspace::can_start_in`, which asks `start_dir`: the same
/// function `spawn_dir` asks for every new terminal, so the check and the
/// spawn cannot disagree.
///
/// They did in v0.6.0, when this called `Path::is_dir` on its own. That reads
/// a relative path against the process's working directory — `/` when the
/// Finder starts the app, the program folder on Windows — while the spawn
/// reads it inside the open folder. `src` was reported missing although a
/// terminal would have opened in `<open folder>/src`, and `Users` passed
/// although the terminal would have fallen back.
///
/// So it is exactly as confined as `spawn_dir`. An absolute path is not
/// confined at all: a shell can `cd` anywhere the moment it exists, so its
/// starting directory guards nothing, and refusing one here would refuse the
/// very paths this exists to check. A relative path means inside the open
/// folder, and with no folder open it means nothing, so the answer is `false`.
///
/// It reveals whether a directory exists and nothing about its contents; the
/// webview can already ask `pty_spawn` to run any executable, so this is not
/// a boundary that was holding anything.
#[tauri::command(async, rename_all = "snake_case")]
pub fn fs_dir_exists(state: State<AppState>, path: String) -> bool {
    state.workspace.can_start_in(&path)
}

/// Which of `paths` exist, and as what: `"dir"`, `"file"` or `null` each, in
/// order — the names in a terminal's output a Cmd/Ctrl+click can show in the
/// file manager (src/lib/outputPaths.js asks, one row of output at a time).
///
/// Not confined to the open folder, on purpose: `ls ~` prints names outside
/// it and that is the use case, and the shell in the same window can list
/// them anyway. It says whether a local path exists and is a folder, nothing
/// of what is in it. A path on another machine, or through a link to one, is
/// `null` without being looked at — see `fs::reveal`.
///
/// Not `#[tauri::command(async)]`, for the reason `fs_list_files` gives: a
/// name on a slow drive must not hold one of the async runtime's worker
/// threads while it is looked up. (The webview asks only while Cmd/Ctrl is
/// held over a terminal row — src/lib/revealLinks.js.)
#[tauri::command(rename_all = "snake_case")]
pub async fn fs_path_kinds(paths: Vec<String>) -> Result<Vec<Option<String>>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        fs::reveal::path_kinds(&paths).map(|kinds| kinds.into_iter().map(|kind| kind.map(str::to_string)).collect())
    })
    .await
    .map_err(|e| format!("Looking the paths up stopped unexpectedly: {e}"))?
}

/// Show `path` in the file manager: a folder opens there on macOS and
/// Windows, anything else is selected in its folder — never opened, which
/// would run a program (`fs::reveal::reveal_target` decides, `fs::reveal::show`
/// says how). Refused for a path on another machine, through a link to one,
/// a device, relative, or gone.
///
/// On the blocking pool, like `fs_path_kinds`: the lookup can wait on a slow
/// drive and the file manager's own call on the shell.
#[tauri::command(rename_all = "snake_case")]
pub async fn fs_reveal_path(path: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let (target, action) = fs::reveal::reveal_target(&path)?;
        fs::reveal::show(&target, action).map_err(|e| format!("Could not show '{path}' in the file manager: {e}"))
    })
    .await
    .map_err(|e| format!("Showing the path stopped unexpectedly: {e}"))?
}

/// Open `path` in the external editor the user set: `command`, a program and
/// its arguments (`code`, `subl -w`), split into an argument list and run
/// without a shell, the path added as one last argument
/// (`fs::external_editor`). Never the OS default app: a shell or an opener as
/// the program is refused. `path` is confined to the open folder like every
/// other file command, and refused — before anything starts — outside it or
/// with no folder open.
///
/// Returns once the editor has started; it is never waited for. On the
/// blocking pool: the first call reads the login shell's PATH
/// (`agent::search_path`), and Windows looks the program up on it.
#[tauri::command(rename_all = "snake_case")]
pub async fn fs_open_in_external_editor(
    state: State<'_, AppState>,
    command: String,
    path: String,
) -> Result<(), String> {
    let workspace = state.workspace.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let editor = fs::external_editor::prepare(&workspace, &command, &path, crate::commands::agent::search_path())?;
        fs::external_editor::spawn_detached(editor)
    })
    .await
    .map_err(|e| format!("Opening the external editor stopped unexpectedly: {e}"))?
}

/// The open folder, or `null` until one has been opened.
#[tauri::command(rename_all = "snake_case")]
pub fn fs_get_root(state: State<AppState>) -> Result<Option<String>, String> {
    Ok(state
        .workspace
        .root()
        .map(|root| root.to_string_lossy().to_string()))
}

/// Change the workspace root through a native folder picker. Besides this,
/// only `fs_set_root` moves the root, to a folder the webview names — so the
/// open folder is not a boundary against the webview, only the scope every
/// other `fs_*` command is confined to.
///
/// `async`, and the picker is the CALLBACK form, for one reason: a plain
/// `fn` command runs in `ExecutionContext::Blocking`, which is the event-loop
/// thread, and `blocking_pick_folder` documents itself as *"a blocking
/// operation, and should NOT be used when running on the main thread"*. It
/// held that thread for as long as the dialog was open, so the whole window
/// stopped painting and stopped answering the moment the user asked to open a
/// folder. macOS hid it — `NSOpenPanel` keeps pumping the event loop while it
/// is modal — and Windows did not.
///
/// `pick_folder` hands the choice back on whatever thread the dialog lives on,
/// so the result comes through a channel instead and nothing blocks anywhere.
///
/// The dialog belongs to the window that asked. Without an owner it did not
/// hold the window on Windows: unsaved edits were asked about before the
/// picker opened, and anything typed while it was open was dropped without a
/// question when the folder changed. With one, the window waits for the
/// dialog there as it already did on macOS, where the picker is now a sheet.
#[tauri::command(rename_all = "snake_case")]
pub async fn fs_pick_root(
    app: AppHandle,
    window: tauri::Window,
    state: State<'_, AppState>,
) -> Result<Option<String>, String> {
    let (tx, rx) = tokio::sync::oneshot::channel();
    app.dialog().file().set_parent(&window).pick_folder(move |picked| {
        // The receiver is only dropped if the command was cancelled, and then
        // there is nobody left to tell.
        let _ = tx.send(picked);
    });
    let Some(picked) = rx.await.map_err(|_| "Folder picker closed unexpectedly".to_string())? else {
        return Ok(None);
    };
    let path = picked
        .into_path()
        .map_err(|e| format!("Invalid folder selection: {e}"))?;
    open_root(&state.workspace, &path, |root| {
        state.fs_watcher.start_watching(app.clone(), &root.to_string_lossy())
    })
    .map(Some)
}

/// Open a folder the user has opened before, without a dialog.
///
/// Same validation as the picker: `set_root` canonicalises and refuses
/// anything that is not a directory, so a recent entry whose folder has been
/// moved or deleted comes back as an error the UI can act on rather than a
/// half-open workspace. This is the only way in besides the dialog, and it
/// still goes through the one function that decides what a root may be.
#[tauri::command(async, rename_all = "snake_case")]
pub fn fs_set_root(app: AppHandle, state: State<AppState>, path: String) -> Result<String, String> {
    open_root(&state.workspace, std::path::Path::new(&path), |root| {
        state.fs_watcher.start_watching(app.clone(), &root.to_string_lossy())
    })
}

/// Make `path` the open folder, and `watch` it.
///
/// The folder is open once `set_root` says so: every path is confined to it
/// from then on, and it is written down for the next launch. A watcher that
/// then failed to start used to fail the command as well, so the frontend
/// kept showing the folder it had while the backend refused every file of
/// it as outside the workspace. On Linux that is a folder holding one the
/// user cannot read (EACCES), or more folders than inotify may watch
/// (ENOSPC). The folder opens regardless and only does not refresh by
/// itself, which is what startup already does with a watcher that fails
/// (main.rs).
fn open_root(
    workspace: &fs::Workspace,
    path: &std::path::Path,
    watch: impl FnOnce(&std::path::Path) -> Result<(), String>,
) -> Result<String, String> {
    let root = workspace.set_root(path)?;
    if let Err(e) = watch(&root) {
        report_unwatched(&root, &e);
    }
    Ok(root.to_string_lossy().to_string())
}

/// Say that `root` opened but is not watched. stderr names the folder, as it
/// always did; the diagnostics ring keeps the fixed summary alone, because a
/// folder's name can hold spaces and no scrubber can tell where it ends
/// (failure-2 R1, the reason the ring keeps no formatted text).
fn report_unwatched(root: &std::path::Path, e: &str) {
    crate::diagnostics::report(
        crate::diagnostics::Level::Warn,
        "folder",
        "A folder watcher could not start, so changes made outside the app will not show until the folder is refreshed",
        format_args!(
            "{} is open, but changes made outside the app will not show until it is refreshed: {e}",
            root.display()
        ),
    );
}

/// A folder's entries for the Explorer, nested `max_depth` levels deep.
/// Confined like every other file command; `fs::read_dir_hierarchy` has the
/// rest.
///
/// On the blocking pool, for the reason `fs_copy_path` gives: a folder of many
/// entries, nested, or one on a slow drive, takes as long as it takes, and
/// must not hold one of the async runtime's worker threads while it is read.
#[tauri::command(rename_all = "snake_case")]
pub async fn fs_read_dir(
    state: State<'_, AppState>,
    path: String,
    max_depth: Option<usize>,
) -> Result<Vec<FileNode>, String> {
    let workspace = state.workspace.clone();
    tauri::async_runtime::spawn_blocking(move || read_dir_in(&workspace, &path, max_depth))
        .await
        .map_err(|e| format!("Reading the folder stopped unexpectedly: {e}"))?
}

/// What `confined` and `fs::read_dir_hierarchy` do, on a workspace handed in
/// rather than the app's state, so the read can move to the blocking pool.
fn read_dir_in(workspace: &fs::Workspace, path: &str, max_depth: Option<usize>) -> Result<Vec<FileNode>, String> {
    fs::read_dir_hierarchy(&workspace.confine(path)?.to_string_lossy(), max_depth)
}

/// A text file for a text tab. Confined like every other file command;
/// `fs::read_file` has the limit (`MAX_OPEN_BYTES`) and the refusals' fixed
/// words.
///
/// On the blocking pool, for the reason `fs_copy_path` gives: a file of up to
/// 50 MB, or one on a slow drive, must not hold one of the async runtime's
/// worker threads while it is read.
#[tauri::command(rename_all = "snake_case")]
pub async fn fs_read_file(state: State<'_, AppState>, path: String) -> Result<String, String> {
    let workspace = state.workspace.clone();
    tauri::async_runtime::spawn_blocking(move || read_in(&workspace, &path))
        .await
        .map_err(|e| format!("Reading the file stopped unexpectedly: {e}"))?
}

/// What `confined` and `fs::read_file` do, on a workspace handed in rather
/// than the app's state, so the read can move to the blocking pool.
fn read_in(workspace: &fs::Workspace, path: &str) -> Result<String, String> {
    fs::read_file(&workspace.confine(path)?.to_string_lossy())
}

/// An image file for an image tab, as `{ mime, data, bytes, width, height }`:
/// its bytes in base64 for a `data:` URI, the format its bytes say, and the
/// size its header declares (null for an SVG). Confined like `fs_read_file`;
/// `fs::preview::read_image` has the limits and the refusals' fixed words.
///
/// On the blocking pool, like `fs_read_file`: up to 20 MB is read and then
/// encoded.
#[tauri::command(rename_all = "snake_case")]
pub async fn fs_read_image(state: State<'_, AppState>, path: String) -> Result<ImagePreview, String> {
    let workspace = state.workspace.clone();
    tauri::async_runtime::spawn_blocking(move || image_in(&workspace, &path))
        .await
        .map_err(|e| format!("Reading the image stopped unexpectedly: {e}"))?
}

/// What `confined` does (`Workspace::confine`, then the path as a string),
/// on a workspace handed in rather than the app's state, so the tests can
/// open a folder of their own.
fn image_in(workspace: &fs::Workspace, path: &str) -> Result<ImagePreview, String> {
    fs::preview::read_image(&workspace.confine(path)?.to_string_lossy())
}

/// How many bytes the file at `path` holds. A save asks before writing over a
/// file it cannot read back, and the one it cannot read because it is too
/// large may be exactly what the tab itself last wrote — this tells which
/// (`writeTab` in src/stores/editorStore.js).
#[tauri::command(async, rename_all = "snake_case")]
pub fn fs_file_size(state: State<AppState>, path: String) -> Result<u64, String> {
    size_in(&state.workspace, &path)
}

fn size_in(workspace: &fs::Workspace, path: &str) -> Result<u64, String> {
    let resolved = workspace.confine(path)?;
    std::fs::metadata(&resolved)
        .map(|meta| meta.len())
        .map_err(|e| format!("Failed to read the size of '{path}': {e}"))
}

/// Save `content` as the file at `path`. Confined like every other file
/// command; `fs::write_file` has the rest.
///
/// On the blocking pool, like `fs_read_file`: a save writes as many bytes as
/// the file has, to a drive that may be slow, and must not hold one of the
/// async runtime's worker threads meanwhile. Two saves of one file were never
/// ordered here (attribute `async` ran each on a worker of its own); the
/// webview starts a tab's save only after its previous one has finished
/// (`saveFile` in src/stores/editorStore.js).
#[tauri::command(rename_all = "snake_case")]
pub async fn fs_write_file(state: State<'_, AppState>, path: String, content: String) -> Result<(), String> {
    let workspace = state.workspace.clone();
    tauri::async_runtime::spawn_blocking(move || write_in(&workspace, &path, &content))
        .await
        .map_err(|e| format!("Saving the file stopped unexpectedly: {e}"))?
}

fn write_in(workspace: &fs::Workspace, path: &str, content: &str) -> Result<(), String> {
    fs::write_file(&workspace.confine(path)?.to_string_lossy(), content)
}

#[tauri::command(async, rename_all = "snake_case")]
pub fn fs_create_file(state: State<AppState>, path: String) -> Result<(), String> {
    create_in(&state.workspace, &path)
}

fn create_in(workspace: &fs::Workspace, path: &str) -> Result<(), String> {
    fs::create_file(&workspace.confine(path)?.to_string_lossy())
}

#[tauri::command(async, rename_all = "snake_case")]
pub fn fs_create_dir(state: State<AppState>, path: String) -> Result<(), String> {
    fs::create_dir(&confined(&state, &path)?)
}

/// Rename or move a path. Both ends are confined, so this cannot be used to
/// lift a file out of the workspace or pull one in.
///
/// Both are confined as entries (`confine_entry`): renaming a link renames
/// the link, and a new name that differs only in case or Unicode
/// normalization reaches `rename_path` as typed rather than as the spelling
/// already on disk.
#[tauri::command(async, rename_all = "snake_case")]
pub fn fs_rename_path(state: State<AppState>, from: String, to: String) -> Result<(), String> {
    rename_in(&state.workspace, &from, &to)
}

fn rename_in(workspace: &fs::Workspace, from: &str, to: &str) -> Result<(), String> {
    let from_abs = workspace.confine_entry(from)?;
    let to_abs = workspace.confine_entry(to)?;
    if is_root_of(workspace, &from_abs) || is_root_of(workspace, &to_abs) {
        return Err("Refusing to rename the workspace root".to_string());
    }
    fs::rename_path(&from_abs.to_string_lossy(), &to_abs.to_string_lossy())
}

/// Delete a file, a folder or a link. Confined as an entry, so deleting a
/// link removes the link — including one that leads out of the open folder —
/// and never what it leads to.
///
/// `trash: true` moves it to the Trash (the Recycle Bin on Windows) instead —
/// the same entry, found the same way, so every guard of a permanent delete
/// holds for it too. A move that cannot be made fails with "Not moved to the
/// …" (`fs::trash`) and deletes nothing; whether to delete for good then is
/// the user's to say, and the Explorer asks. Absent, as from callers before
/// the setting existed, it is the permanent delete.
///
/// On the blocking pool, like `fs_copy_path`: a recursive delete takes as
/// long as the folder is big, and a move to the bin waits for the system's
/// own call, so neither may hold one of the async runtime's worker threads.
#[tauri::command(rename_all = "snake_case")]
pub async fn fs_delete_path(
    state: State<'_, AppState>,
    path: String,
    recursive: Option<bool>,
    trash: Option<bool>,
) -> Result<(), String> {
    let workspace = state.workspace.clone();
    let recursive = recursive.unwrap_or(false);
    tauri::async_runtime::spawn_blocking(move || {
        if trash.unwrap_or(false) {
            trash_in(&workspace, &path, recursive, fs::trash::move_to_bin)
        } else {
            delete_in(&workspace, &path, recursive)
        }
    })
    .await
    .map_err(|e| format!("The delete stopped unexpectedly: {e}"))?
}

/// The entry a delete acts on: confined as an entry, and never the open
/// folder itself, which the IPC surface must not be able to delete.
fn entry_to_delete(workspace: &fs::Workspace, path: &str) -> Result<std::path::PathBuf, String> {
    let target = workspace.confine_entry(path)?;
    if is_root_of(workspace, &target) {
        return Err("Refusing to delete the workspace root".to_string());
    }
    Ok(target)
}

fn delete_in(workspace: &fs::Workspace, path: &str, recursive: bool) -> Result<(), String> {
    fs::delete_path(&entry_to_delete(workspace, path)?.to_string_lossy(), recursive)
}

/// `delete_in`, to the bin: the entry is handed to `mover` — the system's
/// bin in the app, a stand-in in the tests, which must never fill the real
/// Trash of the machine they run on.
fn trash_in(
    workspace: &fs::Workspace,
    path: &str,
    recursive: bool,
    mover: impl FnOnce(&std::path::Path) -> Result<(), String>,
) -> Result<(), String> {
    fs::trash::trash_path(&entry_to_delete(workspace, path)?, recursive, mover)
}

/// Copy a file or a folder to a new name — the Explorer's paste. `from` is
/// confined like a read, so a link is copied as what it points at; `to` is
/// confined as the new entry, and an existing one is refused before anything
/// is written. `fs::copy_path` has the rest.
///
/// Not `#[tauri::command(async)]` like its neighbours. That attribute takes a
/// body off the event-loop thread but runs it on one of the async runtime's
/// worker threads (tauri's `respond_async_serialized` hands it to
/// `tokio::spawn`), which every other async command shares. A stat is over
/// before that matters; a copy takes as long as the folder is big, so it goes
/// to the blocking pool, which grows for this — and so do the reads of a
/// whole file (`fs_read_file`, `fs_read_image`) and its save
/// (`fs_write_file`), which take as long as the file is big, and the walks of
/// a folder (`fs_read_dir`, `fs_search`, a recursive `fs_delete_path`, and
/// `git_status`, which waits for `git status`).
#[tauri::command(rename_all = "snake_case")]
pub async fn fs_copy_path(state: State<'_, AppState>, from: String, to: String) -> Result<(), String> {
    let workspace = state.workspace.clone();
    tauri::async_runtime::spawn_blocking(move || copy_in(&workspace, &from, &to))
        .await
        .map_err(|e| format!("The copy stopped unexpectedly: {e}"))?
}

fn copy_in(workspace: &fs::Workspace, from: &str, to: &str) -> Result<(), String> {
    let from_abs = workspace.confine(from)?;
    let to_abs = workspace.confine_entry(to)?;
    fs::copy_path(&from_abs, &to_abs)
}


/// The dispatch these commands are compiled with, which nothing at runtime
/// can observe.
///
/// A command that reads the disk from the event-loop thread does not fail, it
/// just freezes the window for as long as it takes — so there is no assertion
/// to make from inside a running app, and CI would never notice. What decides
/// it is one word in an attribute, and that word is what this reads back.
#[cfg(test)]
mod dispatch_tests {
    /// Commands that touch the disk or spawn a process, and so must never run
    /// on the event-loop thread.
    const MUST_BE_ASYNC: &[&str] = &[
        "git_status",
        "git_branch",
        "project_commands_read",
        "fs_search",
        "fs_list_files",
        "fs_read_dir",
        "fs_read_file",
        "fs_read_image",
        "fs_write_file",
        "fs_create_file",
        "fs_create_dir",
        "fs_rename_path",
        "fs_delete_path",
        "fs_copy_path",
        "fs_set_root",
        "fs_pick_root",
        "fs_dir_exists",
        "fs_path_kinds",
        "fs_reveal_path",
    ];

    fn source() -> String {
        std::fs::read_to_string(
            std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
                .join("src")
                .join("commands")
                .join("fs.rs"),
        )
        .expect("commands/fs.rs is readable")
    }

    /// Every `#[tauri::command…]` in the file, as (attribute line, fn name,
    /// runs-off-the-event-loop-thread).
    ///
    /// There are two ways to get off that thread and both count: `async` in
    /// the attribute, which moves a synchronous body to one of the async
    /// runtime's worker threads (not the blocking pool), and a genuinely
    /// `async fn`, whose asyncness the macro detects by itself. Which of the
    /// `async fn`s hand their work to the blocking pool is checked below.
    fn commands(src: &str) -> Vec<(String, String, bool)> {
        let lines: Vec<&str> = src.lines().collect();
        let mut found = Vec::new();
        for (i, line) in lines.iter().enumerate() {
            if !line.trim_start().starts_with("#[tauri::command") {
                continue;
            }
            let signature = lines[i + 1..]
                .iter()
                .find(|l| l.contains("fn "))
                .unwrap_or_else(|| panic!("no fn after the attribute on line {}", i + 1));
            let name = signature
                .split("fn ")
                .nth(1)
                .and_then(|rest| rest.split(['(', '<']).next())
                .expect("a command has a name")
                .trim()
                .to_string();
            let off_thread =
                line.contains("async") || signature.contains("async fn");
            found.push((line.trim().to_string(), name, off_thread));
        }
        found
    }

    #[test]
    fn nothing_that_touches_the_disk_runs_on_the_event_loop_thread() {
        let src = source();
        let found = commands(&src);
        assert!(!found.is_empty(), "no commands found — did the file move?");

        for name in MUST_BE_ASYNC {
            let (attribute, _, off_thread) = found
                .iter()
                .find(|(_, n, _)| n == name)
                .unwrap_or_else(|| panic!("{name} is gone from commands/fs.rs"));
            assert!(
                *off_thread,
                "{name} would run on the event-loop thread and freeze the window \
                 for as long as it takes: {attribute}"
            );
        }
    }

    /// A new command is async until someone has thought about it, not after.
    #[test]
    fn every_command_here_is_accounted_for() {
        const MAY_BE_BLOCKING: &[&str] = &["fs_get_root"];
        for (_, name, off_thread) in commands(&source()) {
            if off_thread || MAY_BE_BLOCKING.contains(&name.as_str()) {
                continue;
            }
            panic!(
                "{name} is neither async nor listed as cheap enough to run on the \
                 event-loop thread. If it only reads memory, add it to \
                 MAY_BE_BLOCKING; otherwise mark it `#[tauri::command(async, …)]`."
            );
        }
    }

    /// `async` in the attribute moves a body onto the async runtime's worker
    /// threads, not the blocking pool. A copy runs for as long as the folder
    /// is big, and so does listing every file in it, so `fs_copy_path` and
    /// `fs_list_files` hand their work to the blocking pool themselves, and
    /// turning either into an attribute-`async` command would quietly undo
    /// that. The same for the two the pointer reaches in a terminal's output,
    /// `fs_path_kinds` and `fs_reveal_path`: a name on a slow drive waits —
    /// and for `git_branch`, asked about every terminal's folder, and
    /// `project_commands_read`, asked on every change under `.nexterm`. And
    /// for the reads of a whole file, `fs_read_file` (up to 50 MB) and
    /// `fs_read_image` (up to 20 MB, then encoded), which take as long as the
    /// file is big. And for the Explorer's folder read `fs_read_dir`, the
    /// search over the folder `fs_search`, the save `fs_write_file`, the
    /// delete `fs_delete_path` (a whole folder, or a wait on the system's
    /// bin) and `git_status`, which waits for `git status` in a repository of
    /// any size.
    #[test]
    fn the_copy_and_the_listing_run_on_the_blocking_pool() {
        let src = source();
        for name in [
            "fs_copy_path",
            "fs_list_files",
            "fs_path_kinds",
            "fs_reveal_path",
            "git_branch",
            "project_commands_read",
            "fs_read_file",
            "fs_read_image",
            "fs_read_dir",
            "fs_search",
            "fs_write_file",
            "fs_delete_path",
            "git_status",
        ] {
            // By line, so a checkout with CRLF endings reads the same, and
            // from a line that starts with the signature, so this test's own
            // text is never taken for it.
            let signature = format!("pub async fn {name}");
            let body: Vec<&str> = src
                .lines()
                .skip_while(|line| !line.starts_with(&signature))
                .take_while(|line| line.trim_end() != "}")
                .collect();
            assert!(!body.is_empty(), "{name} is gone, or no longer an async fn");
            assert!(
                body.iter().any(|line| line.contains("spawn_blocking")),
                "{name} must run its work through spawn_blocking:\n{}",
                body.join("\n")
            );
        }
    }

    /// v0.5.2 and earlier used the dialog plugin's blocking picker from a
    /// blocking command. The plugin's own documentation says not to: "This is
    /// a blocking operation, and should *NOT* be used when running on the main
    /// thread." It held the event loop for as long as the dialog was open.
    ///
    /// Comments are stripped before the check, or this one would trip it.
    #[test]
    fn the_folder_picker_is_never_the_blocking_one() {
        let src = source();
        let code: String = src
            .lines()
            .filter(|l| !l.trim_start().starts_with("//"))
            .collect::<Vec<_>>()
            .join("\n");
        assert!(
            !code.contains(concat!("blocking_", "pick_folder")),
            "use the callback form `pick_folder(|picked| …)`; the blocking one \
             freezes the window while the dialog is open"
        );
        assert!(
            src.contains("pub async fn fs_pick_root"),
            "fs_pick_root has to be async to await the picker's answer"
        );
        // Found in review: with no owner, the picker did not hold the window
        // on Windows, and edits typed while it was open were dropped.
        assert!(
            code.contains(".file().set_parent(&window).pick_folder("),
            "the folder picker has to belong to the window that asked"
        );
    }
}

/// Delete, rename, copy, save and New File as the commands run them —
/// confinement included — on real folders.
///
/// The functions in `crate::fs` were tested on their own, with paths handed
/// straight to them. That missed the ways confinement used to change what
/// they were given: a link was resolved to the file it points at before
/// `delete_path` ever saw it, a new name was resolved to the existing
/// entry's spelling before `rename_path` saw it, and a link to nothing was
/// passed to `write_file` as a name still free.
#[cfg(test)]
mod entry_tests {
    use super::{copy_in, create_in, delete_in, image_in, read_dir_in, read_in, rename_in, size_in, write_in};
    use crate::fs::Workspace;
    use std::fs;
    use std::path::{Path, PathBuf};
    use crate::test_scratch::Scratch;

    /// Bytes that are not UTF-8. The paste `fs_copy_path` replaces decoded
    /// every file as text and stopped at the first of these.
    const PNG: &[u8] = &[0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0xff, 0xfe, 0x00];

    /// A folder of its own, opened as the workspace. Sharing one fixed path
    /// between tests is what made the shell-integration suite flaky under
    /// cargo's parallel harness.
    /// Removed when the test ends, a failing one too.
    fn open_folder(tag: &str) -> (Workspace, Scratch) {
        let dir = Scratch::new(format!("nexterm-entry-{tag}-{}", std::process::id()));
        let workspace = Workspace::new();
        let root = workspace.set_root(&dir).unwrap();
        (workspace, dir.seen_as(root))
    }

    /// A folder beside the workspace, holding one file the tests must never
    /// be able to reach.
    fn outside_folder(tag: &str) -> Scratch {
        let dir = Scratch::new(format!("nexterm-entry-outside-{tag}-{}", std::process::id()));
        fs::write(dir.join("secret.txt"), "secret").unwrap();
        // The spelling `Workspace` uses: no `\\?\` on Windows.
        let canonical = dunce::canonicalize(dir.path()).unwrap();
        dir.seen_as(canonical)
    }

    fn s(path: &Path) -> String {
        path.to_string_lossy().to_string()
    }

    /// The names a folder lists, exactly as stored: an NFC and an NFD
    /// spelling of one name are different strings here.
    fn names_in(dir: &Path) -> Vec<String> {
        let mut names: Vec<String> = fs::read_dir(dir)
            .unwrap()
            .map(|entry| entry.unwrap().file_name().into_string().unwrap())
            .collect();
        names.sort();
        names
    }

    /// Every entry under `dir` by relative path, with a file's bytes, a link's
    /// target, or nothing more for a folder — enough to tell a copy from its
    /// original by anything but timestamps.
    fn tree_of(dir: &Path) -> Vec<(PathBuf, String)> {
        let mut found = Vec::new();
        let mut pending = vec![dir.to_path_buf()];
        while let Some(folder) = pending.pop() {
            for entry in fs::read_dir(&folder).unwrap() {
                let entry = entry.unwrap();
                let path = entry.path();
                let kind = entry.file_type().unwrap();
                let what = if kind.is_symlink() {
                    format!("link to {}", fs::read_link(&path).unwrap().display())
                } else if kind.is_dir() {
                    pending.push(path.clone());
                    "folder".to_string()
                } else {
                    format!("file {:?}", fs::read(&path).unwrap())
                };
                found.push((path.strip_prefix(dir).unwrap().to_path_buf(), what));
            }
        }
        found.sort();
        found
    }

    fn write_at(path: &Path, bytes: &[u8]) {
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, bytes).unwrap();
    }

    #[cfg(unix)]
    fn is_link(path: &Path) -> bool {
        path.symlink_metadata().is_ok_and(|m| m.file_type().is_symlink())
    }

    #[cfg(unix)]
    fn link(target: impl AsRef<Path>, at: &Path) {
        std::os::unix::fs::symlink(target, at).unwrap();
    }

    /// `AGENTS.md -> CLAUDE.md`, the usual agent-docs layout. Deleting
    /// AGENTS.md used to delete CLAUDE.md and leave AGENTS.md dangling.
    #[cfg(unix)]
    #[test]
    fn deleting_a_link_to_a_file_deletes_the_link_and_not_the_file() {
        let (workspace, root) = open_folder("del-file-link");
        fs::write(root.join("CLAUDE.md"), "the real notes").unwrap();
        link("CLAUDE.md", &root.join("AGENTS.md"));

        delete_in(&workspace, &s(&root.join("AGENTS.md")), false).unwrap();

        assert!(root.join("AGENTS.md").symlink_metadata().is_err(), "the link is still there");
        assert_eq!(fs::read_to_string(root.join("CLAUDE.md")).unwrap(), "the real notes");
        let _ = fs::remove_dir_all(&root);
    }

    /// The Explorer shows a link to a folder as a folder and so asks for a
    /// recursive delete. That used to be `remove_dir_all` on the real tree.
    #[cfg(unix)]
    #[test]
    fn deleting_a_link_to_a_folder_never_touches_the_folder() {
        let (workspace, root) = open_folder("del-dir-link");
        let real = root.join("packages").join("shared");
        fs::create_dir_all(real.join("sub")).unwrap();
        fs::write(real.join("a.txt"), "a").unwrap();
        fs::write(real.join("sub").join("b.txt"), "b").unwrap();

        for (name, recursive) in [("shared", true), ("shared-too", false)] {
            link(Path::new("packages").join("shared"), &root.join(name));
            delete_in(&workspace, name, recursive)
                .unwrap_or_else(|e| panic!("deleting the link {name} (recursive: {recursive}): {e}"));
            assert!(root.join(name).symlink_metadata().is_err(), "the link {name} is still there");
            assert_eq!(fs::read_to_string(real.join("a.txt")).unwrap(), "a", "after deleting {name}");
            assert_eq!(fs::read_to_string(real.join("sub").join("b.txt")).unwrap(), "b", "after deleting {name}");
        }
        let _ = fs::remove_dir_all(&root);
    }

    /// `exists()` follows the link, so a link whose target is gone used to
    /// be reported missing and could not be deleted at all.
    #[cfg(unix)]
    #[test]
    fn a_dangling_link_can_be_deleted() {
        let (workspace, root) = open_folder("del-dangling");
        link("no-such-file", &root.join("dangling"));

        delete_in(&workspace, "dangling", false).unwrap();

        assert!(root.join("dangling").symlink_metadata().is_err());
        let _ = fs::remove_dir_all(&root);
    }

    /// The link is inside the folder even when what it points at is not, so
    /// deleting it is allowed — and must leave what it points at alone.
    #[cfg(unix)]
    #[test]
    fn a_link_that_leads_out_of_the_folder_can_be_deleted_and_what_it_leads_to_stays() {
        let (workspace, root) = open_folder("del-out-link");
        let outside = outside_folder("del-out-link");
        link(&outside, &root.join("ext"));

        delete_in(&workspace, "ext", true).unwrap();

        assert!(root.join("ext").symlink_metadata().is_err());
        assert_eq!(fs::read_to_string(outside.join("secret.txt")).unwrap(), "secret");
        let _ = fs::remove_dir_all(&root);
        let _ = fs::remove_dir_all(&outside);
    }

    /// Only the last component is taken as named. A link earlier in the path
    /// is still resolved, so it is still no way out of the folder.
    #[cfg(unix)]
    #[test]
    fn a_folder_link_that_leads_out_is_still_no_way_out() {
        let (workspace, root) = open_folder("out-parent");
        let outside = outside_folder("out-parent");
        link(&outside, &root.join("ext"));
        fs::write(root.join("mine.txt"), "mine").unwrap();

        assert!(delete_in(&workspace, "ext/secret.txt", false).is_err(), "delete through it");
        assert!(rename_in(&workspace, "ext/secret.txt", "stolen.txt").is_err(), "rename out through it");
        assert!(rename_in(&workspace, "mine.txt", "ext/mine.txt").is_err(), "rename in through it");
        assert!(copy_in(&workspace, "ext/secret.txt", "stolen.txt").is_err(), "copy out through it");
        assert!(copy_in(&workspace, "ext", "stolen").is_err(), "copy what it leads to");
        assert!(copy_in(&workspace, "mine.txt", "ext/mine.txt").is_err(), "copy in through it");

        assert_eq!(fs::read_to_string(outside.join("secret.txt")).unwrap(), "secret");
        assert!(outside.join("mine.txt").symlink_metadata().is_err());
        assert!(root.join("stolen.txt").symlink_metadata().is_err());
        assert!(root.join("stolen").symlink_metadata().is_err());
        assert_eq!(fs::read_to_string(root.join("mine.txt")).unwrap(), "mine");
        let _ = fs::remove_dir_all(&root);
        let _ = fs::remove_dir_all(&outside);
    }

    #[test]
    fn dot_dot_is_still_no_way_out() {
        let (workspace, root) = open_folder("dotdot");
        let outside = outside_folder("dotdot");
        fs::create_dir_all(root.join("inner")).unwrap();
        fs::write(root.join("mine.txt"), "mine").unwrap();
        let escape = format!("../{}/secret.txt", outside.file_name().unwrap().to_string_lossy());

        assert!(delete_in(&workspace, &escape, false).is_err());
        assert!(delete_in(&workspace, &format!("inner/../{escape}"), false).is_err());
        assert!(rename_in(&workspace, &escape, "stolen.txt").is_err());
        assert!(rename_in(&workspace, "mine.txt", "../nexterm-entry-escaped.txt").is_err());
        assert!(copy_in(&workspace, &escape, "stolen.txt").is_err());
        assert!(copy_in(&workspace, "mine.txt", "../nexterm-entry-escaped.txt").is_err());
        assert!(copy_in(&workspace, "mine.txt", &s(&outside.join("mine.txt"))).is_err());

        assert_eq!(fs::read_to_string(outside.join("secret.txt")).unwrap(), "secret");
        assert!(root.parent().unwrap().join("nexterm-entry-escaped.txt").symlink_metadata().is_err());
        assert!(outside.join("mine.txt").symlink_metadata().is_err());
        assert!(root.join("stolen.txt").symlink_metadata().is_err());
        let _ = fs::remove_dir_all(&root);
        let _ = fs::remove_dir_all(&outside);
    }

    #[test]
    fn the_open_folder_itself_is_still_refused() {
        let (workspace, root) = open_folder("root-itself");
        fs::create_dir_all(root.join("inner")).unwrap();

        for spelling in [s(&root), String::new(), ".".to_string(), "inner/..".to_string()] {
            let err = delete_in(&workspace, &spelling, true).unwrap_err();
            assert!(err.contains("workspace root"), "delete {spelling:?}: {err}");
            let err = rename_in(&workspace, &spelling, "elsewhere").unwrap_err();
            assert!(err.contains("workspace root"), "rename {spelling:?}: {err}");
        }
        assert!(root.join("inner").is_dir());
        let _ = fs::remove_dir_all(&root);
    }

    /// Renaming AGENTS.md used to rename CLAUDE.md, leaving AGENTS.md
    /// dangling under its old name.
    #[cfg(unix)]
    #[test]
    fn renaming_a_link_renames_the_link() {
        let (workspace, root) = open_folder("ren-link");
        fs::write(root.join("CLAUDE.md"), "notes").unwrap();
        link("CLAUDE.md", &root.join("AGENTS.md"));

        rename_in(&workspace, &s(&root.join("AGENTS.md")), &s(&root.join("AGENT.md"))).unwrap();

        assert!(is_link(&root.join("AGENT.md")), "the link itself moved");
        assert_eq!(fs::read_link(root.join("AGENT.md")).unwrap(), Path::new("CLAUDE.md"));
        assert!(root.join("AGENTS.md").symlink_metadata().is_err());
        assert_eq!(fs::read_to_string(root.join("CLAUDE.md")).unwrap(), "notes");
        let _ = fs::remove_dir_all(&root);
    }

    /// Cut and paste is a rename into another folder; it used to move the
    /// folder the link points at.
    #[cfg(unix)]
    #[test]
    fn moving_a_link_to_a_folder_moves_the_link() {
        let (workspace, root) = open_folder("mv-dir-link");
        let real = root.join("packages").join("shared");
        fs::create_dir_all(&real).unwrap();
        fs::write(real.join("a.txt"), "a").unwrap();
        fs::create_dir_all(root.join("dest")).unwrap();
        link(&real, &root.join("shared"));

        rename_in(&workspace, "shared", "dest/shared").unwrap();

        assert!(is_link(&root.join("dest").join("shared")), "the link moved");
        assert!(root.join("shared").symlink_metadata().is_err());
        assert_eq!(fs::read_to_string(real.join("a.txt")).unwrap(), "a", "the folder stayed where it was");
        let _ = fs::remove_dir_all(&root);
    }

    /// A link and the file it points at are two entries. Comparing them by
    /// where they lead calls them one, and a rename of one onto the other's
    /// name then replaces the file with the link.
    #[cfg(unix)]
    #[test]
    fn a_link_and_the_file_it_points_at_never_rename_onto_each_other() {
        let (workspace, root) = open_folder("ren-onto-target");
        fs::write(root.join("CLAUDE.md"), "notes").unwrap();
        link("CLAUDE.md", &root.join("AGENTS.md"));

        let err = rename_in(&workspace, "AGENTS.md", "CLAUDE.md").unwrap_err();
        assert!(err.contains("already exists"), "link onto its file: {err}");
        let err = rename_in(&workspace, "CLAUDE.md", "AGENTS.md").unwrap_err();
        assert!(err.contains("already exists"), "file onto its link: {err}");

        assert!(root.join("CLAUDE.md").symlink_metadata().unwrap().is_file());
        assert_eq!(fs::read_to_string(root.join("CLAUDE.md")).unwrap(), "notes");
        assert!(is_link(&root.join("AGENTS.md")));
        let _ = fs::remove_dir_all(&root);
    }

    /// The new name used to be resolved to the existing entry's spelling, so
    /// the rename was `rename(x, x)`: it succeeded and changed nothing.
    #[test]
    fn a_case_only_rename_changes_the_name() {
        let (workspace, root) = open_folder("ren-case");
        fs::write(root.join("Readme.md"), "readme").unwrap();

        rename_in(&workspace, &s(&root.join("Readme.md")), &s(&root.join("README.md"))).unwrap();

        assert_eq!(names_in(&root), vec!["README.md"]);
        assert_eq!(fs::read_to_string(root.join("README.md")).unwrap(), "readme");
        let _ = fs::remove_dir_all(&root);
    }

    /// macOS folds the precomposed and decomposed spellings of 한 into one
    /// name, the same way it folds case.
    #[test]
    fn a_normalization_only_rename_changes_the_name() {
        let (workspace, root) = open_folder("ren-nfd");
        let nfc = "\u{d55c}.txt";
        let nfd = "\u{1112}\u{1161}\u{11ab}.txt";
        fs::write(root.join(nfc), "korean").unwrap();

        rename_in(&workspace, nfc, nfd).unwrap();

        assert_eq!(names_in(&root), vec![nfd.to_string()]);
        assert_eq!(fs::read_to_string(root.join(nfd)).unwrap(), "korean");
        let _ = fs::remove_dir_all(&root);
    }

    /// Keeping the new name as typed must not let it land on a DIFFERENT
    /// entry the folder files under that name.
    #[test]
    fn a_rename_onto_another_entry_spelled_in_another_case_is_refused() {
        let (workspace, root) = open_folder("ren-case-other");
        fs::write(root.join("a.txt"), "a").unwrap();
        fs::write(root.join("b.txt"), "b").unwrap();
        let folds_case = root.join("B.TXT").symlink_metadata().is_ok();

        let result = rename_in(&workspace, "a.txt", "B.TXT");

        if folds_case {
            let err = result.unwrap_err();
            assert!(err.contains("already exists"), "{err}");
            assert_eq!(names_in(&root), vec!["a.txt", "b.txt"]);
            assert_eq!(fs::read_to_string(root.join("b.txt")).unwrap(), "b");
        } else {
            // On a volume that tells case apart, B.TXT is simply a new name.
            result.unwrap();
            assert_eq!(names_in(&root), vec!["B.TXT", "b.txt"]);
        }
        assert_eq!(fs::read_to_string(root.join("b.txt")).unwrap(), "b");
        let _ = fs::remove_dir_all(&root);
    }

    #[cfg(unix)]
    #[test]
    fn a_case_only_rename_of_a_link_renames_the_link() {
        let (workspace, root) = open_folder("ren-link-case");
        fs::write(root.join("target.txt"), "target").unwrap();
        link("target.txt", &root.join("Link"));

        rename_in(&workspace, "Link", "LINK").unwrap();

        assert_eq!(names_in(&root), vec!["LINK", "target.txt"]);
        assert!(is_link(&root.join("LINK")));
        assert_eq!(fs::read_to_string(root.join("target.txt")).unwrap(), "target");
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn copying_a_file_copies_its_bytes() {
        let (workspace, root) = open_folder("copy-file");
        fs::write(root.join("logo.png"), PNG).unwrap();

        copy_in(&workspace, "logo.png", "logo copy.png").unwrap();

        assert_eq!(fs::read(root.join("logo copy.png")).unwrap(), PNG);
        assert_eq!(fs::read(root.join("logo.png")).unwrap(), PNG, "the original stays");

        // The old paste wrote the text out afresh, so a script lost its
        // executable bit.
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            fs::write(root.join("run.sh"), "#!/bin/sh\n").unwrap();
            fs::set_permissions(root.join("run.sh"), fs::Permissions::from_mode(0o755)).unwrap();
            copy_in(&workspace, "run.sh", "run copy.sh").unwrap();
            let mode = fs::metadata(root.join("run copy.sh")).unwrap().permissions().mode();
            assert_eq!(mode & 0o777, 0o755);
        }
        let _ = fs::remove_dir_all(&root);
    }

    /// Everything the Explorer hides, deeper than it lists, binary files
    /// included.
    #[test]
    fn copying_a_folder_copies_everything_in_it() {
        let (workspace, root) = open_folder("copy-folder");
        let proj = root.join("proj");
        for (rel, bytes) in [
            ("top.txt", b"top".as_slice()),
            (".git/config", b"[core]"),
            ("node_modules/pkg/index.js", b"module.exports = 1"),
            ("target/debug/app", b"\x7fELF\x02\x01"),
            ("dist/bundle.js", b"bundle"),
            (".agents/notes.md", b"notes"),
            ("a/b/c/d/e/f/g/deep.txt", b"deep"),
            ("assets/logo.png", PNG),
        ] {
            write_at(&proj.join(rel), bytes);
        }
        fs::create_dir_all(proj.join("empty")).unwrap();

        copy_in(&workspace, &s(&proj), &s(&root.join("proj copy"))).unwrap();

        let copied = tree_of(&root.join("proj copy"));
        assert_eq!(copied, tree_of(&proj));
        assert!(copied.iter().any(|(rel, _)| rel == Path::new("empty")), "an empty folder too");
        let _ = fs::remove_dir_all(&root);
    }

    /// What a save checks a file it cannot read back against: the exact
    /// number of bytes, confined like every other command.
    #[test]
    fn a_files_size_is_its_bytes_and_only_inside_the_folder() {
        let (workspace, root) = open_folder("size");
        let outside = outside_folder("size");
        fs::write(root.join("a.bin"), PNG).unwrap();
        assert_eq!(size_in(&workspace, "a.bin").unwrap(), PNG.len() as u64);
        assert!(size_in(&workspace, "missing.bin").unwrap_err().contains("missing.bin"));
        assert!(size_in(&workspace, &s(&outside.join("secret.txt"))).is_err(), "outside the open folder");
        let _ = fs::remove_dir_all(&root);
        let _ = fs::remove_dir_all(&outside);
    }

    /// A PNG's signature and IHDR chunk, which is all `fs_read_image` looks
    /// at: an image it shows, wherever it is put — so a refusal below can
    /// only be the confinement's.
    fn png_of(width: u32, height: u32) -> Vec<u8> {
        let mut bytes = b"\x89PNG\r\n\x1a\n\x00\x00\x00\x0dIHDR".to_vec();
        bytes.extend_from_slice(&width.to_be_bytes());
        bytes.extend_from_slice(&height.to_be_bytes());
        bytes.extend_from_slice(&[8, 6, 0, 0, 0, 0, 0, 0, 0]);
        bytes
    }

    /// An image tab reads through the same confinement as a text tab: inside
    /// the open folder, by a relative or an absolute path, and nowhere else.
    #[test]
    fn an_image_is_read_inside_the_open_folder_and_nowhere_else() {
        let (workspace, root) = open_folder("image");
        let outside = outside_folder("image");
        write_at(&root.join("pics").join("logo.png"), &png_of(640, 480));
        fs::write(outside.join("x.png"), png_of(16, 16)).unwrap();
        let outside_name = outside.file_name().unwrap().to_string_lossy().to_string();

        for spelling in ["pics/logo.png".to_string(), s(&root.join("pics").join("logo.png")), "pics/../pics/logo.png".to_string()] {
            let image = image_in(&workspace, &spelling).unwrap_or_else(|e| panic!("{spelling}: {e}"));
            assert_eq!((image.mime.as_str(), image.width, image.height), ("image/png", Some(640), Some(480)), "{spelling}");
        }

        // The file outside is an image `fs_read_image` would show.
        for escape in [
            "../x.png".to_string(),
            format!("../{outside_name}/x.png"),
            format!("pics/../../{outside_name}/x.png"),
            s(&outside.join("x.png")),
        ] {
            let err = image_in(&workspace, &escape).unwrap_err();
            assert!(err.contains("outside the workspace root"), "{escape}: {err}");
        }

        // The open folder itself is a folder, no image.
        for spelling in ["", ".", "pics/.."] {
            let err = image_in(&workspace, spelling).unwrap_err();
            assert!(err.starts_with("File is not an image NexTerm can show") && err.contains("not a file"), "{spelling:?}: {err}");
        }
        let err = image_in(&workspace, "pics/missing.png").unwrap_err();
        assert!(err.starts_with("File not found"), "{err}");

        // With no folder open there is nothing to confine to.
        let none_open = crate::fs::Workspace::new();
        for path in [s(&root.join("pics").join("logo.png")), "pics/logo.png".to_string(), s(&outside.join("x.png"))] {
            assert_eq!(image_in(&none_open, &path).unwrap_err(), "No folder is open", "{path}");
        }
        let _ = fs::remove_dir_all(&root);
        let _ = fs::remove_dir_all(&outside);
    }

    /// `read_in`, which `fs_read_file` runs on the blocking pool, confines
    /// as `confined` did before: inside the open folder, by a relative or an
    /// absolute path, and nowhere else.
    #[test]
    fn a_text_file_is_read_inside_the_open_folder_and_nowhere_else() {
        let (workspace, root) = open_folder("text");
        let outside = outside_folder("text");
        write_at(&root.join("docs").join("notes.md"), b"# notes\n");
        let outside_name = outside.file_name().unwrap().to_string_lossy().to_string();

        for spelling in ["docs/notes.md".to_string(), s(&root.join("docs").join("notes.md")), "docs/../docs/notes.md".to_string()] {
            let text = read_in(&workspace, &spelling).unwrap_or_else(|e| panic!("{spelling}: {e}"));
            assert_eq!(text, "# notes\n", "{spelling}");
        }

        // The file outside is text `fs_read_file` would open.
        for escape in [
            format!("../{outside_name}/secret.txt"),
            format!("docs/../../{outside_name}/secret.txt"),
            s(&outside.join("secret.txt")),
        ] {
            let err = read_in(&workspace, &escape).unwrap_err();
            assert!(err.contains("outside the workspace root"), "{escape}: {err}");
        }
        let err = read_in(&workspace, "docs/missing.md").unwrap_err();
        assert!(err.starts_with("File not found"), "{err}");

        // With no folder open there is nothing to confine to.
        let none_open = crate::fs::Workspace::new();
        for path in [s(&root.join("docs").join("notes.md")), "docs/notes.md".to_string()] {
            assert_eq!(read_in(&none_open, &path).unwrap_err(), "No folder is open", "{path}");
        }
        let _ = fs::remove_dir_all(&root);
        let _ = fs::remove_dir_all(&outside);
    }

    /// `read_dir_in`, which `fs_read_dir` runs on the blocking pool, confines
    /// as `confined` did before it moved there: a folder inside the open one,
    /// by a relative or an absolute path, nested as deep as asked, and no
    /// folder outside it, nor any with no folder open.
    #[test]
    fn a_folder_is_listed_inside_the_open_folder_and_nowhere_else() {
        let (workspace, root) = open_folder("listing");
        let outside = outside_folder("listing");
        write_at(&root.join("docs").join("deep").join("notes.md"), b"# notes\n");
        let outside_name = outside.file_name().unwrap().to_string_lossy().to_string();

        for spelling in ["docs".to_string(), s(&root.join("docs")), "docs/../docs".to_string()] {
            let nodes = read_dir_in(&workspace, &spelling, Some(3)).unwrap_or_else(|e| panic!("{spelling}: {e}"));
            let names: Vec<&str> = nodes.iter().map(|node| node.name.as_str()).collect();
            assert_eq!(names, ["deep"], "{spelling}");
            let inner: Vec<&str> = nodes[0].children.as_deref().unwrap_or_default().iter().map(|node| node.name.as_str()).collect();
            assert_eq!(inner, ["notes.md"], "{spelling}: nested as asked");
        }

        // The folder outside holds a file the Explorer would list.
        for escape in [format!("../{outside_name}"), format!("docs/../../{outside_name}"), s(&outside)] {
            let err = read_dir_in(&workspace, &escape, Some(1)).unwrap_err();
            assert!(err.contains("outside the workspace root"), "{escape}: {err}");
        }

        // With no folder open there is nothing to confine to.
        let none_open = crate::fs::Workspace::new();
        for path in [s(&root.join("docs")), "docs".to_string()] {
            assert_eq!(read_dir_in(&none_open, &path, Some(1)).unwrap_err(), "No folder is open", "{path}");
        }
        let _ = fs::remove_dir_all(&root);
        let _ = fs::remove_dir_all(&outside);
    }

    /// A link is followed, as a text tab's is, and refused when it leads out:
    /// a link to a file, a folder link earlier in the path, and a link to
    /// nothing. A link to an image inside the folder is that image.
    #[cfg(unix)]
    #[test]
    fn an_image_behind_a_link_that_leads_out_is_refused() {
        let (workspace, root) = open_folder("image-link");
        let outside = outside_folder("image-link");
        write_at(&root.join("pics").join("logo.png"), &png_of(640, 480));
        fs::write(outside.join("x.png"), png_of(16, 16)).unwrap();
        link(outside.join("x.png"), &root.join("ext.png"));
        link(&outside, &root.join("ext"));
        link(root.join("nothing.png"), &root.join("dangling.png"));
        link(Path::new("pics").join("logo.png"), &root.join("alias.png"));

        for (name, expected) in [
            ("ext.png", "outside the workspace root"),
            ("ext/x.png", "outside the workspace root"),
            ("dangling.png", "broken link"),
        ] {
            let err = image_in(&workspace, name).unwrap_err();
            assert!(err.contains(expected), "{name}: {err}");
        }
        let alias = image_in(&workspace, "alias.png").unwrap();
        assert_eq!((alias.width, alias.height), (Some(640), Some(480)));
        let _ = fs::remove_dir_all(&root);
        let _ = fs::remove_dir_all(&outside);
    }

    /// Checked before anything is written: a paste can neither overwrite a
    /// file nor merge into a folder.
    #[test]
    fn a_copy_never_lands_on_something_already_there() {
        let (workspace, root) = open_folder("copy-taken");
        fs::write(root.join("a.txt"), "new").unwrap();
        fs::write(root.join("b.txt"), "KEEP").unwrap();
        write_at(&root.join("src").join("a.txt"), b"src");
        write_at(&root.join("dest").join("keep.txt"), b"KEEP");

        let err = copy_in(&workspace, "a.txt", "b.txt").unwrap_err();
        assert!(err.contains("already exists"), "{err}");
        let err = copy_in(&workspace, "src", "dest").unwrap_err();
        assert!(err.contains("already exists"), "{err}");
        if root.join("B.TXT").symlink_metadata().is_ok() {
            let err = copy_in(&workspace, "a.txt", "B.TXT").unwrap_err();
            assert!(err.contains("already exists"), "B.TXT is b.txt on this volume: {err}");
        }

        assert_eq!(fs::read_to_string(root.join("b.txt")).unwrap(), "KEEP");
        assert_eq!(names_in(&root.join("dest")), vec!["keep.txt"], "nothing merged in");
        assert_eq!(fs::read_to_string(root.join("dest").join("keep.txt")).unwrap(), "KEEP");
        let _ = fs::remove_dir_all(&root);
    }

    /// A dangling link is a name already taken; writing through it would
    /// create whatever it points at.
    #[cfg(unix)]
    #[test]
    fn a_copy_never_lands_on_a_dangling_link() {
        let (workspace, root) = open_folder("copy-dangling");
        fs::write(root.join("a.txt"), "a").unwrap();
        link("made-through-the-link.txt", &root.join("taken"));

        let err = copy_in(&workspace, "a.txt", "taken").unwrap_err();
        assert!(err.contains("already exists"), "{err}");
        assert!(root.join("made-through-the-link.txt").symlink_metadata().is_err());
        let _ = fs::remove_dir_all(&root);
    }

    /// A link whose target does not exist was taken for a name that does not
    /// exist yet: confinement let it through, and a save or a New File wrote
    /// through it — creating whatever it pointed at, outside the open folder
    /// as easily as in it.
    #[cfg(unix)]
    #[test]
    fn nothing_is_written_through_a_broken_link() {
        let (workspace, root) = open_folder("write-broken");
        let outside = outside_folder("write-broken");
        let planted = outside.join("planted.txt");
        link(&planted, &root.join("out"));
        link("missing.txt", &root.join("in"));
        link(outside.join("no-such-folder"), &root.join("gone"));

        for name in ["out", "in"] {
            assert!(write_in(&workspace, name, "x").is_err(), "saved through the link {name}");
            assert!(create_in(&workspace, name).is_err(), "created through the link {name}");
        }
        assert!(write_in(&workspace, "gone/new.txt", "x").is_err(), "saved below a link to no folder");

        assert!(planted.symlink_metadata().is_err(), "a file was made outside the folder");
        assert!(root.join("missing.txt").symlink_metadata().is_err(), "the link's target was made");
        assert!(is_link(&root.join("out")) && is_link(&root.join("in")), "the links themselves stay");
        let _ = fs::remove_dir_all(&root);
        let _ = fs::remove_dir_all(&outside);
    }

    /// Save and New File on plain files, on every platform: a New File over
    /// a file that is there refuses and leaves it as it was.
    #[test]
    fn a_save_and_a_new_file_land_in_the_folder_and_never_empty_a_file() {
        let (workspace, root) = open_folder("write-plain");

        create_in(&workspace, "notes/new.txt").unwrap();
        write_in(&workspace, "notes/new.txt", "saved").unwrap();
        let err = create_in(&workspace, "notes/new.txt").unwrap_err();

        assert!(err.contains("already exists"), "{err}");
        assert_eq!(fs::read_to_string(root.join("notes").join("new.txt")).unwrap(), "saved");
        assert!(write_in(&workspace, "../nexterm-write-escaped.txt", "x").is_err());
        assert!(create_in(&workspace, "../nexterm-write-escaped.txt").is_err());
        assert!(root.parent().unwrap().join("nexterm-write-escaped.txt").symlink_metadata().is_err());
        let _ = fs::remove_dir_all(&root);
    }

    /// A link that leads to a file in the folder is saved through, as a link
    /// opened in the editor should be; only one that leads nowhere is refused.
    #[cfg(unix)]
    #[test]
    fn a_link_to_a_file_in_the_folder_is_still_saved_through() {
        let (workspace, root) = open_folder("write-link");
        fs::write(root.join("CLAUDE.md"), "old").unwrap();
        link("CLAUDE.md", &root.join("AGENTS.md"));

        write_in(&workspace, "AGENTS.md", "new").unwrap();

        assert_eq!(fs::read_to_string(root.join("CLAUDE.md")).unwrap(), "new");
        assert!(is_link(&root.join("AGENTS.md")));
        let err = create_in(&workspace, "AGENTS.md").unwrap_err();
        assert!(err.contains("already exists"), "{err}");
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn a_copy_needs_a_source_and_a_folder_to_land_in() {
        let (workspace, root) = open_folder("copy-missing");
        fs::write(root.join("a.txt"), "a").unwrap();

        let err = copy_in(&workspace, "nope.txt", "copy.txt").unwrap_err();
        assert!(err.contains("does not exist"), "{err}");
        // A folder deleted since the Explorer looked must not come back.
        assert!(copy_in(&workspace, "a.txt", "gone/a.txt").is_err());
        assert!(root.join("gone").symlink_metadata().is_err());
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn a_folder_is_never_copied_into_itself() {
        let (workspace, root) = open_folder("copy-into-self");
        write_at(&root.join("proj").join("a.txt"), b"a");
        fs::create_dir_all(root.join("proj").join("sub")).unwrap();
        let before = tree_of(&root);

        for to in ["proj/proj copy", "proj/sub/proj copy"] {
            let err = copy_in(&workspace, "proj", to).unwrap_err();
            assert!(err.contains("inside itself"), "{to}: {err}");
        }
        let err = copy_in(&workspace, "", "proj/everything").unwrap_err();
        assert!(err.contains("inside itself"), "the open folder into one of its own: {err}");

        assert_eq!(tree_of(&root), before, "nothing was written");
        let _ = fs::remove_dir_all(&root);
    }

    /// A link the copy starts from is read through, as opening it would be.
    #[cfg(unix)]
    #[test]
    fn copying_a_link_copies_what_it_points_at() {
        let (workspace, root) = open_folder("copy-link-itself");
        fs::write(root.join("CLAUDE.md"), "notes").unwrap();
        link("CLAUDE.md", &root.join("AGENTS.md"));
        write_at(&root.join("packages").join("shared").join("a.txt"), b"a");
        link(Path::new("packages").join("shared"), &root.join("shared"));

        copy_in(&workspace, "AGENTS.md", "AGENTS copy.md").unwrap();
        copy_in(&workspace, "shared", "shared copy").unwrap();

        assert!(!is_link(&root.join("AGENTS copy.md")));
        assert_eq!(fs::read_to_string(root.join("AGENTS copy.md")).unwrap(), "notes");
        assert!(!is_link(&root.join("shared copy")));
        assert_eq!(fs::read_to_string(root.join("shared copy").join("a.txt")).unwrap(), "a");
        let _ = fs::remove_dir_all(&root);
    }

    /// Inside a copied folder links are copied as links: a loop does not copy
    /// forever, and a link out of the folder does not copy what is out there.
    #[cfg(unix)]
    #[test]
    fn links_inside_a_copied_folder_are_copied_as_links() {
        let (workspace, root) = open_folder("copy-links");
        let outside = outside_folder("copy-links");
        let proj = root.join("proj");
        write_at(&proj.join("CLAUDE.md"), b"notes");
        link("CLAUDE.md", &proj.join("AGENTS.md"));
        fs::create_dir_all(proj.join("docs")).unwrap();
        link(".", &proj.join("docs").join("loop"));
        link("..", &proj.join("docs").join("up"));
        link(&outside, &proj.join("ext"));
        link("nowhere", &proj.join("dangling"));

        copy_in(&workspace, "proj", "proj copy").unwrap();

        let copy = root.join("proj copy");
        assert_eq!(tree_of(&copy), tree_of(&proj), "the same shape, links as links");
        assert_eq!(
            copy.join("AGENTS.md").canonicalize().unwrap(),
            copy.join("CLAUDE.md").canonicalize().unwrap(),
            "a relative link points within the copy"
        );
        assert_eq!(fs::read_to_string(outside.join("secret.txt")).unwrap(), "secret");
        let _ = fs::remove_dir_all(&root);
        let _ = fs::remove_dir_all(&outside);
    }

    #[cfg(unix)]
    #[test]
    fn a_copy_that_fails_part_way_leaves_nothing_behind() {
        use std::os::unix::fs::PermissionsExt;
        let (workspace, root) = open_folder("copy-fails");
        let proj = root.join("proj");
        write_at(&proj.join("a").join("fine.txt"), b"fine");
        write_at(&proj.join("locked.txt"), b"locked");
        fs::set_permissions(proj.join("locked.txt"), fs::Permissions::from_mode(0o000)).unwrap();

        // root reads anything, so there is nothing to fail on there.
        if fs::read(proj.join("locked.txt")).is_err() {
            let err = copy_in(&workspace, "proj", "proj copy").unwrap_err();
            assert!(err.contains("locked.txt"), "{err}");
            assert!(root.join("proj copy").symlink_metadata().is_err(), "the partial copy was left");
        }

        fs::set_permissions(proj.join("locked.txt"), fs::Permissions::from_mode(0o644)).unwrap();
        let _ = fs::remove_dir_all(&root);
    }

    /// A FIFO has no bytes of its own and opening one waits for a writer, so
    /// a copy that tried would hang the paste for good. The copy runs on a
    /// thread with a deadline, so that comes out as a failure rather than a
    /// suite that never finishes.
    #[cfg(unix)]
    #[test]
    fn a_fifo_in_a_copied_folder_is_left_out_and_never_waited_on() {
        use std::os::unix::ffi::OsStrExt;
        let (workspace, root) = open_folder("copy-fifo");
        write_at(&root.join("proj").join("a.txt"), b"a");
        let fifo = std::ffi::CString::new(root.join("proj").join("pipe").as_os_str().as_bytes()).unwrap();
        // SAFETY: a NUL-terminated path that outlives the call.
        assert_eq!(unsafe { libc::mkfifo(fifo.as_ptr(), 0o644) }, 0, "premise: a FIFO to copy past");

        let (done, finished) = std::sync::mpsc::channel();
        std::thread::spawn(move || {
            let _ = done.send(copy_in(&workspace, "proj", "proj copy"));
        });
        let copied = finished
            .recv_timeout(std::time::Duration::from_secs(20))
            .expect("the copy is still waiting on the FIFO");

        copied.unwrap();
        assert_eq!(names_in(&root.join("proj copy")), vec!["a.txt"]);
        let _ = fs::remove_dir_all(&root);
    }

    // ---- Delete, to the Trash -------------------------------------------
    //
    // `trash_in` is `delete_in` with the entry handed to a mover. These run it
    // with a stand-in bin — a folder of the test's own that the entry is
    // renamed into, as a link is renamed: the link itself. The system's bin
    // is never called from the suite: on macOS and Linux it is the Trash of
    // whoever runs the tests, and every run would leave its leftovers there.
    // What the crate does with links was checked by hand instead, on a
    // scratch volume (src/fs/trash.rs).

    /// The stand-in bin: what it was handed, in order, each moved inside it.
    struct Bin {
        /// Removed when the test ends, a failing one too.
        dir: Scratch,
        took: std::cell::RefCell<Vec<PathBuf>>,
    }

    impl Bin {
        fn new(tag: &str) -> Bin {
            let dir = Scratch::new(format!("nexterm-bin-{tag}-{}", std::process::id()));
            Bin { dir, took: Default::default() }
        }

        fn mover(&self) -> impl FnOnce(&Path) -> Result<(), String> + '_ {
            move |path: &Path| {
                self.took.borrow_mut().push(path.to_path_buf());
                let into = self.dir.join(self.took.borrow().len().to_string());
                fs::rename(path, into).map_err(|e| e.to_string())
            }
        }

        fn took(&self) -> Vec<PathBuf> {
            self.took.borrow().clone()
        }
    }

    impl Drop for Bin {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.dir);
        }
    }

    /// `AGENTS.md -> CLAUDE.md`, and a link to a folder the Explorer shows as
    /// a folder and so trashes "recursively": each goes to the bin as the
    /// link it is, and what it points at stays.
    #[cfg(unix)]
    #[test]
    fn trashing_a_link_takes_the_link_and_never_what_it_points_at() {
        let (workspace, root) = open_folder("trash-links");
        let bin = Bin::new("trash-links");
        fs::write(root.join("CLAUDE.md"), "the real notes").unwrap();
        link("CLAUDE.md", &root.join("AGENTS.md"));
        let real = root.join("packages").join("shared");
        write_at(&real.join("a.txt"), b"a");
        link(Path::new("packages").join("shared"), &root.join("shared"));
        let outside = outside_folder("trash-links");
        link(&outside, &root.join("ext"));

        let moved = [
            super::trash_in(&workspace, "AGENTS.md", false, bin.mover()),
            super::trash_in(&workspace, "shared", true, bin.mover()),
            super::trash_in(&workspace, &s(&root.join("ext")), true, bin.mover()),
        ];
        for result in &moved {
            if crate::fs::trash::LINKS_GO_TO_BIN {
                assert_eq!(result, &Ok(()));
            } else {
                assert_eq!(result, &Err(crate::fs::trash::not_moved(crate::fs::trash::link_not_moved())));
            }
        }

        if crate::fs::trash::LINKS_GO_TO_BIN {
            // macOS: to the Trash, as links.
            for name in ["AGENTS.md", "shared", "ext"] {
                assert!(root.join(name).symlink_metadata().is_err(), "the link {name} is still there");
            }
            assert_eq!(bin.took(), vec![root.join("AGENTS.md"), root.join("shared"), root.join("ext")]);
            for i in 1..=3 {
                assert!(is_link(&bin.dir.join(i.to_string())), "the bin got what link {i} points at");
            }
        } else {
            // Elsewhere: never handed to the system, nor removed unasked —
            // the move fails, and the Explorer asks about a permanent delete.
            assert_eq!(bin.took(), Vec::<PathBuf>::new());
            for name in ["AGENTS.md", "shared", "ext"] {
                assert!(is_link(&root.join(name)), "the link {name} was removed unasked");
            }
        }
        assert_eq!(fs::read_to_string(root.join("CLAUDE.md")).unwrap(), "the real notes");
        assert_eq!(fs::read_to_string(real.join("a.txt")).unwrap(), "a");
        assert_eq!(fs::read_to_string(outside.join("secret.txt")).unwrap(), "secret");
        let _ = fs::remove_dir_all(&root);
        let _ = fs::remove_dir_all(&outside);
    }

    /// Every way out of the open folder a permanent delete refuses, the bin
    /// refuses too — and is never handed anything.
    #[test]
    fn trashing_is_no_way_out_of_the_folder() {
        let (workspace, root) = open_folder("trash-out");
        let bin = Bin::new("trash-out");
        let outside = outside_folder("trash-out");
        fs::create_dir_all(root.join("inner")).unwrap();
        let escape = format!("../{}/secret.txt", outside.file_name().unwrap().to_string_lossy());

        for path in [escape.clone(), format!("inner/../{escape}"), s(&outside.join("secret.txt"))] {
            assert!(super::trash_in(&workspace, &path, false, bin.mover()).is_err(), "trashed {path}");
        }
        #[cfg(unix)]
        {
            link(&outside, &root.join("ext"));
            assert!(super::trash_in(&workspace, "ext/secret.txt", false, bin.mover()).is_err(), "through a link out");
        }
        assert_eq!(bin.took(), Vec::<PathBuf>::new());
        assert_eq!(fs::read_to_string(outside.join("secret.txt")).unwrap(), "secret");
        let _ = fs::remove_dir_all(&root);
        let _ = fs::remove_dir_all(&outside);
    }

    #[test]
    fn the_open_folder_itself_is_never_trashed() {
        let (workspace, root) = open_folder("trash-root");
        let bin = Bin::new("trash-root");
        fs::create_dir_all(root.join("inner")).unwrap();

        for spelling in [s(&root), String::new(), ".".to_string(), "inner/..".to_string()] {
            let err = super::trash_in(&workspace, &spelling, true, bin.mover()).unwrap_err();
            assert!(err.contains("workspace root"), "trash {spelling:?}: {err}");
        }
        assert_eq!(bin.took(), Vec::<PathBuf>::new());
        assert!(root.join("inner").is_dir());
        let _ = fs::remove_dir_all(&root);
    }

    /// Finding out where a path on another machine leads signs in to that
    /// machine; such a path is refused by its spelling, before any of that.
    #[test]
    fn a_path_on_another_machine_is_never_trashed() {
        let (workspace, root) = open_folder("trash-remote");
        let bin = Bin::new("trash-remote");
        for path in [r"\\host\share\notes.txt", "//host/share/notes.txt", r"\\?\UNC\host\share\notes.txt"] {
            let err = super::trash_in(&workspace, path, false, bin.mover()).unwrap_err();
            assert!(err.contains("another machine"), "{path}: {err}");
        }
        assert_eq!(bin.took(), Vec::<PathBuf>::new());
        let _ = fs::remove_dir_all(&root);
    }

    /// Off Windows a backslash is a character of a name. A folder named `\..`
    /// goes to the bin as itself; the folder above it, which `..` would
    /// have meant, stays.
    #[cfg(unix)]
    #[test]
    // On unix `\..` is one relative name, the point of this test; the lint takes `\` for a root everywhere.
    #[allow(clippy::join_absolute_paths)]
    fn a_name_that_starts_with_a_backslash_is_trashed_as_itself() {
        let (workspace, root) = open_folder("trash-backslash");
        let bin = Bin::new("trash-backslash");
        let acme = root.join("com").join("acme");
        write_at(&acme.join("keep.txt"), b"keep");
        write_at(&acme.join("\\..").join("inside.txt"), b"inside");

        super::trash_in(&workspace, &s(&acme.join("\\..")), true, bin.mover()).unwrap();

        assert_eq!(bin.took(), vec![acme.join("\\..")]);
        assert_eq!(fs::read_to_string(acme.join("keep.txt")).unwrap(), "keep");
        assert_eq!(names_in(&acme), vec!["keep.txt"]);
        let _ = fs::remove_dir_all(&root);
    }

    /// Review B9: a space at either end of a name is part of it on macOS and
    /// Linux. The path used to be trimmed on its way in, so `notes ` was
    /// `notes`, the file beside it — and that was the one deleted. (Windows
    /// itself drops a trailing space from a name, so no such file is made
    /// there.)
    #[cfg(unix)]
    #[test]
    fn a_name_with_a_space_at_either_end_is_that_name_and_no_other() {
        let (workspace, root) = open_folder("spaces");
        let bin = Bin::new("spaces");
        for name in ["notes", "notes ", " notes"] {
            fs::write(root.join(name), name).unwrap();
        }

        delete_in(&workspace, &s(&root.join("notes ")), false).unwrap();
        assert_eq!(names_in(&root), vec![" notes", "notes"], "deleting `notes ` deleted another file");
        super::trash_in(&workspace, " notes", false, bin.mover()).unwrap();
        assert_eq!(bin.took(), vec![root.join(" notes")]);
        assert_eq!(names_in(&root), vec!["notes"]);

        fs::write(root.join("notes "), "spaced").unwrap();
        assert_eq!(size_in(&workspace, &s(&root.join("notes "))).unwrap(), 6, "read the wrong file");
        write_in(&workspace, "notes ", "rewritten").unwrap();
        assert_eq!(fs::read_to_string(root.join("notes")).unwrap(), "notes", "wrote over the wrong file");
        assert_eq!(fs::read_to_string(root.join("notes ")).unwrap(), "rewritten");
        let _ = fs::remove_dir_all(&root);
    }

    /// Second review, N1, on Windows itself: `<folder>\. ` and the like are
    /// the open folder to Windows, and neither delete may reach it.
    #[cfg(windows)]
    #[test]
    fn the_open_folder_is_never_deleted_under_a_name_windows_drops() {
        let (workspace, root) = open_folder("windows-drops");
        let bin = Bin::new("windows-drops");
        fs::write(root.join("keep.txt"), "keep").unwrap();
        for name in [". ", " ", "...", ". ."] {
            let spelling = format!(r"{}\{name}", s(&root));
            assert!(delete_in(&workspace, &spelling, true).is_err(), "deleted {spelling:?}");
            assert!(super::trash_in(&workspace, &spelling, true, bin.mover()).is_err(), "trashed {spelling:?}");
        }
        assert_eq!(bin.took(), Vec::<PathBuf>::new());
        assert_eq!(fs::read_to_string(root.join("keep.txt")).unwrap(), "keep");
        let _ = fs::remove_dir_all(&root);
    }

    /// A folder with something in it goes to the bin only when the delete
    /// asked for its contents, as a permanent delete does.
    #[test]
    fn a_full_folder_is_trashed_only_when_its_contents_were_asked_for() {
        let (workspace, root) = open_folder("trash-full");
        let bin = Bin::new("trash-full");
        write_at(&root.join("full").join("a.txt"), b"a");
        fs::create_dir_all(root.join("empty")).unwrap();

        let err = super::trash_in(&workspace, "full", false, bin.mover()).unwrap_err();
        assert!(err.contains("not empty"), "{err}");
        assert_eq!(bin.took(), Vec::<PathBuf>::new());
        super::trash_in(&workspace, "empty", false, bin.mover()).unwrap();
        super::trash_in(&workspace, "full", true, bin.mover()).unwrap();
        assert_eq!(bin.took(), vec![root.join("empty"), root.join("full")]);
        assert_eq!(fs::read(bin.dir.join("2").join("a.txt")).unwrap(), b"a");
        let _ = fs::remove_dir_all(&root);
    }

    /// The Explorer offers a permanent delete for a failure of the move, and
    /// for nothing else: a bin that says it took the entry and left it is
    /// such a failure, its own refusal is passed on as it is, and an entry
    /// that is not there is not one at all.
    #[test]
    fn only_a_move_that_did_not_happen_is_a_failure_of_the_move() {
        use crate::fs::trash::not_moved;
        let (workspace, root) = open_folder("trash-failed");
        fs::write(root.join("a.txt"), "a").unwrap();
        let prefix = not_moved("");

        let err = super::trash_in(&workspace, "a.txt", false, |_: &Path| Ok(())).unwrap_err();
        assert!(err.starts_with(&prefix) && err.contains("still there"), "{err}");
        let err = super::trash_in(&workspace, "a.txt", false, |_: &Path| Err(not_moved("no bin here"))).unwrap_err();
        assert_eq!(err, not_moved("no bin here"));
        assert_eq!(fs::read_to_string(root.join("a.txt")).unwrap(), "a", "a failed move deleted it anyway");

        let err = super::trash_in(&workspace, "gone.txt", false, |_: &Path| panic!("handed an entry that is not there")).unwrap_err();
        assert!(err.starts_with("Path does not exist"), "{err}");
        assert!(!err.starts_with(&prefix));
        let _ = fs::remove_dir_all(&root);
    }
}

/// Opening a folder, as `fs_pick_root` and `fs_set_root` both do it, with the
/// watcher stood in for: a real one only fails where the OS says no.
#[cfg(test)]
mod open_root_tests {
    use super::{open_root, report_unwatched};
    use crate::fs::Workspace;
    use std::path::Path;
    use crate::test_scratch::Scratch;

    /// Removed when the test ends, a failing one too.
    fn folder(tag: &str) -> Scratch {
        Scratch::canonical(format!("nexterm-open-root-{tag}-{}", std::process::id()))
    }

    /// On Linux the watcher fails on a folder with an unreadable folder in
    /// it (EACCES) or more folders than inotify may watch (ENOSPC). By then
    /// the folder was open — and written down for the next launch — and the
    /// command failed anyway: the frontend kept the folder it had while the
    /// backend had moved on, refusing every file still shown as outside the
    /// workspace.
    #[test]
    fn a_folder_that_cannot_be_watched_still_opens() {
        let workspace = Workspace::new();
        let before = folder("unwatched-before");
        let after = folder("unwatched-after");
        workspace.set_root(&before).unwrap();

        let opened = open_root(&workspace, &after, |_| Err("Failed to watch path: no space left on device".into()))
            .expect("the folder opens, unwatched");

        assert_eq!(Path::new(&opened), after);
        assert_eq!(workspace.root(), Some(after.clone()), "backend and frontend agree on the folder");
        let _ = std::fs::remove_dir_all(&before);
        let _ = std::fs::remove_dir_all(&after);
    }

    /// failure-2 R1 (high): a folder whose last segment has a space reached
    /// Copy Diagnostics through this site as `<path> FOLDERCANARY Plan is
    /// open…`, the scrubber cutting the path at the first space. The ring now
    /// keeps the site's fixed summary alone: no word of the folder, POSIX
    /// (a real folder, through `open_root`) or Windows (drive and UNC forms,
    /// through the site itself), and none of the watcher's error.
    #[test]
    fn a_folder_that_cannot_be_watched_leaves_no_folder_name_in_copy_diagnostics() {
        let canary = "FOLDERCANARY";
        let parent = folder("unwatched-canary");
        let named = parent.join(format!("Acme {canary} Plan"));
        std::fs::create_dir_all(&named).unwrap();
        let workspace = Workspace::new();
        open_root(&workspace, &named, |_| Err(format!("Failed to watch {canary} Two: no space left on device")))
            .expect("the folder opens, unwatched");
        report_unwatched(Path::new(&format!("D:\\Clients\\Acme {canary} Secret")), "Access is denied. (os error 5)");
        report_unwatched(Path::new(&format!("\\\\server\\share\\Client {canary} X\\y z")), "Access is denied. (os error 5)");

        let entries = crate::diagnostics::snapshot().entries;
        let leaked: Vec<&str> = entries.iter().map(|e| e.message.as_str()).filter(|m| m.contains(canary)).collect();
        assert!(leaked.is_empty(), "no folder name in the ring: {leaked:?}");
        let summary = "A folder watcher could not start, so changes made outside the app will not show until the folder is refreshed";
        assert!(
            entries.iter().any(|e| (e.level, e.area, e.message.as_str()) == (crate::diagnostics::Level::Warn, "folder", summary)),
            "the site's fixed summary is kept: {entries:?}"
        );
        let _ = std::fs::remove_dir_all(&parent);
    }

    #[test]
    fn a_folder_that_cannot_be_opened_is_neither_watched_nor_opened() {
        let workspace = Workspace::new();
        let before = folder("unopened");
        workspace.set_root(&before).unwrap();

        let mut watched = false;
        let result = open_root(&workspace, &before.join("gone"), |_| {
            watched = true;
            Ok(())
        });

        assert!(result.is_err());
        assert!(!watched);
        assert_eq!(workspace.root(), Some(before.clone()), "the folder already open stays open");
        let _ = std::fs::remove_dir_all(&before);
    }
}
