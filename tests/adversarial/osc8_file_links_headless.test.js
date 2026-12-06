/**
 * A program's OSC 8 `file:` hyperlink opens in NexTerm's own editor (bundle
 * 7, F2; decision Q2, 2026-12-06): `ls --hyperlink` and the rest draw a name
 * over `file://<host>/<path>`, and until now xterm offered only http(s)
 * hyperlinks, so those names were plain text.
 *
 * Two halves, each covering AC-F2-2 and AC-F2-4:
 *
 *   - OX-* run in Node, everywhere: the hyperlink is written to a real
 *     @xterm/headless 6 terminal, the URI xterm stored for its cells is read
 *     back, and the registry's own `openWebLink`, `openPathLink` and
 *     `hyperlinkHandler` — cut from terminalRegistry.js as hyperlinks.test.js
 *     cuts them — are run on it with the real `openExternal`, `isOpenable`,
 *     `hyperlinkTitle`, `fileLinkTarget` and `fileLinkTitle`, and stand-ins for the editor
 *     store, the system store and `writeNotice`.
 *   - OL-* run tests/adversarial/fixtures/osc8_file_links_harness.html in
 *     headless Chromium: a terminal from the app's `getOrCreateTerminal`,
 *     clicked with raw CDP mouse events, so xterm's own OSC 8 link provider
 *     offers the link and calls the handler. Needs agent-browser and a Node
 *     with a global WebSocket; skipped without either, saying which, like
 *     the other *_headless suites. OL-99 tears down.
 *
 * In both: a local file link reaches `openFileAt(path, line, column)` and
 * neither openExternal nor `plugin:opener|open_url`; an http(s) link still
 * reaches openExternal and nothing else; `javascript:`, `mailto:`,
 * `vscode:`, `file://otherhost/` and `file:////host/share` reach nothing; a
 * file that will not open writes `could not open <path>` to the tab and
 * nothing throws.
 */
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { describe, test, assert, skip } from '../e2e/harness/testFramework.js';
import * as external from '../../src/lib/openExternal.js';
import * as terminalLinks from '../../src/lib/terminalLinks.js';
import { mockBridge } from '../../src/lib/ipc.js';
import { useSystemStore } from '../../src/stores/systemStore.js';
import { HEADLESS_AVAILABLE, BrowserUnavailable, openHarness } from './headless_browser.js';

const require = createRequire(import.meta.url);

// As written, whatever line endings the checkout gave it.
const registry = readFileSync(new URL('../../src/components/terminal/terminalRegistry.js', import.meta.url), 'utf8').replace(
  /\r\n/g,
  '\n'
);

/** One top-level function of the registry, by name, as written there. */
function cut(name) {
  const start = registry.indexOf(`function ${name}(`);
  assert.ok(start > 0, `the registry has no ${name}`);
  const end = registry.indexOf('\n}\n', start) + 3;
  return registry.slice(start, end);
}

const OSC8 = (uri, text) => `\x1b]8;;${uri}\x1b\\${text}\x1b]8;;\x1b\\`;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * The URI xterm stored for the cells of `text` once `OSC8(uri, text)` was
 * written: what its link provider would hand the handler. Read through the
 * OSC link service of @xterm/headless 6.0.0 (`_oscLinkService`, internal).
 */
async function storedUri(uri) {
  const { Terminal } = require('@xterm/headless');
  const term = new Terminal({ cols: 120, rows: 3, allowProposedApi: true });
  try {
    await new Promise((resolve) => term.write(OSC8(uri, 'name'), resolve));
    const cell = term.buffer.active.getLine(0).getCell(0);
    const id = cell.extended?.urlId;
    assert.ok(id, `xterm kept no hyperlink for ${uri}`);
    return term._core._oscLinkService.getLinkData(id)?.uri;
  } finally {
    term.dispose();
  }
}

/**
 * The registry's handler for tab `tab-ox`, with the real link code and
 * recording stand-ins. `openFileAt` is what the editor store's would do
 * (default: resolve). Every record is in `seen`.
 */
function realHandler({ hostname = 'Build-Mac.local', openFileAt } = {}) {
  const seen = { openFileAt: [], external: [], notices: [], windowOpen: [], opener: [] };
  const container = {
    title: '',
    removeAttribute(name) {
      if (name === 'title') this.title = '';
    },
  };
  const editor = {
    openFileAt: (...args) => {
      seen.openFileAt.push(args);
      return openFileAt ? openFileAt(...args) : Promise.resolve({ filePath: args[0] });
    },
  };
  const system = { hostname };
  const make = new Function(
    'openExternal',
    'isOpenable',
    'hyperlinkTitle',
    'fileLinkTarget',
    'fileLinkTitle',
    'useSystemStore',
    'useEditorStore',
    'writeNotice',
    `${cut('openWebLink')}\n${cut('openPathLink')}\n${cut('hyperlinkHandler')}\nreturn hyperlinkHandler;`
  )(
    (href) => {
      seen.external.push(href);
      return external.openExternal(href);
    },
    external.isOpenable,
    external.hyperlinkTitle,
    terminalLinks.fileLinkTarget,
    terminalLinks.fileLinkTitle,
    { getState: () => system },
    { getState: () => editor },
    (tabId, message) => seen.notices.push([tabId, message])
  );
  return { handler: make(container, 'tab-ox'), container, seen, system };
}

/** Run `fn` as the browser build does: `window.open` and the opener command watched, no Tauri. */
async function inBrowser(seen, fn) {
  const held = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const { warn } = console;
  const invoke = mockBridge.invoke;
  globalThis.window = { open: (...args) => seen.windowOpen.push(args) };
  mockBridge.invoke = async function watched(command, args) {
    if (command === 'plugin:opener|open_url') seen.opener.push(args);
    return invoke.call(this, command, args);
  };
  console.warn = () => {};
  try {
    await fn();
  } finally {
    console.warn = warn;
    mockBridge.invoke = invoke;
    if (held) Object.defineProperty(globalThis, 'window', held);
    else delete globalThis.window;
  }
}

/** A press on a link, as xterm hands it over. */
const clickEvent = () => ({
  defaultPrevented: false,
  preventDefault() {
    this.defaultPrevented = true;
  },
});

/** Activate `uri` as xterm would after storing it, and let the promises settle. */
async function activate(handler, uri) {
  const stored = await storedUri(uri);
  const click = clickEvent();
  handler.activate(click, stored);
  for (let i = 0; i < 5; i += 1) await Promise.resolve();
  return click;
}

describe('OSC 8 file links: the handler on what xterm stored (Node, @xterm/headless)', () => {
  test('OX-01: a local file link reaches openFileAt(path, line, column) — never openExternal or the opener', async () => {
    const { handler, seen } = realHandler();
    await inBrowser(seen, async () => {
      const click = await activate(handler, 'file:///Users/a/src/app.js#L12C3');
      assert.ok(click.defaultPrevented, 'the click is the link\'s');
      await activate(handler, 'file://localhost/Users/a/%ED%95%9C%EA%B8%80%20notes.md#L4');
      await activate(handler, 'file://build-mac.LOCAL/Users/a/own.txt');
      await activate(handler, 'file:///C:/proj/src/main.rs#L7-9');
    });
    assert.deepEqual(seen.openFileAt, [
      ['/Users/a/src/app.js', 12, 3],
      ['/Users/a/한글 notes.md', 4, null],
      ['/Users/a/own.txt', null, null],
      ['C:/proj/src/main.rs', 7, null],
    ]);
    assert.deepEqual(seen.external, [], 'openExternal was called');
    assert.deepEqual(seen.windowOpen, [], 'the browser was handed something');
    assert.deepEqual(seen.opener, [], 'plugin:opener|open_url was invoked');
    assert.deepEqual(seen.notices, []);
  });

  test('OX-02: an http(s) link still goes to openExternal, and only there', async () => {
    const { handler, seen } = realHandler();
    await inBrowser(seen, async () => {
      const click = await activate(handler, 'https://example.com/docs?q=1');
      assert.ok(click.defaultPrevented);
      await activate(handler, 'http://localhost:1425/');
    });
    assert.deepEqual(seen.external, ['https://example.com/docs?q=1', 'http://localhost:1425/']);
    assert.deepEqual(
      seen.windowOpen.map(([url]) => url),
      ['https://example.com/docs?q=1', 'http://localhost:1425/']
    );
    assert.deepEqual(seen.openFileAt, []);
  });

  test('OX-03: javascript:, mailto:, vscode:, another host and a share reach nothing at all', async () => {
    const { handler, seen } = realHandler();
    await inBrowser(seen, async () => {
      for (const uri of [
        'javascript:alert(1)',
        'mailto:a@b.c',
        'vscode://file/Users/a/x.txt',
        'file://otherhost/Users/a/x.txt',
        'file:////fileserver/share/x.txt',
        'file:///%5C%5Cfileserver%5Cshare%5Cx.txt',
        'file:///tmp/a%0Ab.txt',
        'ftp://host/x',
        'data:text/html,x',
      ]) {
        const click = await activate(handler, uri);
        assert.equal(click.defaultPrevented, false, `${uri} took the click`);
      }
    });
    assert.deepEqual(seen.openFileAt, [], 'reached the editor');
    assert.deepEqual(seen.external, [], 'reached openExternal');
    assert.deepEqual(seen.windowOpen, []);
    assert.deepEqual(seen.opener, []);
    assert.deepEqual(seen.notices, []);
  });

  test('OX-04: the machine\'s own name counts only once the backend has said it', async () => {
    const { handler, seen, system } = realHandler({ hostname: null });
    await inBrowser(seen, async () => {
      await activate(handler, 'file://Build-Mac.local/Users/a/own.txt');
      assert.deepEqual(seen.openFileAt, [], 'not known yet: refused');
      await activate(handler, 'file://localhost/Users/a/b.txt');
      system.hostname = 'Build-Mac.local';
      await activate(handler, 'file://Build-Mac.local/Users/a/own.txt');
    });
    assert.deepEqual(seen.openFileAt, [
      ['/Users/a/b.txt', null, null],
      ['/Users/a/own.txt', null, null],
    ]);
  });

  test('OX-05: a file that will not open says so in its tab, and nothing throws (AC-F2-4)', async () => {
    const rejecting = realHandler({ openFileAt: () => Promise.reject(new Error('File not found: /Users/a/missing.txt')) });
    await activate(rejecting.handler, 'file:///Users/a/missing.txt#L3');
    assert.deepEqual(rejecting.seen.openFileAt, [['/Users/a/missing.txt', 3, null]]);
    assert.deepEqual(rejecting.seen.notices, [['tab-ox', 'could not open /Users/a/missing.txt']]);

    // A folder: the backend's read refuses what is not a file, and so the store's openFileAt rejects.
    const folder = realHandler({ openFileAt: () => Promise.reject(new Error("Failed to read file '/Users/a': it is not a file")) });
    await activate(folder.handler, 'file:///Users/a');
    assert.deepEqual(folder.seen.notices, [['tab-ox', 'could not open /Users/a']]);

    // One that throws before it has a promise to reject: still a notice, not an exception.
    const throwing = realHandler({
      openFileAt: () => {
        throw new Error('thrown');
      },
    });
    await activate(throwing.handler, 'file:///Users/a/x.txt');
    assert.deepEqual(throwing.seen.notices, [['tab-ox', 'could not open /Users/a/x.txt']]);

    // And one that opens says nothing.
    const fine = realHandler();
    await activate(fine.handler, 'file:///Users/a/x.txt');
    assert.deepEqual(fine.seen.notices, []);
  });

  test('OX-06: the pointer on a file link shows the local path it opens, a long one cut to its end; on a link that does nothing, nothing', () => {
    const { handler, container } = realHandler();
    handler.hover({}, 'file://localhost/Users/a/%ED%95%9C%EA%B8%80%20notes.md#L4');
    assert.equal(container.title, '/Users/a/한글 notes.md');
    handler.leave({}, 'file://localhost/Users/a/x');
    assert.equal(container.title, '');
    handler.hover({}, 'https://example.com@evil.example/x');
    assert.equal(container.title, 'https://evil.example/x', 'a web address as before');
    handler.leave({}, '');
    for (const uri of ['javascript:alert(1)', 'mailto:a@b.c', 'file://otherhost/Users/a/x', 'file:////h/s/x', 'file:///a%E2%80%AEtxt.exe']) {
      handler.hover({}, uri);
      assert.equal(container.title, '', `${uri} got a tooltip`);
    }
    // Invisible characters (review R1): an Arabic letter mark, a zero-width
    // space, a line separator, a byte order mark — no tooltip either.
    for (const code of ['%D8%9C', '%E2%80%8B', '%E2%80%A8', '%EF%BB%BF']) {
      handler.hover({}, `file:///a${code}b.txt`);
      assert.equal(container.title, '', `${code} got a tooltip`);
    }
    // A long path (review R2): cut as a web link's tooltip is, its end kept.
    const deep = `/Users/a/${'d/'.repeat(400)}the-file.txt`;
    handler.hover({}, `file://${deep}`);
    assert.equal(container.title.length, external.HYPERLINK_TITLE_LIMIT, 'cut at the web tooltip\'s length');
    assert.ok(container.title.startsWith('\u2026') && container.title.endsWith('/d/the-file.txt'), container.title.slice(0, 40));
    assert.equal(container.title, `\u2026${deep.slice(-(external.HYPERLINK_TITLE_LIMIT - 1))}`);
    handler.leave({}, '');
  });
});

describe('OSC 8 file links: where the machine\'s own name comes from', () => {
  test('OX-07: system_get_info\'s hostname is kept in the system store, and a backend without one leaves it null', async () => {
    const heldState = useSystemStore.getState();
    const heldInfo = mockBridge.systemInfo;
    const { warn } = console;
    console.warn = () => {};
    try {
      mockBridge.systemInfo = { ...heldInfo, hostname: 'Build-Mac.local' };
      useSystemStore.setState({ isLoaded: false, hostname: null });
      await useSystemStore.getState().init();
      assert.equal(useSystemStore.getState().hostname, 'Build-Mac.local');

      for (const hostname of [undefined, null, '', 42]) {
        mockBridge.systemInfo = { ...heldInfo, hostname };
        useSystemStore.setState({ isLoaded: false, hostname: 'stale' });
        await useSystemStore.getState().init();
        assert.equal(useSystemStore.getState().hostname, null, `hostname ${JSON.stringify(hostname)}`);
      }
      // The registry reads it from the store on every hover and click: no IPC on the way.
      assert.match(cut('hyperlinkHandler'), /fileLinkTarget\(uri, \{ hostname: useSystemStore\.getState\(\)\.hostname \}\)/);
    } finally {
      console.warn = warn;
      mockBridge.systemInfo = heldInfo;
      useSystemStore.setState(heldState, true);
    }
  });
});

// ---- The same, through xterm's own link provider in headless Chromium -------

const NOT_INSTALLED = 'agent-browser is not installed — the real-browser OSC 8 file-link check runs locally only';
const NO_WEBSOCKET = 'this Node has no global WebSocket (Node 22 and later have one), which the CDP session needs';
const NO_HARNESS = 'the harness did not start: see OL-01';

let harness = null;

function needHarness() {
  if (!HEADLESS_AVAILABLE) skip(NOT_INSTALLED);
  if (typeof WebSocket !== 'function') skip(NO_WEBSOCKET);
  if (!harness) skip(NO_HARNESS);
}

const call = (fn, ...args) => harness.evalJs(`window.__o.${fn}(${args.map((a) => JSON.stringify(a)).join(', ')})`);

// The fixture's rows, by what each holds.
const ROW = {
  app: 0,
  localhost: 1,
  ownHost: 2,
  web: 3,
  javascript: 4,
  mailto: 5,
  otherHost: 6,
  unc: 7,
  missing: 8,
  folder: 9,
  vscode: 10,
};

async function hover(row, col = 2) {
  const { x, y } = await call('cellPoint', col, row);
  await harness.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
  await sleep(150);
}

async function click(row, col = 2) {
  const { x, y } = await call('cellPoint', col, row);
  await harness.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
  await sleep(150);
  await harness.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1 });
  await harness.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', buttons: 0, clickCount: 1 });
  await sleep(150);
  // Off every link, so the next case starts from no hover.
  await harness.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 740, y: 450 });
  await sleep(50);
}

describe('OSC 8 file links: real xterm 6 under headless Chromium', () => {
  test('OL-01: setup — the scratch vite server, the harness page, a raw CDP session onto it', async () => {
    if (!HEADLESS_AVAILABLE) skip(NOT_INSTALLED);
    if (typeof WebSocket !== 'function') skip(NO_WEBSOCKET);
    try {
      harness = await openHarness('tests/adversarial/fixtures/osc8_file_links_harness.html', {
        prefix: 'osc8-file-links',
        readyExpression: 'window.__o ? window.__o.ready === true : false',
      });
    } catch (err) {
      if (err instanceof BrowserUnavailable) skip(`${NOT_INSTALLED} (${err.message})`);
      throw err;
    }
    assert.deepEqual(harness.pageErrors(), [], 'the page threw');
  });

  test('OL-02: a click on a local file link opens it in the editor at its line and column — nothing else', async () => {
    needHarness();
    await call('clear');
    await click(ROW.app);
    await click(ROW.localhost);
    await click(ROW.ownHost);
    const seen = await call('calls');
    assert.deepEqual(seen.openFileAt, [
      ['/workspace/src/app.js', 12, 3],
      ['/workspace/notes 한.md', 4, null],
      ['/workspace/own.txt', null, null],
    ]);
    assert.deepEqual(seen.windowOpen, [], 'handed to the browser');
    assert.deepEqual(seen.openerInvokes, [], 'plugin:opener|open_url invoked');
    assert.deepEqual(seen.externalWarns, [], 'reached openExternal');
  });

  test('OL-03: a click on an https link still opens it through openExternal, and only there', async () => {
    needHarness();
    await call('clear');
    await click(ROW.web);
    const seen = await call('calls');
    assert.deepEqual(seen.windowOpen, [['https://example.com/docs', '_blank', 'noopener,noreferrer']]);
    assert.deepEqual(seen.openFileAt, []);
  });

  test('OL-04: javascript:, mailto:, vscode:, another host and a share do nothing at all', async () => {
    needHarness();
    await call('clear');
    for (const row of [ROW.javascript, ROW.mailto, ROW.otherHost, ROW.unc, ROW.vscode]) await click(row);
    const seen = await call('calls');
    assert.deepEqual(seen, { openFileAt: [], windowOpen: [], openerInvokes: [], externalWarns: [] });
  });

  test('OL-05: the pointer on a file link shows its local path; on one that does nothing, no tooltip', async () => {
    needHarness();
    await hover(ROW.localhost);
    assert.equal(await call('title'), '/workspace/notes 한.md');
    await hover(ROW.javascript);
    assert.equal(await call('title'), '', 'javascript: got a tooltip');
    await hover(ROW.otherHost);
    assert.equal(await call('title'), '', 'another host got a tooltip');
    await hover(ROW.web);
    assert.equal(await call('title'), 'https://example.com/docs');
  });

  test('OL-06: a file that will not open writes "could not open <path>" to the tab, and the page throws nothing', async () => {
    needHarness();
    const notices = async () => (await call('text')).split('\n').filter((l) => l.includes('[NexTerm]')).map((l) => l.trim());

    await call('reset');
    await call('setMode', 'reject');
    await click(ROW.app);
    assert.deepEqual(await notices(), ['[NexTerm] could not open /workspace/src/app.js']);

    await call('reset');
    await call('setMode', 'throw');
    await click(ROW.ownHost);
    assert.deepEqual(await notices(), ['[NexTerm] could not open /workspace/own.txt']);

    // The store's own openFileAt, through the browser mock: a file that is not there, and a folder.
    await call('reset');
    await call('setMode', 'real');
    await click(ROW.missing);
    assert.deepEqual(await notices(), ['[NexTerm] could not open /workspace/missing.txt']);
    await call('reset');
    await click(ROW.folder);
    assert.deepEqual(await notices(), ['[NexTerm] could not open /workspace/src']);

    await call('setMode', 'record');
    assert.deepEqual(harness.pageErrors(), [], 'the page threw');
  });

  test('OL-99: teardown — the browser session, the vite server and its scratch folder', () => {
    if (!harness) skip(NO_HARNESS);
    harness.teardown();
    harness = null;
  });
});
