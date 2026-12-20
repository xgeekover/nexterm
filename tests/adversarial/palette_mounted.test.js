/**
 * The command palette (src/components/command/CommandPalette.jsx), mounted.
 *
 * What it lists is plain data, pinned in palette_results.test.js. What it
 * does with the list is not: which backend list it asks for and when, what a
 * move of the mouse redraws. Those live in effects and handlers that
 * `renderToString` never runs, so the palette is rendered here with real
 * React on a page written by hand (react_page.js), and driven the way a user
 * drives it.
 *
 * Node cannot import a .jsx file, so the component is bundled with esbuild
 * and imported from a data: URL, as confirm_dialog.test.js does. Its stores,
 * the IPC bridge, the command history and the icons are stood in for: the
 * stores are real zustand stores holding what a case puts there, the bridge
 * answers what a case says, and every icon counts how often it is drawn —
 * which is how a row drawn again shows.
 *
 * The toast store is the bundle's own real copy (exported with it): PM-20's
 * copy confirms through it, and PM-21's Dismiss Error Toasts (follow-up
 * item 2, after v0.40.0) is listed and run from what it holds.
 */
import { build } from 'esbuild';
// Imported here, with the suite, not with import() in PM-20: in the
// adversarial runner, suites loaded before this one register module hooks
// (webgl/loader.mjs, render/jsxLoader.mjs) that send every `@xterm/*` loaded
// from then on to a stand-in, and a dynamic import would get that.
import headless from '@xterm/headless';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { describe, test, beforeEach, assert } from '../e2e/harness/testFramework.js';
import { onPage, letItRun, dispatch } from './react_page.js';

const h = React.createElement;

// ---- The component, bundled with stand-ins -----------------------------------

const COMMAND_DIR = fileURLToPath(new URL('../../src/components/command/', import.meta.url));
/** Kept real: the React the page renders with must be the one the component calls. */
const REAL = new Set(['react', 'react/jsx-runtime', 'zustand']);

const STAND_INS = {
  calls: `export const calls = [];`,
  settingsStore: `
    import { create } from 'zustand';
    import { calls } from 'stand-in:calls';
    export const useSettingsStore = create((set) => ({
      isCommandPaletteOpen: false,
      commandPaletteMode: 'all',
      keybindings: {},
      isAboutOpen: false,
      setAboutOpen: (open) => set({ isAboutOpen: Boolean(open) }),
      setCommandPaletteOpen: (open, mode = 'all') =>
        set({ isCommandPaletteOpen: open, commandPaletteMode: open ? mode : 'all' }),
      setActiveView: (view) => {
        calls.push(['setActiveView', view]);
      },
    }));`,
  editorStore: `
    import { create } from 'zustand';
    import { calls } from 'stand-in:calls';
    export const useEditorStore = create((set, get) => ({
      fileTree: [],
      rootPath: '/w',
      recentRoots: [],
      tabs: [],
      activeTabId: null,
      getActiveTab: () => get().tabs.find((t) => t.id === get().activeTabId) || null,
      openFile: async (path) => {
        calls.push(['openFile', path]);
        return { id: 'tab-1', filePath: path };
      },
      openRoot: async (path) => {
        calls.push(['openRoot', path]);
        return path;
      },
      saveAll: async () => {
        calls.push(['saveAll']);
      },
      focusEditor: () => {
        calls.push(['focusEditor']);
      },
    }));`,
  terminalStore: `
    import { create } from 'zustand';
    // What workspaceFocus.js asks of a group (editor placement C2): terminal-only here.
    export const activePaneOf = (group) => group?.activePaneId ?? null;
    export const activeKindOf = () => 'terminal';
    import { calls } from 'stand-in:calls';
    export const useTerminalStore = create(() => ({
      activeTabId: 't1',
      activeGroupId: 'g1',
      groups: [{ id: 'g1', activePaneId: 'pane-1' }],
      writeRaw: async (tabId, data) => {
        calls.push(['writeRaw', tabId, data]);
      },
      createTab: async () => {
        calls.push(['createTab']);
      },
      clearTerminal: () => {
        calls.push(['clearTerminal']);
      },
      togglePaneZoom: () => {
        calls.push(['togglePaneZoom']);
      },
    }));`,
  ipc: `
    export const bridge = { answer: null, asked: [], listeners: new Map() };
    export async function invoke(command, args) {
      bridge.asked.push([command, args]);
      if (!bridge.answer) throw new Error('Unknown IPC command: ' + command);
      return bridge.answer(command, args);
    }
    export async function listen(event, callback) {
      if (!bridge.listeners.has(event)) bridge.listeners.set(event, new Set());
      bridge.listeners.get(event).add(callback);
      return () => bridge.listeners.get(event)?.delete(callback);
    }
    export function emit(event, payload) {
      for (const callback of [...(bridge.listeners.get(event) ?? [])]) callback(payload);
    }`,
  // What the folder's commands file says, as the palette reads it: nothing
  // here, so it adds no row; what it was asked to do is counted.
  projectCommandsStore: `
    import { create } from 'zustand';
    import { calls } from 'stand-in:calls';
    export const useProjectCommandsStore = create(() => ({
      status: 'idle',
      reason: null,
      trust: 'untrusted',
      project: null,
      user: null,
      refresh: async () => {
        calls.push(['refreshProjectCommands']);
      },
      openRun: (key) => {
        calls.push(['openRun', key]);
        return true;
      },
      openReview: () => {
        calls.push(['openReview']);
        return true;
      },
      openCommandsFile: async () => {
        calls.push(['openCommandsFile']);
        return true;
      },
      distrustCurrent: () => {
        calls.push(['distrustCurrent']);
        return true;
      },
    }));`,
  // The agent session history (Resume Agent Session…): empty, so it adds
  // no row; the question before Clear is the real one, which asks this.
  agentHistoryStore: `
    import { create } from 'zustand';
    export const useAgentHistoryStore = create(() => ({
      entries: [],
      holders: {},
      load: async () => {},
      clear: async () => null,
    }));`,
  // Copy Diagnostics (T-20261207-212239-a374): what the palette runs for it,
  // counted. The report itself is out of this suite's reach (it waits for the
  // backend and loads the terminal registry): diagnostics_report.test.js and
  // the e2e TC-PAL-10 to TC-PAL-12 drive it.
  diagnosticsReport: `
    import { calls } from 'stand-in:calls';
    export async function copyDiagnosticsAndConfirm(...args) {
      calls.push(['copyDiagnosticsAndConfirm', args.length]);
      return { ok: true, problems: 0, message: '' };
    }`,
  commandIndex: `
    export const historyEntries = [];
    export function commandHistory() {
      return [...historyEntries];
    }`,
  lucide: `
    export const renders = {};
    const icon = (name) => function Icon() {
      renders[name] = (renders[name] || 0) + 1;
      return null;
    };
    export const Search = icon('Search');
    export const FileCode = icon('FileCode');
    export const FolderOpen = icon('FolderOpen');
    export const History = icon('History');
    export const Terminal = icon('Terminal');
    export const Save = icon('Save');
    export const Maximize2 = icon('Maximize2');
    export const BellRing = icon('BellRing');
    export const CheckCheck = icon('CheckCheck');
    export const Columns3 = icon('Columns3');
    export const ArrowLeftRight = icon('ArrowLeftRight');
    export const Pencil = icon('Pencil');
    export const X = icon('X');
    export const PanelTop = icon('PanelTop');
    export const Play = icon('Play');
    export const ShieldAlert = icon('ShieldAlert');
    export const ShieldOff = icon('ShieldOff');
    export const FileWarning = icon('FileWarning');
    export const FilePen = icon('FilePen');
    export const ScrollText = icon('ScrollText');
    export const Bot = icon('Bot');
    export const Trash2 = icon('Trash2');
    export const GitFork = icon('GitFork');
    export const ClipboardCopy = icon('ClipboardCopy');
    export const KeyboardOff = icon('KeyboardOff');
    export const Info = icon('Info');
    export const Download = icon('Download');`,
};

/** Which stand-in a module the component imports is replaced by, if any. */
function standInFor(path) {
  if (path === 'stand-in:calls') return 'calls';
  if (path === 'lucide-react') return 'lucide';
  // Imported from a component (../../stores/x.js) or from another store (./x.js).
  const store = /(?:\/stores\/|^\.\/)(settings|editor|terminal|projectCommands|agentHistory)Store\.js$/.exec(path);
  if (store) return `${store[1]}Store`;
  if (/\/lib\/ipc\.js$/.test(path)) return 'ipc';
  if (/\/lib\/commandIndex\.js$/.test(path)) return 'commandIndex';
  if (/\/lib\/diagnosticsReport\.js$/.test(path)) return 'diagnosticsReport';
  return null;
}

let loading = null;
function loadPalette() {
  loading ??= build({
    stdin: {
      contents: [
        "export * from './CommandPalette.jsx';",
        "export { useSettingsStore } from '../../stores/settingsStore.js';",
        "export { useEditorStore } from '../../stores/editorStore.js';",
        "export { useTerminalStore } from '../../stores/terminalStore.js';",
        "export { bridge, emit } from '../../lib/ipc.js';",
        "export { historyEntries } from '../../lib/commandIndex.js';",
        "export { renders } from 'lucide-react';",
        "export { calls } from 'stand-in:calls';",
        // The bundle's own copy of the module the registry registers its lookup in.
        "export { setContextTerminalSource } from '../../lib/copyContext.js';",
        // And of the toast store the copy's confirmation goes to (U6).
        "export { useToastStore, resetToasts, setToastTimers } from '../../stores/toastStore.js';",
      ].join('\n'),
      resolveDir: COMMAND_DIR,
      sourcefile: 'palette-under-test.js',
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
        name: 'palette-stand-ins',
        setup(b) {
          b.onResolve({ filter: /.*/ }, (args) => {
            if (REAL.has(args.path)) return { path: import.meta.resolve(args.path), external: true };
            const standIn = standInFor(args.path);
            return standIn ? { path: standIn, namespace: 'stand-in' } : undefined;
          });
          b.onLoad({ filter: /.*/, namespace: 'stand-in' }, (args) => ({
            contents: STAND_INS[args.path],
            loader: 'js',
            resolveDir: COMMAND_DIR,
          }));
        },
      },
    ],
  }).then(({ outputFiles }) =>
    import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].text).toString('base64')}`)
  );
  return loading;
}

let ui = null;

/** Every case starts from a closed palette, a backend with no file list, and nothing called. */
async function fresh() {
  ui = await loadPalette();
  for (const store of [ui.useSettingsStore, ui.useEditorStore, ui.useTerminalStore]) {
    store.setState(store.getInitialState(), true);
  }
  ui.bridge.answer = null;
  ui.bridge.asked.length = 0;
  ui.bridge.listeners.clear();
  ui.historyEntries.length = 0;
  ui.calls.length = 0;
  for (const name of Object.keys(ui.renders)) delete ui.renders[name];
}

/** `n` files directly in the folder, as the Explorer's tree holds them. */
const flatTree = (n) =>
  Array.from({ length: n }, (_, i) => ({ name: `f${String(i).padStart(3, '0')}.js`, path: `/w/f${String(i).padStart(3, '0')}.js`, is_dir: false }));

/** The backend answering `fs_list_files` with `files`, and refusing anything else. */
const listing = (files, truncated = false) => (command) => {
  if (command !== 'fs_list_files') throw new Error(`Unknown IPC command: ${command}`);
  return { files, truncated };
};

/** Open the palette as a shortcut does, and wait for it to settle: its input focused, the backend asked. */
async function openPalette(p, mode) {
  p.settled(() => ui.useSettingsStore.getState().setCommandPaletteOpen(true, mode));
  await letItRun(60);
}

/** The result rows on the page — what has a pointer cursor — and the words each shows. */
const rows = (p) => p.document.querySelectorAll('div').filter((d) => (d.getAttribute('class') || '').includes('cursor-pointer'));
const rowTitles = (p) => rows(p).map((r) => r.childNodes[1]?.textContent);
const isSelected = (row) => (row.getAttribute('class') || '').includes('bg-vsc-selection');
const asked = (command) => ui.bridge.asked.filter(([c]) => c === command).length;

describe('Command palette, mounted: drawing the list', () => {
  beforeEach(fresh);

  test('PM-01: moving the mouse over the list redraws the two rows whose selection changed — not every row', async () => {
    await onPage(async (p) => {
      ui.useEditorStore.setState({ fileTree: flatTree(50) });
      ui.bridge.answer = listing(flatTree(50).map((n) => n.path));
      p.render(h(ui.CommandPalette));
      await openPalette(p, 'files');
      assert.equal(rows(p).length, 50, 'precondition: fifty rows');
      assert.ok(isSelected(rows(p)[0]), 'the first row starts selected');

      const before = ui.renders.FileCode;
      await p.hover(rows(p)[10]);
      assert.ok(isSelected(rows(p)[10]), 'the row under the pointer is selected');
      assert.ok(!isSelected(rows(p)[0]), 'and the first one is not any more');
      const redrawn = ui.renders.FileCode - before;
      assert.ok(redrawn <= 2, `${redrawn} rows were drawn again for one move of the mouse`);

      const again = ui.renders.FileCode;
      await p.hover(rows(p)[10]);
      assert.equal(ui.renders.FileCode - again, 0, 'the row already selected, nothing to draw');
    });
  });
});

describe('Command palette, mounted: the files Go to File lists', () => {
  beforeEach(fresh);

  test('PM-02: it lists every file the backend lists — one six levels down included — not the Explorer\'s tree', async () => {
    await onPage(async (p) => {
      const deep = '/w/src/main/java/com/acme/app/App.java';
      ui.useEditorStore.setState({ fileTree: flatTree(1) });
      ui.bridge.answer = listing([deep, '/w/f000.js']);
      p.render(h(ui.CommandPalette));
      await openPalette(p, 'files');
      assert.deepEqual(rowTitles(p), ['App.java', 'f000.js']);
      assert.deepEqual(ui.bridge.asked.find(([c]) => c === 'fs_list_files')?.[1], { limit: 20000 }, 'asked for, with the limit said out loud');
    });
  });

  test('PM-03: while it is open, a change on disk is listed once things settle; closed, it is not asked again', async () => {
    await onPage(async (p) => {
      let files = ['/w/a.js'];
      ui.bridge.answer = (command) => listing(files)(command);
      p.render(h(ui.CommandPalette));
      await openPalette(p, 'files');
      assert.deepEqual(rowTitles(p), ['a.js']);

      files = ['/w/a.js', '/w/b.js'];
      ui.emit('fs-change', { path: '/w/b.js', kind: 'create' });
      ui.emit('fs-change', { path: '/w/b.js', kind: 'modify' });
      await letItRun(350);
      assert.deepEqual(rowTitles(p), ['a.js', 'b.js']);
      assert.equal(asked('fs_list_files'), 2, 'a burst of changes is listed once');

      p.settled(() => ui.useSettingsStore.getState().setCommandPaletteOpen(false));
      ui.emit('fs-change', { path: '/w/c.js', kind: 'create' });
      await letItRun(350);
      assert.equal(asked('fs_list_files'), 2, 'listed again while closed');
    });
  });

  test('PM-04: a backend without the command leaves the Explorer\'s files listed', async () => {
    await onPage(async (p) => {
      const warn = console.warn;
      console.warn = () => {};
      try {
        ui.useEditorStore.setState({ fileTree: flatTree(2) });
        p.render(h(ui.CommandPalette));
        await openPalette(p, 'files');
      } finally {
        console.warn = warn;
      }
      assert.deepEqual(rowTitles(p), ['f000.js', 'f001.js']);
    });
  });

  test('PM-05: asked once each time it opens to list files — not for every key, and not for command history', async () => {
    await onPage(async (p) => {
      ui.bridge.answer = listing(['/w/a.js', '/w/b.js']);
      p.render(h(ui.CommandPalette));
      await openPalette(p, 'files');
      p.keydown('ArrowDown');
      p.keydown('ArrowDown');
      assert.equal(asked('fs_list_files'), 1);
      p.keydown('Escape');
      await openPalette(p, 'history');
      assert.equal(asked('fs_list_files'), 1, 'command history lists no files');
      p.keydown('Escape');
      await openPalette(p, 'all');
      assert.equal(asked('fs_list_files'), 2);
    });
  });

  test('PM-06: a list the backend cut short says so, under the rows', async () => {
    await onPage(async (p) => {
      ui.bridge.answer = listing(['/w/a.js'], true);
      p.render(h(ui.CommandPalette));
      await openPalette(p, 'files');
      assert.deepEqual(rowTitles(p), ['a.js']);
      assert.ok(p.document.body.textContent.includes('Only the first 20,000 files in this folder are searched'));
    });
  });
});

// ---- Where the keyboard goes when it closes ----------------------------------

/**
 * The terminal pane and the editor as the app draws them — what the palette
 * gives the keyboard to — and the title bar's search box, which opens it.
 */
function workspace(p) {
  const pane = p.el('div', { 'data-pane-body': 'pane-1' });
  const xterm = p.el('div', { class: 'xterm' }, pane);
  const terminal = p.el('textarea', { class: 'xterm-helper-textarea' }, xterm);
  const monaco = p.el('div', { class: 'monaco-editor' });
  const editor = p.el('textarea', { class: 'inputarea' }, monaco);
  const searchBox = p.el('button', { title: 'Search NexTerm' });
  return { terminal, editor, searchBox };
}

/**
 * What has the keyboard, by name: one of `named`, 'page' for nothing, or a
 * tag. Never the element itself in an assertion — a failing one would print
 * it, React's whole tree hanging off it, at a depth that runs Node out of
 * memory.
 */
function focusIs(p, named) {
  const el = p.document.activeElement;
  for (const [name, node] of Object.entries(named)) if (node === el) return name;
  return el === p.document.body ? 'page' : el.tagName;
}
const called = (name) => ui.calls.filter(([c]) => c === name);

/**
 * Closing the palette unmounted its input, and the keyboard fell to the
 * page. A command picked from history was typed into the prompt and Enter
 * then ran nothing until the terminal was clicked; on Windows and Linux the
 * next Ctrl+W, a word erased in the shell, reached the app's Close Pane.
 */
describe('Command palette, mounted: the keyboard after it closes', () => {
  beforeEach(fresh);

  test('PM-07: Escape gives the keyboard back to the terminal the palette was opened from', async () => {
    await onPage(async (p) => {
      const { terminal } = workspace(p);
      terminal.focus();
      ui.bridge.answer = listing(['/w/a.js']);
      p.render(h(ui.CommandPalette));
      await openPalette(p, 'files');
      assert.equal(focusIs(p, { terminal }), 'INPUT', 'precondition: the palette has the keyboard');
      p.keydown('Escape');
      assert.equal(focusIs(p, { terminal }), 'terminal');
    });
  });

  test('PM-08: a command picked from history is typed into the active terminal, and the keyboard goes there — even from the editor', async () => {
    await onPage(async (p) => {
      ui.historyEntries.push({ command: 'npm test', cwd: '/w', count: 3 });
      const { terminal, editor } = workspace(p);
      editor.focus();
      p.render(h(ui.CommandPalette));
      await openPalette(p, 'history');
      p.keydown('Enter');
      await letItRun();
      assert.deepEqual(called('writeRaw'), [['writeRaw', 't1', 'npm test']]);
      assert.equal(focusIs(p, { terminal, editor }), 'terminal', 'Enter would not run it — and in the editor it would start a new line');
    });
  });

  test('PM-09: a file picked: its editor is asked for the keyboard once it is open, and the terminal is not handed it on the way', async () => {
    await onPage(async (p) => {
      const { terminal } = workspace(p);
      terminal.focus();
      let handed = 0;
      const focusTerminal = terminal.focus.bind(terminal);
      terminal.focus = () => {
        handed += 1;
        focusTerminal();
      };
      ui.bridge.answer = listing(['/w/a.js']);
      p.render(h(ui.CommandPalette));
      await openPalette(p, 'files');
      p.keydown('Enter');
      await letItRun();
      assert.deepEqual(ui.calls.map(([c]) => c).filter((c) => c === 'openFile' || c === 'focusEditor'), ['openFile', 'focusEditor']);
      assert.equal(handed, 0, 'a program in the terminal was told it had focus, then that it had lost it');
    });
  });

  test('PM-10: a file that cannot be opened gives the keyboard back where it was', async () => {
    await onPage(async (p) => {
      const { terminal } = workspace(p);
      terminal.focus();
      ui.bridge.answer = listing(['/w/huge.min.js']);
      ui.useEditorStore.setState({
        openFile: async (path) => {
          ui.calls.push(['openFile', path]);
          throw new Error('File is too large to open');
        },
      });
      p.render(h(ui.CommandPalette));
      await openPalette(p, 'files');
      const report = console.error;
      console.error = () => {};
      try {
        p.keydown('Enter');
        await letItRun();
      } finally {
        console.error = report;
      }
      assert.deepEqual(called('focusEditor'), []);
      assert.equal(focusIs(p, { terminal }), 'terminal');
    });
  });

  test('PM-11: closed from outside — the chord that opens it, pressed again — the keyboard goes back too', async () => {
    await onPage(async (p) => {
      const { terminal } = workspace(p);
      terminal.focus();
      ui.bridge.answer = listing(['/w/a.js']);
      p.render(h(ui.CommandPalette));
      await openPalette(p, 'all');
      p.settled(() => ui.useSettingsStore.getState().setCommandPaletteOpen(false));
      assert.equal(focusIs(p, { terminal }), 'terminal');
    });
  });

  test('PM-12: a click outside the box closes it and gives the keyboard back', async () => {
    await onPage(async (p) => {
      const { terminal } = workspace(p);
      terminal.focus();
      ui.bridge.answer = listing(['/w/a.js']);
      p.render(h(ui.CommandPalette));
      await openPalette(p, 'files');
      const backdrop = p.document.querySelectorAll('div').find((d) => (d.getAttribute('class') || '').startsWith('fixed inset-0'));
      p.click(backdrop);
      assert.equal(ui.useSettingsStore.getState().isCommandPaletteOpen, false);
      assert.equal(focusIs(p, { terminal }), 'terminal');
    });
  });

  test('PM-13: opened from the title bar\'s search box, or with what had the keyboard gone, it goes to the active terminal', async () => {
    await onPage(async (p) => {
      const { terminal, searchBox } = workspace(p);
      ui.bridge.answer = listing(['/w/a.js']);
      p.render(h(ui.CommandPalette));

      // Chromium focuses a button that is clicked: given it back, the next
      // Enter would open the palette again.
      searchBox.focus();
      await openPalette(p, 'all');
      p.keydown('Escape');
      assert.equal(focusIs(p, { terminal, searchBox }), 'terminal');

      const rename = p.el('input');
      rename.focus();
      await openPalette(p, 'all');
      rename.parentNode.removeChild(rename);
      p.keydown('Escape');
      assert.equal(focusIs(p, { terminal }), 'terminal', 'what had it left the page');
    });
  });

  test('PM-14: a folder from Open Recent: the keyboard is back where it was before the folder opens — so a question it asks gives it back there', async () => {
    await onPage(async (p) => {
      const { terminal } = workspace(p);
      terminal.focus();
      ui.useEditorStore.setState({
        recentRoots: ['/x/alpha'],
        openRoot: async (path) => {
          // "Save a.js?" opens here, and remembers what has the keyboard.
          ui.calls.push(['openRoot', path, focusIs(p, { terminal })]);
          return path;
        },
      });
      p.render(h(ui.CommandPalette));
      await openPalette(p, 'recent');
      p.keydown('Enter');
      await letItRun();
      const [[, path, heldBy]] = called('openRoot');
      assert.equal(path, '/x/alpha');
      assert.equal(heldBy, 'terminal', 'what had the keyboard when the folder was opened');
    });
  });

  test('PM-15: with no terminal on screen and nothing to give it back to, the file open in the editor takes the keyboard — and with neither, nothing is asked', async () => {
    await onPage(async (p) => {
      // The terminal panel hidden: no pane drawn. Opened from the title bar.
      const searchBox = p.el('button', { title: 'Search NexTerm' });
      ui.useEditorStore.setState({ tabs: [{ id: 'e1', filePath: '/w/a.js' }], activeTabId: 'e1' });
      ui.bridge.answer = listing(['/w/a.js']);
      p.render(h(ui.CommandPalette));
      searchBox.focus();
      await openPalette(p, 'all');
      p.keydown('Escape');
      assert.deepEqual(called('focusEditor'), [['focusEditor']], 'the keyboard was left on the page');

      ui.useEditorStore.setState({ tabs: [], activeTabId: null });
      searchBox.focus();
      await openPalette(p, 'all');
      p.keydown('Escape');
      assert.deepEqual(called('focusEditor'), [['focusEditor']], 'no file is open, so there is no editor to ask');
      assert.equal(focusIs(p, { searchBox }), 'page');
    });
  });

  test('PM-16: the terminal is given the keyboard without scrolling it into view, as xterm gives it itself', async () => {
    await onPage(async (p) => {
      ui.historyEntries.push({ command: 'npm test', cwd: '/w', count: 3 });
      const { terminal } = workspace(p);
      terminal.focus();
      const asked = [];
      const focusTerminal = terminal.focus.bind(terminal);
      terminal.focus = (options) => {
        asked.push(options);
        focusTerminal();
      };
      ui.bridge.answer = listing(['/w/a.js']);
      p.render(h(ui.CommandPalette));

      await openPalette(p, 'files');
      p.keydown('Escape');
      await openPalette(p, 'history');
      p.keydown('Enter');
      await letItRun();
      assert.equal(focusIs(p, { terminal }), 'terminal');
      // The textarea xterm types through follows the cursor: brought into
      // view, it scrolled the terminal's box.
      assert.deepEqual(asked, [{ preventScroll: true }, { preventScroll: true }]);
    });
  });
});

/**
 * Enter held a moment too long on a row (review, stage 3): the key repeats,
 * and each repeat used to act on whatever the palette showed next — "Swap
 * Pane With…" swapped with the first pane before anyone chose one, and after
 * "Close Terminal" the repeats reached the terminal the keyboard went back
 * to, as Enters that ran its half-typed line.
 */
describe('Command palette, mounted: Enter held down', () => {
  beforeEach(fresh);

  /** Rows in "all" with nothing typed: the commands, in the order they are declared. */
  const rowOf = (command) => [
    'new_terminal',
    'clear_terminal',
    'toggle_pane_zoom',
    'equalize_splits',
    'swap_pane',
    'rename_terminal',
    'close_terminal',
  ].indexOf(command);

  function terminalStand(p) {
    ui.useTerminalStore.setState({
      closeTab: async (tabId) => {
        ui.calls.push(['closeTab', tabId]);
      },
      swapActivePane: (paneId) => {
        ui.calls.push(['swapActivePane', paneId]);
        return true;
      },
      swapTargets: () => ({
        panes: [{ paneId: 'pane-2', title: 'two', place: 'right', index: 1, count: 2, terminals: 1 }],
        note: null,
      }),
    });
    return workspace(p);
  }

  test('PM-17: "Swap Pane With…" chosen with Enter held: the repeats choose nothing; a fresh Enter does', async () => {
    await onPage(async (p) => {
      const { terminal } = terminalStand(p);
      terminal.focus();
      p.render(h(ui.CommandPalette));
      await openPalette(p, 'all');
      for (let i = 0; i < rowOf('swap_pane'); i += 1) p.keydown('ArrowDown');
      p.keydown('Enter');
      await letItRun();
      assert.equal(ui.useSettingsStore.getState().commandPaletteMode, 'swap-pane', 'setup: the pick of panes is up');
      p.keydown('Enter', { repeat: true });
      p.keydown('Enter', { repeat: true });
      await letItRun();
      assert.deepEqual(called('swapActivePane'), [], 'a held Enter swapped panes nobody chose');
      p.settled(() => dispatch(p.window, p.document.activeElement, { type: 'keyup', key: 'Enter' }));
      p.keydown('Enter');
      await letItRun();
      assert.deepEqual(called('swapActivePane'), [['swapActivePane', 'pane-2']]);
    });
  });

  test('PM-19: Enter already repeating as the palette opens (held from before) chooses nothing', async () => {
    await onPage(async (p) => {
      const { terminal } = terminalStand(p);
      terminal.focus();
      p.render(h(ui.CommandPalette));
      await openPalette(p, 'all');
      for (let i = 0; i < rowOf('close_terminal'); i += 1) p.keydown('ArrowDown');
      p.keydown('Enter', { repeat: true });
      await letItRun();
      assert.deepEqual(called('closeTab'), [], 'a repeating Enter closed a terminal nobody chose');
      assert.equal(ui.useSettingsStore.getState().isCommandPaletteOpen, true, 'the palette closed on a repeat');
    });
  });

  test('PM-18: "Close Terminal" chosen with Enter held: the repeats never reach the terminal the keyboard goes back to — until the key is let go', async () => {
    await onPage(async (p) => {
      const { terminal } = terminalStand(p);
      terminal.focus();
      p.render(h(ui.CommandPalette));
      await openPalette(p, 'all');
      for (let i = 0; i < rowOf('close_terminal'); i += 1) p.keydown('ArrowDown');
      p.keydown('Enter');
      await letItRun();
      assert.deepEqual(called('closeTab'), [['closeTab', 't1']], 'setup: Close Terminal ran');
      assert.equal(focusIs(p, { terminal }), 'terminal', 'setup: the keyboard went back to the terminal');
      let reached = 0;
      const count = () => (reached += 1);
      terminal.addEventListener('keydown', count);
      const repeats = [p.keydown('Enter', { repeat: true }), p.keydown('Enter', { repeat: true })];
      assert.equal(reached, 0, 'a held Enter reached the terminal after the palette closed');
      assert.ok(repeats.every((e) => e.defaultPrevented), 'the repeats were not cancelled');
      // Let go: the next press is the terminal's again.
      p.settled(() => dispatch(p.window, terminal, { type: 'keyup', key: 'Enter' }));
      p.keydown('Enter');
      assert.equal(reached, 1, 'after the key was let go, Enter no longer reached the terminal');
      terminal.removeEventListener('keydown', count);
    });
  });
});

/**
 * Copy Context (bundle 1, A3; AC11) picked with Enter: the clipboard is
 * written before the Enter's handler returns — nothing awaited first, as
 * macOS WebKit refuses a write outside the gesture (release check H9) — with
 * the active terminal's last lines, masked. A terminal never shown is not
 * offered.
 */
describe('Command palette, mounted: Copy Context', () => {
  beforeEach(fresh);

  test('PM-20: Enter on "Copy Last 200 Lines (Secrets Masked)" writes the clipboard in the same turn, masked; never shown, it is not listed', async () => {
    const term = new headless.Terminal({ cols: 40, rows: 6, allowProposedApi: true });
    const secret = `sk-${'Qw3rTy9Zx1'.repeat(3)}`;
    await new Promise((resolve) => term.write(`make build\r\nusing ${secret} now\r\n\x1b[32mdone\x1b[0m\r\n`, resolve));
    const written = [];
    const before = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
    const unregister = ui.setContextTerminalSource((tabId) => (tabId === 't1' ? term : null));
    // No real timer behind the confirmation's TOAST_MS.
    ui.setToastTimers({ setTimeout: () => 0, clearTimeout: () => {} });
    try {
      await onPage(async (p) => {
        Object.defineProperty(globalThis, 'navigator', {
          value: { clipboard: { writeText: async (text) => { written.push(text); } } },
          configurable: true,
          writable: true,
        });
        const { terminal } = workspace(p);
        terminal.focus();
        p.render(h(ui.CommandPalette));
        await openPalette(p, 'all');
        const at = rowTitles(p).indexOf('Copy Last 200 Lines (Secrets Masked)');
        assert.ok(at >= 0, `listed: ${rowTitles(p).join(' | ')}`);
        for (let i = 0; i < at; i += 1) p.keydown('ArrowDown');
        // What the palette asked as it opened (its file list) is not the copy's.
        const askedBefore = ui.bridge.asked.length;
        p.keydown('Enter');
        assert.equal(written.length, 1, 'the clipboard was not written inside the Enter');
        assert.deepEqual(ui.useToastStore.getState().toasts, [], 'the toast waits for the clipboard');
        await letItRun();
        assert.deepEqual(written, ['make build\nusing sk-[hidden] now\ndone']);
        assert.deepEqual(ui.useToastStore.getState().toasts.map((t) => [t.kind, t.text]), [['confirm', 'Copied 3 lines (secrets masked)']], 'the copy is confirmed');
        assert.deepEqual(ui.bridge.asked.slice(askedBefore).map(([c]) => c), [], 'nothing through the backend — no file, no scrollback command');
      });
      unregister();
      // Never shown: no xterm for the active terminal, and the command is not offered.
      await onPage(async (p) => {
        workspace(p);
        p.render(h(ui.CommandPalette));
        await openPalette(p, 'all');
        assert.equal(rowTitles(p).filter((t) => /^Copy Last /.test(t ?? '')).length, 0, 'offered for a terminal never shown');
      });
    } finally {
      unregister();
      ui.resetToasts();
      if (before) Object.defineProperty(globalThis, 'navigator', before);
      else delete globalThis.navigator;
      term.dispose();
    }
  });
});

describe('Command palette, mounted: Dismiss Error Toasts', () => {
  beforeEach(fresh);

  test('PM-21: "Dismiss Error Toasts" is listed only while an error toast is up; Enter on it takes down every error, keeps the confirmation and its timer, and gives the keyboard back where it was', async () => {
    const timers = { set: 0, cleared: 0 };
    ui.setToastTimers({ setTimeout: () => (timers.set += 1), clearTimeout: () => (timers.cleared += 1) });
    const toasts = () => ui.useToastStore.getState().toasts.map((t) => [t.kind, t.text]);
    const TITLE = 'Dismiss Error Toasts';
    try {
      await onPage(async (p) => {
        const { terminal } = workspace(p);
        terminal.focus();
        p.render(h(ui.CommandPalette));
        // Only a confirmation up: not listed.
        p.settled(() => ui.useToastStore.getState().show({ text: 'Path copied' }));
        await openPalette(p, 'all');
        assert.ok(rowTitles(p).length > 0, 'precondition: the palette lists its commands');
        assert.equal(rowTitles(p).includes(TITLE), false, `listed with no error up: ${rowTitles(p).join(' | ')}`);
        p.keydown('Escape');
        assert.equal(focusIs(p, { terminal }), 'terminal');

        // Two errors up: listed.
        p.settled(() => {
          ui.useToastStore.getState().show({ kind: 'error', text: 'A failed' });
          ui.useToastStore.getState().show({ kind: 'error', text: 'B failed' });
        });
        await openPalette(p, 'all');
        const at = rowTitles(p).indexOf(TITLE);
        assert.ok(at >= 0, `listed: ${rowTitles(p).join(' | ')}`);
        for (let i = 0; i < at; i += 1) p.keydown('ArrowDown');
        p.keydown('Enter');
        await letItRun();
        assert.deepEqual(toasts(), [['confirm', 'Path copied']], 'every error down, the confirmation kept');
        assert.equal(timers.cleared, 0, "the confirmation's timer left running");
        assert.equal(rowTitles(p).length, 0, 'the palette closed');
        assert.equal(focusIs(p, { terminal }), 'terminal', 'the keyboard is back where it was');

        // Open while the last error goes some other way: the row goes with it.
        p.settled(() => ui.useToastStore.getState().show({ kind: 'error', text: 'C failed' }));
        await openPalette(p, 'all');
        assert.ok(rowTitles(p).includes(TITLE));
        p.settled(() => ui.useToastStore.getState().dismissNewestError());
        assert.equal(rowTitles(p).includes(TITLE), false, 'no error up: no longer listed');
        p.keydown('Escape');
        assert.equal(focusIs(p, { terminal }), 'terminal');
      });
    } finally {
      ui.resetToasts();
    }
  });
});

describe('Command palette, mounted: Copy Diagnostics', () => {
  beforeEach(fresh);

  test('PM-22: Enter on "Copy Diagnostics" closes the palette and runs copyDiagnosticsAndConfirm once, with no argument (T-20261207-212239-a374, F10)', async () => {
    await onPage(async (p) => {
      const { terminal } = workspace(p);
      terminal.focus();
      p.render(h(ui.CommandPalette));
      await openPalette(p, 'all');
      const at = rowTitles(p).indexOf('Copy Diagnostics');
      assert.ok(at >= 0, `listed: ${rowTitles(p).join(' | ')}`);
      assert.equal(rowTitles(p)[at - 1], 'Copy IME Trace', 'right after Copy IME Trace');
      for (let i = 0; i < at; i += 1) p.keydown('ArrowDown');
      p.keydown('Enter');
      await letItRun();
      assert.deepEqual(ui.calls.filter(([name]) => name === 'copyDiagnosticsAndConfirm'), [['copyDiagnosticsAndConfirm', 0]], 'run once');
      assert.equal(rowTitles(p).length, 0, 'the palette closed');
      assert.equal(focusIs(p, { terminal }), 'terminal', 'the keyboard is back where it was');
    });
  });
});

describe('Command palette, mounted: About NexTerm', () => {
  beforeEach(fresh);

  test('PM-23: Enter on "About NexTerm" closes the palette and opens About, which takes the keyboard (T-20261211-234110-9232, AC7)', async () => {
    await onPage(async (p) => {
      const { terminal } = workspace(p);
      terminal.focus();
      p.render(h(ui.CommandPalette));
      await openPalette(p, 'all');
      const at = rowTitles(p).indexOf('About NexTerm');
      assert.ok(at >= 0, `listed: ${rowTitles(p).join(' | ')}`);
      assert.equal(ui.renders.Info > 0, true, 'drawn with the Info icon');
      assert.equal(ui.useSettingsStore.getState().isAboutOpen, false, 'precondition: About is closed');
      for (let i = 0; i < at; i += 1) p.keydown('ArrowDown');
      const before = ui.calls.length;
      p.keydown('Enter');
      await letItRun();
      assert.equal(ui.useSettingsStore.getState().isAboutOpen, true, 'About did not open');
      assert.equal(rowTitles(p).length, 0, 'the palette closed');
      assert.deepEqual(ui.calls.slice(before), [], 'and the pick ran nothing else');
    });
  });
});
