/**
 * Draw Bold Text in Bright Colors (bundle 7, F3): Settings ▸ Terminal sets
 * xterm's `drawBoldTextInBrightColors` on every terminal made and on every
 * open one when it changes, without recreating it. On by default, which is
 * xterm's own default and the look NexTerm always had.
 *
 * BB-01 checks the default and the store's round trip. BB-02 checks the
 * registry's source for the constructor option and runs its
 * real settings subscription — cut from terminalRegistry.js as
 * option_as_meta.test.js cuts it — against terminals that only hold options
 * and log what is called on them, so the change is seen reaching live
 * terminals and only them, and each terminal whose option changes, and only
 * that one, getting its theme re-assigned and its glyph atlas cleared: the
 * stale minimum-contrast colour the WebGL renderer drew after a live change
 * to off. BB-03 checks,
 * in @xterm/headless, that the option is a live option of the real Terminal
 * and that SGR 1;31 leaves the cell's colour palette red (index 1) either
 * way: the bright twin is a choice of the renderer, which is what the
 * option tells it. bold_bright_colors_headless.test.js draws that colour
 * under headless Chromium (AC-F3-3), for each value and after a live
 * change, in xterm's DOM renderer and (BH-05) in the app's real WebGL
 * renderer; README H28 is left to the check by hand in WKWebView and
 * WebView2. BB-04
 * checks the installed renderers still redraw on a change of the option, so
 * the subscription need not refresh the rows itself.
 * BB-99 puts the settings store back.
 */
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { describe, test, beforeEach, afterEach, assert } from '../e2e/harness/testFramework.js';
import { macOptionIsMetaFor } from '../../src/lib/optionAsMeta.js';
import { SETTINGS_DEFAULTS, useSettingsStore } from '../../src/stores/settingsStore.js';

const require = createRequire(import.meta.url);
const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8').replace(/\r\n/g, '\n');

const original = { settings: useSettingsStore.getState() };
function restore() {
  useSettingsStore.setState(original.settings, true);
}

/**
 * The registry's settings subscription, cut from terminalRegistry.js and run
 * with the names it closes over handed in: `instances` holds terminals that
 * are only their options. Returns the listener it subscribed.
 */
function settingsListener({ instances }) {
  const src = read('../../src/components/terminal/terminalRegistry.js');
  const start = src.indexOf('let settingsSubscriptionStarted = false;');
  const end = src.lastIndexOf('/**', src.indexOf('useSystemStore.subscribe((state, prev) => {'));
  assert.ok(start > 0 && end > start, 'the settings subscription is where it was');
  const listeners = [];
  const scope = {
    useSettingsStore: { subscribe: (fn) => listeners.push(fn) },
    LIVE_TERMINAL_SETTINGS_KEYS: [],
    applyLiveTerminalSettings: () => {
      throw new Error('a bold change must not refit every terminal');
    },
    THEME_SETTINGS_KEYS: [],
    scheduleThemeRepaint: () => {
      throw new Error('a bold change is not a theme change');
    },
    instances,
    promptMarksShown: () => true,
    scrollbackEnabled: () => false,
    scrollbackSaver: { markDirty: () => {} },
    macOptionIsMetaFor,
    isMac: true,
  };
  const names = Object.keys(scope);
  const make = new Function(...names, `${src.slice(start, end)}\nreturn ensureSettingsSubscriptionStarted;`);
  make(...names.map((name) => scope[name]))();
  assert.equal(listeners.length, 1, 'one subscription');
  return listeners[0];
}

/**
 * A terminal entry as the registry keeps one, but only its options (with
 * `theme`, which terminals may share, as `applyShownTerminalTheme` hands one
 * object to all) and `clearTextureAtlas`, with `calls` logging, in order,
 * every set of the option and of the theme and every atlas clear.
 */
const entry = (over = {}, theme = { foreground: '#ffffff', red: '#cc0000', brightRed: '#ef2929' }) => {
  const calls = [];
  const options = {};
  const values = { theme };
  for (const name of ['drawBoldTextInBrightColors', 'theme']) {
    Object.defineProperty(options, name, {
      enumerable: true,
      get: () => values[name],
      set: (value) => {
        calls.push([name, value]);
        values[name] = value;
      },
    });
  }
  return { disposed: false, term: { options, clearTextureAtlas: () => calls.push(['clearTextureAtlas']) }, calls, ...over };
};

/**
 * What a terminal whose option changed to `bright` must have had done, in
 * order: the option, then its own theme again as a new object (xterm clears
 * its contrast cache on a theme set), then the WebGL glyph atlas cleared.
 */
function assertRepainted(e, bright, themeBefore, when) {
  assert.equal(e.calls.length, 3, `${when}: ${JSON.stringify(e.calls)}`);
  assert.deepEqual(e.calls[0], ['drawBoldTextInBrightColors', bright], `${when}: the option is set first`);
  assert.equal(e.calls[1][0], 'theme', `${when}: then the theme is re-assigned`);
  assert.notEqual(e.calls[1][1], themeBefore, `${when}: as a new object, or xterm sees no change and keeps its contrast cache`);
  assert.deepEqual(e.calls[1][1], themeBefore, `${when}: with the same colours`);
  assert.deepEqual(e.calls[2], ['clearTextureAtlas'], `${when}: then the glyph atlas is cleared`);
}

describe('Draw Bold Text in Bright Colors (bundle 7, F3)', () => {
  beforeEach(() => restore());
  afterEach(() => restore());

  test('BB-01: the default terminalBoldBrightColors is true, and the store round-trips it', () => {
    assert.equal(SETTINGS_DEFAULTS.terminalBoldBrightColors, true);
    assert.equal(useSettingsStore.getState().settingsDefaults.terminalBoldBrightColors, true);
    assert.equal(useSettingsStore.getState().terminalBoldBrightColors, true, 'a fresh store starts with it on');
    useSettingsStore.getState().setSetting('terminalBoldBrightColors', false);
    assert.equal(useSettingsStore.getState().terminalBoldBrightColors, false);
  });

  test('BB-02: terminalRegistry passes it to new Terminal() and sets it on every live terminal, and only those, when the setting changes', () => {
    const registry = read('../../src/components/terminal/terminalRegistry.js');
    const create = registry.slice(registry.indexOf('export function getOrCreateTerminal('));
    const open = create.indexOf('const term = new Terminal({');
    const options = create.slice(open, create.indexOf('});', open));
    assert.match(
      options,
      /\n    drawBoldTextInBrightColors: settingsState\.terminalBoldBrightColors !== false,\n/,
      'given when the terminal is made, from the setting'
    );
    assert.ok(create.indexOf('const settingsState = useSettingsStore.getState();') < open, 'from the settings as they are then');

    // The subscription itself, on two live terminals sharing one theme
    // object, and a disposed one.
    const shared = { foreground: '#ffffff', red: '#cc0000', brightRed: '#ef2929' };
    const live = [entry({}, shared), entry({}, shared)];
    const gone = entry({ disposed: true }, shared);
    const instances = new Map([['a', live[0]], ['b', live[1]], ['c', gone]]);
    const terms = live.map((e) => e.term);
    const listener = settingsListener({ instances });
    const on = { ...SETTINGS_DEFAULTS };
    const off = { ...on, terminalBoldBrightColors: false };
    const clearCalls = () => [...live, gone].forEach((e) => e.calls.splice(0));
    let themes = live.map((e) => e.term.options.theme);
    listener(off, on);
    assert.deepEqual(live.map((e) => e.term.options.drawBoldTextInBrightColors), [false, false], 'turned off in every open terminal');
    live.forEach((e, i) => assertRepainted(e, false, themes[i], `turned off, terminal ${i}`));
    assert.equal(live[0].term.options.theme, live[1].term.options.theme, 'terminals that shared one theme object share its one copy');
    assert.equal(gone.term.options.drawBoldTextInBrightColors, undefined, 'a disposed terminal is left alone');
    assert.deepEqual(gone.calls, [], 'a disposed terminal is neither re-themed nor has its atlas cleared');
    assert.equal(gone.term.options.theme, shared);
    clearCalls();
    themes = live.map((e) => e.term.options.theme);
    listener(on, off);
    assert.deepEqual(live.map((e) => e.term.options.drawBoldTextInBrightColors), [true, true], 'and on again');
    live.forEach((e, i) => assertRepainted(e, true, themes[i], `turned on again, terminal ${i}`));
    assert.equal(live[0].term.options.theme, live[1].term.options.theme, 'still one theme object');
    assert.deepEqual(gone.calls, []);
    assert.deepEqual(live.map((e) => e.term), terms, 'the same terminals: nothing was recreated');
    // A change to anything else leaves the option as it is, and repaints nothing.
    live[0].term.options.drawBoldTextInBrightColors = 'untouched';
    clearCalls();
    listener({ ...on, terminalOptionAsMeta: true }, on);
    assert.equal(live[0].term.options.drawBoldTextInBrightColors, 'untouched');
    assert.deepEqual(live.map((e) => e.calls), [[], []], 'another setting re-themes nothing and clears no atlas');
    // Only a terminal whose option really changes is re-themed and cleared.
    live[0].term.options.drawBoldTextInBrightColors = false;
    clearCalls();
    themes = live.map((e) => e.term.options.theme);
    listener(off, on);
    assert.deepEqual(live[0].calls, [], 'a terminal already off is left alone');
    assertRepainted(live[1], false, themes[1], 'the other one, turned off');
    // Only a real `false` turns it off, as at construction.
    clearCalls();
    themes = live.map((e) => e.term.options.theme);
    listener({ ...on, terminalBoldBrightColors: undefined }, off);
    assert.equal(live[1].term.options.drawBoldTextInBrightColors, true, 'a missing value keeps the bright look');
    live.forEach((e, i) => assertRepainted(e, true, themes[i], `a missing value, terminal ${i}`));
    // A store change that leaves the drawn value as it is repaints nothing.
    clearCalls();
    listener({ ...on, terminalBoldBrightColors: true }, { ...on, terminalBoldBrightColors: undefined });
    assert.deepEqual(live.map((e) => e.calls), [[], []], 'missing to true: still bright, so nothing is re-themed or cleared');
  });

  test('BB-03: on a real (headless) xterm it is a live option, and SGR 1;31 keeps palette red in the buffer either way', async () => {
    const { Terminal } = require('@xterm/headless');
    for (const bright of [true, false]) {
      const term = new Terminal({ cols: 20, rows: 2, allowProposedApi: true, drawBoldTextInBrightColors: bright });
      assert.equal(term.options.drawBoldTextInBrightColors, bright, 'taken at construction');
      await new Promise((resolve) => term.write('\x1b[1;31mR\x1b[0m', resolve));
      const cell = term.buffer.active.getLine(0).getCell(0);
      assert.equal(cell.getChars(), 'R');
      assert.ok(cell.isBold(), 'bold');
      assert.ok(cell.isFgPalette(), 'one of the palette colours');
      assert.equal(cell.getFgColor(), 1, 'palette red: the bright twin is the renderer\'s choice, made from the option');
      term.options.drawBoldTextInBrightColors = !bright;
      assert.equal(term.options.drawBoldTextInBrightColors, !bright, 'changed in place');
      term.dispose();
    }
  });

  test('BB-04: the installed xterm and addon-webgl redraw on their own when the option changes', () => {
    // xterm's RenderService clears and repaints every row on a change of this
    // option, and addon-webgl keys its glyph atlas on it, so a live toggle is
    // drawn again from the buffer. If an upgrade drops either, the
    // subscription has to refresh the rows itself. Neither covers xterm's
    // minimum-contrast cache, which ignores the option: that is why the
    // subscription also re-assigns the theme and clears the atlas (BB-02,
    // and BH-05 in bold_bright_colors_headless.test.js, which draws it).
    const xterm = readFileSync(require.resolve('@xterm/xterm/lib/xterm.mjs'), 'utf8');
    const watched = xterm.match(/onMultipleOptionChange\(\[([^\]]*)\]/g) ?? [];
    assert.ok(
      watched.some((list) => list.includes('"drawBoldTextInBrightColors"')),
      'RenderService no longer redraws on drawBoldTextInBrightColors'
    );
    const webgl = readFileSync(require.resolve('@xterm/addon-webgl/lib/addon-webgl.mjs'), 'utf8');
    assert.match(
      webgl,
      /\.drawBoldTextInBrightColors===\w+\.drawBoldTextInBrightColors&&/,
      'addon-webgl no longer keys its glyph atlas on drawBoldTextInBrightColors'
    );
    assert.match(webgl, /onOptionChange\(\(\)=>this\._handleOptionsChanged\(\)\)/, 'addon-webgl no longer re-reads its atlas on an option change');
  });

  test('BB-99: teardown \u{2014} the settings store as the next suite expects', () => {
    restore();
    assert.equal(useSettingsStore.getState(), original.settings);
    assert.equal(useSettingsStore.getState().terminalBoldBrightColors, true);
  });
});
