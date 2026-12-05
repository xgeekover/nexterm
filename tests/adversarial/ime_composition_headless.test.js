/**
 * Korean typed through an IME into REAL xterm 6.0.0 on a page that takes
 * itself for Windows — the path NexTerm's Windows build has: no macOS inline
 * IME (src/lib/hangulInlineIme.js installs on macOS only), so every syllable
 * goes through xterm's own CompositionHelper alone.
 *
 * It drives tests/adversarial/fixtures/ime_composition_harness.html in
 * headless Chromium, opened with `navigator.platform` 'Win32' from the first
 * script on, through raw CDP: `Input.dispatchKeyEvent` for the keys (keyCode
 * 229 / key 'Process' for a key the IME takes, as Chromium reports it on
 * Windows), `Input.imeSetComposition` for the syllable being composed and
 * `Input.insertText` for the IME committing it.
 *
 * The terminal is put in the state OpenCode leaves it in with NexTerm: its
 * start-up queries replayed and answered by NexTerm's own code (IC-02 pins the
 * answers), then modifyOtherKeys 1, focus reporting, bracketed paste and a
 * hidden cursor — `opencode` — and the same with a kitty keyboard flag pushed
 * — `kitty` — since whether OpenTUI pushes one after NexTerm's `CSI ? 0 u`
 * cannot be told without running it. Every write is answered by an
 * OpenCode-like synchronized-output redraw.
 *
 * Every expectation is what a correct terminal sends: each syllable once, in
 * order, a DEL only for a Backspace that deletes committed text, and nothing
 * left composing afterwards. On 3959127 IC-08a/b, IC-09a/b and IC-10 failed
 * (the Run 1 report of T-20261205-073945-8a18 says why); the composition
 * guard (src/lib/imeCompositionGuard.js), which the registry installs here
 * as on Windows, makes them pass. IC-02 checks it is installed.
 *
 *   - IC-01 setup; IC-02 the platform and NexTerm's start-up answers.
 *   - IC-03 plain typing; IC-04 typing while output streams.
 *   - IC-05/06/07 Backspace mid-syllable, until the composition is empty, and
 *     right after a committed syllable — each followed by more typing.
 *   - IC-08/09 the same Backspaces reported with their own keyCode (8)
 *     instead of 229 — a webview/IME combination that does not mark them —
 *     after a syllable already committed, so what they cost it shows.
 *   - IC-10 focus taken mid-composition; IC-11 Enter mid-composition, then
 *     IC-11c/d a Backspace after a composition Enter or Ctrl+C ended (Blink
 *     drops it with no compositionend; review A-R1).
 *   - IC-12 the opt-in IME trace on the real terminal (src/lib/imeTrace.js),
 *     its masking of an ASCII key and the registry's `hidden` wiring.
 *   - IC-13 a keyCode-8 Backspace no IME answers: Blink deletes the syllable
 *     and drops the composition silently; the guard's compositionend ends
 *     xterm's (review A-R2).
 *
 * Every case also checks that the guard's compositionend (the harness tags
 * what a script dispatches on the textarea) never lands in a live
 * composition: after it, Blink must not go on
 * with an update, an end, or an edit or keydown that says it is composing
 * before a new compositionstart (`liveCompositionViolations`).
 *   - IC-99 teardown.
 *
 * `IME_COMPOSITION_TRACE=1` prints each case's full event and byte trace.
 * Needs agent-browser; skipped without it, like the other *_headless files.
 */
import { describe, test, assert, skip } from '../e2e/harness/testFramework.js';
import { HEADLESS_AVAILABLE, BrowserUnavailable, openHarness } from './headless_browser.js';

const NO_BROWSER = 'agent-browser is not installed — the real-browser IME check runs locally only';

/** Set by IC-01 once the page is up; every later case skips without it. */
let harness = null;

const call = (fn, ...args) => harness.evalJs(`window.__r.${fn}(${args.map((a) => JSON.stringify(a)).join(', ')})`);
const settle = (ms = 25) => call('settle', ms);

// No `nativeVirtualKeyCode` on any key: it is the host's own key code (a macOS
// kVK on a Mac runner), and 229 there stalls the page's timers for seconds.

const ESC = '\x1b';
const DEL = '\x7f';

/** The dubeolsik keys used here: Windows virtual-key code and `code` of each jamo. */
const JAMO = {
  'ㅎ': { vk: 71, code: 'KeyG' },
  'ㅏ': { vk: 75, code: 'KeyK' },
  'ㄴ': { vk: 83, code: 'KeyS' },
  'ㄱ': { vk: 82, code: 'KeyR' },
  'ㅡ': { vk: 77, code: 'KeyM' },
  'ㄹ': { vk: 70, code: 'KeyF' },
};

async function keyUp(vk, key, code) {
  await harness.send('Input.dispatchKeyEvent', { type: 'keyUp', windowsVirtualKeyCode: vk, key, code });
}

async function compose(text) {
  await harness.send('Input.imeSetComposition', { text, selectionStart: text.length, selectionEnd: text.length });
}

/**
 * One key the IME takes, as Chromium on Windows reports it: keydown 229
 * 'Process', then what the IME does with it — commit the syllable before
 * (`commit`), and show the one being composed (`composing`) — then the keyup
 * with the key's own code.
 */
async function imeKey(jamo, { commit = null, composing = null } = {}) {
  const { vk, code } = JAMO[jamo];
  await harness.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', windowsVirtualKeyCode: 229, key: 'Process', code });
  if (commit !== null) await harness.send('Input.insertText', { text: commit });
  if (composing !== null) await compose(composing);
  await keyUp(vk, jamo, code);
  await settle();
}

/** Backspace while composing, taken by the IME (229): the syllable becomes `composing` ('' ends it). */
async function imeBackspace(composing) {
  await harness.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', windowsVirtualKeyCode: 229, key: 'Process', code: 'Backspace' });
  if (composing === '') await harness.send('Input.imeSetComposition', { text: '', selectionStart: 0, selectionEnd: 0 });
  else await compose(composing);
  await keyUp(8, 'Backspace', 'Backspace');
  await settle();
}

/** An ASCII key typed with the IME in English mode: keydown with its text, keyup. */
async function asciiKey(vk, key, code) {
  await harness.send('Input.dispatchKeyEvent', { type: 'keyDown', windowsVirtualKeyCode: vk, key, code, text: key, unmodifiedText: key });
  await keyUp(vk, key, code);
  await settle();
}

/** Ctrl+C: Ctrl down, C with Ctrl, both up. */
async function ctrlC() {
  await harness.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', windowsVirtualKeyCode: 17, key: 'Control', code: 'ControlLeft', modifiers: 2 });
  await harness.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', windowsVirtualKeyCode: 67, key: 'c', code: 'KeyC', modifiers: 2 });
  await harness.send('Input.dispatchKeyEvent', { type: 'keyUp', windowsVirtualKeyCode: 67, key: 'c', code: 'KeyC', modifiers: 2 });
  await keyUp(17, 'Control', 'ControlLeft');
  await settle();
}

/** A key with its own keyCode (Backspace 8, Enter 13): what the browser reports for a key the IME left alone. */
async function plainKey(vk, key, code, { composing = undefined } = {}) {
  await harness.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', windowsVirtualKeyCode: vk, key, code });
  if (composing !== undefined) {
    if (composing === '') await harness.send('Input.imeSetComposition', { text: '', selectionStart: 0, selectionEnd: 0 });
    else await compose(composing);
  }
  await keyUp(vk, key, code);
  await settle();
}

/** The IME committing what it composes, with no key of its own (a click, the IME's own timing). */
async function commitAlone(text) {
  await harness.send('Input.insertText', { text });
  await settle();
}

/** 한 typed jamo by jamo (composition left open). */
async function typeHan() {
  await imeKey('ㅎ', { composing: 'ㅎ' });
  await imeKey('ㅏ', { composing: '하' });
  await imeKey('ㄴ', { composing: '한' });
}

/** 글 typed after 한, the first jamo committing 한; then 글 committed. */
async function typeGeulAfter(previous) {
  await imeKey('ㄱ', { commit: previous, composing: 'ㄱ' });
  await imeKey('ㅡ', { composing: '그' });
  await imeKey('ㄹ', { composing: '글' });
  await commitAlone('글');
}

/** 가 typed and committed: text already on the program's line before a case. */
async function typeGa() {
  await imeKey('ㄱ', { composing: 'ㄱ' });
  await imeKey('ㅏ', { composing: '가' });
  await commitAlone('가');
}

/** 글 typed with nothing composing before it, then committed. */
async function typeGeulFresh() {
  await imeKey('ㄱ', { composing: 'ㄱ' });
  await imeKey('ㅡ', { composing: '그' });
  await imeKey('ㄹ', { composing: '글' });
  await commitAlone('글');
}

const STATES = ['opencode', 'kitty'];

/** Run `steps` on a fresh terminal in `state`; the bytes, the program's line, and xterm's state after. */
async function scenario(id, state, steps) {
  await call('reset', state);
  await steps();
  await settle(60);
  const result = {
    data: await call('data'),
    pty: await call('pty'),
    line: await call('line'),
    after: await call('state'),
    log: await call('log'),
  };
  if (process.env.IME_COMPOSITION_TRACE) {
    console.log(`TRACE ${id} [${state}] ${JSON.stringify({ data: result.data, pty: result.pty, line: result.line, after: result.after })}`);
    for (const r of result.log) console.log(`TRACE ${id} [${state}]   ${JSON.stringify(r)}`);
  }
  return result;
}

/**
 * Where the guard's compositionend (`synthetic`) was dispatched while Blink
 * was still composing: after it, before Blink's next compositionstart, one of
 * Blink's compositionupdate or compositionend, or a keydown, beforeinput or
 * input that says isComposing. Also how many there were.
 */
function liveCompositionViolations(log) {
  const violations = [];
  let synthetic = 0;
  let after = false;
  for (const [i, r] of log.entries()) {
    if (r.t !== 'ev') continue;
    if (r.type === 'compositionend' && r.synthetic === true) {
      synthetic += 1;
      after = true;
      continue;
    }
    if (!after || r.synthetic === true) continue;
    if (r.type === 'compositionstart') after = false;
    else if (r.type === 'compositionupdate' || r.type === 'compositionend' || r.isComposing === true) violations.push(`#${i} ${r.type} ${JSON.stringify(r.data ?? r.key)}`);
  }
  return { violations, synthetic };
}

/** What every case asserts: the exact bytes, both at onData and at pty_write, the program's line, nothing left composing. */
function expectBytes(result, expected, line, what, { synthetic = null } = {}) {
  const shown = (v) => JSON.stringify(v);
  assert.deepEqual(result.data, expected, `${what}: onData sent ${shown(result.data)}, a correct terminal sends ${shown(expected)}`);
  assert.deepEqual(result.pty, expected, `${what}: pty_write got ${shown(result.pty)}, a correct terminal sends ${shown(expected)}`);
  assert.equal(result.line, line, `${what}: the program's input line is ${shown(result.line)}, should be ${shown(line)}`);
  assert.equal(result.after.composing, false, `${what}: xterm still composing afterwards (${shown(result.after)})`);
  assert.equal(result.after.sending, false, `${what}: xterm still sending a composition afterwards (${shown(result.after)})`);
  assert.equal(result.after.view, false, `${what}: xterm's composition view still shown afterwards (${shown(result.after)})`);
  const live = liveCompositionViolations(result.log);
  assert.deepEqual(live.violations, [], `${what}: the guard's compositionend landed in a live composition`);
  if (synthetic !== null) assert.equal(live.synthetic, synthetic, `${what}: compositionend events the guard dispatched`);
}

describe('IME composition on Windows: real xterm 6 under CDP IME input, in OpenCode\'s terminal state (headless)', () => {
  test('IC-01: setup — the scratch vite server, the harness page under platform Win32, a raw CDP session onto it', async () => {
    if (!HEADLESS_AVAILABLE) skip(NO_BROWSER);
    try {
      harness = await openHarness('tests/adversarial/fixtures/ime_composition_harness.html', {
        prefix: 'ime-composition-headless',
        session: `ime-composition-headless-${process.pid}`,
        readyExpression: 'window.__r ? window.__r.ready === true : false',
        platform: 'Win32',
      });
    } catch (err) {
      if (err instanceof BrowserUnavailable) skip(`${NO_BROWSER} (${err.message})`);
      throw err;
    }
    await harness.send('Emulation.setFocusEmulationEnabled', { enabled: true });
    assert.equal(await call('focus'), true, 'the terminal textarea takes the focus');
  });

  test('IC-02: the page is Windows (no macOS IME), and NexTerm answers OpenCode\'s start-up queries as its code says', async () => {
    if (!HEADLESS_AVAILABLE || !harness) skip(NO_BROWSER);
    assert.deepEqual(await call('platform'), {
      platform: 'Win32',
      isWindows: true,
      isMac: false,
      hangulIme: null,
      imeGuard: 'installed',
      xtermComposingReadable: true,
    });
    const opencode = await call('reset', 'opencode');
    // XTVERSION (terminalCompat.js installXtVersionReply); DECRQM from
    // xterm's requestMode (1016 reset, 2027 and 2031 unknown, 1004/2004/2026
    // reset); kitty `CSI ? 0 u` (kittyKeyboard.js, setting on by default);
    // OSC 99's capability reply (programNotifications.js); OSC 66 has no
    // handler; the cursor position report; XTGETTCAP is not answered.
    const expectedStartup = [
      `${ESC}P>|xterm.js(6.0.0)${ESC}\\`,
      `${ESC}[?1016;2$y`, `${ESC}[?2027;0$y`, `${ESC}[?2031;0$y`, `${ESC}[?1004;2$y`, `${ESC}[?2004;2$y`, `${ESC}[?2026;2$y`,
      `${ESC}[?0u`,
    ].join('');
    assert.ok(opencode.startup.startsWith(expectedStartup), `start-up replies: ${JSON.stringify(opencode.startup)}`);
    const rest = opencode.startup.slice(expectedStartup.length);
    // Then the focus report xterm sends as `?1004h` turns reporting on (the
    // textarea is not focused while the program starts).
    assert.match(rest, /^\x1b\]99;i=opentui-notifications:p=\?;[^\x1b]+\x1b\\\x1b\[1;\d+R(\x1b\[[IO])?$/, `OSC 99 reply then CPR, nothing for OSC 66 or XTGETTCAP: ${JSON.stringify(rest)}`);
    assert.deepEqual(
      { kittyFlags: opencode.kittyFlags, modifyOtherKeys: opencode.modifyOtherKeys, sendFocus: opencode.sendFocus, bracketed: opencode.bracketed },
      { kittyFlags: 0, modifyOtherKeys: 1, sendFocus: true, bracketed: true },
      'OpenCode without a kitty push'
    );
    const kitty = await call('reset', 'kitty');
    assert.equal(kitty.kittyFlags, 1, 'a kitty push keeps flag 1');
    assert.equal(kitty.modifyOtherKeys, 1);
  });

  test('IC-03: plain typing 한글 sends 한 then 글 — no program, OpenCode, OpenCode with kitty', async () => {
    if (!HEADLESS_AVAILABLE || !harness) skip(NO_BROWSER);
    for (const state of ['plain', ...STATES]) {
      const result = await scenario('IC-03', state, async () => {
        await typeHan();
        await typeGeulAfter('한');
      });
      expectBytes(result, ['한', '글'], '한글', `IC-03 [${state}]`, { synthetic: 0 });
    }
  });

  test('IC-04: typing 한글 while output streams (synchronized redraws every 7 ms) sends 한 then 글', async () => {
    if (!HEADLESS_AVAILABLE || !harness) skip(NO_BROWSER);
    for (const state of STATES) {
      const result = await scenario('IC-04', state, async () => {
        await call('startStream', 7);
        await typeHan();
        await typeGeulAfter('한');
        await call('stopStream');
      });
      expectBytes(result, ['한', '글'], '한글', `IC-04 [${state}]`, { synthetic: 0 });
    }
  });

  for (const [n, state] of STATES.entries()) {
    const tag = 'ab'[n];
    test(`IC-05${tag}: [${state}] 한, Backspace one jamo (하), ㄴ again (한), then 글 — sends 한 and 글 once each, no DEL`, async () => {
      if (!HEADLESS_AVAILABLE || !harness) skip(NO_BROWSER);
      const result = await scenario(`IC-05${tag}`, state, async () => {
        await typeHan();
        await imeBackspace('하');
        await imeKey('ㄴ', { composing: '한' });
        await typeGeulAfter('한');
      });
      expectBytes(result, ['한', '글'], '한글', `IC-05${tag} [${state}]`, { synthetic: 0 });
    });

    test(`IC-06${tag}: [${state}] ㅎ, Backspace until the composition is empty, then 글 — sends 글 only`, async () => {
      if (!HEADLESS_AVAILABLE || !harness) skip(NO_BROWSER);
      const result = await scenario(`IC-06${tag}`, state, async () => {
        await imeKey('ㅎ', { composing: 'ㅎ' });
        await imeKey('ㅏ', { composing: '하' });
        await imeBackspace('ㅎ');
        await imeBackspace('');
        await typeGeulFresh();
      });
      expectBytes(result, ['글'], '글', `IC-06${tag} [${state}]`, { synthetic: 0 });
    });

    test(`IC-07${tag}: [${state}] 한 committed, Backspace right after it, then 글 — sends 한, one DEL, 글`, async () => {
      if (!HEADLESS_AVAILABLE || !harness) skip(NO_BROWSER);
      const result = await scenario(`IC-07${tag}`, state, async () => {
        await typeHan();
        await commitAlone('한');
        await plainKey(8, 'Backspace', 'Backspace');
        await typeGeulFresh();
      });
      expectBytes(result, ['한', DEL, '글'], '글', `IC-07${tag} [${state}]`, { synthetic: 0 });
    });

    test(`IC-08${tag}: [${state}] 가 committed, 한, a Backspace reported as keyCode 8 mid-syllable (하), ㄴ (한), then 글 — sends 가, 한, 글 once each`, async () => {
      if (!HEADLESS_AVAILABLE || !harness) skip(NO_BROWSER);
      const result = await scenario(`IC-08${tag}`, state, async () => {
        await typeGa();
        await typeHan();
        await plainKey(8, 'Backspace', 'Backspace', { composing: '하' });
        await imeKey('ㄴ', { composing: '한' });
        await typeGeulAfter('한');
      });
      // The held Backspace's default deletion drops 한 in Blink; the guard's one compositionend ends xterm's.
      expectBytes(result, ['가', '한', '글'], '가한글', `IC-08${tag} [${state}]`, { synthetic: 1 });
    });

    test(`IC-09${tag}: [${state}] 가 committed, ㅎ, Backspaces reported as keyCode 8 until the composition is empty, a third Backspace, then 글 — sends 가, exactly one DEL, 글`, async () => {
      if (!HEADLESS_AVAILABLE || !harness) skip(NO_BROWSER);
      const result = await scenario(`IC-09${tag}`, state, async () => {
        await typeGa();
        await imeKey('ㅎ', { composing: 'ㅎ' });
        await imeKey('ㅏ', { composing: '하' });
        await plainKey(8, 'Backspace', 'Backspace', { composing: 'ㅎ' });
        await plainKey(8, 'Backspace', 'Backspace', { composing: '' });
        // Nothing composing any more: this one deletes 가, with one DEL.
        await plainKey(8, 'Backspace', 'Backspace');
        await typeGeulFresh();
      });
      expectBytes(result, ['가', DEL, '글'], '글', `IC-09${tag} [${state}]`, { synthetic: 2 });
    });
  }

  test('IC-10: focus taken mid-composition (한), then back and 글 typed — 한 sent once, then 글', async () => {
    if (!HEADLESS_AVAILABLE || !harness) skip(NO_BROWSER);
    // Every state runs, and then every failure is reported: one state failing
    // must not hide what the other does.
    const failures = [];
    for (const state of STATES) {
      const result = await scenario('IC-10', state, async () => {
        await typeHan();
        await call('blurToElsewhere');
        await settle(40);
        await call('focus');
        await settle(40);
        await typeGeulFresh();
      });
      // The focus reports OpenCode asked for (?1004h) go out too: CSI O on blur, CSI I on focus.
      try {
        expectBytes(result, ['한', `${ESC}[O`, `${ESC}[I`, '글'], '한글', `IC-10 [${state}]`, { synthetic: 0 });
      } catch (err) {
        failures.push(err.message);
      }
    }
    assert.deepEqual(failures, [], 'IC-10 failed in at least one state');
  });

  test('IC-11: Enter mid-composition sends the syllable, then \\r; typing goes on after it', async () => {
    if (!HEADLESS_AVAILABLE || !harness) skip(NO_BROWSER);
    for (const state of STATES) {
      const result = await scenario('IC-11', state, async () => {
        await typeHan();
        await plainKey(13, 'Enter', 'Enter');
        await typeGeulFresh();
      });
      expectBytes(result, ['한', '\r', '글'], '글', `IC-11 [${state}]`, { synthetic: 0 });
    }
  });

  test('IC-11c: 한, Enter mid-composition, ASCII a, Backspace (keyCode 8) — sends 한, CR, a, DEL: the Backspace is not swallowed (review A-R1)', async () => {
    if (!HEADLESS_AVAILABLE || !harness) skip(NO_BROWSER);
    for (const state of STATES) {
      const result = await scenario('IC-11c', state, async () => {
        await typeHan();
        await plainKey(13, 'Enter', 'Enter');
        await asciiKey(65, 'a', 'KeyA');
        await plainKey(8, 'Backspace', 'Backspace');
      });
      expectBytes(result, ['한', '\r', 'a', DEL], '', `IC-11c [${state}]`, { synthetic: 0 });
    }
  });

  test('IC-11d: 한, Ctrl+C mid-composition, an arrow, Backspace (keyCode 8) — sends 한, the Ctrl+C byte, the arrow, DEL (review A-R1)', async () => {
    if (!HEADLESS_AVAILABLE || !harness) skip(NO_BROWSER);
    for (const state of STATES) {
      const result = await scenario('IC-11d', state, async () => {
        await typeHan();
        await ctrlC();
        await plainKey(37, 'ArrowLeft', 'ArrowLeft');
        await plainKey(8, 'Backspace', 'Backspace');
      });
      // xterm sends the half-built syllable as Ctrl+C reaches it mid-composition (CompositionHelper.ts:107), then ETX.
      expectBytes(result, ['한', '\x03', `${ESC}[D`, DEL], '', `IC-11d [${state}]`, { synthetic: 0 });
    }
  });

  test('IC-12: the IME trace, installed by the registry, is off as loaded and records IC-08 when turned on — keys, composition, bytes, the guard', async () => {
    if (!HEADLESS_AVAILABLE || !harness) skip(NO_BROWSER);
    assert.equal(await harness.evalJs('window.__r.trace.onAtLoad()'), false, 'off as the app loads it');
    await call('reset', 'opencode');
    await harness.evalJs('window.__r.trace.on()');
    let entries = [];
    try {
      await typeGa();
      await typeHan();
      await plainKey(8, 'Backspace', 'Backspace', { composing: '하' });
      await imeKey('ㄴ', { composing: '한' });
      await typeGeulAfter('한');
      await settle(60);
    } finally {
      entries = await harness.evalJs('window.__r.trace.entries()');
      await harness.evalJs('window.__r.trace.off()');
    }
    if (process.env.IME_COMPOSITION_TRACE) for (const e of entries) console.log(`TRACE IC-12   ${JSON.stringify(e)}`);
    const bs = entries.find((e) => e.kind === 'keydown' && e.keyCode === 8);
    assert.ok(bs, 'the Backspace keydown is recorded');
    assert.equal(bs.isComposing, true);
    assert.equal(bs.xterm.composing, true, 'xterm\'s composing flag read from the real xterm');
    assert.equal(typeof bs.len, 'number');
    const after = entries[entries.indexOf(bs) + 1];
    assert.deepEqual({ kind: after.kind, action: after.action, keyCode: after.keyCode }, { kind: 'guard', action: 'backspace-to-ime', keyCode: 8 }, 'the guard held it, right after');
    assert.ok(entries.some((e) => e.kind === 'compositionupdate' && e.data === '하'));
    assert.ok(entries.some((e) => e.kind === 'input' && e.inputType === 'insertCompositionText'));
    assert.deepEqual(entries.filter((e) => e.kind === 'data').map((e) => e.data), ['가', '한', '글'], 'the bytes sent');

    // An ASCII key on the real path (keydown, xterm, onData): masked in key, keyCode and bytes (review B8).
    await call('reset', 'opencode');
    await harness.evalJs('window.__r.trace.on()');
    let ascii = [];
    let hidden = [];
    try {
      await asciiKey(65, 'a', 'KeyA');
      await settle(30);
      ascii = await harness.evalJs('window.__r.trace.entries()');
      // The registry's hidden(): the store's secret-input state for this tab (typingHidden).
      assert.equal(await call('secret', true), true, 'the store says this tab asks for a secret');
      await harness.evalJs('window.__r.trace.off()');
      await harness.evalJs('window.__r.trace.on()');
      await asciiKey(66, 'b', 'KeyB');
      await imeKey('ㅎ', { composing: 'ㅎ' });
      await commitAlone('ㅎ');
      await settle(30);
      hidden = await harness.evalJs('window.__r.trace.entries()');
    } finally {
      await call('secret', false);
      await harness.evalJs('window.__r.trace.off()');
    }
    if (process.env.IME_COMPOSITION_TRACE) for (const e of [...ascii, ...hidden]) console.log(`TRACE IC-12b   ${JSON.stringify(e)}`);
    const asciiDown = ascii.find((e) => e.kind === 'keydown');
    assert.ok(asciiDown, 'the ASCII keydown is recorded');
    assert.deepEqual([asciiDown.key, asciiDown.keyCode], ['•', null], 'key masked, keyCode null');
    assert.deepEqual(ascii.filter((e) => e.kind === 'data').map((e) => e.data), ['•'], 'the byte sent, masked');
    assert.ok(!ascii.some((e) => e.key === 'a' || (typeof e.data === 'string' && e.data.includes('a'))), 'a appears nowhere');
    const hiddenDown = hidden.find((e) => e.kind === 'keydown' && e.keyCode !== 229);
    assert.deepEqual([hiddenDown?.key, hiddenDown?.keyCode, hiddenDown?.hidden], ['[hidden]', null, true], 'at a secret prompt: the key hidden');
    assert.deepEqual(hidden.filter((e) => e.kind === 'data').map((e) => e.data), ['[hidden](1)', '[hidden](1)'], 'the bytes as [hidden](n), Hangul included');
    assert.ok(hidden.filter((e) => e.kind === 'compositionupdate').every((e) => e.data === '[hidden](1)'), 'the composition as [hidden](n)');
    assert.ok(hidden.every((e) => e.hidden === true), 'every entry marked hidden');
  });

  for (const [n, state] of STATES.entries()) {
    const tag = 'ab'[n];
    test(`IC-13${tag}: [${state}] 가 committed, ㅎ→하, a Backspace (keyCode 8) no IME answers, another Backspace — sends 가 and one DEL; xterm finalized at once, its view hidden (review A-R2)`, async () => {
      if (!HEADLESS_AVAILABLE || !harness) skip(NO_BROWSER);
      const mid = {};
      const result = await scenario(`IC-13${tag}`, state, async () => {
        await typeGa();
        await imeKey('ㅎ', { composing: 'ㅎ' });
        await imeKey('ㅏ', { composing: '하' });
        // No IME answer: Blink's default deleteContentBackward takes the whole 하 and drops the composition.
        await plainKey(8, 'Backspace', 'Backspace');
        await settle(40);
        mid.state = await call('state');
        mid.data = await call('data');
        await plainKey(8, 'Backspace', 'Backspace');
      });
      assert.equal(mid.state.value, '가', `the uncommitted syllable deleted (${JSON.stringify(mid.state)})`);
      assert.equal(mid.state.composing, false, `xterm stopped composing after the first Backspace (${JSON.stringify(mid.state)})`);
      assert.equal(mid.state.view, false, `xterm's composition view hidden after the first Backspace (${JSON.stringify(mid.state)})`);
      assert.deepEqual(mid.data, ['가'], 'nothing sent for the deleted syllable');
      expectBytes(result, ['가', DEL], '', `IC-13${tag} [${state}]`, { synthetic: 1 });
    });
  }

  test('IC-99: teardown — close the browser session and stop the scratch server', async () => {
    if (!HEADLESS_AVAILABLE) skip(NO_BROWSER);
    if (harness) {
      const errors = harness.pageErrors();
      harness.teardown();
      harness = null;
      assert.deepEqual(errors, [], 'no uncaught exception on the page');
    }
  });
});
