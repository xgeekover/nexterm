/**
 * What the keyboard can do, and which keys currently do it.
 *
 * Those are two separate things now, as they are in VS Code:
 *
 *   COMMANDS             what a command IS — its title and what running it
 *                        does. Fixed; a user cannot invent one.
 *   DEFAULT_KEYBINDINGS  which chord runs it out of the box. Data, and the
 *                        thing a user may override.
 *
 * They used to be one list of predicates — `(e, ctx) => ctx.isMod &&
 * !e.shiftKey && isLetter(e, 'd')` — which cannot be written down, shown in a
 * settings window, or changed by anyone who is not editing this file.
 *
 * Chords match EXACTLY (see src/lib/chords.js), so `mod+d` no longer needs to
 * say "and not shift" to stay out of `mod+shift+d`'s way. That also means
 * every chord a command answers to is listed rather than hidden inside a
 * predicate: quick open and "all commands" were one entry that read
 * `e.shiftKey` at run time, and are two entries here.
 */

import { chordFromEvent, chordMatches, displayChord, parseChord, stringifyChord } from './chords.js';

/**
 * Every command, by id. The ids match `src-tauri/src/menu.rs` and
 * `src/lib/menuActions.js`, so the menu and the keyboard cannot drift apart.
 *
 * - `title`        what the settings window calls it.
 * - `run(ctx)`     do it.
 * - `overTerminal` claim the chord even while a terminal has focus, ahead of
 *                  xterm — see `dispatchKeydownOverTerminal`. Reserved for
 *                  window chrome; KB-08 and KB-12 keep ^C, ^D, ^L and the rest
 *                  out of it.
 * - `passThrough`  matched, but the key belongs to whatever has focus: stop
 *                  looking and do NOT preventDefault. Receives the binding as
 *                  well as the context, because a command bound to more than
 *                  one chord may need to yield only one of them.
 * - `preventDefault: false` for commands that must not swallow the key.
 * - `configurable: false` for the two that are not shortcuts anyone chooses.
 * - `guard`        a reload guard: swallows its chord and does nothing else
 *                  (`reloadGuardMatches`, `dispatchKeydownCapture`).
 * - `windowsOnly`  in force on Windows alone — off it, never run and never
 *                  reported as taking a chord (`findConflicts`).
 */
/**
 * Whether the prompt commands take their key: a terminal has focus and the
 * registry claims the keys for it (`ctx.terminalClaimsMarkKeys`,
 * `terminalClaimsMarkKeys` in terminalRegistry.js) — today, while it shows
 * its normal buffer.
 */
function promptKeysClaimed(ctx) {
  return Boolean(ctx?.isInTerminal) && Boolean(ctx?.terminalClaimsMarkKeys?.());
}

/**
 * Whether the Ctrl+Tab switcher may open (A5-3): not over a dialog, a menu
 * that took the keyboard, or the command palette — as `go-to-unread-
 * notification` — since the open switcher takes Escape, Enter and the arrows
 * for itself. Asked only when the chord matches.
 */
function recentSwitchAllowed(ctx) {
  return !ctx?.isDialogOpen?.() && !ctx?.isMenuOpen?.() && !ctx?.isCommandPaletteOpen;
}

/**
 * Whether the bell's list is open (`data-bell-list`), for the 'escape'
 * command: the list closes on Escape, so Escape takes no error toast down
 * while it is open. useKeybindings hands it over as `ctx.isBellListOpen`, as
 * it does the dialog and menu checks.
 *
 * It lives here, beside the one command that asks it, and not with
 * `dialogOnScreen` in workspaceFocus.js: the list is no dialog to the focus
 * jumps there, which go on past it. In the page is enough, seen or not: the
 * list's own listener takes the key whenever it is mounted. False with no
 * document to ask.
 */
export function bellListOpen(doc = globalThis.document) {
  return Boolean(doc?.querySelector?.('[data-bell-list]'));
}

/** Go to Tab 1 to 8 (A5-2), one command each; see `go-to-last-tab` below. */
function goToTabCommands() {
  const commands = {};
  for (let n = 1; n <= 8; n += 1) {
    commands[`go-to-tab-${n}`] = {
      title: `Go to Tab ${n}`,
      menuId: null,
      overTerminal: true,
      run: (ctx) => ctx.goToTab?.(n),
    };
  }
  return commands;
}

export const COMMANDS = {
  'quick-open': {
    title: 'Go to File…',
    run: (ctx) => ctx.setCommandPaletteOpen(true, 'files'),
  },
  'all-commands': {
    title: 'Show All Commands',
    menuId: null,
    run: (ctx) => ctx.setCommandPaletteOpen(true, 'all'),
  },
  'command-palette': {
    title: 'Command Palette',
    run: (ctx) => ctx.setCommandPaletteOpen(!ctx.isCommandPaletteOpen),
  },
  'open-recent': {
    title: 'Open Recent…',
    run: (ctx) => ctx.setCommandPaletteOpen(true, 'recent'),
  },
  'open-folder': {
    title: 'Open Folder…',
    run: (ctx) => ctx.pickRoot?.(),
  },
  preferences: {
    title: 'Settings',
    run: (ctx) => ctx.setSettingsModalOpen?.(true),
  },
  save: {
    title: 'Save File',
    run: (ctx) => {
      // The key is claimed either way: letting the browser's own Save dialog
      // through when no file is open would be worse than doing nothing.
      if (ctx.activeEditorTabId) ctx.saveFile(ctx.activeEditorTabId);
    },
  },
  'split-down': {
    title: 'Split Pane Down',
    run: (ctx) => ctx.splitActivePane?.('vertical'),
  },
  'split-right': {
    title: 'Split Pane Right',
    // Monaco binds ⌘D to "add selection to next find match" — don't fight it.
    // Only that spelling, though: Ctrl+Alt+D means nothing to Monaco, so
    // stepping aside for it would leave the shortcut dead in the editor on the
    // very platforms it exists for.
    passThrough: (ctx, binding) => ctx.isInMonacoEditor && Boolean(binding?.chord?.cmd),
    // Splitting a terminal pane while a terminal has focus is the whole point
    // of the command, and neither spelling costs the shell a control byte —
    // ⌘ never reaches the pty, and Ctrl+Alt+D is not a bare Ctrl+letter. Left
    // unclaimed, xterm would turn Alt+D into the `ESC d` that deletes a word.
    overTerminal: true,
    run: (ctx) => ctx.splitActivePane?.('horizontal'),
  },
  'close-window': {
    title: 'Close Window',
    run: (ctx) => ctx.closeWindow?.(),
  },
  'close-pane': {
    title: 'Close Pane',
    // Claimed inside Monaco too (the human's Q5, editor placement C2): there
    // it closes the file tab the pane shows, asking first when it is
    // unsaved — Monaco binds nothing to ⌘W / Ctrl+W, and stepping aside left
    // the key to the browser. Which pane and which kind is decided in
    // workbenchCommands.js (`closeActive`), the keyboard's place first, so
    // the key pressed in a file never closes a shell.
    run: (ctx) => ctx.closeActivePane?.(),
  },
  'focus-next-pane': {
    title: 'Focus Next Pane',
    menuId: null,
    run: (ctx) => ctx.focusNextPane?.(1),
  },
  'focus-previous-pane': {
    title: 'Focus Previous Pane',
    menuId: null,
    run: (ctx) => ctx.focusNextPane?.(-1),
  },
  // The tabs of THE active pane (Bundle 2, A5-1 and A5-2), in its tab
  // strip's order (workbenchCommands.js `switchTabActive`), the keyboard
  // landing in the terminal switched to. Nothing happens in an editor pane.
  // Keyboard-only, as the pane-focus pair are: menu.rs has no entry for
  // them. Window chrome, so claimed over a focused terminal — over vim, tmux
  // and OpenCode too, as GNOME Terminal and VS Code do. ⌘ never reaches the
  // pty; the one trade is Ctrl+PageUp/Down, which xterm would send as
  // `CSI 5;5~` / `CSI 6;5~` and vim reads as its own tab pages (its `gt` and
  // `gT` stay vim's). Settings can move either. KB-11 holds the list.
  'next-tab': {
    title: 'Next Tab',
    menuId: null,
    overTerminal: true,
    // Inside Monaco the key is the editor's: off macOS its suggest list pages
    // with Ctrl+PageUp/Down, and a file pane has no terminal tabs to switch.
    passThrough: (ctx) => ctx.isInMonacoEditor,
    run: (ctx) => ctx.goToTab?.('next'),
  },
  'previous-tab': {
    title: 'Previous Tab',
    menuId: null,
    overTerminal: true,
    passThrough: (ctx) => ctx.isInMonacoEditor,
    run: (ctx) => ctx.goToTab?.('previous'),
  },
  // The Nth tab of the active pane; a number past its last tab does nothing.
  ...goToTabCommands(),
  'go-to-last-tab': {
    title: 'Go to Last Tab',
    menuId: null,
    overTerminal: true,
    run: (ctx) => ctx.goToTab?.('last'),
  },
  // Reopen Closed Terminal (A5-4): the terminal closed last comes back as a
  // fresh shell, with its name, folder and shell, where it was
  // (closedTerminals.js). No scrollback, no agent, nothing typed; memory
  // only. Claimed over a focused terminal, which is where a tab is closed
  // from: ⌘⇧T never reaches the pty, and off macOS Ctrl+Shift+T is not a
  // bare Ctrl+letter — xterm sends nothing for it, the reasoning of
  // `go-to-unread-notification` — so nothing is taken from a shell either
  // way. Ctrl+T itself stays the shell's (RC-07). KB-11 holds the list.
  'reopen-closed-terminal': {
    title: 'Reopen Closed Terminal',
    menuId: null,
    overTerminal: true,
    run: (ctx) => ctx.reopenClosedTerminal?.(),
  },
  // Ctrl+Tab and Ctrl+Shift+Tab (A5-3): the terminals most recently used,
  // across every group, walked while Ctrl is held and picked when it comes
  // up (tabSwitcherStore.js). Literal Ctrl on every platform, ⌘ included:
  // Terminal.app's and Safari's chord as much as VS Code's, Windows
  // Terminal's and the browsers'. Claimed over a focused terminal, and the
  // shell gives up nothing: xterm sends Ctrl+Tab as a plain Tab (HT) and
  // Ctrl+Shift+Tab as Shift+Tab (`CSI Z`), the keys those still are. Pressed
  // again while the switcher is open, they move its selection. Not over a
  // dialog, a menu that took the keyboard or the command palette
  // (`recentSwitchAllowed`): the switcher answers Escape, Enter and the
  // arrows itself, and would take them from what is on top. KB-11 holds the
  // list.
  'switch-recent-tab': {
    title: 'Switch to Recent Terminal',
    menuId: null,
    overTerminal: true,
    enabled: (ctx) => recentSwitchAllowed(ctx),
    run: (ctx) => ctx.switchRecentTab?.(1, ctx.heldModifiers),
  },
  'switch-recent-tab-back': {
    title: 'Switch to Recent Terminal (Backwards)',
    menuId: null,
    overTerminal: true,
    enabled: (ctx) => recentSwitchAllowed(ctx),
    run: (ctx) => ctx.switchRecentTab?.(-1, ctx.heldModifiers),
  },
  'toggle-pane-zoom': {
    title: 'Toggle Pane Zoom',
    // ⌘⇧Enter is Monaco's "Insert Line Above" — the editor keeps it, as it
    // keeps ⌘D. Ctrl+Shift+Enter means nothing to Monaco, but there is one
    // binding per chord here, so the mod spelling steps aside in both.
    passThrough: (ctx) => ctx.isInMonacoEditor,
    // Zooming the pane a terminal is in is the whole point of the command,
    // and a focused terminal is this app's resting state. Neither spelling
    // takes a control byte: ⌘ never reaches the pty, and xterm sends
    // Ctrl+Shift+Enter as a plain `\r`, the Enter key. The one thing given
    // up: a program that turned on modifyOtherKeys — OpenCode — would have
    // got `CSI 27;6;13~` for Ctrl+Shift+Enter off macOS, and binds nothing
    // to it. KB-11 holds the list.
    overTerminal: true,
    run: (ctx) => ctx.togglePaneZoom?.(),
  },
  // Spec P2 and P3. Palette commands with no chord of their own and no place
  // in the native menu (menu.rs has none to give them), so nothing is taken
  // from a shell as shipped. A chord a user gives either is meant for the
  // panes a terminal is in — a focused terminal is this app's resting state —
  // so it is claimed ahead of xterm, as Toggle Pane Zoom's is; left to
  // xterm, it did nothing there. As for every command claimed over a
  // terminal, a bare Ctrl+letter chosen for one is then the app's; Settings
  // names them. KB-11 holds the list.
  'equalize-splits': {
    title: 'Equalize Splits',
    menuId: null,
    overTerminal: true,
    run: (ctx) => ctx.equalizeSplits?.(),
  },
  'swap-pane': {
    title: 'Swap Pane With…',
    menuId: null,
    overTerminal: true,
    // A pick of the other panes, in the palette: which one is the question.
    run: (ctx) => ctx.setCommandPaletteOpen?.(true, 'swap-pane'),
  },
  // Project commands (stage 5, spec D10). Palette commands with no chord of
  // their own and no place in the native menu, so nothing is taken from a
  // shell as shipped. Not claimed ahead of a focused terminal
  // (`overTerminal`) either: a chord a user gives one works wherever keys
  // reach the window, and over a terminal where xterm lets the key through.
  // Claiming them there would put them on KB-11's list, which is a product
  // decision of its own.
  'run-project-command': {
    title: 'Run Project Command…',
    menuId: null,
    // A pick of the folder's and the user's commands, in the palette.
    run: (ctx) => ctx.setCommandPaletteOpen?.(true, 'project-commands'),
  },
  'open-project-commands-file': {
    title: 'Open Project Commands File',
    menuId: null,
    run: (ctx) => {
      if (ctx.isCommandPaletteOpen) ctx.setCommandPaletteOpen?.(false);
      ctx.openProjectCommandsFile?.();
    },
  },
  'stop-trusting-project-commands': {
    title: "Stop Trusting This Folder's Commands",
    menuId: null,
    run: (ctx) => {
      if (ctx.isCommandPaletteOpen) ctx.setCommandPaletteOpen?.(false);
      ctx.stopTrustingProjectCommands?.();
    },
  },
  'new-terminal': {
    title: 'New Terminal',
    run: (ctx) => ctx.createTerminalTab?.(),
  },
  'toggle-panel': {
    title: 'Toggle Terminal Panel',
    run: (ctx) => ctx.togglePanel(),
  },
  'toggle-secondary': {
    title: 'Toggle Terminals Side Bar',
    // Off macOS this chord reached the window only by accident: xterm's
    // `_isThirdLevelShift` treats Ctrl+Alt as AltGr ON WINDOWS and returns
    // without cancelling, so the event bubbles — while on LINUX no such branch
    // applies, xterm turns the chord into ESC ^B and the side bar never
    // toggles. Claiming it up front makes the three platforms agree on purpose
    // instead of by luck.
    overTerminal: true,
    run: (ctx) => ctx.toggleSecondarySidebar?.(),
  },
  'toggle-sidebar': {
    title: 'Toggle Primary Side Bar',
    // On macOS the terminal never sees the app modifier at all. Off macOS the
    // same chord is Ctrl+B, which xterm turns into ^B and swallows before any
    // window listener runs — so the shortcut the menu advertises did nothing
    // whenever a terminal had focus, which is this app's resting state.
    // `overTerminal` claims it first, as VS Code does.
    //
    // That is the trade, stated plainly: ^B no longer reaches the shell, so a
    // tmux prefix inside a pane has to be rebound — or this shortcut rebound
    // instead, which is now something a user can do in Settings.
    overTerminal: true,
    run: (ctx) => ctx.toggleSidebar(),
  },
  'clear-terminal': {
    title: 'Clear Terminal',
    run: (ctx) => ctx.clearTerminal?.(),
  },
  // The prompt marks on the scrollbar, from the keyboard (promptMarks.js):
  // the newest mark above the top row, or the first one below it, scrolled
  // to the top — a shell prompt or a message sent to Claude Code
  // (agentMessageMarks.js), whichever is nearer. Claimed over a focused terminal, since that is the only place
  // they mean anything, and only while it shows its normal buffer: in vim,
  // less or OpenCode the key is the program's. Anywhere else the key is let
  // through too — ⌘⇧↑ selects to the top of a text field on macOS. Matched
  // all the same, so a chord given to another command is still reported as
  // taken (`findConflicts`). Palette commands; menu.rs has no entry for them.
  'terminal-previous-prompt': {
    title: 'Terminal: Go to Previous Prompt',
    menuId: null,
    overTerminal: true,
    passThrough: (ctx) => !promptKeysClaimed(ctx),
    run: (ctx) => ctx.jumpToPrompt?.('previous'),
  },
  'terminal-next-prompt': {
    title: 'Terminal: Go to Next Prompt',
    menuId: null,
    overTerminal: true,
    passThrough: (ctx) => !promptKeysClaimed(ctx),
    run: (ctx) => ctx.jumpToPrompt?.('next'),
  },
  // Read-only on or off for the active terminal (bundle 4, A3;
  // src/lib/readOnly.js). A palette command with no chord of its own and no
  // place in the native menu, so nothing is taken from a shell as shipped.
  // Claimed over a focused terminal all the same: a chord the user gives it
  // must turn read-only OFF from inside the read-only terminal, where xterm
  // would drop the key. As for every command claimed over a terminal, a
  // bare Ctrl+letter chosen for it is then the app's. KB-11 holds the list.
  'toggle-read-only': {
    title: 'Terminal: Toggle Read-Only',
    menuId: null,
    overTerminal: true,
    run: (ctx) => ctx.toggleReadOnly?.(),
  },
  // Send to Agent (bundle 4, A4; src/lib/sendToAgent.js): an @ reference to
  // the editor's selection or file typed into the terminal running Claude
  // Code or OpenCode, Enter not pressed. Palette commands with no chord of
  // their own and no place in the native menu — the editor's context menu
  // has them — and not claimed over a terminal: they are the editor's.
  'send-selection-to-agent': {
    title: 'Send Selection to Agent',
    menuId: null,
    run: (ctx) => ctx.sendSelectionToAgent?.(),
  },
  'send-file-to-agent': {
    title: 'Send File to Agent',
    menuId: null,
    run: (ctx) => ctx.sendFileToAgent?.(),
  },
  // Open Markdown Preview (Orca bundle 5, F-B3-8; workbenchCommands.js
  // `openMarkdownPreviewActive`): a palette command with no chord of its own
  // (the human's decision) that a user may bind in Settings, as Send File to
  // Agent; no place in the native menu, and not claimed over a terminal.
  'open-markdown-preview': {
    title: 'Open Markdown Preview',
    menuId: null,
    run: (ctx) => ctx.openMarkdownPreview?.(),
  },
  'search-in-files': {
    title: 'Search in Files',
    // The terminal has no use for ⇧⌘F, and off macOS Ctrl+Shift+F is not a
    // bare Ctrl+letter, so the window may claim it everywhere.
    overTerminal: true,
    run: (ctx) => ctx.showView?.('search'),
  },
  'command-history': {
    title: 'Command History',
    // Deliberately NOT Ctrl+R. That is reverse-i-search in bash, zsh and
    // PSReadLine, KB-12 names it as a key that must reach the shell, and a
    // history palette that costs you the shell's own history search is a bad
    // trade whichever way you look at it.
    overTerminal: true,
    run: (ctx) => ctx.setCommandPaletteOpen(true, 'history'),
  },
  'go-to-unread-notification': {
    title: 'Go to Latest Unread Notification',
    // Keyboard and palette only: no menu has a place for it, and an id menu.rs
    // does not have would be one the native menu cannot show.
    menuId: null,
    // The whole point is to get from the terminal you are in to the one that
    // is waiting, and a focused terminal is this app's resting state. ⇧⌘U
    // never reaches the pty, and off macOS Ctrl+Shift+U is not a bare
    // Ctrl+letter — xterm sends nothing for it — the reasoning that lets
    // Search in Files take Ctrl+Shift+F. Ctrl+U itself stays the shell's
    // (KB-12). Monaco binds ⌘U / Ctrl+U and ⌘K ⌘U, never this chord, so
    // nothing is taken from the editor either.
    overTerminal: true,
    // Not over a dialog — Settings, a question: the key is the dialog's, and
    // a jump behind it sent the next keys to a terminal the dialog covered.
    // Nor while a menu that took the keyboard is open: it takes focus back,
    // and with it its own pane, as soon as its owner draws again. Both are
    // asked only when the chord matches. The bell's list is neither: it
    // closes itself when the jump moves the active tab.
    enabled: (ctx) => !ctx.isDialogOpen?.() && !ctx.isMenuOpen?.(),
    // Over the command palette it closes the palette first. Jumping under it
    // gave the terminal the keyboard while the palette stayed up — keys to
    // the shell, Escape no longer closing it. The palette's own row runs the
    // store's action itself, having closed.
    run: (ctx) => {
      if (ctx.isCommandPaletteOpen) ctx.setCommandPaletteOpen?.(false);
      ctx.goToLatestUnread?.();
    },
  },
  'mark-notifications-read': {
    title: 'Mark All Notifications Read',
    menuId: null,
    // No chord of its own, so nothing is taken from the shell as shipped. A
    // chord the user gives it is meant to work where the jump's does, from a
    // focused terminal — the app's resting state. As for every command
    // claimed over a terminal, a bare Ctrl+letter chosen for it is then the
    // app's; Settings names every such command. KB-11 holds the list.
    overTerminal: true,
    run: (ctx) => ctx.markAllNotificationsRead?.(),
  },
  'find-in-terminal': {
    title: 'Find in Terminal',
    // The scrollback is 5000 lines deep, and a find bar that stops working the
    // moment a terminal has focus would never work at all — focus on a
    // terminal IS this app's resting state. So it is claimed ahead of xterm,
    // like the side bar toggle above.
    //
    // The trade, stated plainly: off macOS `mod` is Ctrl, so Ctrl+F no longer
    // reaches readline as forward-char. VS Code makes the same trade with the
    // same key, the arrow keys do the same job, and this is one of the
    // shortcuts a user can now change in Settings. On macOS nothing is given
    // up — ⌘ never reaches the pty.
    overTerminal: true,
    // Inside Monaco the key is Monaco's own find (editor placement C2,
    // FC10). Anywhere else it is the active pane's: a file pane's Monaco
    // find, a terminal pane's find bar (workbenchCommands.js `findActive`).
    passThrough: (ctx) => ctx.isInMonacoEditor,
    run: (ctx) => ctx.openFind?.(),
  },
  'zoom-in': {
    title: 'Zoom In',
    overTerminal: true,
    run: (ctx) => ctx.zoomFont?.(1),
  },
  'zoom-out': {
    title: 'Zoom Out',
    overTerminal: true,
    run: (ctx) => ctx.zoomFont?.(-1),
  },
  'zoom-reset': {
    title: 'Reset Zoom',
    overTerminal: true,
    run: (ctx) => ctx.resetZoom?.(),
  },
  'reload-guard': {
    title: 'Block reload',
    menuId: null,
    // Not a feature — a guard, and the only command whose whole job is to
    // swallow a key.
    //
    // A reload restarts the frontend from nothing, and `bootstrap` reaps every
    // PTY the backend still holds before it spawns anything (see
    // `PtyManager::retain_only`). So one stray Ctrl+Shift+R kills every shell
    // in the window — running builds, ssh sessions, the lot — with no warning
    // and no undo. Nobody reloads a terminal IDE on purpose; the chord is here
    // from the browser, not from the product.
    //
    // Not configurable: rebinding a guard is not a thing anyone wants, and
    // whether it applies is decided by `ctx.blockReload`, which is false in
    // development where reloading IS the point.
    configurable: false,
    overTerminal: true,
    guard: true,
    enabled: (ctx) => Boolean(ctx.blockReload),
    run: () => {},
  },
  'reload-guard-ctrl-r': {
    title: 'Block reload (Ctrl+R)',
    menuId: null,
    // Ctrl+R, outside a terminal. In a terminal it is the shell's
    // reverse-i-search: xterm turns it into ^R and the page never reloads, so
    // it is neither claimed over one (not `overTerminal`) nor when the key
    // comes from one. Everywhere else WebView2 155 reloaded the page on it —
    // the editor focused, every shell reaped with the reload (V29); the 0.2.3
    // measurement that WebView2 swallowed it on its own no longer holds.
    //
    // Windows only: WKWebView and WebKitGTK never reload on Ctrl+R, and there
    // the guard only took the chord from a user who had bound it to something.
    configurable: false,
    guard: true,
    windowsOnly: true,
    enabled: (ctx) => Boolean(ctx.blockReload) && Boolean(ctx.isWindows) && !ctx.isInTerminal,
    run: () => {},
  },
  escape: {
    title: 'Dismiss',
    menuId: null,
    // Escape belongs to whatever is on screen; closing the palette must not
    // stop a dialog or an inline input from seeing it too.
    //
    // With nothing else to close, it takes down the newest error toast: an
    // error stays until dismissed and never takes focus, so without this its
    // Dismiss button needed the mouse. Only when the key is nobody else's —
    // never from a terminal (Claude Code and vim live on Escape, and this
    // runs in the bubble phase, where xterm may or may not have stopped it),
    // never over a dialog, a menu or the bell's list, which close on it
    // themselves, and never once another handler took it (`defaultPrevented`:
    // the palette's own field, the Explorer's filter, the find bar, the bell's
    // list). Still not preventDefault-ed, so what is on screen sees the key
    // either way.
    //
    // The bell's list needs both checks. Its listener is on the window too,
    // and which of the two runs first is the order they were added in. Run
    // first, it takes the key (`defaultPrevented`) — and React may already
    // have taken the list out of the page, since a real keypress runs
    // microtasks between listeners. Run second, the list is still in the
    // page (`isBellListOpen`, `bellListOpen` above).
    configurable: false,
    preventDefault: false,
    run: (ctx) => {
      if (ctx.isCommandPaletteOpen) {
        ctx.setCommandPaletteOpen(false);
        return;
      }
      if (ctx.isInTerminal || ctx.defaultPrevented) return;
      if (ctx.isDialogOpen?.() || ctx.isMenuOpen?.() || ctx.isBellListOpen?.()) return;
      ctx.dismissNewestErrorToast?.();
    },
  },
};

/**
 * The chords each command answers to out of the box.
 *
 * Order decides nothing here — no two commands share a keypress, which
 * CK-06 holds on both platforms — but reading order is kept roughly menu
 * order. Once a user binds one keypress to two commands, the one whose
 * defaults come first here runs it; `findConflicts` says which.
 */
export const DEFAULT_KEYBINDINGS = [
  { command: 'quick-open', key: 'mod+p' },
  { command: 'all-commands', key: 'mod+shift+p' },
  { command: 'command-palette', key: 'mod+k' },
  { command: 'open-folder', key: 'mod+shift+o' },
  // Next to Open Folder, and nothing in a shell wants ⌥⌘O / Ctrl+Alt+O.
  { command: 'open-recent', key: 'mod+alt+o' },
  { command: 'preferences', key: 'mod+comma' },
  { command: 'save', key: 'mod+s' },
  { command: 'split-down', key: 'mod+shift+d' },
  // Two spellings, because ⌘D is fine and Ctrl+D is not. ⌘ collides with
  // nothing in a pty, and on macOS the native menu owns the key anyway (see
  // `terminal_safe` in menu.rs), so it stays. Off macOS `mod` IS Ctrl, and
  // Ctrl+D is EOF: the menu advertised it, and pressing it with a terminal
  // focused — the ordinary state in a terminal app — ended the shell instead
  // of splitting the pane. Ctrl+Alt+D is the choice `open-recent` already
  // made one line up: nothing in a shell wants it.
  //
  // macOS first, and `shortcutLabel` skips the ⌘ spelling off macOS, so each
  // platform prints the chord it can actually press.
  { command: 'split-right', key: 'cmd+d' },
  { command: 'split-right', key: 'ctrl+alt+d' },
  { command: 'close-window', key: 'mod+shift+w' },
  { command: 'close-pane', key: 'mod+w' },
  { command: 'focus-next-pane', key: 'mod+alt+right' },
  { command: 'focus-previous-pane', key: 'mod+alt+left' },
  // Next/Previous Tab: Ctrl+PageDown/PageUp on every platform — GNOME
  // Terminal's, VS Code's and the browsers' — and on macOS ⌘⇧] / ⌘⇧[ as well,
  // Terminal.app's and iTerm2's. Over a terminal, Ctrl+PageUp/Down are then
  // the app's rather than vim's tab-page keys (see the commands).
  //
  // `macOnly`: a default spelled with ⌘ for macOS alone. Off macOS its ⌘ is
  // the Windows or Super key, which the desktop mostly keeps for itself
  // (Win+1 starts the first taskbar app on Windows, Super+1 the first
  // favourite in GNOME), so the binding is not in force there
  // (`bindingMatches`). A chord a user records with that key is theirs, and
  // works.
  { command: 'next-tab', key: 'ctrl+pagedown' },
  { command: 'next-tab', key: 'cmd+shift+bracketright', macOnly: true },
  { command: 'previous-tab', key: 'ctrl+pageup' },
  { command: 'previous-tab', key: 'cmd+shift+bracketleft', macOnly: true },
  // Go to Tab 1-8 and the last tab, ⌘9 as in browsers and VS Code: macOS
  // alone. Off macOS there is no default. Alt+1..9 is readline's
  // digit-argument (ESC 1..9) and irssi's and weechat's window keys, and
  // Ctrl+Alt+digit is AltGr on Windows layouts — German AltGr+7..0 types
  // { [ ] }. A user can bind their own in Settings.
  ...[1, 2, 3, 4, 5, 6, 7, 8].map((n) => ({ command: `go-to-tab-${n}`, key: `cmd+${n}`, macOnly: true })),
  { command: 'go-to-last-tab', key: 'cmd+9', macOnly: true },
  // The browsers' and VS Code's Reopen Closed Tab: ⌘⇧T, Ctrl+Shift+T off
  // macOS (a `mod` chord, so in force on every platform).
  { command: 'reopen-closed-terminal', key: 'mod+shift+t' },
  // The recent-terminals switcher: literal Ctrl everywhere, macOS too.
  { command: 'switch-recent-tab', key: 'ctrl+tab' },
  { command: 'switch-recent-tab-back', key: 'ctrl+shift+tab' },
  // iTerm2's own chord for "Maximize Active Pane" (⌘⇧Enter), and Ctrl+Shift+
  // Enter off macOS, where nothing in a shell reads it: xterm sends it as the
  // Enter key. tmux's `Prefix z` is a prefix NexTerm does not have.
  { command: 'toggle-pane-zoom', key: 'mod+shift+enter' },
  // Literal Ctrl on every platform, and matched on `code` because shift plus
  // backtick reports `~` on a US layout.
  { command: 'new-terminal', key: 'ctrl+shift+backquote' },
  { command: 'toggle-panel', key: 'ctrl+backquote' },
  { command: 'toggle-secondary', key: 'mod+alt+b' },
  { command: 'toggle-sidebar', key: 'mod+b' },
  { command: 'clear-terminal', key: 'mod+l' },
  // Ctrl+Shift+Up/Down, ⌘⇧↑/↓ on macOS (the human's choice, 2026-11-18).
  { command: 'terminal-previous-prompt', key: 'mod+shift+up' },
  { command: 'terminal-next-prompt', key: 'mod+shift+down' },
  { command: 'search-in-files', key: 'mod+shift+f' },
  { command: 'command-history', key: 'mod+shift+h' },
  // U for unread. Mark All Notifications Read has no chord: it is one click
  // in the bell's list, and the palette has it.
  { command: 'go-to-unread-notification', key: 'mod+shift+u' },
  { command: 'find-in-terminal', key: 'mod+f' },
  // Two spellings of "bigger", because `+` is the shifted `=` on most layouts
  // and people press whichever they think of. The menu shows the first.
  { command: 'zoom-in', key: 'mod+equal' },
  { command: 'zoom-in', key: 'mod+shift+equal' },
  { command: 'zoom-out', key: 'mod+minus' },
  { command: 'zoom-reset', key: 'mod+0' },
  // The guard's several spellings of "reload". `mod+r` is deliberately absent:
  // off macOS that is Ctrl+R, which is reverse-i-search in every shell.
  { command: 'reload-guard', key: 'f5' },
  { command: 'reload-guard', key: 'mod+shift+r' },
  { command: 'reload-guard', key: 'ctrl+shift+r' },
  { command: 'reload-guard', key: 'cmd+r' },
  { command: 'reload-guard', key: 'cmd+shift+r' },
  // Plain Ctrl+R, refused only outside a terminal (see the command).
  { command: 'reload-guard-ctrl-r', key: 'ctrl+r' },
  { command: 'escape', key: 'escape' },
];

/** Commands a user may rebind — everything but the two that are not choices. */
export function configurableCommands() {
  return Object.entries(COMMANDS)
    .filter(([, cmd]) => cmd.configurable !== false)
    .map(([id, cmd]) => ({ id, title: cmd.title }));
}

/**
 * The rebindable commands whose keys a focused terminal never sees, because
 * they are claimed ahead of it (`overTerminal`). Read from the flags, so what
 * Settings tells someone hunting for a key their shell lost is what the code
 * does.
 */
export function commandsOverTerminal() {
  return configurableCommands().filter(({ id }) => COMMANDS[id].overTerminal);
}

/** Keys that only modify the next one, or are an input method at work. */
const NOT_A_KEY_YET = new Set(['Control', 'Shift', 'Alt', 'AltGraph', 'Meta', 'OS', 'Dead', 'Process']);

/**
 * What the shortcut recorder in Settings does with a keydown:
 *
 *   { action: 'cancel' }          Escape: stop recording, bind nothing
 *   { action: 'leave' }           Tab or Shift+Tab: focus moves on as it
 *                                 always does, which ends the recording
 *   { action: 'wait' }            only a modifier so far, or an IME composing
 *   { action: 'refuse', reason }  no shortcut is made of that; say why
 *   { action: 'bind', key }       the chord pressed, as `parseChord` reads it
 *
 * The recorder used to bind the first key that was not a modifier. Tab,
 * pressed to move on, became Find in Terminal's chord, and as that command is
 * claimed ahead of a focused terminal, Tab completion stopped working in every
 * shell and agent. Escape, pressed to give up, closed the whole Settings
 * window.
 *
 * A key on its own is no shortcut, F-keys apart. A letter, digit or
 * punctuation mark, Space, Enter, Backspace, an arrow: each belongs to what is
 * being typed in, and a command bound to one takes it from the editor and
 * every text field — and from every terminal, for a command claimed over one.
 * Shift alone does not change that; it types capitals. Ctrl, ⌘ or Alt does.
 *
 * Every modifier held is kept. `chordFromEvent` records the application
 * modifier as `mod` and drops the other one — Ctrl on macOS, the Windows key
 * elsewhere — so Ctrl+⌘+J was bound as ⌘J and plain ⌘J ran it. It is put back
 * here.
 */
export function recordKeydown(e, { isMac = false } = {}) {
  if (e.isComposing || e.keyCode === 229) return { action: 'wait' };
  if (e.key === 'Escape') return { action: 'cancel' };
  if (e.key === 'Tab' && !e.ctrlKey && !e.altKey && !e.metaKey) return { action: 'leave' };
  if (NOT_A_KEY_YET.has(e.key)) return { action: 'wait' };

  const chord = chordFromEvent(e, { isMod: isMac ? e.metaKey : e.ctrlKey });
  if (!chord) return { action: 'wait' };
  if (isMac && e.ctrlKey && e.metaKey) chord.ctrl = true;
  if (!isMac && e.metaKey) chord.cmd = true;

  // A key the chord grammar has no name for (CapsLock, Insert) would be
  // saved as text that does not parse, which unbinds the command.
  const key = stringifyChord(chord);
  if (!parseChord(key)) return { action: 'refuse', reason: 'That key cannot be part of a shortcut.' };

  const held = chord.mod || chord.ctrl || chord.cmd || chord.alt;
  if (!held && !/^F\d+$/.test(chord.key ?? '')) {
    const hold = isMac ? '⌘, ⌃ or ⌥' : 'Ctrl or Alt';
    return { action: 'refuse', reason: `A shortcut needs ${hold}, or an F-key.` };
  }
  return { action: 'bind', key };
}

/**
 * Turn the defaults plus a user's overrides into the list actually in force.
 *
 * `overrides` is `{ [commandId]: string | string[] | null }` — one chord,
 * several, or null to unbind the command entirely. An unknown command id or an
 * unparseable chord is dropped WITH A REASON rather than throwing: this is user
 * input, and one bad entry must not cost the user every other shortcut.
 *
 * Returns `{ bindings, problems }`. Nothing here reads a store, so the settings
 * window can resolve a candidate and show its conflicts before saving anything.
 */
/** Whether a chord holds Ctrl, ⌘ or Alt, or is an F-key — what a shortcut needs. */
function heldOrFKey(chord) {
  return Boolean(chord.mod || chord.ctrl || chord.cmd || chord.alt) || /^f\d+$/i.test(chord.key ?? '');
}

export function resolveKeybindings(overrides = {}) {
  const problems = [];
  const byCommand = new Map();

  for (const entry of DEFAULT_KEYBINDINGS) {
    if (!byCommand.has(entry.command)) byCommand.set(entry.command, []);
    // A macOS-only default keeps saying so; a user's chord never does.
    byCommand.get(entry.command).push(entry.macOnly ? { key: entry.key, macOnly: true } : entry.key);
  }

  for (const [command, value] of Object.entries(overrides || {})) {
    const spec = COMMANDS[command];
    if (!spec) {
      problems.push({ command, reason: 'no such command' });
      continue;
    }
    if (spec.configurable === false) {
      problems.push({ command, reason: 'this one cannot be rebound' });
      continue;
    }
    if (value === null) {
      byCommand.set(command, []);
      continue;
    }
    const keys = (Array.isArray(value) ? value : [value]).filter((k) => typeof k === 'string');
    const usable = [];
    let bare = false;
    for (const key of keys) {
      const chord = parseChord(key);
      if (!chord) {
        problems.push({ command, key, reason: 'not a chord' });
      } else if (!heldOrFKey(chord)) {
        // What the recorder refuses (`recordKeydown`), and what it saved
        // before it did: Tab or Enter recorded on the way out of the field.
        // Bound, it took that key from every shell and agent for good.
        bare = true;
        problems.push({ command, key, reason: 'needs Ctrl, ⌘ or Alt, or an F-key' });
      } else {
        usable.push(key);
      }
    }
    // Nothing left but such keys: the command keeps its own shortcut rather
    // than having none.
    if (usable.length === 0 && bare) continue;
    byCommand.set(command, usable);
  }

  const bindings = [];
  for (const [command, keys] of byCommand) {
    for (const item of keys) {
      const key = typeof item === 'string' ? item : item.key;
      const chord = parseChord(key);
      if (!chord) continue;
      bindings.push(item.macOnly ? { command, key, chord, macOnly: true } : { command, key, chord });
    }
  }
  return { bindings, problems };
}

/**
 * Whether `e` presses `binding`: its chord (`chordMatches`), and for a
 * default spelled with ⌘ for macOS alone (`macOnly`, DEFAULT_KEYBINDINGS),
 * only where ⌘ is the app modifier. Off macOS the app modifier is Ctrl,
 * which such a chord leaves up, so `isMod` is false there and Win+1 runs
 * nothing. `findBinding` and `findConflicts` both ask this, so what the
 * keyboard runs and what Settings reports cannot come apart.
 */
function bindingMatches(binding, e, isMod) {
  return chordMatches(binding.chord, e, isMod) && (!binding.macOnly || Boolean(isMod));
}

/**
 * What `event.key` is for the punctuation keys a chord matches on `code`, as
 * a US layout reports them — so that the press built from `mod+comma` also
 * reaches a chord spelled `mod+,`.
 */
const PUNCTUATION_KEY = {
  Backquote: '`', Minus: '-', Equal: '=', BracketLeft: '[', BracketRight: ']',
  Backslash: '\\', Semicolon: ';', Quote: "'", Comma: ',', Period: '.', Slash: '/',
};

/**
 * The keydown pressing `chord` produces on one platform: `mod` held as ⌘ on
 * macOS and as Ctrl elsewhere, every other modifier as written.
 */
function pressOf(chord, isMac) {
  return {
    ctrlKey: Boolean(chord.ctrl || (chord.mod && !isMac)),
    metaKey: Boolean(chord.cmd || (chord.mod && isMac)),
    shiftKey: Boolean(chord.shift),
    altKey: Boolean(chord.alt),
    key: chord.code ? PUNCTUATION_KEY[chord.code] ?? '' : chord.key,
    code: chord.code ?? '',
  };
}

/**
 * Bindings that never run on this platform, because the keypress that is
 * their chord runs another command first.
 *
 * Asked of the keys pressed, not of the text: off macOS `mod+alt+d` and
 * `ctrl+alt+d` are both Ctrl+Alt+D, and on macOS `mod+d` and `cmd+d` are both
 * ⌘D. Compared as strings those never met, so recording Ctrl+Alt+D for Open
 * Recent took Split Right's only chord off macOS with no warning. Each
 * binding's own keypress goes to the matcher `findBinding` uses, in the order
 * it uses them, and the first binding to match is the one that runs — so
 * what this reports is what the keyboard does.
 *
 * Reported rather than resolved: letting whichever came first win is how a
 * shortcut silently changes meaning when an unrelated line moves.
 *
 * Each conflict is `{ key, command }`, the binding that never runs,
 * `{ winner, winnerKey }`, the one that runs instead, and `commands`, the
 * two of them with the winner first.
 */
export function findConflicts(bindings, { isMac = false, isWindows = false } = {}) {
  const conflicts = [];
  // A command in force on Windows alone takes no keypress anywhere else, and
  // a default spelled with ⌘ for macOS alone (`macOnly`) none off macOS: it
  // never ran there, so a chord of the user's on the same keys takes nothing
  // from it — Win+1 recorded for Split Right leaves Go to Tab 1 as it was.
  const inForce = bindings.filter(
    (b) => (isWindows || !COMMANDS[b.command]?.windowsOnly) && (isMac || !b.macOnly)
  );
  for (const binding of inForce) {
    const press = pressOf(binding.chord, isMac);
    const isMod = isMac ? press.metaKey : press.ctrlKey;
    const first = inForce.find((b) => bindingMatches(b, press, isMod));
    if (!first || first.command === binding.command) continue;
    conflicts.push({
      key: binding.key,
      command: binding.command,
      winner: first.command,
      winnerKey: first.key,
      commands: [first.command, binding.command],
    });
  }
  return conflicts;
}

/**
 * One conflict in words: the keypress, the command it runs and the one it
 * never runs — "Ctrl+Alt+D runs Open Recent…, never Split Pane Right".
 *
 * The keypress is written as it is pressed, `mod` spelled out as the key it
 * is here, so `mod+alt+d` and `ctrl+alt+d` read as the one chord they are.
 */
export function describeConflict(conflict, { isMac = false } = {}) {
  const chord = parseChord(conflict.key);
  const pressed = chord && {
    ...chord,
    mod: false,
    ctrl: Boolean(chord.ctrl || (chord.mod && !isMac)),
    cmd: Boolean(chord.cmd || (chord.mod && isMac)),
  };
  const title = (id) => COMMANDS[id]?.title ?? id;
  return `${displayChord(pressed, { isMac })} runs ${title(conflict.winner)}, never ${title(conflict.command)}`;
}

/** The bindings in force when nobody has overridden anything. */
export const DEFAULT_RESOLVED = resolveKeybindings({}).bindings;

/**
 * The binding `e` presses, or null. Runs nothing.
 *
 * While a dialog that keeps the app still is open (`ctx.modalOpen()` — the
 * run dialog of a project command, the review that trusts a folder's
 * commands; src/lib/modalLock.js), no command of the app's answers a key:
 * behind the run dialog a chord moved the active pane, closed the terminal
 * the line was for, or opened the palette under it. The reload guards are
 * the exception — a reload under a dialog still reaps every shell.
 */
export function findBinding(e, ctx) {
  const bindings = ctx?.bindings ?? DEFAULT_RESOLVED;
  const modal = typeof ctx?.modalOpen === 'function' ? ctx.modalOpen() : Boolean(ctx?.modalOpen);
  for (const binding of bindings) {
    if (!bindingMatches(binding, e, ctx?.isMod)) continue;
    const spec = COMMANDS[binding.command];
    if (!spec) continue;
    if (modal && !spec.guard) continue;
    if (spec.enabled && !spec.enabled(ctx)) continue;
    return { ...binding, spec, id: binding.command };
  }
  return null;
}

/**
 * Whether a reload guard, enabled, would have claimed `e` — either of them:
 * Ctrl+R's too, or a command bound to Ctrl+R and let through in the editor
 * still left WebView2 to reload (see `dispatchKeydown`).
 */
function reloadGuardMatches(e, ctx) {
  const bindings = ctx?.bindings ?? DEFAULT_RESOLVED;
  return bindings.some((b) => {
    const spec = COMMANDS[b.command];
    if (!spec?.guard) return false;
    if (spec.enabled && !spec.enabled(ctx)) return false;
    return chordMatches(b.chord, e, ctx?.isMod);
  });
}

/**
 * Run whatever `e` maps to. Returns the command id when it acted, the id
 * prefixed with `pass:` when it deliberately let the key through, and null
 * when nothing claimed it.
 */
export function dispatchKeydown(e, ctx) {
  const binding = findBinding(e, ctx);
  if (!binding) return null;
  const { spec } = binding;
  if (spec.passThrough?.(ctx, binding)) {
    // The key goes on to the editor, but not on to a reload: a command bound
    // to F5 or Ctrl+Shift+R comes before the guard and let it through in the
    // editor, and WebView2 reloaded the page — every shell reaped with it.
    if (reloadGuardMatches(e, ctx)) e.preventDefault();
    return `pass:${binding.command}`;
  }
  if (spec.preventDefault !== false) e.preventDefault();
  spec.run(ctx);
  return binding.command;
}

/**
 * What the capture-phase listener does with a keydown, before anything on the
 * page sees it.
 *
 * In a terminal: the chords claimed ahead of xterm (`dispatchKeydownOverTerminal`).
 *
 * Anywhere else but the editor: a reload chord loses its default here, and
 * nothing more — the field and the bubble-phase listener still get the key.
 * Several fields stop their keydowns from bubbling (the Explorer's name and
 * filter boxes, Search, the rename fields), so the guards in the bubble phase
 * never saw a Ctrl+R, F5 or Ctrl+Shift+R typed into one, and WebView2
 * reloaded the page — every shell reaped with it. The editor is left to the
 * bubble phase, which it reaches having run its own bindings first
 * (`dispatchKeydown`).
 *
 * Returns the command id when a terminal's chord ran, `guard` when only a
 * reload was refused, and null otherwise.
 */
export function dispatchKeydownCapture(e, ctx) {
  if (ctx?.isInTerminal) return dispatchKeydownOverTerminal(e, ctx);
  if (ctx?.isInMonacoEditor || !reloadGuardMatches(e, ctx)) return null;
  e.preventDefault();
  return 'guard';
}

/**
 * The same, for the capture-phase listener that runs while a terminal has
 * focus.
 *
 * A chord the terminal needs belongs to the terminal — xterm turns ^C, ^D and
 * ^L into control bytes and the app must not take them. The exceptions are the
 * window-chrome chords the menu advertises, which have to work wherever focus
 * happens to be; they mark themselves `overTerminal`, and this runs ahead of
 * xterm. Anything not marked is left untouched, still bound for the shell.
 */
export function dispatchKeydownOverTerminal(e, ctx) {
  const binding = findBinding(e, ctx);
  if (!binding?.spec?.overTerminal) return null;
  // Matched, but the terminal's program keeps the key (the prompt commands
  // on the alternate screen): neither swallowed nor stopped.
  if (binding.spec.passThrough?.(ctx, binding)) return `pass:${binding.command}`;
  if (binding.spec.preventDefault !== false) e.preventDefault();
  // The point of running in capture: xterm must not also see this and turn it
  // into a control byte.
  e.stopPropagation();
  binding.spec.run(ctx);
  return binding.command;
}

/** The menu item id a command serves, or null when it has no menu entry. */
export function menuIdOf(binding) {
  const id = binding?.command ?? binding?.id ?? binding;
  const spec = binding?.spec ?? COMMANDS[id];
  if (!spec) return null;
  return spec.menuId === undefined ? id : spec.menuId;
}

/**
 * Every chord in force for a command, for a menu label or a settings row.
 *
 * Given `isMac`, the chords in force on that platform only: off macOS a
 * default spelled with ⌘ for macOS alone (`macOnly`) is left out, so a
 * Windows or Linux settings row does not show ⌘1 for Go to Tab 1, a chord
 * that does nothing there (`bindingMatches`). Without `isMac` every chord is
 * listed, for a caller that picks its own (`shortcutLabel`, the menus).
 */
export function keysFor(command, bindings = DEFAULT_RESOLVED, { isMac } = {}) {
  const offMac = isMac === false;
  return bindings.filter((b) => b.command === command && !(offMac && b.macOnly)).map((b) => b.key);
}

/**
 * The rebindable commands a search in Settings finds, in `configurableCommands`
 * order: every one for a blank query; otherwise those whose title or id holds
 * the query, or one of whose chords in force on the platform reads with it
 * (`ctrl+p`, `⌘K`), ignoring case.
 *
 * Moved here unchanged from KeybindingSettings.jsx, so the Keyboard Shortcuts
 * page and the Settings window's result list (settingsTree.js) find the same
 * commands, and so plain JS can ask without importing a .jsx file.
 */
export function matchingCommands(query = '', bindings = DEFAULT_RESOLVED, { isMac } = {}) {
  const q = query.trim().toLowerCase();
  const all = configurableCommands();
  if (!q) return all;
  return all.filter(
    (c) =>
      c.title.toLowerCase().includes(q) ||
      c.id.includes(q) ||
      keysFor(c.id, bindings, { isMac }).some((k) => displayChord(k, { isMac }).toLowerCase().includes(q))
  );
}

/**
 * How a command's shortcut should be written where it is advertised — a menu
 * row, a palette entry — or '' when the user has unbound it.
 *
 * The first chord the reader can actually press, because there is one place to
 * print it and an OS menu item carries one key equivalent. A chord spelled
 * with `cmd` needs a ⌘ key, so off macOS it is skipped rather than printed:
 * `split-right` is ⌘D on macOS and Ctrl+Alt+D elsewhere, and a Windows menu
 * reading "Cmd+D" names a key that machine does not have.
 *
 * `isMac` is an argument rather than read from `navigator` so this file stays
 * testable on both platforms at once.
 */
export function shortcutLabel(command, bindings = DEFAULT_RESOLVED, { isMac = false } = {}) {
  const usable = keysFor(command, bindings).filter(
    (key) => isMac || !parseChord(key)?.cmd
  );
  const key = usable[0];
  return key ? displayChord(key, { isMac }) : '';
}
