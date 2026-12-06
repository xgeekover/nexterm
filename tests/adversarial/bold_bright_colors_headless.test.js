/**
 * Draw Bold Text in Bright Colors, drawn (bundle 7, F3; AC-F3-3): with the
 * setting on, SGR 1;31 is drawn in bright red, as it always was; with it
 * off, in the palette red the plain SGR 31 gets, still bold; and a change of
 * the setting redraws what is already on screen, with no new output.
 *
 * bold_bright_colors.test.js checks the setting, the option it sets and the
 * renderers' redraw hooks in Node, where nothing is drawn. Here a real
 * terminal draws: tests/adversarial/fixtures/bold_bright_colors_harness.html
 * in headless Chromium, one from the app's `getOrCreateTerminal` with the
 * app's own options, drawn by xterm's DOM renderer — no pane shows it, so no
 * WebGL renderer is made, and BH-01 checks that. Each of BH-02 to BH-04
 * compares the bold red `B` with the plain red `r` and the bright red `b`
 * the same terminal drew: the `xterm-fg-N` class (null where the minimum
 * contrast of 4.5 coloured the span inline instead) and the computed colour.
 *
 * BH-05 does the same in the WebGL renderer the app draws with: the
 * registry's own `ensureGpuRenderer` gives a 40px terminal one, and the
 * colours are read from a CDP screenshot, decoded in the page, as the colour
 * most of each cell's inked pixels have. It caught what the DOM renderer
 * hid: turned off live, bold red was drawn as the raw palette red (204,0,0),
 * not the contrast-adjusted red of the plain `r` (219,70,70), from xterm's
 * stale minimum-contrast cache — which the registry now clears on a change.
 * Without WebGL2 in the browser it skips, saying so; README H28 keeps the
 * check by hand for WKWebView and WebView2, which no suite drives.
 *
 * Needs agent-browser and a Node with a global WebSocket; skipped without
 * either, saying which, like the other *_headless suites. Its own
 * agent-browser session, with none of the variables that attach one to a
 * browser it did not start. BH-99 tears down.
 */
import { describe, test, assert, skip } from '../e2e/harness/testFramework.js';
import { HEADLESS_AVAILABLE, BrowserUnavailable, openHarness } from './headless_browser.js';

const NOT_INSTALLED = 'agent-browser is not installed — the real-browser bold colour check runs locally only';
const NO_WEBSOCKET = 'this Node has no global WebSocket (Node 22 and later have one), which the CDP session needs';
const NO_HARNESS = 'the harness did not start: see BH-01';
const NO_WEBGL =
  'this headless browser makes no WebGL2 context, so the app\'s WebGL renderer cannot be drawn here (README H28, by hand, is then the only check of it)';

/** agent-browser settings that attach a session to a browser this suite did not start. */
const attachesToBrowser = (name) =>
  name === 'AGENT_BROWSER_AUTO_CONNECT' || name === 'AGENT_BROWSER_PROVIDER' || name === 'AGENT_BROWSER_CONFIG' || /^AGENT_BROWSER_.*CDP/.test(name);
const BROWSER_ENV = Object.fromEntries(Object.entries(process.env).filter(([name]) => !attachesToBrowser(name)));

let harness = null;

function needHarness() {
  if (!HEADLESS_AVAILABLE) skip(NOT_INSTALLED);
  if (typeof WebSocket !== 'function') skip(NO_WEBSOCKET);
  if (!harness) skip(NO_HARNESS);
}

const call = (fn, ...args) => harness.evalJs(`window.__b.${fn}(${args.map((a) => JSON.stringify(a)).join(', ')})`);

/** The three letters as drawn, each found. */
async function drawn() {
  const out = await call('drawn');
  for (const letter of ['B', 'r', 'b']) assert.ok(out[letter], `no span drew ${letter}: ${JSON.stringify(out)}`);
  return out;
}

/** Bold red drawn as the palette red: as the plain `r`, not as the bright `b`. */
function assertPaletteRed(out, when) {
  assert.ok(out.B.bold, `${when}: B is still drawn bold`);
  assert.notEqual(out.r.color, out.b.color, `${when}: the theme draws red and bright red alike, so nothing can be told apart`);
  assert.notEqual(out.B.fg, 'xterm-fg-9', `${when}: B is drawn with the bright red class`);
  assert.equal(out.B.fg, out.r.fg, `${when}: B's colour class is not the palette red's`);
  assert.equal(out.B.color, out.r.color, `${when}: B is not drawn in the palette red`);
}

/** Bold red drawn bright: with `xterm-fg-9` and the colour of the bright `b`. */
function assertBrightRed(out, when) {
  assert.ok(out.B.bold, `${when}: B is drawn bold`);
  assert.notEqual(out.r.color, out.b.color, `${when}: the theme draws red and bright red alike, so nothing can be told apart`);
  assert.equal(out.B.fg, 'xterm-fg-9', `${when}: B is not drawn with the bright red class`);
  assert.equal(out.b.fg, 'xterm-fg-9', `${when}: SGR 91 is not drawn with the bright red class`);
  assert.equal(out.B.color, out.b.color, `${when}: B is not drawn in the bright red`);
}

/**
 * Row 0 as the WebGL renderer drew it: once it has had time to draw, a CDP
 * screenshot of the page, decoded by the harness into each cell's most
 * common inked colour. Each letter must have been drawn.
 */
async function inkedRow() {
  await call('settle');
  const shot = await harness.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
  const out = await call('inked', shot.data);
  for (const letter of ['B', 'r', 'b']) {
    assert.ok(out[letter].rgb && out[letter].n >= 20, `the WebGL renderer drew no ${letter}: ${JSON.stringify(out)}`);
  }
  return out;
}

const colours = (out) => `B ${out.B.rgb}, r ${out.r.rgb}, b ${out.b.rgb}`;

/** Drawn by the WebGL renderer: bold red in the bright red of `b`. */
function assertWebglBrightRed(out, when) {
  assert.notEqual(out.r.rgb, out.b.rgb, `${when}: red and bright red are drawn alike, so nothing can be told apart (${colours(out)})`);
  assert.equal(out.B.rgb, out.b.rgb, `${when}: B is not drawn in the bright red (${colours(out)})`);
  assert.notEqual(out.B.rgb, out.r.rgb, `${when}: B is drawn in the palette red (${colours(out)})`);
}

/** Drawn by the WebGL renderer: bold red in the palette red of `r`, contrast-adjusted alike. */
function assertWebglPaletteRed(out, when) {
  assert.notEqual(out.r.rgb, out.b.rgb, `${when}: red and bright red are drawn alike, so nothing can be told apart (${colours(out)})`);
  assert.equal(out.B.rgb, out.r.rgb, `${when}: B is not drawn in the palette red the plain r gets (${colours(out)})`);
  assert.notEqual(out.B.rgb, out.b.rgb, `${when}: B is drawn in the bright red (${colours(out)})`);
}

describe('Draw Bold Text in Bright Colors: drawn by real xterm 6 under headless Chromium (DOM and WebGL renderers)', () => {
  test('BH-01: setup — the scratch vite server, the harness page, a raw CDP session onto it; the DOM renderer draws', async () => {
    if (!HEADLESS_AVAILABLE) skip(NOT_INSTALLED);
    if (typeof WebSocket !== 'function') skip(NO_WEBSOCKET);
    try {
      harness = await openHarness('tests/adversarial/fixtures/bold_bright_colors_harness.html', {
        prefix: 'bold-bright-colors',
        session: `nexterm-bold-bright-colors-${process.pid}`,
        readyExpression: 'window.__b ? window.__b.ready === true : false',
        env: BROWSER_ENV,
      });
    } catch (err) {
      if (err instanceof BrowserUnavailable) skip(`${NOT_INSTALLED} (${err.message})`);
      throw err;
    }
    assert.deepEqual(harness.pageErrors(), [], 'the page threw');
    assert.deepEqual(await call('renderer'), { gpu: false, domRows: true, screenCanvases: 0 }, 'not drawn by the DOM renderer alone');
  });

  test('BH-02: setting on (the default) — a terminal made then draws SGR 1;31 in bright red', async () => {
    needHarness();
    // What is drawn first, then the option: a wrong option fails on the colour.
    const option = await call('make', true);
    assertBrightRed(await drawn(), 'made with the setting on');
    assert.equal(option, true, 'made with drawBoldTextInBrightColors on');
  });

  test('BH-03: setting off — a terminal made then draws SGR 1;31 in the palette red, still bold', async () => {
    needHarness();
    const option = await call('make', false);
    assertPaletteRed(await drawn(), 'made with the setting off');
    assert.equal(option, false, 'made with drawBoldTextInBrightColors off');
  });

  test('BH-04: a live change redraws the cell already on screen, both ways, with no new output and the same terminal', async () => {
    needHarness();
    await call('make', true);
    await call('sameTerminal', true);
    const before = await drawn();
    assertBrightRed(before, 'before the change');

    const turnedOff = await call('toggle', false);
    const off = await drawn();
    assertPaletteRed(off, 'turned off live');
    assert.equal(turnedOff, false, 'the setting reached the open terminal');
    assert.equal(off.writes, before.writes, 'something was written to the terminal');

    const turnedOn = await call('toggle', true);
    const on = await drawn();
    assertBrightRed(on, 'turned on again live');
    assert.equal(turnedOn, true, 'and on again');
    assert.equal(on.writes, before.writes, 'something was written to the terminal');
    assert.equal(await call('sameTerminal', false), true, 'the terminal was recreated');
    assert.deepEqual(harness.pageErrors(), [], 'the page threw');
  });

  test('BH-05: the app\'s WebGL renderer draws it too: bright with the setting on, and a live change redraws it, both ways, with no new output', async () => {
    needHarness();
    // A big font, so the strokes' centres reach the full colour.
    assert.equal(await call('make', true, 40), true, 'made with drawBoldTextInBrightColors on');
    const shown = await call('gpu');
    if (!shown.webgl2Available) skip(NO_WEBGL);
    assert.equal(shown.gpu, true, `ensureGpuRenderer gave the terminal no WebGL renderer: ${JSON.stringify(shown)}`);
    assert.ok(shown.screenCanvases > 0 && shown.webgl2Canvas, `no WebGL2 canvas in .xterm-screen: ${JSON.stringify(shown)}`);
    assert.ok(shown.cellWidth >= 15 && shown.cellHeight >= 30, `the cells are not drawn at the 40px font: ${JSON.stringify(shown)}`);
    await call('sameTerminal', true);

    const before = await inkedRow();
    assertWebglBrightRed(before, 'setting on');
    assert.equal(before.option, true);

    assert.equal(await call('toggle', false), false, 'the setting reached the open terminal');
    const off = await inkedRow();
    assertWebglPaletteRed(off, 'turned off live');
    assert.equal(off.writes, before.writes, 'something was written to the terminal');

    assert.equal(await call('toggle', true), true, 'and on again');
    const on = await inkedRow();
    assertWebglBrightRed(on, 'turned on again live');
    assert.equal(on.writes, before.writes, 'something was written to the terminal');

    assert.equal(await call('sameTerminal', false), true, 'the terminal was recreated');
    assert.equal((await call('renderer')).gpu, true, 'no longer drawn by the WebGL renderer');
    assert.deepEqual(harness.pageErrors(), [], 'the page threw');
  });

  test('BH-99: teardown — the terminal, the browser session, the vite server and its scratch folder', async () => {
    if (!harness) skip(NO_HARNESS);
    try {
      await call('teardown');
    } finally {
      harness.teardown();
      harness = null;
    }
  });
});
