/**
 * Bundle 7, F7: files copied in Finder or Explorer paste as their paths —
 * Settings ▸ Terminal ▸ Paste Copied Files as Paths (src/lib/pasteFiles.js),
 * on by default.
 *
 * Real xterm's core (@xterm/headless) behind both of the app's paste
 * bindings, installed as terminalRegistry.js installs them, on a page that
 * dispatches like a browser: the right-click paste (terminalRightClick.js),
 * which reads the backend anyway, and the browser's paste — ⌘V, Ctrl+V, the
 * Edit menu — which the multi-line check (pasteWarning.js) takes only when
 * its types list 'Files'. What goes in is checked against
 * `formatDroppedPaths` itself: a paste of files writes what a drop of them
 * writes.
 *
 * AC-F7-2 (PF-02..PF-07), AC-F7-3 (PF-08..PF-14); the registry's wiring
 * (PF-15) and the backend's shape (PF-16). AC-F7-5's settings tests are in
 * settings.test.js (SET-39) and settings_window.test.js (SW-B7-02). PF-99
 * disposes every terminal `page()` made.
 */
import { readFileSync } from 'node:fs';
// Static, as in paste_warning.test.js: other files in this runner register
// module hooks that turn `@xterm/*` into test doubles.
import headless from '@xterm/headless';
import { describe, test, assert } from '../e2e/harness/testFramework.js';
import { formatDroppedPaths } from '../../src/lib/dropPaths.js';
import {
  clipboardFiles,
  filePasteNow,
  holdsFiles,
  pasteFilePaths,
  skippedFilesNotice,
} from '../../src/lib/pasteFiles.js';
import { installPasteWarning } from '../../src/lib/pasteWarning.js';
import { installTerminalRightClick, readClipboard } from '../../src/lib/terminalRightClick.js';
import { shellPathOf } from '../../src/lib/terminalFileDrop.js';
import { mockBridge } from '../../src/lib/ipc.js';

const { Terminal } = headless;

const ESC = '\x1b';
const BRACKETED_ON = `${ESC}[?2004h`;
const PASTE_START = `${ESC}[200~`;
const PASTE_END = `${ESC}[201~`;
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8').replace(/\r\n/g, '\n');

// The tabs a paste is written for: a zsh on macOS, a pwsh and a cmd on Windows.
const ZSH = { shellPath: '/bin/zsh', platform: 'macos' };
const PWSH = { shellPath: 'C:\\Program Files\\PowerShell\\7\\pwsh.exe', platform: 'windows' };
const CMD = { shellPath: 'C:\\Windows\\System32\\cmd.exe', platform: 'windows' };
// Hangul as Finder hands it over: decomposed into jamo (NFD).
const NFD_HANGUL = '\u1112\u1161\u11AB\u1100\u1173\u11AF';
const FILES_FOR = {
  macos: ['/Users/me/a b.txt', `/Users/me/${NFD_HANGUL}.txt`, "/Users/me/it's.md"],
  windows: ['C:\\v79\\a b.txt', 'C:\\v79\\한글 파일.txt', "C:\\v79\\it's.txt", 'C:\\v79\\plain.txt'],
};

// ---- a page that dispatches like a browser ------------------------------------

class FakeNode {
  constructor(name, parent = null) {
    this.name = name;
    this.parentNode = parent;
    this.listeners = [];
  }
  addEventListener(type, fn, options) {
    this.listeners.push({ type, fn, capture: options === true || options?.capture === true });
  }
  removeEventListener(type, fn, options) {
    const capture = options === true || options?.capture === true;
    this.listeners = this.listeners.filter((l) => !(l.type === type && l.fn === fn && l.capture === capture));
  }
}

/** Capture from the top down to the target's parent, the target, then bubbling — stops and preventDefault honoured. */
function dispatch(target, event) {
  const path = [];
  for (let node = target; node; node = node.parentNode) path.unshift(node);
  let stopped = false;
  let immediate = false;
  Object.assign(event, {
    target,
    defaultPrevented: false,
    preventDefault() {
      event.defaultPrevented = true;
    },
    stopPropagation() {
      stopped = true;
    },
    stopImmediatePropagation() {
      stopped = true;
      immediate = true;
    },
  });
  const run = (node, phase) => {
    for (const l of [...node.listeners]) {
      if (l.type !== event.type) continue;
      if (phase === 'capture' && !l.capture) continue;
      if (phase === 'bubble' && l.capture) continue;
      l.fn(event);
      if (immediate) return;
    }
  };
  for (const node of path.slice(0, -1)) {
    run(node, 'capture');
    if (stopped) return event;
  }
  run(target, 'target');
  if (stopped) return event;
  for (const node of path.slice(0, -1).reverse()) {
    run(node, 'bubble');
    if (stopped) return event;
  }
  return event;
}

/** The browser's paste event: `text` as its text/plain, and `types` as WebKit or Chromium lists them. */
const pasteEvent = (text, types) => ({
  type: 'paste',
  clipboardData: { types, getData: (kind) => (kind === 'text/plain' ? text : '') },
});

/** Every terminal `page()` made, for PF-99 to dispose. */
const made = [];

/**
 * A terminal on a page — real xterm's core, its browser half restated (`paste`
 * and its paste listeners, as in paste_warning.test.js) — with both paste
 * bindings installed the way terminalRegistry.js installs them, sharing one
 * `files` option. `clipboard` is what the backend answers; `reject` makes it
 * fail; `readOnly` refuses every paste.
 */
function page({ shell = ZSH, settings = {}, clipboard = { text: '', has_image: false, files: [] }, reject = null, readOnly = false } = {}) {
  const document = new FakeNode('document');
  const body = new FakeNode('body', document);
  const container = new FakeNode('container', body);
  const element = new FakeNode('xterm', container);
  const textarea = new FakeNode('textarea', element);
  container.ownerDocument = document;
  document.body = body;
  document.activeElement = textarea;

  const core = new Terminal({ cols: 120, rows: 24, allowProposedApi: true });
  const sent = [];
  core.onData((data) => sent.push(data));
  const term = {
    core,
    addons: [],
    disposed: false,
    get modes() {
      return core.modes;
    },
    options: {},
    loadAddon(addon) {
      this.addons.push(addon);
      addon.activate(this);
    },
    dispose() {
      this.disposed = true;
      for (const addon of this.addons) addon.dispose();
    },
    focus() {
      document.activeElement = textarea;
    },
    hasSelection: () => false,
    paste(data) {
      let text = data.replace(/\r?\n/g, '\r');
      if (core.modes.bracketedPasteMode) text = `${PASTE_START}${text}${PASTE_END}`;
      core.input(text, true);
    },
  };
  const xtermPaste = (ev) => {
    ev.stopPropagation();
    if (ev.clipboardData) term.paste(ev.clipboardData.getData('text/plain'));
  };
  textarea.addEventListener('paste', xtermPaste);
  element.addEventListener('paste', xtermPaste);

  const state = { terminalRightClick: 'copyPaste', terminalMultiLinePasteWarning: 'auto', terminalPasteFilesAsPaths: true, ...settings };
  const store = { getState: () => state };
  const calls = { reads: 0, refused: 0, notices: [], questions: [] };
  const backend = { clipboard, reject };
  const readBackend = () => {
    calls.reads += 1;
    if (backend.reject) return Promise.reject(backend.reject);
    return readClipboard({ invoke: async () => backend.clipboard });
  };
  // As the registry builds it (`pasteFilesAsPaths`), with the shell handed in.
  const files = {
    enabled: () => store.getState().terminalPasteFilesAsPaths !== false,
    shell: () => ({ ...shell }),
    notice: (message) => calls.notices.push(message),
    read: readBackend,
  };
  const refuse = () => {
    if (!readOnly) return false;
    calls.refused += 1;
    return true;
  };
  let answer = null;
  const ask = (question) => {
    calls.questions.push(question);
    return new Promise((resolve) => {
      answer = resolve;
    });
  };
  made.push({ core, term });
  const rightClick = installTerminalRightClick(term, container, { settings: store, refuse, files, read: readBackend });
  const warning = installPasteWarning(term, container, { settings: store, refuse, files, ask, withdraw: () => {} });
  return {
    core,
    term,
    sent,
    calls,
    state,
    backend,
    warning,
    rightClick,
    program: (data) => new Promise((resolve) => core.write(data, resolve)),
    /** A right-click with nothing selected: a paste. */
    rightClickPaste: async () => {
      dispatch(textarea, { type: 'mousedown', button: 2, buttons: 2 });
      await rightClick.pasting;
      await settle();
    },
    /** ⌘V / Ctrl+V: the browser's paste on xterm's textarea. Returns the event, as dispatched. */
    ctrlV: (text, types) => dispatch(textarea, pasteEvent(text, types)),
    landed: async () => {
      await warning.pastingFiles;
      await settle();
    },
    answer: async (choice) => {
      answer(choice);
      await warning.answering;
    },
  };
}

const bracketed = (text) => `${PASTE_START}${text}${PASTE_END}`;

// ---- the pieces, pure -------------------------------------------------------------

describe('Paste copied files: the pieces', () => {
  test('PF-01: the files in an answer, the Files type in either engine\'s form, the notice, and the setting read per paste', () => {
    assert.deepEqual(clipboardFiles(['/a', '', 42, null, '/b c']), ['/a', '/b c']);
    assert.deepEqual(clipboardFiles(undefined), []);
    assert.deepEqual(clipboardFiles('/a'), [], 'one string is not a list');

    assert.equal(holdsFiles({ types: ['text/uri-list', 'Files'] }), true, 'an array (WebKit lists Files first, Chromium last)');
    assert.equal(holdsFiles({ types: Object.freeze(['Files']) }), true);
    assert.equal(holdsFiles({ types: { contains: (t) => t === 'Files', length: 1 } }), true, 'a DOMStringList');
    assert.equal(holdsFiles({ types: ['text/plain'] }), false);
    assert.equal(holdsFiles({ types: ['files'] }), false, 'the name is exact');
    assert.equal(holdsFiles({}), false);
    assert.equal(holdsFiles(null), false);
    assert.equal(holdsFiles({ types: { includes: () => { throw new Error('gone'); } } }), false, 'a throwing list is no');

    assert.equal(skippedFilesNotice(1), '1 copied file was left out of the paste: its path cannot be written for this shell');
    assert.equal(skippedFilesNotice(3), '3 copied files were left out of the paste: their paths cannot be written for this shell');

    assert.equal(filePasteNow(null), null, 'no option: as before');
    assert.equal(filePasteNow({ enabled: () => false, shell: () => ZSH }), null, 'the setting off');
    const notice = () => {};
    assert.deepEqual(filePasteNow({ enabled: () => true, shell: () => ZSH, notice }), { ...ZSH, notice });
    assert.deepEqual(filePasteNow({ enabled: () => true }), { shellPath: null, platform: null, notice: null });
    const warn = console.warn;
    console.warn = () => {};
    try {
      assert.equal(filePasteNow({ enabled: () => { throw new Error('no store'); } }), null, 'unreadable: as before');
      assert.equal(filePasteNow({ enabled: () => true, shell: () => { throw new Error('no tab'); } }), null);
    } finally {
      console.warn = warn;
    }
  });
});

// ---- the right-click (AC-F7-2) -------------------------------------------------------

describe('Paste copied files: a right-click paste', () => {
  test('PF-02: files for a zsh, a pwsh and a cmd tab — exactly what a drop of them writes, bracketed once the program asked, never held', async () => {
    for (const shell of [ZSH, PWSH, CMD]) {
      const files = FILES_FOR[shell.platform];
      const expected = formatDroppedPaths(files, shell).text;
      assert.ok(expected.includes(' ') && expected.length > 0, 'several quoted paths');
      // 'always' asks about every paste of two lines or more; a paste of
      // files is one line and never asked about at all.
      const p = page({ shell, settings: { terminalMultiLinePasteWarning: 'always' }, clipboard: { text: 'a b.txt\nit\'s.md', has_image: false, files } });
      await p.rightClickPaste();
      assert.deepEqual(p.sent, [expected], `${shell.shellPath}: the paths, not the text`);
      await p.program(BRACKETED_ON);
      p.sent.length = 0;
      await p.rightClickPaste();
      assert.deepEqual(p.sent, [bracketed(expected)], `${shell.shellPath}: bracketed`);
      assert.deepEqual(p.calls.questions, [], 'never held');
      assert.deepEqual(p.calls.notices, [], 'nothing left out');
    }
    // What those are, spelled out: per-shell quoting, and Finder's Hangul composed on macOS.
    assert.equal(formatDroppedPaths(FILES_FOR.macos, ZSH).text, "'/Users/me/a b.txt' /Users/me/한글.txt \"/Users/me/it's.md\"");
    assert.equal(
      formatDroppedPaths(FILES_FOR.windows, CMD).text,
      '"C:\\v79\\a b.txt" "C:\\v79\\한글 파일.txt" "C:\\v79\\it\'s.txt" C:\\v79\\plain.txt'
    );
    assert.equal(
      formatDroppedPaths(FILES_FOR.windows, PWSH).text,
      "'C:\\v79\\a b.txt' 'C:\\v79\\한글 파일.txt' \"C:\\v79\\it's.txt\" C:\\v79\\plain.txt"
    );
  });

  test('PF-03: with no files, the text and the image paste exactly as before', async () => {
    const p = page({ clipboard: { text: 'ls -la', has_image: false, files: [] } });
    await p.rightClickPaste();
    assert.deepEqual(p.sent, ['ls -la']);
    p.backend.clipboard = { text: 'one\ntwo', has_image: false, files: [] };
    p.sent.length = 0;
    await p.rightClickPaste();
    assert.deepEqual(p.sent, [], 'two lines into a program that did not ask for bracketed paste: held');
    assert.equal(p.calls.questions.length, 1);
    await p.answer('paste');
    assert.deepEqual(p.sent, ['one\rtwo']);
    await p.program(BRACKETED_ON);
    p.backend.clipboard = { text: '', has_image: true, files: [] };
    p.sent.length = 0;
    await p.rightClickPaste();
    assert.deepEqual(p.sent, [bracketed('')], 'an image alone: the empty bracketed paste');
  });

  test('PF-04: with the setting off, the same clipboard pastes its text, exactly as before', async () => {
    const files = FILES_FOR.macos;
    const p = page({ settings: { terminalPasteFilesAsPaths: false }, clipboard: { text: 'a b.txt', has_image: false, files } });
    await p.rightClickPaste();
    assert.deepEqual(p.sent, ['a b.txt'], 'the text');
    await p.program(BRACKETED_ON);
    p.backend.clipboard = { text: '', has_image: true, files };
    p.sent.length = 0;
    await p.rightClickPaste();
    assert.deepEqual(p.sent, [bracketed('')], 'files and an image, no text: the image paste, as before');
    // Turned back on: the next paste, no restart.
    p.state.terminalPasteFilesAsPaths = true;
    p.sent.length = 0;
    await p.rightClickPaste();
    assert.deepEqual(p.sent, [bracketed(formatDroppedPaths(files, ZSH).text)], 'files win over the image too');
  });

  test('PF-05: a path the shell cannot take is left out and the terminal says so — and with none left, nothing goes in, not the text', async () => {
    const p = page({ shell: CMD, clipboard: { text: 'names', has_image: false, files: ['C:\\ok.txt', 'C:\\say "zq9".txt', 'C:\\new\nline.txt'] } });
    await p.rightClickPaste();
    assert.deepEqual(p.sent, ['C:\\ok.txt'], 'cmd cannot quote a " and no path may carry a line break');
    assert.deepEqual(p.calls.notices, [skippedFilesNotice(2)]);
    assert.ok(!p.calls.notices[0].includes('zq9'), 'the path itself is never echoed');
    p.backend.clipboard = { text: 'names', has_image: false, files: ['C:\\say "zq9".txt'] };
    p.sent.length = 0;
    await p.rightClickPaste();
    assert.deepEqual(p.sent, [], 'nothing writable: nothing pasted, the copied files win');
    assert.deepEqual(p.calls.notices, [skippedFilesNotice(2), skippedFilesNotice(1)]);
  });

  test('PF-06: a read-only terminal reads nothing on a right-click', async () => {
    const p = page({ readOnly: true, clipboard: { text: 'x', has_image: false, files: ['/a.txt'] } });
    await p.rightClickPaste();
    assert.equal(p.calls.reads, 0, 'the clipboard was not read');
    assert.equal(p.calls.refused, 1, 'refused, and said so');
    assert.deepEqual(p.sent, []);
  });

  test('PF-07: pasteFilePaths on its own — what went in, and a notice that throws breaks nothing', () => {
    const pasted = [];
    const term = { paste: (text) => pasted.push(text) };
    assert.equal(pasteFilePaths(term, ['/a b'], ZSH), 'files');
    assert.equal(pasteFilePaths(term, [], ZSH), 'nothing');
    const warn = console.warn;
    console.warn = () => {};
    try {
      assert.equal(pasteFilePaths(term, ['/x\u0007y', '/z'], { ...ZSH, notice: () => { throw new Error('no tab'); } }), 'files');
    } finally {
      console.warn = warn;
    }
    assert.deepEqual(pasted, ["'/a b'", '/z']);
  });
});

// ---- the browser's paste (AC-F7-3) ------------------------------------------------------

describe('Paste copied files: ⌘V, Ctrl+V and the Edit menu', () => {
  test('PF-08: a paste listing Files is cancelled at once, the backend asked, and the paths pasted — bracketed once asked, never held', async () => {
    for (const [shell, types] of [[ZSH, ['Files']], [PWSH, ['Files']], [CMD, ['text/plain', 'Files']]]) {
      const files = FILES_FOR[shell.platform];
      const expected = formatDroppedPaths(files, shell).text;
      const p = page({ shell, settings: { terminalMultiLinePasteWarning: 'always' }, clipboard: { text: 'ignored', has_image: false, files } });
      // WebKit empties the text when the pasteboard holds file names.
      const event = p.ctrlV('', types);
      assert.equal(event.defaultPrevented, true, 'cancelled before the event returned');
      assert.deepEqual(p.sent, [], 'xterm never pasted the event');
      assert.equal(p.calls.reads, 1, 'the backend asked once');
      await p.landed();
      assert.deepEqual(p.sent, [expected], shell.shellPath);
      await p.program(BRACKETED_ON);
      p.sent.length = 0;
      p.ctrlV('a b.txt', types);
      await p.landed();
      assert.deepEqual(p.sent, [bracketed(expected)], `${shell.shellPath}: bracketed; files win over the event's text`);
      assert.deepEqual(p.calls.questions, [], 'never held');
    }
  });

  test('PF-09: Files listed but none on the backend — the event\'s own text goes the way it always went', async () => {
    const p = page({ clipboard: { text: 'something newer', has_image: false, files: [] } });
    p.ctrlV('echo one', ['Files', 'text/plain']);
    await p.landed();
    assert.deepEqual(p.sent, ['echo one'], 'the text captured at the paste, not the clipboard read later');
    p.sent.length = 0;
    p.ctrlV('one\ntwo', ['Files']);
    await p.landed();
    assert.deepEqual(p.sent, [], 'two lines into a program that did not ask: held');
    assert.equal(p.calls.questions.length, 1);
    await p.answer('oneLine');
    assert.deepEqual(p.sent, ['one two']);
    p.sent.length = 0;
    p.ctrlV(`safe${ESC}[201~`, ['Files']);
    await p.landed();
    assert.deepEqual(p.sent, ['safe'], 'cleaned of the end marker');
    p.sent.length = 0;
    p.ctrlV('', ['Files']);
    await p.landed();
    assert.deepEqual(p.sent, [], 'no text, no bracketed paste asked for: nothing');
    await p.program(BRACKETED_ON);
    p.ctrlV('', ['Files']);
    await p.landed();
    assert.deepEqual(p.sent, [bracketed('')], 'no text to a program that asked: the empty paste xterm sends (an image)');
  });

  test('PF-10: a backend that fails is no files — the event\'s text still pastes', async () => {
    const warned = [];
    const warn = console.warn;
    console.warn = (...args) => warned.push(args.join(' '));
    try {
      const p = page({ reject: new Error('clipboard occupied') });
      assert.equal(p.ctrlV('git status', ['Files']).defaultPrevented, true);
      await p.landed();
      assert.deepEqual(p.sent, ['git status']);
      assert.equal(warned.length, 1, 'said in the console, once');
    } finally {
      console.warn = warn;
    }
  });

  test('PF-11: without Files the paste is untouched — no backend call, xterm pastes it, the check holds it as before', async () => {
    const p = page({ clipboard: { text: 'x', has_image: false, files: ['/a.txt'] } });
    for (const types of [['text/plain'], [], undefined]) {
      p.sent.length = 0;
      const event = p.ctrlV('ls', types);
      assert.equal(event.defaultPrevented, false, `left to xterm (${JSON.stringify(types)})`);
      assert.deepEqual(p.sent, ['ls']);
    }
    p.sent.length = 0;
    assert.equal(p.ctrlV('a\nb', ['text/plain']).defaultPrevented, true, 'held, as before');
    assert.equal(p.calls.questions.length, 1);
    assert.equal(p.calls.reads, 0, 'the backend was never asked');
  });

  test('PF-12: with the setting off a Files paste is the text path\'s, and the backend is not asked', async () => {
    const p = page({ settings: { terminalPasteFilesAsPaths: false }, clipboard: { text: 'x', has_image: false, files: ['/a.txt'] } });
    const event = p.ctrlV('a b.txt', ['Files', 'text/plain']);
    assert.equal(event.defaultPrevented, false, 'left to xterm');
    assert.deepEqual(p.sent, ['a b.txt']);
    assert.equal(p.calls.reads, 0);
    // On again: the very next paste.
    p.state.terminalPasteFilesAsPaths = true;
    p.sent.length = 0;
    assert.equal(p.ctrlV('a b.txt', ['Files']).defaultPrevented, true);
    await p.landed();
    assert.deepEqual(p.sent, ['/a.txt']);
  });

  test('PF-13: a read-only terminal refuses a Files paste before the clipboard is read', async () => {
    const p = page({ readOnly: true, clipboard: { text: 'x', has_image: false, files: ['/a.txt'] } });
    const event = p.ctrlV('a b.txt', ['Files']);
    assert.equal(event.defaultPrevented, true, 'kept from xterm');
    await p.landed();
    assert.equal(p.calls.reads, 0, 'clipboard_read never invoked');
    assert.equal(p.calls.refused, 1);
    assert.deepEqual(p.sent, []);
  });

  test('PF-14: a terminal closed while the backend answers pastes nothing', async () => {
    let release;
    const p = page();
    p.backend.clipboard = new Promise((resolve) => {
      release = resolve;
    });
    p.ctrlV('x', ['Files']);
    p.term.dispose();
    release({ text: '', has_image: false, files: ['/a.txt'] });
    await p.landed();
    assert.deepEqual(p.sent, []);
  });
});

// ---- the app's wiring --------------------------------------------------------------------

describe('Paste copied files: the registry and the backend', () => {
  test('PF-15: every terminal hands both bindings one file paste — the setting, the tab\'s own shell, a notice into the tab, the backend read', () => {
    const src = read('../../src/components/terminal/terminalRegistry.js');
    const start = src.indexOf('const pasteFilesAsPaths = {');
    const end = src.indexOf('\n  };', start) + 5;
    assert.ok(start > 0 && end > start, 'built in getOrCreateTerminal');
    const right = src.indexOf('installTerminalRightClick(term, container, {');
    const check = src.indexOf('installPasteWarning(term, container, {');
    assert.ok(start < right && right < check, 'before both bindings');
    assert.match(src.slice(right, src.indexOf('});', right)), /\n    files: pasteFilesAsPaths,\n/);
    assert.match(src.slice(check, src.indexOf('});', check)), /\n    files: pasteFilesAsPaths,\n/);

    const settings = { terminalPasteFilesAsPaths: true, terminalDefaultShell: 'default' };
    const terminal = { tabs: [{ id: 'tab-1', shell: 'C:\\Windows\\System32\\cmd.exe' }, { id: 'tab-2', shell: '/bin/zsh' }] };
    const system = { os: 'windows', defaultShell: 'C:\\Program Files\\PowerShell\\7\\pwsh.exe' };
    const notices = [];
    const readClipboardStub = () => 'read';
    const build = new Function(
      'useSettingsStore', 'useTerminalStore', 'useSystemStore', 'shellPathOf', 'writeNotice', 'readClipboard', 'tabId',
      `${src.slice(start, end)}\nreturn pasteFilesAsPaths;`
    );
    const files = build(
      { getState: () => settings },
      { getState: () => terminal },
      { getState: () => system },
      shellPathOf,
      (...args) => notices.push(args),
      readClipboardStub,
      'tab-1'
    );
    assert.equal(files.enabled(), true);
    settings.terminalPasteFilesAsPaths = false;
    assert.equal(files.enabled(), false, 'read at every paste');
    settings.terminalPasteFilesAsPaths = true;
    assert.deepEqual(files.shell(), { shellPath: 'C:\\Windows\\System32\\cmd.exe', platform: 'windows' }, "the tab's own shell");
    terminal.tabs[0] = { id: 'tab-1' };
    assert.deepEqual(files.shell(), { shellPath: system.defaultShell, platform: 'windows' }, 'no shell reported yet: the default, as a drop');
    files.notice('left out');
    assert.deepEqual(notices, [['tab-1', 'left out']]);
    assert.equal(files.read, readClipboardStub);
  });

  test('PF-16: the backend answers files — in clipboard.rs and in the browser mock — and readClipboard passes on only strings', async () => {
    const command = read('../../src-tauri/src/commands/clipboard.rs');
    assert.match(command, /pub files: Vec<String>,/);
    assert.match(command, /files: files\(&mut clipboard\),/, 'clipboard_read fills it');
    const saved = mockBridge.clipboard;
    try {
      mockBridge.clipboard = { text: 'a b.txt', has_image: true, files: ['/a b.txt', 7, '/c'] };
      assert.deepEqual(await mockBridge.invoke('clipboard_read'), { text: 'a b.txt', has_image: true, files: ['/a b.txt', '/c'] });
      assert.deepEqual(await readClipboard(), { text: 'a b.txt', image: true, files: ['/a b.txt', '/c'] });
      mockBridge.clipboard = { text: 'x', has_image: false, files: 'not a list' };
      assert.deepEqual(await readClipboard(), { text: 'x', image: false, files: [] });
    } finally {
      mockBridge.clipboard = saved;
    }
    assert.deepEqual(await readClipboard({ invoke: async () => ({ text: '', has_image: false, files: ['', '/x', null] }) }), {
      text: '',
      image: false,
      files: ['/x'],
    });
  });
});

// ---- teardown ---------------------------------------------------------------------

describe('Paste copied files: teardown', () => {
  test('PF-99: teardown — every headless terminal page() made is disposed, its bindings first', () => {
    assert.ok(made.length > 0, 'no terminal was made');
    for (const { core, term } of made.splice(0)) {
      if (!term.disposed) term.dispose();
      core.dispose();
    }
    assert.equal(made.length, 0);
  });
});
