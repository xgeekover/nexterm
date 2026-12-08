/**
 * The app's top-level error boundary, mounted (src/components/common/
 * ErrorBoundary.jsx; T-20261207-212239-a374, F12, AC12; the human chose it,
 * Q3 = a).
 *
 * An error thrown while React draws, with nothing to catch it, empties the
 * window and takes the palette's Copy Diagnostics with it. The boundary
 * keeps the error in the page ring (with the component stack) and draws its
 * own small page: the masked error summary and a Copy Diagnostics button.
 * What a render error, a commit and a click do is out of reach of
 * `renderToString`, so the boundary is rendered with real React on the
 * hand-written page of react_page.js, bundled with esbuild as
 * prompt_wait_strip_mounted.test.js does: React, react-dom and zustand real;
 * the page ring, the report, the stores and the browser mock bundled with it
 * (their own instances, exported from the bundle so the cases read the very
 * ones the boundary writes). Invented canaries only; the real clipboard is
 * never touched (the mock's `clipboard_write_text`).
 *
 * Retry 1 (failure-1 section 6, B3): EB-01 runs with the page ring's capture
 * installed on the console React writes to and on the page's window, and
 * asserts the real set of entries — one, the boundary's: React's own console
 * line for the error it handed the boundary (the error itself in a release
 * build, 'The above error occurred in …' in development) is not recorded
 * while the boundary takes it. React's development build may also replay
 * the error as a window 'error' event in a real browser (not on this page,
 * which has no document.createEvent); a release build does not.
 * EB-04 (Queen, retry 1): the ring keeps the error's name and its message
 * scrubbed and cut to 160 characters — a canary after them and one in
 * quotes are in neither the ring nor the report.
 * Retry 2, run 10 (failure-2 section 3): the ring keeps the error's name,
 * code and where it was thrown, never its message; EB-01, EB-02 and EB-04
 * were retargeted to that, still exact, the message's words checked absent
 * from the ring and the report while the on-screen summary still shows the
 * masked message to the user (it is not in the report).
 */
import { build } from 'esbuild';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { describe, test, beforeEach, assert } from '../e2e/harness/testFramework.js';
import { onPage, letItRun } from './react_page.js';

const h = React.createElement;
const COMMON_DIR = fileURLToPath(new URL('../../src/components/common/', import.meta.url));
/** Kept real: the React the page renders with must be the one the component calls. */
const REAL = new Set(['react', 'react/jsx-runtime', 'react-dom', 'zustand']);

/** The names `file` imports from lucide-react, each stood in for by an icon that draws nothing. */
function lucideStandIn(file) {
  const names = new Set();
  for (const m of readFileSync(file, 'utf8').matchAll(/import\s*\{([^}]*)\}\s*from\s*['"]lucide-react['"]/g)) {
    for (const part of m[1].split(',')) {
      const name = part.trim().split(/\s+as\s+/)[0];
      if (name) names.add(name);
    }
  }
  return `const Icon = () => null; ${[...names].map((n) => `export const ${n} = Icon;`).join(' ')}`;
}

let loading = null;
function loadBoundary() {
  loading ??= build({
    stdin: {
      contents: [
        "export * from './ErrorBoundary.jsx';",
        "export { installDiagnosticsCapture, pageDiagnostics, resetPageDiagnostics } from '../../lib/diagnostics.js';",
        "export { DIAGNOSTICS_REPORT_HEADER } from '../../lib/diagnosticsReport.js';",
        "export { mockBridge } from '../../lib/ipc.js';",
        "export { useToastStore, resetToasts, setToastTimers } from '../../stores/toastStore.js';",
      ].join('\n'),
      resolveDir: COMMON_DIR,
      sourcefile: 'error-boundary-under-test.js',
      loader: 'js',
    },
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'neutral',
    mainFields: ['module', 'main'],
    jsx: 'automatic',
    // xterm's style sheet, which the terminal registry imports: nothing is drawn here.
    loader: { '.css': 'empty' },
    logLevel: 'silent',
    plugins: [
      {
        name: 'boundary-stand-ins',
        setup(b) {
          b.onResolve({ filter: /.*/ }, (args) => {
            if (REAL.has(args.path)) return { path: import.meta.resolve(args.path), external: true };
            return args.path === 'lucide-react' ? { path: args.importer, namespace: 'lucide' } : undefined;
          });
          b.onLoad({ filter: /.*/, namespace: 'lucide' }, (args) => ({ contents: lucideStandIn(args.path), loader: 'js' }));
        },
      },
    ],
  }).then(({ outputFiles }) => import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].text).toString('base64')}`));
  return loading;
}

const TOKEN = `ghp_${'Q'.repeat(36)}`;
const CANARY = /zqcanaryeb|Q{36}/;
const THROWN = `could not draw /Users/zqcanaryeb/notes.md with ${TOKEN}`;

/** A component that throws while it draws. */
function Thrower() {
  throw new Error(THROWN);
}

let ui = null;

async function fresh() {
  ui = await loadBoundary();
  ui.resetPageDiagnostics();
  ui.resetToasts();
  ui.setToastTimers({ setTimeout: () => 0, clearTimeout: () => {} });
  ui.mockBridge.lastClipboardWrite = null;
}

/**
 * Render `element` under the boundary while console.error is collected:
 * React says, through it, that it caught the error. Anything else it says
 * fails the case (onPage's own check is left with nothing to see).
 */
function renderCatching(p, element, { capture = false, expected = /The above error occurred in the <Thrower> component|could not draw/ } = {}) {
  const said = [];
  const outer = console.error;
  console.error = (...args) => said.push(args.map(String).join(' '));
  // With `capture`, the page ring's capture is installed on that console (React writes to it) and on the page's window.
  const uninstall = capture ? ui.installDiagnosticsCapture({ win: p.window, console, toastStore: null, systemStore: null }) : null;
  try {
    p.render(h(ui.ErrorBoundary, null, element));
  } finally {
    uninstall?.();
    console.error = outer;
  }
  for (const line of said) {
    assert.ok(expected.test(line), `React said something else: ${line}`);
  }
  return said;
}

const boundaryPage = (p) => p.document.querySelector('[data-error-boundary]');
const copyButton = (p) => p.document.querySelector('button[data-copy-diagnostics]');

describe('Error boundary, mounted (AC12)', () => {
  beforeEach(fresh);

  test('EB-01: a component that throws while drawing leaves the fallback — the masked summary and a Copy Diagnostics button — and the error is in the page ring with its component stack', async () => {
    await onPage(async (p) => {
      const said = renderCatching(p, h('div', { 'data-app': '' }, h('span', null, 'before'), h(Thrower)), { capture: true });
      assert.ok(said.some((line) => /The above error occurred in the <Thrower> component/.test(line)), `React did log the error it caught: ${said.join(' | ')}`);
      const page = boundaryPage(p);
      assert.ok(page, 'the fallback is drawn');
      assert.equal(p.document.querySelector('[data-app]'), null, 'in place of what threw');
      assert.ok(page.textContent.includes(ui.ERROR_BOUNDARY_TITLE), 'with its title');
      const summary = p.document.querySelector('[data-error-summary]').textContent;
      assert.equal(summary, `Error: could not draw /Users/<user>/notes.md with ghp_[hidden]`, 'the summary: name and message, masked');
      assert.equal(CANARY.exec(page.textContent), null, 'no canary on the page');
      assert.ok(!/\n\s+at |diagnostics_error_boundary/.test(page.textContent), 'no stack on the page');
      const button = copyButton(p);
      assert.ok(button, 'a Copy Diagnostics button');
      assert.equal(button.textContent, 'Copy Diagnostics');
      assert.equal(button.getAttribute('type'), 'button');

      // With the capture installed (B3): React's console line for the caught error is not recorded; the boundary's entry is the only one.
      const { entries } = ui.pageDiagnostics();
      assert.equal(entries.length, 1, `one entry: ${JSON.stringify(entries)}`);
      const [entry] = entries;
      assert.equal(entry.level, 'error');
      assert.equal(entry.area, 'react');
      // Run 7 (failure-1 section 2): every message the ring keeps is scrubbed first, so the path is `<path>`
      // whole (the on-screen summary above is masked only, as before). Still exact.
      // Run 10 (failure-2 section 3): the ring keeps the name and where it was thrown (Thrower, in this
      // file), never the message; the summary on screen still shows it, masked. Exact up to the numbers.
      assert.match(entry.message, /^The window stopped drawing: Error at diagnostics_error_boundary\.test\.js:\d+:\d+$/);
      assert.ok(!/could not draw|notes\.md|ghp_/.test(JSON.stringify(entries)), 'no word of the message in the ring');
      assert.ok(typeof entry.stack === 'string' && /^\s*at Thrower\b/.test(entry.stack), `the component stack, where it threw first: ${entry.stack}`);
      assert.ok(/at div\b/.test(entry.stack) && /at ErrorBoundary\b/.test(entry.stack), 'and the components above it');
      // Run 10: the ring keeps every stack as frames — a script's URL or path as its basename:line:col.
      assert.match(entry.stack, /^\s*at Thrower \(diagnostics_error_boundary\.test\.js:\d+:\d+\)/, 'the script as its basename');
      assert.ok(!/file:|\/Volumes\/|\/Users\/|\/home\//.test(entry.stack), `no script path or URL: ${entry.stack}`);
      assert.equal(CANARY.exec(JSON.stringify(entries)), null, 'no canary in the ring');
    });
  });

  test('EB-02: its button copies the report through clipboard_write_text and says so beside it; a refusal is said there as an alert that quotes nothing', async () => {
    await onPage(async (p) => {
      renderCatching(p, h(Thrower));
      const writes = ui.mockBridge.clipboardWrites;
      p.click(copyButton(p));
      await letItRun(20);
      assert.equal(ui.mockBridge.clipboardWrites, writes + 1, 'one clipboard write');
      const text = ui.mockBridge.lastClipboardWrite;
      assert.ok(text.startsWith(ui.DIAGNOSTICS_REPORT_HEADER), 'the report');
      // Run 7: the ring's entry is scrubbed (EB-01), so the report holds `<path>` whole.
      // Run 10 (failure-2 section 3): the entry is the error's name and place (EB-01); no word of its message.
      assert.match(text, /\berror \[react\] The window stopped drawing: Error at diagnostics_error_boundary\.test\.js:\d+:\d+\n/, 'holding the error');
      assert.ok(!/could not draw|notes\.md|ghp_/.test(text), 'no word of the message in the report');
      assert.ok(text.includes('| at Thrower'), 'and where it threw');
      assert.equal(CANARY.exec(text), null, 'no canary in the report');
      const status = p.document.querySelector('[data-copy-status]');
      assert.equal(status.getAttribute('role'), 'status');
      assert.equal(status.textContent, 'Diagnostics copied (1 problem, masked) — paste it into your report', 'said beside the button');
      assert.equal(p.document.querySelector('[data-copy-error]'), null);
      assert.equal(copyButton(p).hasAttribute('disabled'), false, 'ready again');

      const real = ui.mockBridge.invoke;
      ui.mockBridge.invoke = (command, args) =>
        command === 'clipboard_write_text' ? Promise.reject(new Error(`could not write the clipboard: ${args.text}`)) : real.call(ui.mockBridge, command, args);
      try {
        p.click(copyButton(p));
        await letItRun(20);
      } finally {
        ui.mockBridge.invoke = real;
      }
      const alert = p.document.querySelector('[data-copy-error]');
      assert.ok(alert, 'the refusal is said');
      assert.equal(alert.getAttribute('role'), 'alert');
      assert.equal(alert.textContent, 'Not copied: could not write the clipboard');
      assert.equal(p.document.querySelector('[data-copy-status]').textContent, '', 'no confirmation left up');
    });
  });

  // Retargeted in run 10 (failure-2 section 3; was: name plus the first 160 characters of the scrubbed
  // message): the ring and the report keep the name, the code and where it was thrown, never a word of the
  // message — an unquoted canary in its first words (reviewer A's cycle-2 probe), one in quotes and one
  // after 200 characters alike. Exact on the entry and on the report's line, up to the line numbers.
  test("EB-04: the ring keeps the error's name, code and place, never its message — an unquoted canary in its first words, one in quotes and one at its end are in neither the ring nor the report", async () => {
    const lead = `pty_spawn failed: psql -h prod-db zqcanaryeb-first title "zqcanaryeb-quoted" refused; ${'w'.repeat(200)}`;
    function LongThrower() {
      throw Object.assign(new TypeError(`${lead} zqcanaryeb-tail`), { code: 'ERR_SPAWN' });
    }
    await onPage(async (p) => {
      const said = renderCatching(p, h(LongThrower), { capture: true, expected: /The above error occurred in the <LongThrower> component|zqcanaryeb-tail/ });
      assert.ok(said.length > 0, 'React did log it');
      const { entries } = ui.pageDiagnostics();
      assert.equal(entries.length, 1, JSON.stringify(entries));
      const kept = /^The window stopped drawing: TypeError ERR_SPAWN at diagnostics_error_boundary\.test\.js:\d+:\d+$/;
      assert.match(entries[0].message, kept, 'the name, the code and the place, no message');
      assert.ok(p.document.querySelector('[data-error-summary]').textContent.includes('pty_spawn failed'), 'the screen still shows the masked message to the user');
      p.click(copyButton(p));
      await letItRun(20);
      const text = ui.mockBridge.lastClipboardWrite;
      const line = text.split('\n').find((l) => l.includes('[react]'));
      assert.match(line.replace(/^\S+ error \[react\] /, ''), kept, 'the report holds the same entry');
      assert.equal(/zqcanaryeb|pty_spawn|psql|prod-db|refused|www/.exec(`${JSON.stringify(entries)}\n${text}`), null, 'no word of the message in the ring or the report');
    });
  });

  test('EB-03: with nothing thrown it draws its children as they are; main.jsx wraps <App /> in it, inside StrictMode, after the capture is installed', async () => {
    await onPage(async (p) => {
      p.render(h(ui.ErrorBoundary, null, h('div', { 'data-app': '' }, 'the app')));
      assert.equal(boundaryPage(p), null);
      assert.equal(p.document.querySelector('[data-app]').textContent, 'the app');
      assert.deepEqual(ui.pageDiagnostics().entries, [], 'nothing recorded');
    });
    const main = readFileSync(new URL('../../src/main.jsx', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
    assert.match(main, /^import \{ ErrorBoundary \} from '\.\/components\/common\/ErrorBoundary\.jsx';$/m);
    assert.match(main, /<React\.StrictMode>\n\s*<ErrorBoundary>\n\s*<App \/>\n\s*<\/ErrorBoundary>\n\s*<\/React\.StrictMode>/, 'App inside the boundary');
    assert.ok(main.indexOf('installDiagnosticsCapture();') < main.indexOf('<ErrorBoundary>'), 'the capture first');
  });
});
