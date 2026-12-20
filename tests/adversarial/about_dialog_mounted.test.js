/**
 * About NexTerm (src/components/common/AboutDialog.jsx), mounted
 * (T-20261211-234110-9232, F4, F5, AC6).
 *
 * What it says is drawn by the render suite (RN-266..RN-268). What it does
 * with the keyboard — an effect, a capture-phase window listener, focus — is
 * out of reach of `renderToString`, so the dialog is rendered here with real
 * React on a page written by hand (react_page.js) and opened the way the app
 * opens it: `runMenuAction('about')`, the one action behind the status bar's
 * version, the palette's About NexTerm and the menus.
 *
 * Node cannot import a .jsx file, so the dialog and menuActions.js are
 * bundled with esbuild and imported from a data: URL, as
 * project_commands_dialog_mounted.test.js does. The stores are stood in for
 * by real zustand stores holding what a case puts there; the icon's URL by a
 * fixed one (a data: URL is no base for `new URL('../..', import.meta.url)`).
 *
 * And the flag itself: `isAboutOpen` is app state, never a setting, so it is
 * never saved (AB-20, on the real settings store).
 */
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { describe, test, beforeEach, afterEach, assert } from '../e2e/harness/testFramework.js';
import { onPage, letItRun, dispatch } from './react_page.js';

const h = React.createElement;
const COMMON_DIR = fileURLToPath(new URL('../../src/components/common/', import.meta.url));
/** Kept real: the React the page renders with must be the one the component calls. */
const REAL = new Set(['react', 'react/jsx-runtime', 'zustand', 'lucide-react']);
const ICON_URL = '/assets/128x128@2x-stand-in.png';

const STAND_INS = {
  settingsStore: `
    import { create } from 'zustand';
    export const useSettingsStore = create((set) => ({
      isAboutOpen: false,
      setAboutOpen: (open) => set({ isAboutOpen: Boolean(open) }),
    }));`,
  terminalStore: `
    import { create } from 'zustand';
    // What workspaceFocus.js asks of a group: terminal-only here.
    export const activePaneOf = (group) => group?.activePaneId ?? null;
    export const activeKindOf = () => 'terminal';
    export const useTerminalStore = create(() => ({
      tabs: [],
      activeTabId: null,
      activeGroupId: 'g1',
      groups: [{ id: 'g1', activePaneId: 'pane-1' }],
    }));`,
  editorStore: `
    import { create } from 'zustand';
    export const useEditorStore = create(() => ({ getActiveTab: () => null, focusEditor: () => {} }));`,
  // The update commands the real update store (src/stores/updateStore.js)
  // calls from the About window's Check for Updates, recorded: a configured
  // NSIS build with nothing newer.
  ipc: `
    export const isTauri = () => false;
    export const updateCalls = [];
    const status = (state) => ({ kind: 'nsis', in_app: true, configured: true, target: 'windows-x86_64-nsis', state, version: null });
    export const updateStatus = async () => { updateCalls.push('update_status'); return status('idle'); };
    export const updateCheck = async () => { updateCalls.push('update_check'); return status('idle'); };
    export const updateDownload = async () => { updateCalls.push('update_download'); throw new Error('no-update'); };
    export const updateErrorCode = (e) => String(e?.message ?? e).split(':', 1)[0];
    export const listen = async () => () => {};
    export const UPDATE_PROGRESS_EVENT = 'update-download-progress';`,
  workbenchCommands: `
    const none = () => {};
    export const closeActive = none;
    export const findActive = none;
    export const keyboardPlace = none;
    export const saveActive = none;
    export const splitActive = none;
    export const toggleZoomActive = none;`,
  appIcon: `export const APP_ICON_URL = ${JSON.stringify(ICON_URL)};`,
};

function standInFor(path) {
  const store = /(?:^|\/)(settings|terminal|editor)Store\.js$/.exec(path);
  if (store) return `${store[1]}Store`;
  if (/(?:^|\/)ipc\.js$/.test(path)) return 'ipc';
  if (/(?:^|\/)workbenchCommands\.js$/.test(path)) return 'workbenchCommands';
  if (/(?:^|\/)appIcon\.js$/.test(path)) return 'appIcon';
  return null;
}

let loading = null;
function loadDialog() {
  loading ??= build({
    stdin: {
      contents: [
        "export * from './AboutDialog.jsx';",
        "export { runMenuAction } from '../../lib/menuActions.js';",
        "export { useSettingsStore } from '../../stores/settingsStore.js';",
        "export { modalHeld } from '../../lib/modalLock.js';",
        "export { __setBuildInfo } from '../../lib/buildInfo.js';",
        "export { useUpdateStore } from '../../stores/updateStore.js';",
        "export { useToastStore } from '../../stores/toastStore.js';",
        "export { updateCalls } from '../../lib/ipc.js';",
      ].join('\n'),
      resolveDir: COMMON_DIR,
      sourcefile: 'about-dialog-under-test.js',
      loader: 'js',
    },
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'neutral',
    jsx: 'automatic',
    logLevel: 'silent',
    plugins: [
      {
        name: 'about-dialog-stand-ins',
        setup(b) {
          b.onResolve({ filter: /.*/ }, (args) => {
            if (REAL.has(args.path)) return { path: import.meta.resolve(args.path), external: true };
            const standIn = standInFor(args.path);
            return standIn ? { path: standIn, namespace: 'stand-in' } : undefined;
          });
          b.onLoad({ filter: /.*/, namespace: 'stand-in' }, (args) => ({ contents: STAND_INS[args.path], loader: 'js', resolveDir: COMMON_DIR }));
        },
      },
    ],
  }).then(({ outputFiles }) => import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].text).toString('base64')}`));
  return loading;
}

let ui = null;

async function fresh() {
  ui = await loadDialog();
  ui.useSettingsStore.setState(ui.useSettingsStore.getInitialState(), true);
  ui.__setBuildInfo({ version: '0.40.0', updated: '2026-12-10', updatedSource: 'commit' });
  ui.useUpdateStore.setState(ui.useUpdateStore.getInitialState(), true);
  ui.useToastStore.setState({ toasts: [] });
  ui.updateCalls.length = 0;
}

/** The terminal as the app draws it: what had the keyboard before About opened. */
function workspace(p) {
  const pane = p.el('div', { 'data-pane-body': 'pane-1' });
  const xterm = p.el('div', { class: 'xterm' }, pane);
  const terminal = p.el('textarea', { class: 'xterm-helper-textarea' }, xterm);
  const versionButton = p.el('button', { 'data-status-id': 'version' });
  return { terminal, versionButton };
}

/** Draw the app's mount point, then run the menu action as every entry point does. */
async function openAbout(p) {
  p.render(h(ui.AboutDialog));
  assert.equal(isOpen(p), false, 'precondition: drawn while closed');
  p.settled(() => ui.runMenuAction('about'));
  await letItRun();
}

const dialog = (p) => p.document.querySelector('[data-about-dialog]');
/** Whether it is drawn — a boolean: an element in a failing assertion would be printed with React's whole tree hanging off it. */
const isOpen = (p) => dialog(p) !== null;
const closeButton = (p) => p.document.querySelector('[data-about-dialog] [aria-label="Close"]');
const field = (p, name) => p.document.querySelector(`[data-about-field="${name}"]`)?.textContent ?? null;
const checkButton = (p) => p.document.querySelector('[data-about-dialog] [data-about-check-updates]');

/**
 * What has the keyboard, by name: one of `named`, 'close', 'page' for
 * nothing, or a tag — never the element itself in an assertion (a failing one
 * would print React's whole tree hanging off it).
 */
function focusIs(p, named = {}) {
  const el = p.document.activeElement;
  for (const [name, node] of Object.entries(named)) if (node === el) return name;
  if (el === closeButton(p) && el) return 'close';
  return el === p.document.body ? 'page' : el.tagName;
}

/** Keydown listeners behind the dialog: the document's capture phase, the terminal's own, the window's bubble phase. */
function listenersBehind(p, terminal) {
  const heard = [];
  const listen = (where) => (e) => heard.push(`${where}:${e.key}`);
  p.document.addEventListener('keydown', listen('document-capture'), true);
  terminal.addEventListener('keydown', listen('terminal'));
  p.window.addEventListener('keydown', listen('window'));
  return heard;
}

describe('About, mounted: opening it', () => {
  beforeEach(fresh);

  test('AB-01: runMenuAction(\'about\') opens it: a modal dialog named NexTerm, with the icon, the version and the update day', async () => {
    await onPage(async (p) => {
      const { terminal } = workspace(p);
      terminal.focus();
      await openAbout(p);
      const box = dialog(p);
      assert.ok(box, 'runMenuAction(\'about\') did not open About');
      assert.equal(ui.useSettingsStore.getState().isAboutOpen, true);
      assert.equal(box.getAttribute('role'), 'dialog');
      assert.equal(box.getAttribute('aria-modal'), 'true');
      const heading = p.document.querySelector(`[id="${box.getAttribute('aria-labelledby')}"]`);
      assert.equal(heading?.textContent, 'NexTerm', 'aria-labelledby names the heading NexTerm');
      const img = p.document.querySelector('[data-about-dialog] img');
      assert.equal(img?.getAttribute('src'), ICON_URL, 'the icon from appIcon.js');
      assert.equal(img?.getAttribute('alt'), 'NexTerm icon');
      assert.equal(img?.getAttribute('width'), '64');
      assert.equal(field(p, 'version'), '0.40.0');
      assert.equal(field(p, 'updated'), '2026-12-10');
      assert.equal(focusIs(p, { terminal }), 'close', 'the quiet Close button takes the keyboard');
    });
  });

  test('AB-02: the app’s chords and menu are held while it is open, and let go when it closes', async () => {
    await onPage(async (p) => {
      assert.equal(ui.modalHeld(), false, 'precondition: nothing held');
      await openAbout(p);
      assert.equal(ui.modalHeld(), true, 'open, and nothing held');
      p.click(closeButton(p));
      await letItRun();
      assert.equal(ui.modalHeld(), false, 'closed, and still held');
    });
  });

  test('AB-03: what the build did not say reads "unknown"; a build date says so', async () => {
    await onPage(async (p) => {
      ui.__setBuildInfo(null);
      await openAbout(p);
      assert.equal(field(p, 'version'), 'unknown');
      assert.equal(field(p, 'updated'), 'unknown');
      p.click(closeButton(p));
      ui.__setBuildInfo({ version: '0.40.0', updated: '2026-12-11', updatedSource: 'build' });
      p.settled(() => ui.runMenuAction('about'));
      await letItRun();
      assert.equal(field(p, 'updated'), '2026-12-11 (build date)');
    });
  });
});

describe('About, mounted: closing it', () => {
  beforeEach(fresh);

  test('AB-10: Escape closes it and reaches nothing behind it — nor do its repeats', async () => {
    await onPage(async (p) => {
      const { terminal } = workspace(p);
      terminal.focus();
      await openAbout(p);
      const heard = listenersBehind(p, terminal);
      const event = p.keydown('Escape');
      await letItRun();
      assert.equal(isOpen(p), false, 'Escape did not close About');
      assert.equal(ui.useSettingsStore.getState().isAboutOpen, false);
      assert.equal(event.defaultPrevented, true);
      assert.deepEqual(heard, [], 'the Escape reached a listener behind the dialog');
      // Escape still held: its repeats land on the terminal now focused.
      p.keydown('Escape', { repeat: true });
      assert.deepEqual(heard, [], 'a repeat of the closing Escape reached the terminal');
      p.settled(() => dispatch(p.window, p.document.activeElement, { type: 'keyup', key: 'Escape' }));
      p.keydown('Escape');
      assert.ok(heard.includes('terminal:Escape'), `a fresh Escape is the terminal's again: ${heard.join(', ')}`);
    });
  });

  test('AB-11: the Close button closes it', async () => {
    await onPage(async (p) => {
      await openAbout(p);
      p.click(closeButton(p));
      await letItRun();
      assert.equal(isOpen(p), false);
      assert.equal(ui.useSettingsStore.getState().isAboutOpen, false);
    });
  });

  test('AB-12: a press beside it closes it; a press inside it does not', async () => {
    await onPage(async (p) => {
      await openAbout(p);
      const box = dialog(p);
      p.settled(() => dispatch(p.window, box, { type: 'mousedown' }));
      assert.equal(isOpen(p), true, 'a press inside the box closed it');
      const backdrop = box.parentNode;
      const event = p.settled(() => dispatch(p.window, backdrop, { type: 'mousedown' }));
      await letItRun();
      assert.equal(isOpen(p), false, 'a press beside it did not close it');
      assert.equal(event.defaultPrevented, true, 'and the press is kept from focusing what is behind');
    });
  });
});

describe('About, mounted: the keyboard', () => {
  beforeEach(fresh);

  test('AB-20: Escape and Close give the keyboard back to the terminal it was opened from', async () => {
    await onPage(async (p) => {
      const { terminal } = workspace(p);
      terminal.focus();
      await openAbout(p);
      assert.equal(focusIs(p, { terminal }), 'close');
      p.keydown('Escape');
      await letItRun();
      assert.equal(focusIs(p, { terminal }), 'terminal', 'Escape: the keyboard did not go back');

      terminal.focus();
      await openAbout(p);
      p.click(closeButton(p));
      await letItRun();
      assert.equal(focusIs(p, { terminal }), 'terminal', 'Close: the keyboard did not go back');
    });
  });

  test('AB-21: opened from the status bar’s version (a button), the keyboard goes to the active terminal, not the button', async () => {
    await onPage(async (p) => {
      const { terminal, versionButton } = workspace(p);
      versionButton.focus();
      await openAbout(p);
      p.keydown('Escape');
      await letItRun();
      assert.equal(focusIs(p, { terminal, versionButton }), 'terminal');
    });
  });

  test('AB-22: Tab and Shift+Tab stay inside; focus taken behind it comes back', async () => {
    await onPage(async (p) => {
      const { terminal } = workspace(p);
      terminal.focus();
      await openAbout(p);
      const heard = listenersBehind(p, terminal);
      // B7 (P4): Check for Updates is the second stop, after Close.
      const tab = p.keydown('Tab');
      assert.equal(tab.defaultPrevented, true, 'Tab left the dialog');
      assert.equal(focusIs(p, { terminal, check: checkButton(p) }), 'check', 'Tab goes from Close to Check for Updates');
      assert.equal(p.keydown('Tab').defaultPrevented, true, 'Tab left the dialog from Check for Updates');
      assert.equal(focusIs(p, { terminal }), 'close', 'and round to Close');
      p.keydown('Tab', { shiftKey: true });
      assert.equal(focusIs(p, { terminal, check: checkButton(p) }), 'check', 'Shift+Tab from Close wraps to Check for Updates');
      p.keydown('Tab', { shiftKey: true });
      assert.equal(focusIs(p, { terminal }), 'close');
      // A pane made active behind it takes the keyboard: the dialog takes it back.
      terminal.focus();
      p.settled(() => dispatch(p.window, terminal, { type: 'focusin', relatedTarget: null }));
      assert.equal(focusIs(p, { terminal }), 'close', 'the terminal behind kept the keyboard');
      assert.deepEqual(heard.filter((e) => e.startsWith('terminal')), [], 'a key reached the terminal');
    });
  });
});

describe('About, mounted: where an update is, and Check for Updates (B7, P4; AC7)', () => {
  beforeEach(fresh);

  test('AB-40: the status line says each state of the update store, as a polite live region', async () => {
    await onPage(async (p) => {
      await openAbout(p);
      const line = p.document.querySelector('[data-about-field="update"]');
      assert.equal(line?.getAttribute('role'), 'status');
      assert.equal(line?.getAttribute('aria-live'), 'polite');
      assert.equal(field(p, 'update'), 'Not checked yet');
      const cases = [
        [{ state: 'idle', checked: true }, 'NexTerm is up to date'],
        [{ state: 'checking' }, 'Checking for updates…'],
        [{ state: 'available', version: '2.0.0' }, 'NexTerm 2.0.0 is available'],
        [{ state: 'manual', version: '2.0.0' }, 'NexTerm 2.0.0 is available from its download page'],
        [{ state: 'downloading', progress: { downloaded: 40, total: 100, percent: 40 } }, 'Downloading… 40%'],
        [{ state: 'ready', version: '2.0.0' }, 'Restart to finish updating'],
        [{ state: 'error', error: 'check-failed' }, 'Could not check for updates (check-failed)'],
        [{ state: 'not-configured', status: { configured: false } }, 'This build cannot check for updates: it was made without an update key'],
        [{ state: 'not-configured', status: { configured: true, target: null } }, 'NexTerm publishes no updates for this system'],
      ];
      for (const [state, words] of cases) {
        p.settled(() => ui.useUpdateStore.setState(state));
        assert.equal(field(p, 'update'), words, JSON.stringify(state));
      }
      assert.equal(checkButton(p)?.textContent, 'Check for Updates');
      assert.equal(checkButton(p)?.hasAttribute('disabled'), false, 'never disabled: a disabled button drops the keyboard to the page');
    });
  });

  test('AB-41: Check for Updates runs the user\'s check once, answers in the line and a toast, and keeps the keyboard in the dialog', async () => {
    await onPage(async (p) => {
      const { terminal } = workspace(p);
      terminal.focus();
      await openAbout(p);
      checkButton(p).focus();
      p.click(checkButton(p));
      await letItRun();
      assert.deepEqual(ui.updateCalls, ['update_status', 'update_check'], 'not one check');
      assert.equal(field(p, 'update'), 'NexTerm is up to date');
      assert.deepEqual(ui.useToastStore.getState().toasts.map((t) => t.text), ['NexTerm is up to date']);
      assert.equal(focusIs(p, { terminal, check: checkButton(p) }), 'check', 'the keyboard left the dialog');
      assert.equal(isOpen(p), true, 'the check closed About');
    });
  });
});

describe('About: the open flag is never saved', () => {
  // The real settings store, re-imported as if the app had just started, on
  // a storage of its own (as settings.test.js ST-20 does).
  const KEY = 'nexterm.settings';
  const backing = new Map();
  let borrowed = null;
  const relaunch = () => import(`../../src/stores/settingsStore.js?about=${Math.random()}`);

  beforeEach(() => {
    borrowed = globalThis.localStorage;
    globalThis.localStorage = {
      getItem: (k) => (backing.has(k) ? backing.get(k) : null),
      setItem: (k, v) => backing.set(k, String(v)),
      removeItem: (k) => backing.delete(k),
      clear: () => backing.clear(),
    };
    backing.clear();
  });
  afterEach(() => {
    globalThis.localStorage = borrowed;
    borrowed = null;
  });

  test('AB-30: closed at start; open, then a setting saved: the payload has no isAboutOpen, and the next launch starts closed', async () => {
    const first = await relaunch();
    const S = first.useSettingsStore;
    assert.equal(S.getState().isAboutOpen, false, 'About starts closed');
    assert.equal('isAboutOpen' in first.SETTINGS_DEFAULTS, false, 'it is not a setting');
    S.getState().setAboutOpen(true);
    assert.equal(S.getState().isAboutOpen, true);
    S.getState().setSetting('terminalFontSize', 16);
    const saved = JSON.parse(backing.get(KEY));
    assert.equal(saved.data.terminalFontSize, 16, 'precondition: the setting was saved');
    assert.equal('isAboutOpen' in saved.data, false, `saved: ${JSON.stringify(saved.data)}`);

    // Even a payload that says so does not open it.
    backing.set(KEY, JSON.stringify({ ...saved, data: { ...saved.data, isAboutOpen: true } }));
    const next = await relaunch();
    assert.equal(next.useSettingsStore.getState().isAboutOpen, false);
    assert.equal(next.useSettingsStore.getState().terminalFontSize, 16);
    next.useSettingsStore.getState().setAboutOpen(false);
  });
});
