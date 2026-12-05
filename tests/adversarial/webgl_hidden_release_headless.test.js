/**
 * A terminal hidden for five minutes gives its WebGL renderer back, and gets
 * a new one when shown (B10-A), in a real browser: the BUILT app in dist/,
 * served from 127.0.0.1 by a static server of this file's own and opened
 * with `?debug` in the Chromium agent-browser drives (headless_browser.js),
 * where WebGL is live. Time is moved only through the debug lab
 * (`window.__nexterm.lab.ageHidden`), which runs the real rule in the real
 * reconcile pass with every hidden terminal counted as hidden that much
 * longer; the timer that does it unaided is the engine model's (WM-12) and
 * the measurement tool's `--age real`.
 *
 * Five groups of one terminal each, beside the anchor group the app opened,
 * are filled with agent-like output with OSC 133 prompts (so they hold
 * prompt marks), and each is read once on screen before anything is
 * released: its size, the renderer's grid, its markers and decorations, and
 * an ink sample (the lab draws the renderer now and reads its pixels back
 * with gl.readPixels in the same task: every pixel not of the most common
 * colour is ink).
 *
 *   - HR-00 (setup): the app loads, WebGL is live (a skip if not), the five
 *     terminals hold a renderer each, and the pty_resize counter counts (a
 *     control: the store's resizePty reaches it).
 *   - HR-01: 20 group switches within the five minutes make and release
 *     nothing: every terminal keeps its renderer.
 *   - HR-02: aging every hidden terminal past the limit releases every hidden
 *     renderer through the rule (`releasedHidden` == the hidden count), none
 *     on screen, and the lab's own release then finds nothing left.
 *   - HR-03: 20 group switches after aging: the first show of each aged
 *     terminal makes exactly one context and every later show none, nothing
 *     is lost on screen, and no terminal on screen is without a renderer
 *     once a switch has settled.
 *   - HR-04: a released terminal shown again keeps its column and row count,
 *     its new renderer's grid is that size, and no pty_resize is sent for
 *     its session (no reflow: the renderer exists before the pane fits it).
 *   - HR-05: a released terminal shown again draws its content: the ink
 *     sample is non-empty and within 5 % of the one taken before the release.
 *   - HR-06: the buffer's markers and the marks' decorations are the same
 *     while released and after the show as before the release.
 *   - HR-99: teardown; no exception thrown in the page and left uncaught.
 *
 * What this cannot show, left to the human checks (README H24,
 * WINDOWS_VERIFICATION.md V77): WKWebView and WebView2 themselves, the real
 * five-minute timer in the app, and the idle pane beside a recreated one on
 * real WebKit (the engine model covers it: WM-14, WM-16).
 *
 * agent-browser runs with this process's environment minus the variables
 * that attach a session to a running browser (AUTO_CONNECT, PROVIDER,
 * CONFIG and any *CDP*), through openHarness's opt-in `env`, in a session
 * named after this process. Needs a build in dist/ (`npm run build`, which
 * the gate runs before the suites; a dist/ older than the sources tests the
 * older code), agent-browser, and a Node with a global WebSocket: skipped
 * without any of them, or without live WebGL, saying which.
 */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, test, assert, skip } from '../e2e/harness/testFramework.js';
import { HEADLESS_AVAILABLE, BrowserUnavailable, openHarness } from './headless_browser.js';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const DIST = path.join(REPO_ROOT, 'dist');
const NOT_INSTALLED = 'agent-browser is not installed — the hidden-release checks in a real browser run locally only';
const NO_WEBSOCKET = 'this Node has no global WebSocket (Node 22 and later have one), which the CDP session needs';
const NO_BUILD = 'there is no build in dist/ to serve — run `npm run build` first (the gate does)';
const NO_RULE = 'the build in dist/ has no hidden-release rule (lab.ageHidden) — rebuild it from these sources';
const NO_HARNESS = 'the harness did not start: see HR-00';

/** Groups of one filled terminal each, beside the anchor. */
const GROUPS = 5;
/** Lines written into each, with an OSC 133 prompt every PROMPT_EVERY. */
const LINES = 300;
const PROMPT_EVERY = 50;
/** An ink sample below this many pixels did not read a drawn terminal. */
const MIN_INK = 2000;
const SWITCHES = 20;

const T = 'window.__nexterm.useTerminalStore.getState()';
const LAB = 'window.__nexterm.lab';
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** agent-browser settings that attach a session to a browser this suite did not start. */
const attachesToBrowser = (name) =>
  name === 'AGENT_BROWSER_AUTO_CONNECT' || name === 'AGENT_BROWSER_PROVIDER' || name === 'AGENT_BROWSER_CONFIG' || /^AGENT_BROWSER_.*CDP/.test(name);
const BROWSER_ENV = Object.fromEntries(Object.entries(process.env).filter(([name]) => !attachesToBrowser(name)));

/**
 * The static server, as a child process (openHarness blocks this process's
 * event loop while agent-browser starts, as in preview_headless.test.js):
 * dist/ as the app's own origin.
 */
const SERVER_SOURCE = `
import http from 'node:http';
import { existsSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
const DIST = process.env.HR_DIST;
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.woff': 'font/woff',
  '.ttf': 'font/ttf', '.wasm': 'application/wasm' };
http.createServer((req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1');
  const file = path.join(DIST, url.pathname === '/' ? '/index.html' : decodeURIComponent(url.pathname));
  if (!file.startsWith(DIST + path.sep) || !existsSync(file) || !statSync(file).isFile()) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
  res.end(readFileSync(file));
}).listen(Number(process.env.HR_PORT), '127.0.0.1');
`;

function serveDist(port) {
  const child = spawn(process.execPath, ['--input-type=module', '-e', SERVER_SOURCE], {
    env: { ...process.env, HR_DIST: DIST, HR_PORT: String(port) },
    stdio: 'ignore',
  });
  return Promise.resolve(() => child.kill());
}

/** Agent-like output with prompts, as the parts the mock emits (each prompt followed by pty-command-done). */
function outputParts(first) {
  const parts = [];
  let text = '';
  for (let n = first; n < first + LINES; n += 1) {
    text += `#${String(n).padStart(8, '0')} \x1b[1;35m⏺\x1b[0m Read(\x1b[1msrc/x${n % 7}.js\x1b[0m) \x1b[32m+ ${'ok '.repeat(n % 19)}\x1b[0m 한글 ${n}\r\n`;
    if ((n + 1) % PROMPT_EVERY === 0) {
      text += `\x1b]133;D;0\x07\x1b]133;A\x07\x1b[1;32m❯\x1b[0m \x1b]133;B\x07claude --continue  \x1b[2m# turn ${n}\x1b[0m\r\n\x1b]133;C\x07`;
      parts.push({ text, prompt: true });
      text = '';
    }
  }
  if (text) parts.push({ text, prompt: false });
  return parts;
}

let harness = null;
let skipReason = null;
let anchor = null;
/** `{ group, tab, session, before }` per filled terminal; `before` is its rendererInfo on screen before any release. */
const terms = [];

const evalJs = (expression) => harness.evalJs(expression);
const stats = async () => JSON.parse(await evalJs(`JSON.stringify(${LAB}.gpuStats())`));
const info = async (tab, sample = false) => JSON.parse(await evalJs(`JSON.stringify(${LAB}.rendererInfo(${JSON.stringify(tab)}, { sample: ${sample} }))`));
const resizesOf = async (session) => evalJs(`window.__hr.resizes.filter((s) => s === ${JSON.stringify(session)}).length`);

/** Show `group` and wait until the pass, the fit and two frames are behind it. */
async function show(group) {
  await evalJs(`(async () => {
    ${T}.setActiveGroup(${JSON.stringify(group)});
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(resolve, 0))));
    return true;
  })()`);
  await sleep(150);
}

/** The terminal's xterm has read everything it was given. */
async function settled(tab, timeoutMs = 30000) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const got = JSON.parse(await evalJs(`(async () => JSON.stringify(await ${LAB}.terminalInfo(${JSON.stringify(tab)}, 3000)))()`));
    if (got?.settled) return got;
    if (Date.now() > deadline) throw new Error(`terminal ${tab} never finished reading its output`);
    await sleep(100);
  }
}

/** Back to the anchor group, every filled terminal hidden, then all of them aged past the limit; resolves with how many the rule let go. */
async function ageAll() {
  await show(anchor.group);
  return evalJs(`${LAB}.ageHidden(${LAB}.hiddenReleaseMs)`);
}

const needHarness = () => {
  if (!harness) skip(skipReason ?? NO_HARNESS);
};

async function setup() {
  if (!HEADLESS_AVAILABLE) skip(NOT_INSTALLED);
  if (typeof WebSocket === 'undefined') skip(NO_WEBSOCKET);
  if (!existsSync(path.join(DIST, 'index.html'))) skip(NO_BUILD);
  try {
    harness = await openHarness('?debug', {
      prefix: 'webgl-hidden-release',
      session: `nexterm-webgl-hidden-release-${process.pid}`,
      readyExpression: 'window.__nexterm?.useTerminalStore?.getState().isInitialized === true && Boolean(window.__nexterm.lab)',
      serve: serveDist,
      env: BROWSER_ENV,
    });
  } catch (err) {
    if (err instanceof BrowserUnavailable) skip(`agent-browser could not start (${err.message})`);
    throw err;
  }
  if ((await evalJs(`typeof ${LAB}.ageHidden`)) !== 'function') {
    harness.teardown();
    harness = null;
    skip(NO_RULE);
  }
  await harness.send('Emulation.setDeviceMetricsOverride', { width: 1400, height: 900, deviceScaleFactor: 1, mobile: false });
  // Every pty_resize the app sends, by session.
  await evalJs(`(() => {
    window.__hr = { resizes: [] };
    const mb = window.__nexterm.mockBridge;
    const invoke = mb.invoke;
    mb.invoke = function (command, args, ...rest) {
      if (command === 'pty_resize') window.__hr.resizes.push(args?.session_id ?? null);
      return invoke.call(this, command, args, ...rest);
    };
    return true;
  })()`);
  anchor = JSON.parse(
    await evalJs(`(async () => {
      let s = ${T};
      if (!s.activeTabId) { await s.createTab(); s = ${T}; }
      const tab = s.tabs.find((t) => t.id === s.activeTabId);
      return JSON.stringify({ tab: tab.id, group: s.activeGroupId, session: tab.sessionId });
    })()`)
  );
  await settled(anchor.tab);
  await show(anchor.group);
  const first = await stats();
  if (first.live === 0) {
    harness.teardown();
    harness = null;
    skip('WebGL is not live in this browser (gpuStats().live is 0 with a terminal on screen): nothing to release');
  }
}

describe('A terminal hidden five minutes gives its WebGL renderer back, in a real browser (B10-A, HR)', () => {
  test('HR-00: setup — the built app with live WebGL, five filled terminals each holding a renderer, the pty_resize counter counts', async () => {
    try {
      await setup();
    } catch (err) {
      // A skip (no browser, no build, no WebGL) is said again by every case after this one.
      if (err?.constructor?.name === 'SkippedTest') skipReason = err.message;
      throw err;
    }
    console.log(`    browser: ${await evalJs('navigator.userAgent')}`);
    // Control: the counter hears a pty_resize when the store sends one.
    const sent = await resizesOf(anchor.session);
    await evalJs(`(async () => {
      const s = ${T};
      const tab = s.tabs.find((t) => t.id === ${JSON.stringify(anchor.tab)});
      const t = window.__nexterm.lab.rendererInfo(tab.id);
      await s.resizePty(tab.id, t.cols + 1, t.rows);
      await s.resizePty(tab.id, t.cols, t.rows);
      return true;
    })()`);
    assert.ok((await resizesOf(anchor.session)) >= sent + 1, 'the pty_resize counter did not hear the store resize the anchor terminal');

    for (let i = 0; i < GROUPS; i += 1) {
      const made = JSON.parse(
        await evalJs(`(async () => {
          const g = await ${T}.createGroup({ name: 'hr ${i + 1}' });
          const s = ${T};
          const tab = s.tabs.find((t) => t.id === s.activeTabId);
          return JSON.stringify({ group: g.id, tab: tab.id, session: tab.sessionId });
        })()`)
      );
      await settled(made.tab);
      const parts = outputParts((i + 1) * 100000);
      await evalJs(`(async () => {
        const mb = window.__nexterm.mockBridge;
        for (const part of ${JSON.stringify(parts)}) {
          await mb.emit('pty-output', { session_id: ${JSON.stringify(made.session)}, data: part.text });
          if (part.prompt) await mb.emit('pty-command-done', { session_id: ${JSON.stringify(made.session)}, exit_code: 0 });
        }
        return true;
      })()`);
      await settled(made.tab);
      await show(made.group);
      await sleep(200);
      const before = await info(made.tab, true);
      assert.ok(before.hasGpu && !before.lost, `terminal ${i + 1} has no live renderer on screen: ${JSON.stringify(before)}`);
      assert.deepEqual(before.grid, { cols: before.cols, rows: before.rows }, `terminal ${i + 1}: renderer grid is not the terminal's size`);
      assert.ok(before.markers > 0 && before.decorations > 0, `terminal ${i + 1} holds no prompt marks: ${before.markers} markers, ${before.decorations} decorations`);
      assert.ok(before.ink && before.ink.ink >= MIN_INK, `terminal ${i + 1}: the ink sample did not read a drawn terminal: ${JSON.stringify(before.ink)}`);
      terms.push({ ...made, before });
    }
    await show(anchor.group);
    const s = await stats();
    assert.equal(s.live, GROUPS + 1, `not every terminal holds a renderer: ${JSON.stringify(s)}`);
    assert.equal(s.hidden, GROUPS, `hidden renderers: ${JSON.stringify(s)}`);
    console.log(`    ${GROUPS} terminals of ${LINES} lines, ${terms[0].before.cols}×${terms[0].before.rows}; ink before release ${terms.map((t) => t.before.ink.ink).join(', ')} px (gl.readPixels)`);
  });

  test('HR-01: 20 group switches within the five minutes create and release no renderer', async () => {
    needHarness();
    const s0 = await stats();
    for (let i = 0; i < SWITCHES; i += 1) {
      await show(terms[i % GROUPS].group);
      const s = await stats();
      assert.equal(s.shownWithoutGpu, 0, `switch ${i + 1}: a terminal on screen has no renderer`);
    }
    const s1 = await stats();
    assert.equal(s1.created - s0.created, 0, 'renderers were created by switches within the five minutes');
    assert.equal(s1.released - s0.released, 0, 'renderers were released by switches within the five minutes');
    assert.equal(s1.releasedHidden - s0.releasedHidden, 0, 'the hidden-release rule fired within the five minutes');
    assert.equal(s1.live, GROUPS + 1, 'a terminal lost its renderer');
  });

  test('HR-02: aging past the limit releases every hidden renderer through the rule; the lab release then finds none', async () => {
    needHarness();
    await show(anchor.group);
    const s0 = await stats();
    assert.equal(s0.hidden, GROUPS, `hidden renderers before aging: ${JSON.stringify(s0)}`);
    const released = await evalJs(`${LAB}.ageHidden(${LAB}.hiddenReleaseMs)`);
    const s1 = await stats();
    assert.equal(released, s0.hidden, `ageHidden released ${released} of ${s0.hidden} hidden renderers`);
    assert.equal(s1.releasedHidden - s0.releasedHidden, s0.hidden, 'releasedHidden does not count every hidden renderer released');
    assert.equal(s1.hidden, 0, 'a hidden renderer is still held after aging');
    assert.equal(s1.live, 1, 'live renderers after aging are not the one on screen');
    assert.equal(s1.shown, 1);
    assert.equal(s1.shownWithoutGpu, 0, 'the terminal on screen lost its renderer');
    assert.equal(await evalJs(`${LAB}.releaseHiddenRenderers()`), 0, 'the lab release found a hidden renderer the rule left');
    for (const t of terms) {
      const now = await info(t.tab);
      assert.equal(now.hasGpu, false, `terminal ${t.tab} still holds a renderer`);
      assert.ok(Number.isFinite(now.hiddenSince), `terminal ${t.tab} has no hiddenSince while hidden`);
    }
  });

  test('HR-03: 20 group switches after aging make one context per aged terminal\u{2019}s first show, none after, lose nothing on screen', async () => {
    needHarness();
    const released = await ageAll();
    assert.equal(released, 0, 'HR-02 left renderers the rule could still release');
    const s0 = await stats();
    assert.equal(s0.hidden, 0);
    const seen = new Set();
    for (let i = 0; i < SWITCHES; i += 1) {
      const t = terms[(i * 2) % GROUPS];
      const before = await stats();
      await show(t.group);
      const after = await stats();
      const expected = seen.has(t.tab) ? 0 : 1;
      assert.equal(after.created - before.created, expected, `switch ${i + 1} to ${t.tab}: ${after.created - before.created} contexts made, expected ${expected}`);
      assert.equal(after.shownWithoutGpu, 0, `switch ${i + 1}: a terminal on screen has no renderer`);
      assert.equal(after.lostOnScreen - s0.lostOnScreen, 0, `switch ${i + 1}: a context on screen was lost`);
      seen.add(t.tab);
    }
    const s1 = await stats();
    assert.equal(seen.size, GROUPS);
    assert.equal(s1.created - s0.created, seen.size, 'contexts made are not one per distinct aged terminal shown');
    assert.equal(s1.released - s0.released, 0, 'switches after aging released renderers');
    assert.equal(s1.failed - s0.failed, 0, 'a renderer could not be created');
  });

  test('HR-04: a released terminal shown again keeps its columns and rows, its renderer is that grid, and no pty_resize is sent', async () => {
    needHarness();
    assert.equal(await ageAll(), GROUPS, 'aging did not release every filled terminal');
    for (const t of terms) {
      const sent = await resizesOf(t.session);
      const hidden = await info(t.tab);
      assert.equal(hidden.hasGpu, false);
      await show(t.group);
      await sleep(250);
      const now = await info(t.tab);
      assert.ok(now.hasGpu && !now.lost, `terminal ${t.tab} has no live renderer after the show`);
      assert.equal(now.cols, t.before.cols, `terminal ${t.tab}: columns changed on the show (${t.before.cols} → ${now.cols})`);
      assert.equal(now.rows, t.before.rows, `terminal ${t.tab}: rows changed on the show`);
      assert.deepEqual(now.grid, { cols: now.cols, rows: now.rows }, `terminal ${t.tab}: the new renderer's grid is not the terminal's size`);
      assert.equal(await resizesOf(t.session), sent, `terminal ${t.tab}: a pty_resize was sent on the show`);
    }
  });

  test('HR-05: a released terminal shown again draws its content: ink non-empty and within 5 % of before the release (gl.readPixels)', async () => {
    needHarness();
    assert.equal(await ageAll(), GROUPS, 'aging did not release every filled terminal');
    for (const t of terms) {
      await show(t.group);
      const now = await info(t.tab, true);
      assert.ok(now.ink, `terminal ${t.tab}: the ink sample could not be read after the show`);
      const was = t.before.ink;
      assert.equal(now.ink.width, was.width, `terminal ${t.tab}: drawing buffer width changed`);
      assert.equal(now.ink.height, was.height, `terminal ${t.tab}: drawing buffer height changed`);
      assert.ok(now.ink.ink >= MIN_INK, `terminal ${t.tab}: blank after the show (${now.ink.ink} ink px)`);
      const off = Math.abs(now.ink.ink - was.ink) / was.ink;
      assert.ok(off <= 0.05, `terminal ${t.tab}: ink ${now.ink.ink} px after the show vs ${was.ink} before (${(off * 100).toFixed(1)} % off)`);
    }
  });

  test('HR-06: markers and the marks\u{2019} decorations are unchanged while released and after the show', async () => {
    needHarness();
    assert.equal(await ageAll(), GROUPS, 'aging did not release every filled terminal');
    for (const t of terms) {
      const hidden = await info(t.tab);
      assert.equal(hidden.hasGpu, false);
      assert.equal(hidden.markers, t.before.markers, `terminal ${t.tab}: markers changed while released`);
      assert.equal(hidden.decorations, t.before.decorations, `terminal ${t.tab}: decorations changed while released`);
      await show(t.group);
      const now = await info(t.tab);
      assert.ok(now.hasGpu);
      assert.equal(now.markers, t.before.markers, `terminal ${t.tab}: markers changed after the show`);
      assert.equal(now.decorations, t.before.decorations, `terminal ${t.tab}: decorations changed after the show`);
    }
  });

  test('HR-99: teardown — no exception left uncaught in the page', async () => {
    needHarness();
    const errors = harness.pageErrors();
    harness.teardown();
    harness = null;
    skipReason = 'torn down';
    assert.deepEqual(errors, [], 'the page threw and nobody caught it');
  });
});
