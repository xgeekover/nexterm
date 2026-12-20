// Windows links a Rust binary as a CONSOLE application unless told otherwise,
// and then opens a console for it — the empty black terminal window that
// appeared beside NexTerm when the portable build was run. Tauri's own
// template carries this line; this project lost it.
//
// Kept for debug builds so `cargo run` and `tauri dev` still have somewhere to
// print: without a console there, every println! and eprintln! in the backend
// would go nowhere.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
#![deny(warnings)]

pub mod agent_history;
pub mod claude_conversations;
pub mod commands;
pub mod control;
pub mod diagnostics;
pub mod fs;
pub mod menu;
pub mod models;
pub mod perf;
pub mod power;
pub mod pty;
pub mod scrollback;
pub mod updater;
// Test-only: the file carries `#![cfg(test)]`. Declared here without a cfg so
// that the source scans (fs/git.rs, diagnostics_backend_sites) need no
// exception for a test module in a file of its own.
mod test_scratch;

use std::sync::Arc;
use tauri::Manager;
use tauri_plugin_window_state::StateFlags;

/// Whether a window of the app has focus (the window-away watch in `main`).
static WINDOW_FOCUSED: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

pub struct AppState {
    pub pty_manager: Arc<pty::PtyManager>,
    pub fs_watcher: Arc<fs::FsWatcherManager>,
    pub workspace: Arc<fs::Workspace>,
    /// The local control API (src/control/): its listener and the tokens
    /// the PTY manager hands every shell.
    pub control: Arc<control::Control>,
}

/// What the window-state plugin is allowed to remember: everything but the
/// window frame.
///
/// Whether the window has a native title bar is a design decision — macOS keeps
/// its traffic lights over the webview, every other platform is frameless and
/// the app draws its own title row — and there is no way for the user to change
/// it. So there is nothing to remember, and remembering it is actively harmful:
/// `restore_state` calls `set_decorations` with the saved value, and it does so
/// AFTER the window has been built from tauri.conf.json, so a stale entry
/// silently overrules the config.
///
/// That is not hypothetical. v0.1.0 and v0.1.1 shipped before
/// tauri.windows.conf.json existed, so on Windows they ran with the base
/// config's `decorations: true` and the plugin wrote `"decorated": true` into
/// %APPDATA%\com.nexterm.ide\.window-state.json. Every release since has asked
/// for `decorations: false` there and been overruled by that file — anyone who
/// ever ran 0.1.x got the native title bar stacked on top of the app's own one,
/// with a second set of minimise/maximise/close buttons, and no new version
/// could fix it because the file outlives the install.
///
/// Dropping the flag fixes those machines without touching the file: the value
/// is no longer read, so the config wins, and it is no longer written either.
fn window_state_flags() -> StateFlags {
    StateFlags::all() & !StateFlags::DECORATIONS
}

fn main() {
    diagnostics::install_panic_hook();
    // Before anything else, so that a panic anywhere after — in a PTY reader
    // or the control server's thread too — is kept for Copy Diagnostics
    // (src/diagnostics.rs) as well as printed as before.
    let control = Arc::new(control::Control::new(control::find_cli()));
    let pty_manager = Arc::new(pty::PtyManager::new().with_control(control.clone()));
    let fs_watcher = Arc::new(fs::FsWatcherManager::new());
    let workspace = Arc::new(fs::Workspace::new());

    let state = AppState {
        pty_manager,
        fs_watcher,
        workspace,
        control: control.clone(),
    };

    let context = tauri::generate_context!();
    // In-app updates (src/updater/): how this copy was installed, its entry
    // in latest.json, and whether this build has a key to check an update
    // with. Only a build that has one gets the updater plugin at all, so the
    // build without a key never runs updater code, never asks the network,
    // and never hands the plugin a configuration it could fail to start with.
    let updates = updater::Updates::detect(context.config());
    let updater_plugin = updates.plugin();

    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        // Desktop notifications for what a program in a terminal asks to be
        // told about — see commands/notification.rs.
        .plugin(tauri_plugin_notification::init())
        .plugin(
            tauri_plugin_window_state::Builder::default()
                .with_state_flags(window_state_flags())
                .build(),
        );
    let builder = match updater_plugin {
        Some(plugin) => builder.plugin(plugin),
        None => builder,
    };
    let app = builder
        .manage(state)
        .manage(updates)
        // How far an update has come (commands/update.rs): nothing found yet.
        .manage(commands::update::UpdateSession::default())
        .setup(|app| {
            let app_state = app.state::<AppState>();

            // Reopen the folder from last time, before the webview loads and
            // starts asking where things are. See `Workspace::restore_root`:
            // the terminal restore reads the root to decide where each saved
            // terminal may start, so a root that arrives late is a root that
            // arrives after every shell has already been spawned somewhere
            // else.
            match app.path().app_config_dir() {
                Ok(dir) => {
                    app_state
                        .workspace
                        .restore_root(dir.join(fs::OPEN_FOLDER_FILE));
                }
                Err(e) => {
                    diagnostics::report(
                        diagnostics::Level::Error,
                        "startup",
                        "No config directory was found, so the open folder cannot be remembered",
                        format_args!("No config directory, so the open folder cannot be remembered: {e}"),
                    );
                }
            }

            // Whatever came back is watched the same way `fs_pick_root` watches
            // a folder the user opens by hand.
            if let Some(root) = app_state.workspace.root() {
                let _ = app_state
                    .fs_watcher
                    .start_watching(app.handle().clone(), &root.to_string_lossy());
            }

            // The control API listens from the start with D5's defaults, so
            // that the address is there for the first shell; the page sends
            // the user's own settings before it starts one. Nothing can use
            // it before then: a token comes only with a shell.
            match app.path().app_local_data_dir() {
                Ok(dir) => {
                    app_state.control.configure(
                        tauri::async_runtime::handle().inner().clone(),
                        Arc::new(control::TauriPage(app.handle().clone())),
                        control::Place::for_app(&dir),
                    );
                    // A folder of its own for the CLI, first on the shells' PATH.
                    app_state.control.install_cli(&dir);
                    app_state.control.begin(control::Settings::default());
                }
                Err(e) => {
                    diagnostics::report(
                        diagnostics::Level::Error,
                        "startup",
                        "No local data directory was found, so the control API is not available",
                        format_args!("No local data directory, so the control API is not available: {e}"),
                    );
                }
            }

            // macOS always has a menu bar at the top of the screen, so the
            // native menu is the right place for it there, and app-specific
            // items are forwarded to the webview by id.
            //
            // Off macOS the window is frameless (see tauri.windows.conf.json)
            // and the app draws one compact title row containing its own menu,
            // VS Code style. A native menu there would add a second row and
            // re-introduce the accelerator collisions `terminal_safe` exists
            // to avoid, so there isn't one.
            #[cfg(target_os = "macos")]
            {
                let menu = menu::build(app.handle())?;
                app.set_menu(menu)?;
                app.on_menu_event(|handle, event| {
                    menu::forward_to_webview(handle, event.id().as_ref());
                });
            }

            // A minimised window is given its output two or three events a
            // second (measured on macOS): flow control would hand that pace
            // to every program in it. While every window is minimised the
            // page may fall much further behind (pty/flow_gate.rs). Tauri
            // says nothing when a window is minimised, so it is asked every
            // 300 ms while no window has focus, and every 3 s while one has
            // (each question is a round trip through the main thread). Not
            // never: on Windows the focus Tauri reports is the web view's
            // keyboard focus, which need not be lost when the window is
            // minimised (review) — trusted alone, it would keep `away` off.
            {
                let handle = app.handle().clone();
                let manager = app_state.pty_manager.clone();
                std::thread::Builder::new()
                    .name("window-away".into())
                    .spawn(move || {
                        let mut ticks: u32 = 0;
                        loop {
                            std::thread::sleep(std::time::Duration::from_millis(300));
                            ticks = ticks.wrapping_add(1);
                            if WINDOW_FOCUSED.load(std::sync::atomic::Ordering::Relaxed) && !ticks.is_multiple_of(10) {
                                continue;
                            }
                            let windows = handle.webview_windows();
                            let away = !windows.is_empty() && windows.values().all(|w| w.is_minimized().unwrap_or(false));
                            manager.set_away(away);
                        }
                    })?;
            }

            // ⌘Q, the Dock's Quit and logging out end a macOS app without
            // closing its window, so the guard on the window's close below
            // never hears of them. See commands/app.rs.
            #[cfg(target_os = "macos")]
            commands::app::ask_before_quitting(app.handle());
            Ok(())
        })
        // Every way of closing the window comes here, and the backend decides
        // whether it goes ahead — never the page, which may have crashed or
        // hung. See commands/app.rs.
        .on_window_event(|window, event| {
            // For the window-away watch above.
            if let tauri::WindowEvent::Focused(focused) = event {
                WINDOW_FOCUSED.store(*focused, std::sync::atomic::Ordering::Relaxed);
            }
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                if commands::app::hold_close(window) {
                    api.prevent_close();
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            commands::pty::pty_spawn,
            commands::pty::pty_write,
            commands::pty::pty_resize,
            commands::pty::pty_kill,
            commands::pty::pty_retain_only,
            commands::pty::pty_list_sessions,
            commands::pty::pty_input_hidden,
            commands::pty::pty_foreground_owner,
            commands::pty::pty_resource_usage,
            commands::pty::pty_ack,
            commands::pty::pty_flow_reset,
            commands::pty::pty_set_program_status,
            commands::fs::fs_get_root,
            commands::fs::fs_dir_exists,
            commands::fs::fs_pick_root,
            commands::fs::fs_read_dir,
            commands::fs::fs_read_file,
            commands::fs::fs_read_image,
            commands::fs::fs_file_size,
            commands::fs::fs_write_file,
            commands::fs::fs_create_file,
            commands::fs::fs_create_dir,
            commands::fs::fs_rename_path,
            commands::fs::fs_delete_path,
            commands::fs::fs_copy_path,
            commands::fs::fs_set_root,
            commands::fs::git_status,
            commands::fs::git_branch,
            commands::fs::project_commands_read,
            commands::fs::fs_search,
            commands::fs::fs_list_files,
            commands::fs::fs_path_kinds,
            commands::fs::fs_reveal_path,
            commands::fs::fs_open_in_external_editor,
            commands::system::system_get_info,
            commands::system::system_list_shells,
            commands::system::menu_set_accelerators,
            commands::notification::show_desktop_notification,
            commands::taskbar::set_taskbar_progress,
            commands::clipboard::clipboard_read,
            commands::clipboard::clipboard_write_text,
            commands::control::control_reply,
            commands::control::control_set_settings,
            commands::agent::agent_sessions,
            commands::agent::claude_conversations,
            commands::agent_history::agent_history_list,
            commands::agent_history::agent_history_groups,
            commands::agent_history::agent_history_upsert,
            commands::agent_history::agent_history_update,
            commands::agent_history::agent_history_group_create,
            commands::agent_history::agent_history_group_update,
            commands::agent_history::agent_history_group_delete,
            commands::agent_history::agent_history_remove,
            commands::agent_history::agent_history_clear,
            commands::app::app_set_unsaved,
            commands::app::app_set_pending_save,
            commands::app::app_close_ack,
            commands::app::app_close_window,
            commands::app::app_quit,
            commands::scrollback::scrollback_write,
            commands::scrollback::scrollback_read,
            commands::scrollback::scrollback_delete,
            commands::scrollback::scrollback_retain_only,
            commands::scrollback::scrollback_clear,
            commands::perf::perf_info,
            commands::perf::perf_counters,
            commands::perf::perf_write,
            commands::power::power_set_keep_awake,
            commands::power::power_keep_awake_support,
            commands::diagnostics::diagnostics_snapshot,
            commands::update::update_status,
            commands::update::update_check,
            commands::update::update_download,
            commands::update::update_install_and_restart,
        ])
        .build(context)
        .expect("error while building nexterm application");
    // Whichever way the app is left, `release_on_exit` lets go of what it
    // holds outside itself.
    app.run(move |_, event| {
        if let tauri::RunEvent::Exit = event {
            release_on_exit(&control);
        }
    });
}

/// What the app lets go of as it exits: from `RunEvent::Exit` above, and on
/// Windows from the hook the updater runs before its installer ends the
/// process without one (commands/update.rs, `before_installer_exits`).
///
/// The control socket is removed (src/control/unix.rs); a crash leaves it to
/// the next start's sweep. Keep-awake is let go of, whichever way the app is
/// left (src/power.rs); a crash leaves that to its helper, which ends with
/// NexTerm. The folder of rc files the shells started with is removed
/// (src/pty/shell_integration.rs); a crash leaves it to the next start's
/// first shell on macOS and Linux, and on Windows it stays. Each of the
/// three may run twice — an update that exits after the hook ran — and does
/// nothing the second time.
pub fn release_on_exit(control: &control::Control) {
    control.shutdown();
    power::release();
    pty::shell_integration::remove_process_dir();
}

/// The attribute that keeps Windows from opening a console beside the app.
///
/// This checks the SOURCE, not the binary, and cannot do otherwise: the
/// subsystem is decided by the linker, `cargo test` builds a test harness
/// rather than the app, and on macOS and Linux the attribute does nothing at
/// all. So it catches the attribute being deleted — which is how it went
/// missing in the first place, and why v0.2.2 shipped with an empty black
/// terminal window beside the app — but it would still pass if the attribute
/// were present and the link ignored it.
///
/// The binary itself is checked in CI, on the one machine where a Windows
/// binary exists: the "The app must not be a console application" step in
/// .github/workflows/build.yml reads the PE header of the built exe and
/// refuses anything but Subsystem=2. Verified against the shipped artifacts —
/// v0.2.2 reads 3 (WINDOWS_CUI) and v0.2.4 reads 2 (WINDOWS_GUI).
#[cfg(test)]
mod windows_subsystem_tests {
    #[test]
    fn the_source_still_asks_for_a_windowed_subsystem() {
        let main_rs = std::fs::read_to_string(
            std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("src").join("main.rs"),
        )
        .expect("main.rs is readable");

        let attribute = main_rs
            .lines()
            .find(|line| line.contains("windows_subsystem"))
            .unwrap_or_else(|| {
                panic!(
                    "main.rs has no `windows_subsystem` attribute — a release build on Windows \
                     will open an empty console window beside the app"
                )
            });

        assert!(
            attribute.contains("windows_subsystem = \"windows\""),
            "the subsystem must be `windows`, not a console: {attribute}"
        );
        assert!(
            attribute.contains("not(debug_assertions)"),
            "keep it to release builds so `tauri dev` still has somewhere to print: {attribute}"
        );
        assert!(
            attribute.trim_start().starts_with("#!["),
            "it has to be an inner attribute on the crate root: {attribute}"
        );
    }
}

/// The window frame is the app's decision, not remembered state.
///
/// See [`window_state_flags`]. This is the guard on the one flag that must stay
/// off: turning it back on would re-break every Windows machine that still has
/// `"decorated": true` sitting in its .window-state.json from 0.1.x, and the
/// symptom — two stacked title bars — only shows up on a machine with that
/// file, which is not this one and not CI.
#[cfg(test)]
mod window_state_tests {
    use super::window_state_flags;
    use tauri_plugin_window_state::StateFlags;

    #[test]
    fn decorations_are_never_restored() {
        assert!(
            !window_state_flags().contains(StateFlags::DECORATIONS),
            "the window-state plugin must not restore decorations — a saved \
             `decorated` overrules tauri.conf.json and puts the native title bar \
             back above the app's own one"
        );
    }

    #[test]
    fn everything_the_user_can_actually_change_is_still_remembered() {
        let flags = window_state_flags();
        for (name, flag) in [
            ("size", StateFlags::SIZE),
            ("position", StateFlags::POSITION),
            ("maximized", StateFlags::MAXIMIZED),
            ("visible", StateFlags::VISIBLE),
            ("fullscreen", StateFlags::FULLSCREEN),
        ] {
            assert!(
                flags.contains(flag),
                "dropping decorations must not drop {name} — reopening where you \
                 left off is the reason the plugin is here"
            );
        }
    }
}
