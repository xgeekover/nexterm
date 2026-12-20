/**
 * The menu may not advertise a shortcut that nothing listens for.
 *
 * Four of them did. `Open Folder…` showed ⌘⇧O / Ctrl+Shift+O, `Settings…`
 * showed ⌘, , `Exit` showed ⌘⇧W and `Toggle Terminals Side Bar` showed ⌘⌥B —
 * and `useKeybindings` handled none of the four. On macOS three of them worked
 * anyway, by accident, because the native menu in src-tauri/src/menu.rs
 * registers its own accelerators; on Windows and Linux, where NexTerm draws
 * its own menu, pressing them did nothing at all. Nothing caught it because
 * the label lived in one file as a string and the handler in another as an
 * `if`, and no test could compare a string to an `if`.
 *
 * So the chords are data now. These cases take the chord each menu entry
 * advertises, build the KeyboardEvent a real keypress would produce — on both
 * platforms, since "mod" is ⌘ on one and Ctrl on the other — and assert that
 * exactly the right binding claims it.
 */
import { describe, test, assert } from '../e2e/harness/testFramework.js';
import { MENU_BAR } from '../../src/lib/menuActions.js';
import { chordMatches, parseChord } from '../../src/lib/chords.js';
import {
  COMMANDS,
  DEFAULT_RESOLVED,
  findBinding,
  dispatchKeydown,
  dispatchKeydownCapture,
  dispatchKeydownOverTerminal,
  keysFor,
  menuIdOf,
  shortcutLabel,
} from '../../src/lib/keybindings.js';

/** Every menu entry that advertises a shortcut. */
const MENU_ITEMS = MENU_BAR.flatMap((menu) => menu.items).filter((i) => i.id && i.key);

/**
 * Menu entries that advertise no shortcut, on purpose, because no keybinding
 * serves them. About NexTerm is reached from the menus, the palette and the
 * status bar's version only; Help ▸ Check for Updates… from the menus, the
 * palette and the About window only (T-20261219-224308-9456, B7). The same
 * set as native_menu.test.js's, spelled out so that adding another is a
 * decision.
 */
const NO_SHORTCUT = new Set(['about', 'check-for-updates']);

/** What the glyph keys report as `event.key` unshifted. */
const CODE_TO_KEY = { Backquote: '`', Comma: ',', Period: '.', Slash: '/', Minus: '-', Equal: '=' };

/**
 * The event a real keypress for the chord `key` produces on `platform`.
 *
 * Built from the chord the menu shows, and deliberately NOT from
 * `chordMatches` — this models the browser, so the matcher is still free to be
 * wrong about it.
 *
 * The difference that matters: "mod" is ⌘ on macOS (metaKey, ctrlKey stays
 * FALSE) and Ctrl on Windows and Linux (ctrlKey TRUE) — so a Windows event
 * looks, to any rule written in terms of `e.ctrlKey`, exactly like a literal
 * Ctrl chord. That overlap is where an ordering mistake would hide.
 */
function eventFor(key, platform) {
  const chord = parseChord(key);
  assert.ok(chord, `not a chord: ${key}`);
  const e = {
    ctrlKey: Boolean(chord.ctrl),
    metaKey: Boolean(chord.cmd),
    shiftKey: Boolean(chord.shift),
    altKey: Boolean(chord.alt),
    key: '',
    code: '',
  };
  if (chord.mod) {
    if (platform === 'macos') e.metaKey = true;
    else e.ctrlKey = true;
  }
  if (chord.code) {
    e.code = chord.code;
    e.key = CODE_TO_KEY[chord.code] ?? '';
    // `shift` + backtick reports '~' on a US layout, which is exactly why the
    // table matches on `code` rather than `key` for that one.
    if (chord.code === 'Backquote' && e.shiftKey) e.key = '~';
  } else if (chord.key.length === 1) {
    // A letter. Shift makes the browser report the capital.
    e.key = e.shiftKey ? chord.key.toUpperCase() : chord.key;
    e.code = `Key${chord.key.toUpperCase()}`;
  } else {
    e.key = chord.key;
    e.code = chord.key;
  }
  return e;
}

/** What `hasMod` would say for this event on this platform. */
const isModFor = (e, platform) => (platform === 'macos' ? e.metaKey : e.ctrlKey);

const ctxFor = (e, platform, extra = {}) => ({
  isMod: isModFor(e, platform),
  isWindows: platform === 'windows',
  isInMonacoEditor: false,
  isCommandPaletteOpen: false,
  ...extra,
});

const PLATFORMS = ['macos', 'windows'];

describe('Keybinding table: the menu and the keyboard cannot drift apart', () => {
  test('KB-00: there is a menu to check in the first place', () => {
    // KB-01, KB-02 and KB-10 all loop over MENU_ITEMS, so an empty list would
    // report three passes having checked nothing. Not hypothetical: the menu
    // entries stopped carrying their chord under the old name when the
    // shortcuts started coming from the bindings, and every one of those cases
    // went green iterating an empty array.
    const withoutShortcut = MENU_BAR.flatMap((m) => m.items)
      .filter((i) => i.id && !i.key && !NO_SHORTCUT.has(i.id))
      .map((i) => i.id);
    assert.deepEqual(withoutShortcut, [], 'these menu entries advertise no shortcut at all');
    assert.equal(MENU_ITEMS.length, 22, `expected the whole menu, got ${MENU_ITEMS.length} entries`);
    // The exception stays exact: each entry is in the menu, shows nothing,
    // and has no command a binding could give a chord to.
    for (const id of NO_SHORTCUT) {
      const entry = MENU_BAR.flatMap((m) => m.items).find((i) => i.id === id);
      assert.ok(entry, `${id} is excepted but the menu has no such entry`);
      assert.deepEqual([entry.key, entry.shortcut], [null, ''], `${id} must advertise no shortcut`);
      const servedBy = Object.keys(COMMANDS).filter((command) => menuIdOf(command) === id);
      assert.deepEqual(servedBy, [], `${id} has a command now; take it out of NO_SHORTCUT`);
    }
  });

  test('KB-01: every shortcut the menu advertises is claimed by a binding', () => {
    const unclaimed = [];
    for (const platform of PLATFORMS) {
      for (const menuItem of MENU_ITEMS) {
        const e = eventFor(menuItem.key, platform);
        const binding = findBinding(e, ctxFor(e, platform));
        if (!binding) {
          unclaimed.push(`${platform}: ${menuItem.id} (${menuItem.shortcut})`);
        }
      }
    }
    assert.deepEqual(
      unclaimed,
      [],
      `these menu entries show a shortcut nothing listens for:\n  ${unclaimed.join('\n  ')}`
    );
  });

  test('KB-02: and it is claimed by the binding for THAT command, not another', () => {
    const wrong = [];
    for (const platform of PLATFORMS) {
      for (const menuItem of MENU_ITEMS) {
        const e = eventFor(menuItem.key, platform);
        const binding = findBinding(e, ctxFor(e, platform));
        if (binding && binding.id !== menuItem.id) {
          wrong.push(`${platform}: ${menuItem.shortcut} is ${menuItem.id} in the menu but ran ${binding.id}`);
        }
      }
    }
    assert.deepEqual(wrong, [], `shortcuts land on the wrong command:\n  ${wrong.join('\n  ')}`);
  });

  test('KB-03: the four that used to do nothing off macOS now do something', () => {
    // Named individually rather than left to KB-01: these are the regression.
    for (const id of ['open-folder', 'preferences', 'close-window', 'toggle-secondary']) {
      const menuItem = MENU_ITEMS.find((i) => i.id === id);
      assert.ok(menuItem, `${id} is still in the menu`);
      for (const platform of PLATFORMS) {
        const e = eventFor(menuItem.key, platform);
        const binding = findBinding(e, ctxFor(e, platform));
        assert.equal(binding?.id, id, `${id} must be claimed on ${platform} (${menuItem.shortcut})`);
      }
    }
  });

  test('KB-04: pressing each one actually calls the action behind it', () => {
    const calls = [];
    const stub = (name) => (...args) => calls.push(`${name}(${args.join(',')})`);
    const actions = {
      setCommandPaletteOpen: stub('palette'),
      setSettingsModalOpen: stub('settings'),
      toggleSidebar: stub('sidebar'),
      togglePanel: stub('panel'),
      toggleSecondarySidebar: stub('secondary'),
      saveFile: stub('save'),
      pickRoot: stub('pickRoot'),
      splitActivePane: stub('split'),
      closeActivePane: stub('closePane'),
      focusNextPane: stub('focusPane'),
      togglePaneZoom: stub('zoomPane'),
      createTerminalTab: stub('newTerminal'),
      clearTerminal: stub('clear'),
      openFind: stub('find'),
      showView: stub('showView'),
      zoomFont: stub('zoom'),
      resetZoom: stub('zoomReset'),
      closeWindow: stub('closeWindow'),
      activeEditorTabId: 'tab-1',
    };

    const expected = {
      'open-folder': 'pickRoot()',
      'open-recent': 'palette(true,recent)',
      'preferences': 'settings(true)',
      'close-window': 'closeWindow()',
      'toggle-secondary': 'secondary()',
      'toggle-sidebar': 'sidebar()',
      'toggle-panel': 'panel()',
      'new-terminal': 'newTerminal()',
      'save': 'save(tab-1)',
      'split-right': 'split(horizontal)',
      'split-down': 'split(vertical)',
      'close-pane': 'closePane()',
      'toggle-pane-zoom': 'zoomPane()',
      'clear-terminal': 'clear()',
      'command-palette': 'palette(true)',
      'quick-open': 'palette(true,files)',
      'find-in-terminal': 'find()',
      'search-in-files': 'showView(search)',
      'command-history': 'palette(true,history)',
      'zoom-in': 'zoom(1)',
      'zoom-out': 'zoom(-1)',
      'zoom-reset': 'zoomReset()',
    };

    for (const menuItem of MENU_ITEMS) {
      calls.length = 0;
      const e = { ...eventFor(menuItem.key, 'windows'), preventDefault: () => {} };
      const fired = dispatchKeydown(e, ctxFor(e, 'windows', actions));
      assert.equal(fired, menuItem.id, `${menuItem.id} must be the binding that ran`);
      assert.deepEqual(
        calls,
        [expected[menuItem.id]],
        `${menuItem.id} (${menuItem.shortcut}) must call its own action exactly once`
      );
    }
  });

  test('KB-05: the shifted variants win over the unshifted ones', () => {
    // ⌘⇧D must not be swallowed by the ⌘D rule, and ⌘⇧W must not close a
    // pane. Each unshifted rule excludes the shifted case explicitly (KB-10
    // holds that), so check the pairs land where the menu says they do.
    for (const platform of PLATFORMS) {
      const pairs = [
        ['mod+shift+d', 'split-down'],
        // Split Right is spelled per platform — ⌘D on macOS, Ctrl+Alt+D off
        // it, where `mod+d` would be the shell's EOF. KB-14 holds that.
        [platform === 'macos' ? 'cmd+d' : 'ctrl+alt+d', 'split-right'],
        ['mod+shift+w', 'close-window'],
        ['mod+w', 'close-pane'],
        ['mod+alt+b', 'toggle-secondary'],
        ['mod+b', 'toggle-sidebar'],
        ['ctrl+shift+backquote', 'new-terminal'],
        ['ctrl+backquote', 'toggle-panel'],
      ];
      for (const [key, id] of pairs) {
        const e = eventFor(key, platform);
        assert.equal(findBinding(e, ctxFor(e, platform))?.id, id, `${platform}: ${key}`);
      }
    }
  });

  test('KB-06: Monaco keeps the chords it owns, without them being swallowed', () => {
    // ⌘D and ⌘F belong to the editor while the cursor is in a file: the table
    // must step aside AND leave the key unprevented. ⌘W left this list in
    // editor placement C2: by the human's Q5 it closes the file tab there
    // (Monaco binds nothing to it), so it is claimed — and prevented — as
    // anywhere else.
    {
      let prevented = false;
      const e = { ...eventFor('mod+w', 'macos'), preventDefault: () => { prevented = true; } };
      const fired = dispatchKeydown(e, ctxFor(e, 'macos', { isInMonacoEditor: true }));
      assert.equal(fired, 'close-pane', 'mod+w is Close Pane inside Monaco (Q5)');
      assert.equal(prevented, true, 'and the browser does not get it');
    }
    for (const key of ['mod+d', 'mod+f']) {
      let prevented = false;
      const e = { ...eventFor(key, 'macos'), preventDefault: () => { prevented = true; } };
      const fired = dispatchKeydown(e, ctxFor(e, 'macos', { isInMonacoEditor: true }));
      assert.ok(String(fired).startsWith('pass:'), `${key} must pass through, got ${fired}`);
      assert.equal(prevented, false, `${key} must not be swallowed inside Monaco`);
    }
  });

  test('KB-07: Escape closes the palette without claiming the key', () => {
    let prevented = false;
    const closed = [];
    const e = { key: 'Escape', code: 'Escape', ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, preventDefault: () => { prevented = true; } };
    dispatchKeydown(e, ctxFor(e, 'macos', { isCommandPaletteOpen: true, setCommandPaletteOpen: (v) => closed.push(v) }));
    assert.deepEqual(closed, [false], 'the palette closes');
    assert.equal(prevented, false, 'but Escape still reaches whatever else is open');
  });

  test('KB-08: a plain Ctrl+letter is left to the shell', () => {
    // The terminal turns these into control bytes; claiming them here would
    // take ^C, ^D and ^L away from every program running in a pane.
    for (const letter of ['c', 'd', 'l', 'a', 'e', 'k', 'w', 'u']) {
      const e = {
        ctrlKey: true, metaKey: false, shiftKey: false, altKey: false,
        key: letter, code: `Key${letter.toUpperCase()}`,
      };
      // On macOS Ctrl is NOT the app modifier, so nothing may claim it.
      const binding = findBinding(e, ctxFor(e, 'macos'));
      assert.equal(binding, null, `macOS: Ctrl+${letter} must reach the shell, got ${binding?.id}`);
    }
  });

  test('KB-10: exactly one binding may claim a chord — order must not decide it', () => {
    // If two rules both accepted the same chord, whichever sat higher would
    // win, and rearranging the list would silently change what a key does.
    // Every overlapping rule states its own exclusion instead.
    const ambiguous = [];
    for (const platform of PLATFORMS) {
      for (const menuItem of MENU_ITEMS) {
        const e = eventFor(menuItem.key, platform);
        const ctx = ctxFor(e, platform);
        const claimants = DEFAULT_RESOLVED.filter((b) => chordMatches(b.chord, e, ctx.isMod))
          .map((b) => b.command);
        if (claimants.length !== 1) {
          ambiguous.push(`${platform}: ${menuItem.shortcut} claimed by [${claimants.join(', ')}]`);
        }
      }
    }
    assert.deepEqual(ambiguous, [], `chords whose meaning depends on table order:\n  ${ambiguous.join('\n  ')}`);
  });

  test('KB-09: every binding either serves a menu entry or is deliberately not in the menu', () => {
    const menuIds = new Set(MENU_ITEMS.map((i) => i.id));
    const orphans = Object.keys(COMMANDS).map(menuIdOf)
      .filter((id) => id !== null)
      .filter((id) => !menuIds.has(id));
    assert.deepEqual(
      orphans,
      [],
      `these bindings claim a menu id that no menu entry has: ${orphans.join(', ')}`
    );

    // The intentional exceptions, spelled out so adding another is a decision.
    const notInMenu = Object.keys(COMMANDS).filter((id) => menuIdOf(id) === null);
    assert.deepEqual(notInMenu.sort(), [
      // Deliberately keyboard-only. `all-commands` is ⌘⇧P, the other half of
      // quick open; the pane-focus pair and the two guards have never been
      // menu items. The two notification commands are the bell's: its list
      // has Mark All Read, and the palette has both.
      'all-commands',
      // The split polish commands (stage 3): palette commands, as the
      // notification pair are; menu.rs has no entry for either.
      'equalize-splits',
      'escape',
      'focus-next-pane',
      'focus-previous-pane',
      // The tab commands (Bundle 2, A5-1/A5-2): keyboard-only, as the
      // pane-focus pair are; menu.rs has none of ⌘1-⌘9, ⌘⇧[ or ⌘⇧].
      'go-to-last-tab',
      'go-to-tab-1',
      'go-to-tab-2',
      'go-to-tab-3',
      'go-to-tab-4',
      'go-to-tab-5',
      'go-to-tab-6',
      'go-to-tab-7',
      'go-to-tab-8',
      'go-to-unread-notification',
      'mark-notifications-read',
      'next-tab',
      // Open Markdown Preview (Orca bundle 5): a palette command, as Send File
      // to Agent is, with no default chord; menu.rs has no entry for it.
      'open-markdown-preview',
      // The project commands (stage 5): palette commands, as the split
      // polish pair are; menu.rs has no entry for them.
      'open-project-commands-file',
      'previous-tab',
      'reload-guard',
      // Ctrl+R's half of the guard, outside a terminal only (KB-14).
      'reload-guard-ctrl-r',
      // Reopen Closed Terminal (Bundle 2, A5-4): keyboard-only, as the tab
      // commands are; menu.rs has no ⌘⇧T.
      'reopen-closed-terminal',
      'run-project-command',
      // Send Selection / Send File to Agent (bundle 4, A4): palette commands
      // that the editor's context menu also carries; menu.rs has no entry.
      'send-file-to-agent',
      'send-selection-to-agent',
      'stop-trusting-project-commands',
      'swap-pane',
      // The Ctrl+Tab switcher (Bundle 2, A5-3): keyboard-only, as the tab
      // commands are; menu.rs has no Ctrl+Tab.
      'switch-recent-tab',
      'switch-recent-tab-back',
      // The prompt commands (prompt marks on the scrollbar): palette
      // commands, as the split polish pair are; menu.rs has no entry for them.
      'terminal-next-prompt',
      'terminal-previous-prompt',
      // Terminal: Toggle Read-Only (bundle 4, A3): a palette command, as the
      // prompt commands are, also in the tab chip and TERMINALS row menus;
      // menu.rs has no entry for it.
      'toggle-read-only',
    ]);
  });

  test('KB-11: only window chrome may be claimed over a focused terminal', () => {
    // `overTerminal` takes a chord away from the shell. Which chords do that
    // is a product decision, so it is written down here rather than left to
    // whoever edits the table next.
    const claimed = Object.entries(COMMANDS).filter(([, c]) => c.overTerminal).map(([id]) => id).sort();
    assert.deepEqual(claimed, [
      // The history palette. Bound to ⌘⇧H precisely BECAUSE Ctrl+R — the
      // obvious key for it — is reverse-i-search and KB-12 keeps it.
      'command-history',
      // The split polish commands (stage 3): no chord of their own, so
      // nothing is taken from the shell as shipped. A chord the user gives
      // either is meant for the pane a terminal is in — the app's resting
      // state — so it has to work from a focused terminal, as Toggle Pane
      // Zoom's does. As for everything on this list, a bare Ctrl+letter
      // chosen for one is then the app's (SW-10 names them in Settings).
      'equalize-splits',
      // Ctrl+F off macOS, which readline uses for forward-char. Taken on
      // purpose: a find bar that stops working whenever a terminal has focus
      // would never work at all, VS Code makes the same trade, and Settings
      // can move it. The arrow keys do the same job in the shell.
      'find-in-terminal',
      // ⌘1..⌘8 and ⌘9 (the last tab), macOS alone: ⌘ never reaches the pty,
      // so the shell gives up nothing. No default off macOS — Alt+digit is
      // readline's digit-argument, Ctrl+Alt+digit is AltGr (TN-04).
      'go-to-last-tab',
      'go-to-tab-1',
      'go-to-tab-2',
      'go-to-tab-3',
      'go-to-tab-4',
      'go-to-tab-5',
      'go-to-tab-6',
      'go-to-tab-7',
      'go-to-tab-8',
      // ⇧⌘U, and Ctrl+Shift+U off macOS. Getting from the terminal you are in
      // to the one that is waiting is what the command is for. Shifted it is
      // not a bare Ctrl+letter — xterm sends nothing for Ctrl+Shift+U — so
      // the shell gives up nothing; Ctrl+U stays its own (KB-12). On Linux an
      // input method (IBus, GTK's own) may take Ctrl+Shift+U for "type a code
      // point" before the page ever sees it; Settings can move the chord.
      'go-to-unread-notification',
      // No chord of its own, so it takes nothing from the shell as shipped. A
      // chord the user gives it is meant to work where the jump's does, from
      // a focused terminal. As for everything on this list, a bare Ctrl+letter
      // chosen for it would then be the app's, not the shell's: the user's
      // choice, in a Settings window that names every command claimed over a
      // terminal (SW-10).
      'mark-notifications-read',
      // Ctrl+PageDown/PageUp everywhere, ⌘⇧] / ⌘⇧[ on macOS: tab switching
      // is window chrome, over vim, tmux and OpenCode too. Not a control
      // byte; the trade is vim's own Ctrl+PageUp/Down tab-page keys (xterm
      // would send `CSI 6;5~` / `CSI 5;5~`). Settings can move them.
      'next-tab',
      'previous-tab',
      'reload-guard',
      // ⌘⇧T, and Ctrl+Shift+T off macOS: Reopen Closed Terminal, from the
      // terminal a tab was closed from. ⌘ never reaches the pty, and shifted
      // it is not a bare Ctrl+letter — xterm sends nothing for Ctrl+Shift+T —
      // so the shell gives up nothing; Ctrl+T stays its own (RC-07).
      'reopen-closed-terminal',
      // ⇧⌘F. The terminal has no use for it, and shifted it is not a bare
      // Ctrl+letter, so nothing is taken from the shell.
      'search-in-files',
      // ⌘D, and Ctrl+Alt+D off macOS. Splitting the pane a terminal is in is
      // what the command is FOR, so leaving it to xterm would be leaving it
      // broken — and neither spelling is a bare Ctrl+letter, so the shell
      // gives up nothing. KB-15 holds the spelling.
      'split-right',
      // Equalize Splits' twin (above): the pick of panes to swap with.
      'swap-pane',
      // Ctrl+Tab and Ctrl+Shift+Tab, literal Ctrl everywhere: the switcher of
      // the terminals most recently used (A5-3). xterm sends them as Tab (HT)
      // and Shift+Tab (`CSI Z`), the keys those still are, so the shell gives
      // up nothing (MRU-06).
      'switch-recent-tab',
      'switch-recent-tab-back',
      // Ctrl+Shift+Up/Down, ⌘⇧↑/↓ on macOS: the prompt above or below the top
      // of the view. A terminal is the only place they mean anything. Neither
      // is a control byte, and no shell's line editor binds them by default;
      // on the alternate screen (vim, less, OpenCode) the program keeps them
      // (`passThrough`, PRM-20).
      'terminal-next-prompt',
      'terminal-previous-prompt',
      // ⌘⇧Enter, and Ctrl+Shift+Enter off macOS. Zooming the pane a terminal
      // is in is what the command is for, like Split Right. Neither spelling
      // is a control byte: xterm sends Ctrl+Shift+Enter as a plain Enter. Off
      // macOS a program that turned on modifyOtherKeys (OpenCode) no longer
      // gets its `CSI 27;6;13~` — it binds nothing to it. KB-16 holds that.
      'toggle-pane-zoom',
      // Terminal: Toggle Read-Only (bundle 4, A3). No chord of its own, so
      // nothing is taken from the shell as shipped. Claimed so that a chord
      // the user gives it turns read-only OFF from inside the read-only
      // terminal itself, where xterm would drop the key (RO-15). As for
      // everything on this list, a bare Ctrl+letter chosen for it is then
      // the app's (SW-10 names it in Settings).
      'toggle-read-only',
      'toggle-secondary',
      'toggle-sidebar',
      // Punctuation and a digit — no control byte is given up for these.
      'zoom-in',
      'zoom-out',
      'zoom-reset',
    ]);
  });

  test('KB-12: the terminal keeps every control byte, including the ones mod maps to', () => {
    // KB-08 covers macOS, where Ctrl is not the app modifier so nothing can
    // claim it. This is the Windows/Linux half, which KB-08 could not reach:
    // there Ctrl IS the app modifier, so ^C/^D/^L/^W/^K/^U all match a binding
    // in the table — and must still be left alone over a terminal.
    // 'r' is in this list on purpose: Ctrl+R is reverse-i-search in bash, zsh
    // and PSReadLine. The reload guard must never grow to cover it.
    for (const letter of ['c', 'd', 'l', 'a', 'e', 'k', 'w', 'u', 'r']) {
      const e = {
        ctrlKey: true, metaKey: false, shiftKey: false, altKey: false,
        key: letter, code: `Key${letter.toUpperCase()}`,
        preventDefault: () => assert.ok(false, `Ctrl+${letter} must not be swallowed over a terminal`),
        stopPropagation: () => assert.ok(false, `Ctrl+${letter} must reach xterm`),
      };
      const fired = dispatchKeydownOverTerminal(e, ctxFor(e, 'windows', { blockReload: true }));
      assert.equal(fired, null, `Ctrl+${letter} must reach the shell, got ${fired}`);
    }

    // And the macOS half, through the same entry point. KB-08 shows that no
    // binding MATCHES a bare Ctrl there, which is the reason nothing can claim
    // it — but the capture listener is what actually runs over a terminal, and
    // the worry after it was added is precisely that ^C stopped reaching the
    // shell. Cheap to state outright rather than leave to inference.
    for (const letter of ['c', 'd', 'l', 'a', 'e', 'k', 'w', 'u', 'r']) {
      const e = {
        ctrlKey: true, metaKey: false, shiftKey: false, altKey: false,
        key: letter, code: `Key${letter.toUpperCase()}`,
        preventDefault: () => assert.ok(false, `macOS: Ctrl+${letter} must not be swallowed`),
        stopPropagation: () => assert.ok(false, `macOS: Ctrl+${letter} must reach xterm`),
      };
      const fired = dispatchKeydownOverTerminal(e, ctxFor(e, 'macos', { blockReload: true }));
      assert.equal(fired, null, `macOS: Ctrl+${letter} must reach the shell, got ${fired}`);
    }
  });

  test('KB-13: Ctrl+B toggles the side bar even though xterm would eat it', () => {
    // The defect: off macOS the side bar toggle the menu advertises did
    // nothing whenever a terminal had focus, because xterm turned Ctrl+B into
    // ^B and stopped the event before any window listener ran.
    for (const platform of PLATFORMS) {
      for (const [key, expected] of [
        ['mod+b', 'toggle-sidebar'],
        ['mod+alt+b', 'toggle-secondary'],
      ]) {
        let prevented = false;
        let stopped = false;
        const toggled = [];
        const e = {
          ...eventFor(key, platform),
          preventDefault: () => { prevented = true; },
          stopPropagation: () => { stopped = true; },
        };
        const fired = dispatchKeydownOverTerminal(
          e,
          ctxFor(e, platform, { toggleSidebar: () => toggled.push('primary'), toggleSecondarySidebar: () => toggled.push('secondary') })
        );
        assert.equal(fired, expected, `${platform}: ${key} must be claimed over a terminal`);
        assert.equal(toggled.length, 1, `${platform}: ${expected} must actually run`);
        assert.ok(prevented, `${platform}: ${key} must be swallowed`);
        assert.ok(stopped, `${platform}: xterm must not also see ${key}`);
      }
    }
  });

  test('KB-14: a packaged build refuses the reload chords, and a dev build does not', () => {
    // A reload restarts the frontend, and bootstrap reaps every PTY — so a
    // stray Ctrl+Shift+R kills every shell in the window. Measured on the
    // shipped 0.2.3 Windows build: F5 and Ctrl+R are already suppressed by
    // WebView2, Ctrl+Shift+R is not.
    const chords = [
      ['F5', { key: 'F5', code: 'F5', ctrlKey: false, metaKey: false, shiftKey: false, altKey: false }],
      ['Ctrl+Shift+R', { key: 'R', code: 'KeyR', ctrlKey: true, metaKey: false, shiftKey: true, altKey: false }],
      ['Cmd+R', { key: 'r', code: 'KeyR', ctrlKey: false, metaKey: true, shiftKey: false, altKey: false }],
      ['Cmd+Shift+R', { key: 'R', code: 'KeyR', ctrlKey: false, metaKey: true, shiftKey: true, altKey: false }],
    ];

    for (const [label, base] of chords) {
      let prevented = false;
      const e = { ...base, preventDefault: () => { prevented = true; } };
      const platform = base.metaKey ? 'macos' : 'windows';
      const fired = dispatchKeydown(e, ctxFor(e, platform, { blockReload: true }));
      assert.equal(fired, 'reload-guard', `${label} must be refused in a packaged build`);
      assert.ok(prevented, `${label} must be swallowed, or the webview still reloads`);

      // Development is the one place reloading is wanted.
      const devEvent = { ...base, preventDefault: () => assert.ok(false, `${label} must work in dev`) };
      assert.equal(
        dispatchKeydown(devEvent, ctxFor(devEvent, platform, { blockReload: false })),
        null,
        `${label} must still reload in development`
      );
    }

    // Plain Ctrl+R in a terminal must NOT be refused, packaged or not: it is
    // reverse-i-search, and xterm sends it to the shell as ^R.
    const ctrlR = { key: 'r', code: 'KeyR', ctrlKey: true, metaKey: false, shiftKey: false, altKey: false };
    const search = { ...ctrlR, preventDefault: () => assert.ok(false, 'Ctrl+R must reach the shell') };
    assert.equal(
      dispatchKeydown(search, ctxFor(search, 'windows', { blockReload: true, isInTerminal: true })),
      null,
      'a plain Ctrl+R in a terminal is reverse-i-search — it must be left alone'
    );
    assert.equal(
      dispatchKeydownOverTerminal(search, ctxFor(search, 'windows', { blockReload: true, isInTerminal: true })),
      null,
      'nor claimed ahead of xterm'
    );

    // Anywhere else it is a reload. WebView2 155 reloaded the page on Ctrl+R
    // with the editor focused, and every shell was reaped (V29): the 0.2.3
    // measurement above, that WebView2 swallowed it, no longer holds.
    let prevented = false;
    const outside = { ...ctrlR, preventDefault: () => { prevented = true; } };
    assert.equal(
      dispatchKeydown(outside, ctxFor(outside, 'windows', { blockReload: true, isInTerminal: false })),
      'reload-guard-ctrl-r',
      'Ctrl+R outside a terminal is refused in a packaged build'
    );
    assert.ok(prevented, 'and swallowed, or the webview reloads');
    const devCtrlR = { ...ctrlR, preventDefault: () => assert.ok(false, 'Ctrl+R must reload in dev') };
    assert.equal(
      dispatchKeydown(devCtrlR, ctxFor(devCtrlR, 'windows', { blockReload: false, isInTerminal: false })),
      null,
      'and still reloads in development'
    );

    // Off Windows Ctrl+R is no reload — WKWebView and WebKitGTK have none on
    // it — so a packaged build leaves it to whatever has focus.
    for (const extra of [{ isWindows: false }, { isWindows: undefined }]) {
      const offWindows = { ...ctrlR, preventDefault: () => assert.ok(false, 'Ctrl+R is not a reload off Windows') };
      assert.equal(
        dispatchKeydown(offWindows, { ...ctxFor(offWindows, 'macos', { blockReload: true, isInTerminal: false }), ...extra }),
        null,
        `Ctrl+R off Windows (${JSON.stringify(extra)}) is not refused`
      );
    }
  });

  test('KB-15: Split Right is never advertised as Ctrl+D, and never as a key the machine lacks', () => {
    // The defect: off macOS `mod` is Ctrl, so Split Right was bound to — and
    // the menu printed — Ctrl+D. In a terminal that is EOF. Pressing the
    // shortcut the app advertised, in the state a terminal app is normally
    // in, ended the shell instead of splitting the pane. menu.rs already
    // refused to register it (`no_accelerator_claims_a_bare_ctrl_letter`);
    // nothing said the webview's own table could not.
    assert.equal(shortcutLabel('split-right', DEFAULT_RESOLVED, { isMac: false }), 'Ctrl+Alt+D');
    assert.equal(shortcutLabel('split-right', DEFAULT_RESOLVED, { isMac: true }), '⌘D');

    // Ctrl+D must reach the shell, not the pane splitter.
    const ctrlD = {
      ctrlKey: true, metaKey: false, shiftKey: false, altKey: false, key: 'd', code: 'KeyD',
      preventDefault: () => assert.ok(false, 'Ctrl+D must not be swallowed'),
      stopPropagation: () => assert.ok(false, 'Ctrl+D must reach xterm'),
    };
    assert.equal(findBinding(ctrlD, ctxFor(ctrlD, 'windows'))?.id, undefined, 'Ctrl+D is the shell’s');
    assert.equal(dispatchKeydownOverTerminal(ctrlD, ctxFor(ctrlD, 'windows')), null);

    // And the replacement does split, with a terminal focused, on both.
    for (const platform of PLATFORMS) {
      const key = platform === 'macos' ? 'cmd+d' : 'ctrl+alt+d';
      const e = { ...eventFor(key, platform), preventDefault: () => {}, stopPropagation: () => {} };
      assert.equal(
        dispatchKeydownOverTerminal(e, ctxFor(e, platform)),
        'split-right',
        `${platform}: ${key} must split over a terminal`
      );
    }

    // No command may advertise a chord this machine cannot press: a Windows
    // menu reading "Cmd+D" names a key that keyboard has not got. This is the
    // general rule the per-platform spelling needs to be safe.
    for (const id of Object.keys(COMMANDS)) {
      const label = shortcutLabel(id, DEFAULT_RESOLVED, { isMac: false });
      assert.ok(!/Cmd/.test(label), `${id} advertises ${label} off macOS`);
    }
  });

  test('KB-16: Toggle Pane Zoom is ⌘⇧Enter / Ctrl+Shift+Enter, over a terminal, and nowhere it would cost the shell or the editor', () => {
    // iTerm2's chord for "Maximize Active Pane", and the obvious spelling of
    // it off macOS. Shown the way each platform writes it.
    assert.deepEqual(keysFor('toggle-pane-zoom'), ['mod+shift+enter']);
    assert.equal(shortcutLabel('toggle-pane-zoom', DEFAULT_RESOLVED, { isMac: true }), '⇧⌘Enter');
    assert.equal(shortcutLabel('toggle-pane-zoom', DEFAULT_RESOLVED, { isMac: false }), 'Shift+Ctrl+Enter');

    // Claimed ahead of xterm, with a terminal focused — the resting state —
    // and run, on both platforms. Swallowed, so xterm does not also send the
    // `\r` it turns Ctrl+Shift+Enter into.
    for (const platform of PLATFORMS) {
      const calls = [];
      let prevented = false;
      let stopped = false;
      const e = {
        ...eventFor('mod+shift+enter', platform),
        preventDefault: () => { prevented = true; },
        stopPropagation: () => { stopped = true; },
      };
      const fired = dispatchKeydownOverTerminal(e, ctxFor(e, platform, { togglePaneZoom: () => calls.push('zoom') }));
      assert.equal(fired, 'toggle-pane-zoom', `${platform}: the chord must be claimed over a terminal`);
      assert.deepEqual(calls, ['zoom'], `${platform}: and zoom exactly once`);
      assert.ok(prevented && stopped, `${platform}: and never reach xterm as well`);
    }

    // Plain Enter, Shift+Enter and Ctrl+Enter stay the terminal's: the first
    // runs the line, and the other two are what OpenCode's modifyOtherKeys
    // turns into a newline (modify_other_keys.test.js).
    for (const platform of PLATFORMS) {
      for (const mods of [{}, { shiftKey: true }, { ctrlKey: true }, { altKey: true }]) {
        const e = {
          key: 'Enter', code: 'Enter', ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, ...mods,
          preventDefault: () => assert.ok(false, `${platform}: ${JSON.stringify(mods)}+Enter must not be swallowed`),
          stopPropagation: () => assert.ok(false, `${platform}: ${JSON.stringify(mods)}+Enter must reach xterm`),
        };
        assert.equal(
          dispatchKeydownOverTerminal(e, ctxFor(e, platform)),
          null,
          `${platform}: ${JSON.stringify(mods)}+Enter is the terminal's`
        );
      }
    }

    // On macOS the app modifier is ⌘, so Ctrl+Shift+Enter is not this chord
    // and still reaches a program that asked for modifyOtherKeys.
    const ctrlShiftEnter = {
      key: 'Enter', code: 'Enter', ctrlKey: true, metaKey: false, shiftKey: true, altKey: false,
      preventDefault: () => assert.ok(false, 'macOS: Ctrl+Shift+Enter must not be swallowed'),
      stopPropagation: () => assert.ok(false, 'macOS: Ctrl+Shift+Enter must reach xterm'),
    };
    assert.equal(dispatchKeydownOverTerminal(ctrlShiftEnter, ctxFor(ctrlShiftEnter, 'macos')), null);

    // In the editor ⌘⇧Enter is Monaco's "Insert Line Above": the table steps
    // aside and leaves the key unprevented, as it does for ⌘D.
    let prevented = false;
    const inEditor = { ...eventFor('mod+shift+enter', 'macos'), preventDefault: () => { prevented = true; } };
    const fired = dispatchKeydown(inEditor, ctxFor(inEditor, 'macos', { isInMonacoEditor: true }));
    assert.equal(fired, 'pass:toggle-pane-zoom', `it must pass through inside Monaco, got ${fired}`);
    assert.equal(prevented, false, 'and must not be swallowed there');
  });

  test('KB-17: a reload chord is refused before a field can keep it from the guards', () => {
    // The Explorer's name and filter boxes, Search and the rename fields stop
    // their keydowns from bubbling, so the bubble-phase guards never saw a
    // Ctrl+R, F5 or Ctrl+Shift+R typed into one, and WebView2 reloaded the
    // page — every shell reaped. The capture phase refuses it first: its
    // default only, so the field and the bubble phase still get the key.
    const press = (base) => {
      const e = { ...base, prevented: false, stopped: false };
      e.preventDefault = () => { e.prevented = true; };
      e.stopPropagation = () => { e.stopped = true; };
      return e;
    };
    const F5 = { key: 'F5', code: 'F5', ctrlKey: false, metaKey: false, shiftKey: false, altKey: false };
    const ctrlR = { key: 'r', code: 'KeyR', ctrlKey: true, metaKey: false, shiftKey: false, altKey: false };
    const ctrlShiftR = { key: 'R', code: 'KeyR', ctrlKey: true, metaKey: false, shiftKey: true, altKey: false };
    const cmdR = { key: 'r', code: 'KeyR', ctrlKey: false, metaKey: true, shiftKey: false, altKey: false };
    const ctrlS = { key: 's', code: 'KeyS', ctrlKey: true, metaKey: false, shiftKey: false, altKey: false };

    for (const [label, base] of [['Ctrl+R', ctrlR], ['F5', F5], ['Ctrl+Shift+R', ctrlShiftR]]) {
      const inField = press(base);
      assert.equal(dispatchKeydownCapture(inField, ctxFor(inField, 'windows', { blockReload: true })), 'guard', `${label} in a field`);
      assert.ok(inField.prevented, `${label} in a field must lose its default, or WebView2 reloads`);
      assert.equal(inField.stopped, false, `${label}: the field still gets the key`);

      // The editor is the bubble phase's (KB-14, CK-30): Monaco runs first.
      const inEditor = press(base);
      assert.equal(dispatchKeydownCapture(inEditor, ctxFor(inEditor, 'windows', { blockReload: true, isInMonacoEditor: true })), null);
      assert.equal(inEditor.prevented, false, `${label} in the editor is left to the bubble phase`);

      const dev = press(base);
      assert.equal(dispatchKeydownCapture(dev, ctxFor(dev, 'windows', { blockReload: false })), null);
      assert.equal(dev.prevented, false, `${label} still reloads in development`);
    }

    // In a terminal it is what it was: Ctrl+R is reverse-i-search, untouched;
    // Ctrl+Shift+R is claimed ahead of xterm.
    const search = press(ctrlR);
    assert.equal(dispatchKeydownCapture(search, ctxFor(search, 'windows', { blockReload: true, isInTerminal: true })), null);
    assert.equal(search.prevented || search.stopped, false, 'Ctrl+R in a terminal reaches the shell');
    const hard = press(ctrlShiftR);
    assert.equal(dispatchKeydownCapture(hard, ctxFor(hard, 'windows', { blockReload: true, isInTerminal: true })), 'reload-guard');
    assert.ok(hard.prevented && hard.stopped, 'Ctrl+Shift+R over a terminal is refused, and xterm never sees it');

    // Nothing else is touched here: Ctrl+S in a field is the bubble phase's.
    const save = press(ctrlS);
    assert.equal(dispatchKeydownCapture(save, ctxFor(save, 'windows', { blockReload: true })), null);
    assert.equal(save.prevented, false, 'a key that is no reload keeps its default');

    // macOS: ⌘R is refused in a field; Ctrl+R is no reload there.
    const mac = press(cmdR);
    assert.equal(dispatchKeydownCapture(mac, ctxFor(mac, 'macos', { blockReload: true })), 'guard');
    assert.ok(mac.prevented, '⌘R in a field must lose its default');
    const macCtrlR = press(ctrlR);
    assert.equal(dispatchKeydownCapture(macCtrlR, ctxFor(macCtrlR, 'macos', { blockReload: true })), null);
    assert.equal(macCtrlR.prevented, false, 'Ctrl+R in a macOS field is left alone');
  });
});
