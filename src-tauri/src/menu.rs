//! Native application menu.
//!
//! The menu is described as data (`spec()`) and then materialised with muda
//! (`build()`). Keeping the description separate makes the structure and the
//! id contract with the frontend testable without a main thread — macOS only
//! lets menu items be created there, so the muda layer cannot run in tests.
//!
//! macOS routes ⌘C/⌘V/⌘A through the Edit menu, so a custom menu must keep
//! the predefined edit items there or text fields stop working. The same
//! items are deliberately absent everywhere else: their Ctrl accelerators
//! would be claimed by the window before the webview sees them, and Ctrl+C
//! has to reach the pty as SIGINT. App-specific items
//! are forwarded to the webview as a `menu` event carrying the item id; the
//! frontend maps ids to store actions (see `src/hooks/useMenuEvents.js`).
//!
//! The leading "app menu" (About/Services/Hide/…/Quit) is a macOS-only
//! convention — muda cannot build those items on other platforms, and
//! Windows/Linux apps don't have an app-named menu at all. There we fold the
//! items that would otherwise live there (Settings…, Quit) into the File
//! menu instead, VS-Code-style. About NexTerm is the app's own item, not
//! muda's native panel: it sits in the app menu on macOS and in Help on
//! every platform, and both run the in-app About window. Help also holds
//! Check for Updates…, the same check the palette and the About window run
//! (src/stores/updateStore.js); it is in Help only, on every platform, and
//! like About it has no shortcut. The custom ids are
//! the same on every platform apart from `close-window`, which only macOS
//! needs, and `about`, which macOS lists twice (see
//! `every_custom_id_is_unique_and_matches_the_frontend_contract`), so the
//! frontend's id-based event handling in `useMenuEvents.js` needs no
//! platform branching.

use std::collections::HashMap;

use tauri::menu::{Menu, MenuBuilder, MenuItemBuilder, SubmenuBuilder};
use tauri::{AppHandle, Emitter, Runtime};

pub const EVENT: &str = "menu";

// Services/Hide/HideOthers/ShowAll are only ever constructed in the macOS
// branch of `spec()` below; on other platforms they are legitimately
// unused variants of an otherwise-live enum.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Predefined {
    Services,
    Hide,
    HideOthers,
    ShowAll,
    Quit,
    Undo,
    Redo,
    Cut,
    Copy,
    Paste,
    SelectAll,
    Fullscreen,
    Minimize,
    Maximize,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Item {
    /// App-specific item; `id` is what the webview receives.
    ///
    /// The accelerator is owned rather than `&'static str` because it is no
    /// longer fixed at compile time: a user can rebind a shortcut in Settings,
    /// and the menu has to say what the key actually does now.
    Custom { id: &'static str, label: &'static str, accelerator: Option<String> },
    Predefined(Predefined),
    Separator,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Submenu {
    pub title: &'static str,
    pub items: Vec<Item>,
}

fn custom(id: &'static str, label: &'static str, accelerator: &str) -> Item {
    Item::Custom { id, label, accelerator: Some(accelerator.to_string()) }
}

/// An app item with no shortcut on any platform: it is reached from the menu,
/// the command palette or the status bar, never from a key. About NexTerm and
/// Check for Updates… are the two (neither has a binding in
/// `src/lib/keybindings.js` either).
fn menu_only(id: &'static str, label: &'static str) -> Item {
    Item::Custom { id, label, accelerator: None }
}

/// A menu item whose accelerator is spelled differently per platform, because
/// the chord that is safe over a terminal is.
///
/// `terminal_safe` drops the accelerator off macOS and leaves the shortcut to
/// the webview. That is right for the items whose chord has no safe spelling
/// — Save is ⌘S or nothing — but not for one that does: Split Right is ⌘D on
/// macOS, where ⌘ never reaches the pty, and Ctrl+Alt+D elsewhere, where a
/// bare Ctrl+D is EOF. Both are registered, because neither takes a control
/// byte from the shell.
fn per_platform(id: &'static str, label: &'static str, mac: &str, other: &str) -> Item {
    #[cfg(target_os = "macos")]
    {
        let _ = other;
        Item::Custom { id, label, accelerator: Some(mac.to_string()) }
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = mac;
        Item::Custom { id, label, accelerator: Some(other.to_string()) }
    }
}

/// A menu item whose accelerator would be a bare `Ctrl`+letter off macOS.
///
/// Those belong to the terminal, not to us. Windows resolves the window's
/// accelerator table before the webview gets the key, and GTK runs its accel
/// group before the focused widget, so registering `CmdOrCtrl+D` here takes
/// EOF away from every shell in the app — likewise Ctrl+K (kill line), Ctrl+W
/// (delete word), Ctrl+P (history), Ctrl+B (backward char) and Ctrl+S (XOFF).
///
/// On macOS the app modifier is ⌘, which collides with nothing in the pty, so
/// the accelerator is registered normally. Elsewhere the item is menu-only and
/// `useKeybindings.js` provides the shortcut — a webview-level listener, which
/// xterm's own capture handler correctly beats whenever a terminal has focus.
fn terminal_safe(id: &'static str, label: &'static str, mac_accelerator: &str) -> Item {
    #[cfg(target_os = "macos")]
    {
        Item::Custom { id, label, accelerator: Some(mac_accelerator.to_string()) }
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = mac_accelerator;
        Item::Custom { id, label, accelerator: None }
    }
}

/// The whole menu bar, in order.
pub fn spec() -> Vec<Submenu> {
    use Item::{Predefined as P, Separator as Sep};
    use Predefined::*;

    let mut submenus = Vec::new();

    #[cfg(target_os = "macos")]
    {
        submenus.push(Submenu {
            title: "NexTerm",
            items: vec![
                // Not muda's predefined About: that opens the native panel,
                // which knows neither the update date nor NexTerm's look.
                // The id is the one Help ▸ About NexTerm uses below, so both
                // open the in-app About window (src/lib/menuActions.js).
                menu_only("about", "About NexTerm"),
                Sep,
                custom("preferences", "Settings…", "CmdOrCtrl+,"),
                Sep,
                P(Services),
                Sep,
                P(Hide),
                P(HideOthers),
                P(ShowAll),
                Sep,
                P(Quit),
            ],
        });
        submenus.push(Submenu {
            title: "File",
            items: vec![
                custom("open-folder", "Open Folder…", "CmdOrCtrl+Shift+O"),
                custom("open-recent", "Open Recent…", "CmdOrCtrl+Alt+O"),
                custom("new-terminal", "New Terminal", "Ctrl+Shift+`"),
                Sep,
                terminal_safe("save", "Save", "CmdOrCtrl+S"),
                Sep,
                // Deliberately not muda's predefined Close Window: it takes ⌘W on
                // macOS, and two items claiming one key equivalent means AppKit
                // drops the accelerator from the later one — Terminal ▸ Close
                // Pane ended up with no shortcut at all, and ⌘W closed the whole
                // window with every terminal in it. Terminal.app and iTerm put
                // ⌘W on the tab and ⌘⇧W on the window; so do we.
                custom("close-window", "Close Window", "CmdOrCtrl+Shift+W"),
            ],
        });
    }

    // Windows/Linux have no Apple-style app menu, so Settings… and Quit
    // (which live in the "NexTerm" menu on macOS) move into File instead —
    // the same layout VS Code and most native Windows/Linux apps use.
    #[cfg(not(target_os = "macos"))]
    {
        submenus.push(Submenu {
            title: "File",
            items: vec![
                custom("open-folder", "Open Folder…", "CmdOrCtrl+Shift+O"),
                custom("open-recent", "Open Recent…", "CmdOrCtrl+Alt+O"),
                custom("new-terminal", "New Terminal", "Ctrl+Shift+`"),
                terminal_safe("save", "Save", "CmdOrCtrl+S"),
                Sep,
                custom("preferences", "Settings…", "CmdOrCtrl+,"),
                Sep,
                P(Quit),
            ],
        });
    }

    // macOS routes ⌘C/⌘V/⌘A through the Edit menu — without these items the
    // shortcuts do nothing in the webview at all.
    //
    // Everywhere else the menu is actively harmful: muda gives these the
    // CmdOrCtrl accelerators, so Windows' TranslateAccelerator and GTK's
    // accel group both claim Ctrl+C before the webview sees it — and Ctrl+C
    // in a terminal has to reach the pty as SIGINT, or a runaway process
    // cannot be stopped from the keyboard. Ctrl+Z (Undo) is the same story.
    // WebView2 and WebKitGTK already handle the editing shortcuts natively.
    #[cfg(target_os = "macos")]
    submenus.push(Submenu {
        title: "Edit",
        items: vec![P(Undo), P(Redo), Sep, P(Cut), P(Copy), P(Paste), P(SelectAll)],
    });
    submenus.push(Submenu {
        title: "View",
        items: vec![
            terminal_safe("command-palette", "Command Palette…", "CmdOrCtrl+K"),
            terminal_safe("quick-open", "Go to File…", "CmdOrCtrl+P"),
            custom("search-in-files", "Search in Files…", "CmdOrCtrl+Shift+F"),
            Sep,
            terminal_safe("toggle-sidebar", "Toggle Primary Side Bar", "CmdOrCtrl+B"),
            custom("toggle-panel", "Toggle Terminal Panel", "Ctrl+`"),
            custom("toggle-secondary", "Toggle Terminals Side Bar", "CmdOrCtrl+Alt+B"),
            Sep,
            // Not `terminal_safe`: these are punctuation and a digit, not the
            // Ctrl+letter the shell turns into a control byte, so the window
            // may claim them on every platform.
            custom("zoom-in", "Zoom In", "CmdOrCtrl+="),
            custom("zoom-out", "Zoom Out", "CmdOrCtrl+-"),
            custom("zoom-reset", "Reset Zoom", "CmdOrCtrl+0"),
            Sep,
            P(Fullscreen),
        ],
    });
    submenus.push(Submenu {
        title: "Terminal",
        items: vec![
            per_platform("split-right", "Split Right", "Cmd+D", "Ctrl+Alt+D"),
            custom("split-down", "Split Down", "CmdOrCtrl+Shift+D"),
            terminal_safe("close-pane", "Close Pane", "CmdOrCtrl+W"),
            // Not `terminal_safe`: Enter is not a letter, and with Shift held
            // it is no control byte either — xterm sends Ctrl+Shift+Enter as a
            // plain Enter. ⌘⇧Enter is iTerm2's own chord for this.
            custom("toggle-pane-zoom", "Toggle Pane Zoom", "CmdOrCtrl+Shift+Enter"),
            Sep,
            terminal_safe("find-in-terminal", "Find…", "CmdOrCtrl+F"),
            // Shift makes it not a bare Ctrl+letter, so the window may claim
            // it everywhere — and it is not Ctrl+R, which is the shell's.
            custom("command-history", "Command History…", "CmdOrCtrl+Shift+H"),
            terminal_safe("clear-terminal", "Clear Terminal", "CmdOrCtrl+L"),
        ],
    });

    // Closing the window is File ▸ Close Window on macOS (above) and the
    // app's own title bar elsewhere.
    submenus.push(Submenu { title: "Window", items: vec![P(Minimize), P(Maximize)] });

    // Last on every platform, as Help is in macOS apps. Off macOS this is
    // the in-app ☰ menu's Help (MENU_SPEC in src/lib/menuActions.js), kept
    // here for parity although main.rs installs this menu on macOS only.
    // Check for Updates… is the user's check (runMenuAction in
    // src/lib/menuActions.js): told in a toast either way, and nothing is
    // downloaded or restarted by asking. Help only — not the macOS app menu.
    submenus.push(Submenu {
        title: "Help",
        items: vec![
            menu_only("about", "About NexTerm"),
            menu_only("check-for-updates", "Check for Updates…"),
        ],
    });

    submenus
}

pub fn build<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<Menu<R>> {
    build_with(app, &HashMap::new())
}

/// The menu, with the accelerators the user actually has bound.
///
/// `overrides` maps a menu item id to the accelerator it should show — or to
/// `None` for an item the user has unbound, which then appears in the menu
/// with no shortcut beside it rather than advertising one that no longer
/// works. Ids the map does not mention keep whatever `spec` gave them.
///
/// The frontend owns the keybindings (src/lib/keybindings.js), so it is the
/// frontend that sends these; see the `menu_set_accelerators` command.
pub fn build_with<R: Runtime>(
    app: &AppHandle<R>,
    overrides: &HashMap<String, Option<String>>,
) -> tauri::Result<Menu<R>> {
    let mut submenus = Vec::new();
    for sub in spec() {
        let mut b = SubmenuBuilder::new(app, sub.title);
        for item in sub.items {
            b = match item {
                Item::Separator => b.separator(),
                Item::Custom { id, label, accelerator } => {
                    let accelerator = match overrides.get(id) {
                        Some(chosen) => chosen.clone(),
                        None => accelerator,
                    };
                    let mut mi = MenuItemBuilder::with_id(id, label);
                    if let Some(acc) = accelerator {
                        mi = mi.accelerator(acc);
                    }
                    b.item(&mi.build(app)?)
                }
                Item::Predefined(kind) => match kind {
                    Predefined::Services => b.services(),
                    Predefined::Hide => b.hide(),
                    Predefined::HideOthers => b.hide_others(),
                    Predefined::ShowAll => b.show_all(),
                    Predefined::Quit => b.quit(),
                    Predefined::Undo => b.undo(),
                    Predefined::Redo => b.redo(),
                    Predefined::Cut => b.cut(),
                    Predefined::Copy => b.copy(),
                    Predefined::Paste => b.paste(),
                    Predefined::SelectAll => b.select_all(),
                    Predefined::Fullscreen => b.fullscreen(),
                    Predefined::Minimize => b.minimize(),
                    Predefined::Maximize => b.maximize(),
                },
            };
        }
        submenus.push(b.build()?);
    }
    let mut menu = MenuBuilder::new(app);
    for sub in &submenus {
        menu = menu.item(sub);
    }
    menu.build()
}

/// Forward every app-specific menu item to the webview by id.
pub fn forward_to_webview<R: Runtime>(app: &AppHandle<R>, id: &str) {
    let _ = app.emit(EVENT, id.to_string());
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Every app-specific item id, in menu order.
    fn custom_ids() -> Vec<&'static str> {
        spec()
            .iter()
            .flat_map(|s| s.items.iter())
            .filter_map(|i| match i {
                Item::Custom { id, .. } => Some(*id),
                _ => None,
            })
            .collect()
    }
    use std::collections::HashSet;

    /// About NexTerm as the webview must receive it: the app's own item, with
    /// no shortcut. Spelled out rather than built with `menu_only`, so the
    /// helper is checked too.
    fn about_item() -> Item {
        Item::Custom { id: "about", label: "About NexTerm", accelerator: None }
    }

    /// Check for Updates… as the webview must receive it, spelled out the
    /// same way: the user's check, with no shortcut, and the label ends in
    /// one U+2026, as the palette's row does.
    fn check_for_updates_item() -> Item {
        Item::Custom { id: "check-for-updates", label: "Check for Updates\u{2026}", accelerator: None }
    }

    #[test]
    fn menu_bar_has_the_expected_submenus_in_order() {
        let titles: Vec<&str> = spec().iter().map(|s| s.title).collect();
        #[cfg(target_os = "macos")]
        assert_eq!(titles, ["NexTerm", "File", "Edit", "View", "Terminal", "Window", "Help"]);
        // No Edit menu off macOS — see the module doc and `edit_menu_*` below.
        #[cfg(not(target_os = "macos"))]
        assert_eq!(titles, ["File", "View", "Terminal", "Window", "Help"]);
    }

    #[test]
    fn help_is_the_last_menu_and_holds_about_nexterm_then_check_for_updates() {
        let help = spec().pop().expect("a menu bar");
        assert_eq!(help.title, "Help");
        assert_eq!(help.items, vec![about_item(), check_for_updates_item()]);
    }

    /// Check for Updates… is a Help item on every platform and nowhere else:
    /// not in the macOS app menu beside About, where it would be the one other
    /// id the webview gets from two places.
    #[test]
    fn check_for_updates_is_listed_once_and_only_in_help() {
        let holders: Vec<&str> = spec()
            .iter()
            .filter(|s| s.items.contains(&check_for_updates_item()))
            .map(|s| s.title)
            .collect();
        assert_eq!(holders, ["Help"], "Check for Updates\u{2026} is a Help item only");
        let n = custom_ids().iter().filter(|id| **id == "check-for-updates").count();
        assert_eq!(n, 1, "check-for-updates is listed exactly once");
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn macos_keeps_the_native_app_menu_under_nexterm() {
        let nexterm = spec().into_iter().find(|s| s.title == "NexTerm").expect("NexTerm submenu");
        // About is no longer predefined (the variant is gone, so muda's
        // native panel cannot come back): it is the in-app About window.
        for needed in [
            Predefined::Services,
            Predefined::Hide,
            Predefined::HideOthers,
            Predefined::ShowAll,
            Predefined::Quit,
        ] {
            assert!(nexterm.items.contains(&Item::Predefined(needed)), "NexTerm menu lacks {needed:?}");
        }
        assert_eq!(nexterm.items.first(), Some(&about_item()), "About NexTerm opens the app menu");
        let abouts = nexterm.items.iter().filter(|i| matches!(i, Item::Custom { id: "about", .. })).count();
        assert_eq!(abouts, 1, "one About NexTerm in the app menu");
    }

    #[cfg(not(target_os = "macos"))]
    #[test]
    fn non_macos_file_menu_absorbs_settings_and_quit() {
        let file = spec().into_iter().find(|s| s.title == "File").expect("File submenu");
        assert!(file.items.contains(&custom("preferences", "Settings…", "CmdOrCtrl+,")));
        assert!(file.items.contains(&Item::Predefined(Predefined::Quit)));

        // macOS Apple-menu-only concepts must not appear anywhere off macOS.
        let all_items: Vec<Item> = spec().into_iter().flat_map(|s| s.items).collect();
        for mac_only in [
            Predefined::Services,
            Predefined::Hide,
            Predefined::HideOthers,
            Predefined::ShowAll,
        ] {
            assert!(
                !all_items.contains(&Item::Predefined(mac_only)),
                "{mac_only:?} should not appear outside macOS"
            );
        }
    }

    #[test]
    fn every_custom_id_is_unique_and_matches_the_frontend_contract() {
        let ids = custom_ids();
        // The one id listed twice, on purpose: on macOS About NexTerm is in
        // the app menu, where Mac users look for it, and in Help, and both
        // must open the same in-app About window. The webview only ever sees
        // the id, so every other id stays unique.
        #[cfg(target_os = "macos")]
        let listed_twice: &[&str] = &["about"];
        #[cfg(not(target_os = "macos"))]
        let listed_twice: &[&str] = &[];
        for twice in listed_twice {
            let n = ids.iter().filter(|id| *id == twice).count();
            assert_eq!(n, 2, "{twice} is meant to be listed exactly twice: {ids:?}");
        }
        let once: Vec<_> = ids.iter().filter(|id| !listed_twice.contains(*id)).collect();
        let unique: HashSet<_> = once.iter().collect();
        assert_eq!(unique.len(), once.len(), "duplicate menu ids: {ids:?}");
        // Mirrors `runMenuAction` in src/lib/menuActions.js, which both this
        // menu and the one the app draws off macOS dispatch through.
        #[cfg(target_os = "macos")]
        let expected = [
            "preferences", "open-folder", "open-recent", "new-terminal", "save",
            "command-palette", "quick-open", "search-in-files",
            "toggle-sidebar", "toggle-panel", "toggle-secondary",
            "zoom-in", "zoom-out", "zoom-reset",
            "split-right", "split-down", "close-pane", "toggle-pane-zoom", "find-in-terminal",
            "command-history", "clear-terminal", "close-window", "about", "check-for-updates",
        ];
        // Off macOS the window is closed from the app's own title bar, and
        // Quit lives in the File menu as a predefined item.
        #[cfg(not(target_os = "macos"))]
        let expected = [
            "preferences", "open-folder", "open-recent", "new-terminal", "save",
            "command-palette", "quick-open", "search-in-files",
            "toggle-sidebar", "toggle-panel", "toggle-secondary",
            "zoom-in", "zoom-out", "zoom-reset",
            "split-right", "split-down", "close-pane", "toggle-pane-zoom", "find-in-terminal",
            "command-history", "clear-terminal", "about", "check-for-updates",
        ];
        for e in expected {
            assert!(ids.contains(&e), "missing menu item id: {e}");
        }
        assert_eq!(ids.len(), expected.len() + listed_twice.len(), "unexpected extra ids: {ids:?}");
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn edit_menu_keeps_the_clipboard_items_macos_needs() {
        let edit = spec().into_iter().find(|s| s.title == "Edit").expect("Edit submenu");
        for needed in [Predefined::Cut, Predefined::Copy, Predefined::Paste, Predefined::SelectAll] {
            assert!(edit.items.contains(&Item::Predefined(needed)), "Edit menu lacks {needed:?}");
        }
    }

    /// On Windows and Linux these carry Ctrl accelerators that the window's
    /// accelerator table claims before the webview — which would take Ctrl+C
    /// away from the terminal, leaving no way to interrupt a running command.
    #[cfg(not(target_os = "macos"))]
    #[test]
    fn no_edit_menu_off_macos_so_ctrl_c_reaches_the_terminal() {
        assert!(
            spec().into_iter().all(|s| s.title != "Edit"),
            "an Edit menu here would claim Ctrl+C before the pty sees it"
        );
    }

    #[test]
    fn every_custom_item_has_an_accelerator_unless_the_shell_needs_it() {
        // Off macOS these are reachable from the menu only; `useKeybindings.js`
        // provides the shortcut, where xterm can win it back when a terminal
        // has focus. See `terminal_safe`.
        //
        // `about` and `check-for-updates` are menu-only everywhere for
        // another reason: About NexTerm and Check for Updates… have no
        // shortcut at all (see `menu_only`).
        #[cfg(not(target_os = "macos"))]
        let without_accelerator: &[&str] = &[
            "about",
            "check-for-updates",
            "save",
            "command-palette",
            "quick-open",
            "toggle-sidebar",
            // `split-right` is deliberately NOT here. The others have no
            // spelling that is safe off macOS — Save is ⌘S or nothing — but
            // Split Right has one: Ctrl+Alt+D takes no control byte, so the
            // item carries a real accelerator here rather than advertising
            // the Ctrl+D that ends the shell.
            "close-pane",
            // Ctrl+F is readline's forward-char. The item stays menu-only
            // here and `useKeybindings.js` claims the chord in the webview,
            // where xterm could still win it back if it had to.
            "find-in-terminal",
            "clear-terminal",
        ];
        #[cfg(target_os = "macos")]
        let without_accelerator: &[&str] = &["about", "check-for-updates"];

        for sub in spec() {
            for item in sub.items {
                if let Item::Custom { id, accelerator, .. } = item {
                    if without_accelerator.contains(&id) {
                        assert!(accelerator.is_none(), "{id} must stay menu-only here");
                    } else {
                        assert!(accelerator.is_some(), "{id} has no accelerator");
                    }
                }
            }
        }
    }

    /// Write this platform's accelerators out for the JS half to compare.
    ///
    /// The frontend computes the same strings from the keybindings
    /// (`src/lib/nativeMenu.js`) and sends them back through
    /// `menu_set_accelerators`. If the two disagree, the menu shows one key
    /// before the frontend connects and another after — so a test reads this
    /// file and checks them item by item, on whichever platform it ran on.
    #[test]
    fn dump_the_accelerators_for_the_frontend_contract_test() {
        let mut accelerators = serde_json::Map::new();
        for sub in spec() {
            for item in sub.items {
                if let Item::Custom { id, accelerator, .. } = item {
                    accelerators.insert(
                        id.to_string(),
                        match accelerator {
                            Some(a) => serde_json::Value::String(a),
                            None => serde_json::Value::Null,
                        },
                    );
                }
            }
        }
        let payload = serde_json::json!({
            "platform": std::env::consts::OS,
            "accelerators": accelerators,
        });

        let out = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
            .parent()
            .unwrap()
            .join("tests")
            .join("fixtures");
        std::fs::create_dir_all(&out).unwrap();
        std::fs::write(
            out.join("menu-accelerators.json"),
            serde_json::to_string_pretty(&payload).unwrap(),
        )
        .unwrap();
    }

    /// The invariant that matters on Windows and Linux: the window resolves
    /// its accelerator table before the webview sees the key, so a bare
    /// Ctrl+letter here is taken away from every shell in the app — and every
    /// one of those letters means something to readline (D is EOF, K kills to
    /// end of line, W deletes a word, P walks history, S is XOFF).
    #[cfg(not(target_os = "macos"))]
    #[test]
    fn no_accelerator_claims_a_bare_ctrl_letter() {
        for sub in spec() {
            for item in sub.items {
                if let Item::Custom { id, accelerator: Some(accel), .. } = item {
                    let parts: Vec<&str> = accel.split('+').collect();
                    let bare_ctrl_letter = parts.len() == 2
                        && matches!(parts[0], "CmdOrCtrl" | "Ctrl")
                        && parts[1].len() == 1
                        && parts[1].chars().all(|c| c.is_ascii_alphabetic());
                    assert!(!bare_ctrl_letter, "{id} claims {accel}, which the shell needs");
                }
            }
        }
    }
}
