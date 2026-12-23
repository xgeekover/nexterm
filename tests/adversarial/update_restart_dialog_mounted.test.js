/**
 * The restart warning (src/components/common/UpdateRestartDialog.jsx),
 * mounted (T-20261219-224308-9456, B7, plan step P6; AC9).
 *
 * Rendered with real React on the page written by hand (react_page.js), the
 * real update store behind it (src/stores/updateStore.js) and the real
 * `prepareRestart` (src/hooks/useUnsavedGuard.js) as its restart preparer —
 * handed an editor whose Save / Don't Save / Cancel answer and a scrollback
 * flush that each case lets go of by hand. The commands are a recording
 * stand-in, so what reaches `update_install_and_restart`, and when, is seen.
 *
 * Node cannot import a .jsx file, so the dialog and the store are bundled
 * with esbuild and imported from a data: URL, as about_dialog_mounted does;
 * the terminal, editor and settings stores are zustand stand-ins holding the
 * fixtures the counts are read from.
 */
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { describe, test, beforeEach, assert } from '../e2e/harness/testFramework.js';
import { onPage, letItRun, dispatch } from './react_page.js';
import { prepareRestart } from '../../src/hooks/useUnsavedGuard.js';

const h = React.createElement;
const COMMON_DIR = fileURLToPath(new URL('../../src/components/common/', import.meta.url));
const REAL = new Set(['react', 'react/jsx-runtime', 'zustand', 'lucide-react']);

const STAND_INS = {
  settingsStore: `
    import { create } from 'zustand';
    export const useSettingsStore = create(() => ({ terminalRestoreScrollback: true, editorRestoreTabs: true }));`,
  terminalStore: `
    import { create } from 'zustand';
    export const activePaneOf = (group) => group?.activePaneId ?? null;
    export const activeKindOf = () => 'terminal';
    export const useTerminalStore = create(() => ({
      tabs: [],
      agentActivity: {},
      activeTabId: null,
      activeGroupId: 'g1',
      groups: [{ id: 'g1', activePaneId: 'pane-1' }],
    }));`,
  editorStore: `
    import { create } from 'zustand';
    export const useEditorStore = create(() => ({ tabs: [], getActiveTab: () => null, focusEditor: () => {} }));`,
  // The update commands, recorded. \`install\` is what update_install_and_restart does.
  ipc: `
    export const isTauri = () => false;
    export const calls = [];
    // What the bundled plain modules (openExternal.js, by way of the counts' helpers) import.
    export const invoke = async (command) => { calls.push(command); return null; };
    // What update_install_and_restart does, and the state update_status answers (ready unless a case says otherwise).
    export const control = { install: async () => null, status: 'ready' };
    const status = (state) => ({ kind: 'nsis', in_app: true, configured: true, target: 'windows-x86_64-nsis', state, version: '2.0.0' });
    export const updateStatus = async () => { calls.push('update_status'); return status(control.status); };
    export const updateCheck = async () => { calls.push('update_check'); return status('ready'); };
    export const updateDownload = async () => { calls.push('update_download'); return status('ready'); };
    export const updateInstallAndRestart = async () => { calls.push('update_install_and_restart'); return control.install(); };
    export const updateErrorCode = (e) => String(e?.message ?? e).split(':', 1)[0];
    export const listen = async () => () => {};
    export const UPDATE_PROGRESS_EVENT = 'update-download-progress';`,
};

function standInFor(path) {
  const store = /(?:^|\/)(settings|terminal|editor)Store\.js$/.exec(path);
  if (store) return `${store[1]}Store`;
  if (/(?:^|\/)ipc\.js$/.test(path)) return 'ipc';
  return null;
}

let loading = null;
function loadDialog() {
  loading ??= build({
    stdin: {
      contents: [
        "export * from './UpdateRestartDialog.jsx';",
        "export { useUpdateStore, setRestartPreparer, resetUpdateStore } from '../../stores/updateStore.js';",
        "export { useTerminalStore } from '../../stores/terminalStore.js';",
        "export { useEditorStore } from '../../stores/editorStore.js';",
        "export { useSettingsStore } from '../../stores/settingsStore.js';",
        "export { useToastStore } from '../../stores/toastStore.js';",
        "export { modalHeld } from '../../lib/modalLock.js';",
        "export { calls, control } from '../../lib/ipc.js';",
      ].join('\n'),
      resolveDir: COMMON_DIR,
      sourcefile: 'update-restart-dialog-under-test.js',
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
        name: 'update-restart-stand-ins',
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
/** What happened, in order: the guard asked, answered, the flush, the command. */
let log = [];
let guard = null;
let flush = null;

function deferred() {
  let resolve;
  const promise = new Promise((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

/** A Claude Code tab typed into its own shell. */
const agentTab = (id) => ({ id, sessionId: `s-${id}`, agent: { kind: 'claude' }, agentTyped: { sessionId: `s-${id}` }, exited: null });

async function fresh() {
  ui = await loadDialog();
  ui.resetUpdateStore();
  ui.useToastStore.setState({ toasts: [] });
  ui.calls.length = 0;
  ui.control.install = async () => {
    log.push('command');
    return null;
  };
  ui.control.status = 'ready';
  log = [];
  guard = deferred();
  flush = deferred();
  ui.useTerminalStore.setState({
    tabs: [agentTab('a'), agentTab('b'), agentTab('c'), { id: 'd', sessionId: 's-d' }],
    agentActivity: { a: { state: 'working', since: 1 }, b: { state: 'blocked', since: 1 }, c: { state: 'idle', since: 1 } },
  });
  ui.useEditorStore.setState({ tabs: [{ id: 'x', fileName: 'x.txt', isDirty: true }, { id: 'y', fileName: 'y.txt', isDirty: false }] });
  // An editor whose prompt is answered by `guard`: 'save' or 'discard' go on, null is Cancel — as editorStore's holdForAnswer.
  const editor = {
    askBeforeLeaving: (kind, proceed) => {
      log.push(`asked ${kind}`);
      return guard.promise.then((answer) => {
        log.push(`answered ${answer}`);
        return answer ? proceed() : null;
      });
    },
  };
  const api = {
    flush: () => {
      log.push('flush');
      return flush.promise.then(() => log.push('flushed'));
    },
  };
  ui.setRestartPreparer(() => prepareRestart(editor, api));
  ui.useUpdateStore.setState({
    state: 'ready',
    version: '2.0.0',
    status: { kind: 'nsis', in_app: true, configured: true, target: 'windows-x86_64-nsis', state: 'ready', version: '2.0.0' },
  });
}

const box = (p) => p.document.querySelector('[data-update-restart]');
const isOpen = (p) => box(p) !== null;
const buttons = (p) => Array.from(p.document.querySelectorAll('button'));
const button = (p, text) => buttons(p).find((b) => b.textContent === text) ?? null;
const counts = (p) => Array.from(p.document.querySelectorAll('[data-restart-count]')).map((li) => [li.getAttribute('data-restart-count'), li.textContent]);
const installs = () => ui.calls.filter((c) => c === 'update_install_and_restart').length;
/** A click from the keyboard (Enter or Space on the button): `detail` 0. */
const press = (p, node) => p.settled(() => dispatch(p.window, node, { type: 'click', detail: 0 }));

async function open(p) {
  p.render(h(ui.UpdateRestartDialog));
  assert.equal(isOpen(p), false, 'precondition: drawn while closed');
  p.settled(() => ui.useUpdateStore.getState().requestRestart());
  await letItRun();
  assert.equal(isOpen(p), true, 'requestRestart did not open the warning');
}

describe('Restart warning, mounted (AC9)', () => {
  beforeEach(fresh);

  test('UD-01 opened by Restart Now…: the counts from the stores, Later has the keyboard, the app held', async () => {
    await onPage(async (p) => {
      await open(p);
      assert.deepEqual(counts(p), [
        ['terminals', '4 terminals close: their shells and everything running in them stop.'],
        ['agents', '3 agents stop (1 working, 1 waiting for you).'],
        ['unsaved', '1 editor tab has unsaved changes: you are asked to save it first.'],
      ]);
      assert.equal(p.document.querySelector('[role="alertdialog"] h2')?.textContent, 'Restart to Update NexTerm');
      assert.ok(box(p).textContent.includes('NexTerm closes, installs 2.0.0 and opens again.'));
      assert.equal(p.document.activeElement === button(p, 'Later'), true, 'Later does not have the keyboard');
      assert.equal(ui.modalHeld(), true);
      // A second request while open: still one warning.
      p.settled(() => ui.useUpdateStore.getState().requestRestart());
      await letItRun();
      assert.equal(p.document.querySelectorAll('[data-update-restart]').length, 1);
      assert.equal(installs(), 0);
    });
  });

  test('UD-02 Escape, Later and the ✕ are Later: closed, still ready, never the command', async () => {
    await onPage(async (p) => {
      await open(p);
      p.keydown('Escape');
      await letItRun();
      assert.equal(isOpen(p), false, 'Escape did not close it');
      assert.equal(ui.modalHeld(), false, 'still held');
      await open(p);
      p.click(button(p, 'Later'));
      await letItRun();
      assert.equal(isOpen(p), false, 'Later did not close it');
      await open(p);
      p.click(p.document.querySelector('[role="alertdialog"] button[title="Close"]'));
      await letItRun();
      assert.equal(isOpen(p), false, 'the ✕ did not close it');
      assert.equal(installs(), 0, 'Escape, Later or the ✕ installed');
      assert.deepEqual(log, [], 'the guard or the flush ran');
      assert.equal(ui.useUpdateStore.getState().state, 'ready');
      assert.equal(ui.useUpdateStore.getState().entry?.update, 'ready', 'Later leaves the ready entry');
    });
  });

  test('UD-03 Restart Now: the unsaved prompt, then the flush, and only then update_install_and_restart', async () => {
    await onPage(async (p) => {
      await open(p);
      press(p, button(p, 'Restart Now'));
      await letItRun();
      assert.deepEqual(log, ['asked restart'], 'the prompt is not first');
      assert.equal(installs(), 0, 'the command went out before the unsaved prompt was answered');
      assert.equal(box(p).getAttribute('data-restart-phase'), 'saving');
      assert.equal(button(p, 'Restart Now').hasAttribute('disabled'), true, 'Restart Now can be pressed again while saving');
      p.keydown('Escape');
      await letItRun();
      assert.equal(isOpen(p), true, 'Escape while saving closed it');
      guard.resolve('discard');
      await letItRun();
      assert.deepEqual(log, ['asked restart', 'answered discard', 'flush']);
      assert.equal(installs(), 0, 'the command went out before the flush resolved');
      flush.resolve();
      await letItRun();
      assert.deepEqual(log, ['asked restart', 'answered discard', 'flush', 'flushed', 'command']);
      assert.equal(installs(), 1);
      assert.equal(box(p).getAttribute('data-restart-phase'), 'restarting');
      assert.equal(p.document.querySelector('[data-restart-status]')?.textContent, 'Restarting NexTerm…');
    });
  });

  test('UD-04 Cancel in the unsaved prompt: nothing flushed, nothing installed, closed, the update still ready', async () => {
    await onPage(async (p) => {
      await open(p);
      press(p, button(p, 'Restart Now'));
      await letItRun();
      guard.resolve(null);
      await letItRun();
      assert.deepEqual(log, ['asked restart', 'answered null']);
      assert.equal(installs(), 0);
      assert.equal(isOpen(p), false);
      assert.equal(ui.useUpdateStore.getState().state, 'ready');
      assert.equal(ui.useUpdateStore.getState().entry?.update, 'ready');
    });
  });

  test('UD-05 a rejected command is shown in the warning, still ready, Restart Now offered again, Later closes', async () => {
    await onPage(async (p) => {
      ui.control.install = async () => {
        log.push('command');
        throw new Error('install-failed: the disk is full');
      };
      await open(p);
      press(p, button(p, 'Restart Now'));
      guard.resolve('save');
      flush.resolve();
      await letItRun();
      assert.equal(installs(), 1);
      const alert = p.document.querySelector('[data-restart-error]');
      assert.equal(alert?.getAttribute('data-restart-error'), 'install-failed');
      assert.equal(alert?.getAttribute('role'), 'alert');
      assert.equal(alert?.textContent, 'The update could not be installed (install-failed). NexTerm did not restart: everything is still open.');
      assert.equal(ui.useUpdateStore.getState().state, 'ready');
      assert.equal(button(p, 'Restart Now').hasAttribute('disabled'), false, 'no way to try again');
      p.click(button(p, 'Later'));
      await letItRun();
      assert.equal(isOpen(p), false);
      assert.equal(installs(), 1);
    });
  });

  test('UD-06 a pointer click on Restart Now in the moment it opened (a double-click’s second) does not restart', async () => {
    await onPage(async (p) => {
      await open(p);
      p.click(button(p, 'Restart Now'));
      await letItRun();
      assert.deepEqual(log, [], 'the second click of a double-click started the restart');
      assert.equal(installs(), 0);
      assert.equal(isOpen(p), true);
    });
  });

  test('UD-07 a not-downloaded refusal that leaves the update idle: said, Restart Now off with why, a key on it sends nothing, Escape is Later (F-B5)', async () => {
    await onPage(async (p) => {
      ui.control.install = async () => {
        log.push('command');
        // The backend had nothing downloaded: update_status reads idle now.
        ui.control.status = 'idle';
        throw new Error('not-downloaded');
      };
      await open(p);
      press(p, button(p, 'Restart Now'));
      guard.resolve('save');
      flush.resolve();
      await letItRun();
      assert.equal(installs(), 1);
      const alert = p.document.querySelector('[data-restart-error]');
      assert.equal(alert?.getAttribute('data-restart-error'), 'not-downloaded');
      assert.equal(alert?.getAttribute('role'), 'alert');
      assert.ok(alert?.textContent.includes('(not-downloaded)'), alert?.textContent);
      assert.equal(ui.useUpdateStore.getState().status?.state, 'idle', 'the status was not read again');
      const restart = button(p, 'Restart Now');
      assert.equal(restart.hasAttribute('disabled'), true, 'a dead Restart Now is offered');
      assert.equal(restart.getAttribute('title'), 'The update has to be downloaded again before NexTerm can restart into it');
      assert.ok(button(p, 'Later'), 'no Later');
      const before = [...log];
      press(p, restart);
      await letItRun();
      assert.equal(installs(), 1, 'a second update_install_and_restart');
      assert.deepEqual(log, before, 'the unsaved prompt or the flush ran again');
      assert.equal(isOpen(p), true);
      p.keydown('Escape');
      await letItRun();
      assert.equal(isOpen(p), false, 'Escape is not Later');
      assert.equal(installs(), 1);
    });
  });

  test('UD-08 a refusal that leaves the update installing, or downloading: Restart Now off with that as why, not that it has to be downloaded again; Escape is Later (F-C3)', async () => {
    for (const [left, code, why] of [
      ['installing', 'busy', 'The update is already being installed'],
      ['downloading', 'not-downloaded', 'The update is still downloading'],
    ]) {
      await fresh();
      await onPage(async (p) => {
        ui.control.install = async () => {
          log.push('command');
          ui.control.status = left;
          throw new Error(code);
        };
        await open(p);
        press(p, button(p, 'Restart Now'));
        guard.resolve('save');
        flush.resolve();
        await letItRun();
        assert.equal(installs(), 1);
        assert.equal(p.document.querySelector('[data-restart-error]')?.getAttribute('data-restart-error'), code);
        assert.equal(ui.useUpdateStore.getState().status?.state, left, 'the status was not read again');
        const restart = button(p, 'Restart Now');
        assert.equal(restart.hasAttribute('disabled'), true, `${left}: a dead Restart Now is offered`);
        assert.equal(restart.getAttribute('title'), why, left);
        press(p, restart);
        await letItRun();
        assert.equal(installs(), 1, `${left}: a second update_install_and_restart`);
        p.keydown('Escape');
        await letItRun();
        assert.equal(isOpen(p), false, `${left}: Escape is not Later`);
        assert.equal(installs(), 1);
      });
    }
  });
});
