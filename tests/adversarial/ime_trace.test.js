/**
 * The opt-in IME trace (src/lib/imeTrace.js): off by default, what it records
 * when on, bounded, masked always (letters, digits, symbols: only their
 * count; Hangul, controls and CSI/SS3 kept) and more strongly while the
 * terminal asks for a password, and exported by hand to the clipboard from
 * the command palette.
 *
 * The listeners are the real addon's, on a stand-in container and terminal;
 * xterm's composing flags come from a stand-in `_core._compositionHelper`,
 * read only.
 */
import { describe, test, assert } from '../e2e/harness/testFramework.js';
import {
  IME_TRACE_LIMIT,
  IME_TRACE_HIDDEN,
  IME_TRACE_MASK,
  IME_TRACE_EMPTY,
  COPY_IME_TRACE_TITLE,
  IME_TRACE_FIELDS,
  IME_TRACE_DISCLOSURE,
  IME_TRACE_ON_TOAST,
  TOGGLE_IME_TRACE_SUBTITLE,
  TOGGLE_IME_TRACE_TITLE,
  clearImeTrace,
  copyImeTraceAndConfirm,
  imeTraceEnabled,
  imeTraceEntries,
  imeTraceText,
  installImeTrace,
  recordImeTrace,
  setImeTraceEnabled,
  toggleImeTraceAndConfirm,
} from '../../src/lib/imeTrace.js';
import { installImeCompositionGuard } from '../../src/lib/imeCompositionGuard.js';
import { paletteCommands } from '../../src/lib/paletteItems.js';
import { useToastStore } from '../../src/stores/toastStore.js';

class FakeContainer {
  constructor() {
    this.listeners = [];
  }
  addEventListener(type, fn, capture) {
    this.listeners.push({ type, fn, capture: capture === true });
  }
  removeEventListener(type, fn, capture) {
    this.listeners = this.listeners.filter((l) => !(l.type === type && l.fn === fn && l.capture === (capture === true)));
  }
  dispatch(event) {
    for (const l of this.listeners.filter((x) => x.type === event.type && x.capture)) {
      l.fn(event);
      if (event.immediatePropagationStopped) break;
    }
    return event;
  }
}

class FakeTerm {
  constructor() {
    this.textarea = { tagName: 'TEXTAREA', value: '', selectionStart: 0, selectionEnd: 0 };
    this.addons = [];
    this.dataListeners = new Set();
    // xterm's private composing flags, as the trace reads them.
    this._core = { _compositionHelper: { _isComposing: false, _isSendingComposition: false } };
  }
  loadAddon(addon) {
    this.addons.push(addon);
    addon.activate(this);
  }
  onData(fn) {
    this.dataListeners.add(fn);
    return { dispose: () => this.dataListeners.delete(fn) };
  }
  input(data) {
    for (const fn of [...this.dataListeners]) fn(data);
  }
  dispose() {
    for (const addon of this.addons) addon.dispose();
  }
}

function ev(type, target, fields = {}) {
  return {
    type,
    target,
    ...fields,
    immediatePropagationStopped: false,
    stopImmediatePropagation() {
      this.immediatePropagationStopped = true;
    },
    preventDefault() {},
  };
}

function fresh({ hidden = () => false } = {}) {
  setImeTraceEnabled(false);
  clearImeTrace();
  const term = new FakeTerm();
  const container = new FakeContainer();
  installImeTrace(term, container, { hidden, tab: 'tab-1' });
  const fire = (type, fields) => container.dispatch(ev(type, term.textarea, fields));
  return { term, container, fire };
}

/** A few events of one syllable being typed, with the textarea following. */
function typeSome({ term, fire }) {
  fire('keydown', { key: 'Process', keyCode: 229, isComposing: false });
  fire('compositionstart', { data: '' });
  term._core._compositionHelper._isComposing = true;
  fire('compositionupdate', { data: 'ㅎ' });
  term.textarea.value = 'ㅎ';
  term.textarea.selectionStart = term.textarea.selectionEnd = 1;
  fire('input', { inputType: 'insertCompositionText', data: 'ㅎ', isComposing: true });
  fire('keyup', { key: 'ㅎ', keyCode: 71, isComposing: true });
  fire('keydown', { key: 'Backspace', keyCode: 8, isComposing: true });
  fire('compositionend', { data: 'ㅎ' });
  term._core._compositionHelper._isComposing = false;
  term.input('ㅎ');
  fire('blur');
}

describe('IME trace: off by default, recorded only when turned on', () => {
  test('IT-01: off by default — installed listeners record nothing, recordImeTrace records nothing', () => {
    // The module as imported: nothing has turned it on (this is the first
    // case of the only file that does).
    assert.equal(imeTraceEnabled(), false, 'off as loaded');
    assert.deepEqual(imeTraceEntries(), [], 'empty as loaded');
    const w = fresh();
    assert.equal(imeTraceEnabled(), false);
    typeSome(w);
    recordImeTrace(w.term, { kind: 'guard', action: 'x' });
    assert.deepEqual(imeTraceEntries(), []);
    assert.ok(w.container.listeners.length > 0 && w.container.listeners.every((l) => l.capture), 'capture listeners in place');
  });

  test('IT-02: on — keydown key/keyCode/isComposing, composition data, input inputType/data, focus/blur, onData bytes, with textarea length and selection and xterm\'s composing flag', () => {
    const w = fresh();
    setImeTraceEnabled(true);
    typeSome(w);
    const entries = imeTraceEntries();
    assert.deepEqual(
      entries.map((e) => e.kind),
      ['keydown', 'compositionstart', 'compositionupdate', 'input', 'keyup', 'keydown', 'compositionend', 'data', 'blur']
    );
    const [kd, , cu, input, , bs, , data, blur] = entries;
    assert.equal(kd.key, 'Process');
    assert.equal(kd.keyCode, 229);
    assert.equal(kd.isComposing, false);
    assert.equal(cu.data, 'ㅎ');
    assert.equal(input.inputType, 'insertCompositionText');
    assert.equal(input.data, 'ㅎ');
    assert.deepEqual({ len: input.len, selStart: input.selStart, selEnd: input.selEnd }, { len: 1, selStart: 1, selEnd: 1 });
    assert.deepEqual(bs.xterm, { composing: true, sending: false }, 'xterm\'s flags read');
    assert.equal(bs.keyCode, 8);
    assert.equal(bs.isComposing, true);
    assert.equal(data.data, 'ㅎ', 'the bytes sent');
    assert.equal(blur.kind, 'blur');
    assert.ok(entries.every((e) => e.tab === 'tab-1' && typeof e.t === 'number'));
    assert.ok(entries.every((e) => !('value' in e)), 'the textarea\'s text is never recorded');
  });

  test('IT-03: what the composition guard did is in it too', () => {
    const w = fresh();
    installImeCompositionGuard(w.term, w.container, { mac: false, defer: () => {} });
    setImeTraceEnabled(true);
    w.fire('compositionstart', { data: '' });
    const bs = w.fire('keydown', { key: 'Backspace', keyCode: 8, isComposing: true });
    assert.equal(bs.immediatePropagationStopped, true);
    const kinds = imeTraceEntries().map((e) => (e.kind === 'guard' ? `guard:${e.action}` : e.kind));
    assert.deepEqual(kinds, ['compositionstart', 'keydown', 'guard:backspace-to-ime'], 'the trace hears the held key before the guard keeps it');
  });

  test('IT-04: xterm\'s flags unreadable — recorded as null, nothing thrown', () => {
    const w = fresh();
    delete w.term._core;
    setImeTraceEnabled(true);
    w.fire('keydown', { key: 'Process', keyCode: 229, isComposing: false });
    assert.deepEqual(imeTraceEntries()[0].xterm, { composing: null, sending: null });
  });
});

describe('IME trace: bounded and masked', () => {
  test(`IT-05: bounded to ${IME_TRACE_LIMIT} entries, the oldest dropped and counted`, () => {
    const w = fresh();
    setImeTraceEnabled(true);
    // Each entry's data is its own Hangul syllable (가, 각, 갂, …): digits
    // would be masked, Hangul is kept, so each entry stays identifiable.
    const syllable = (i) => String.fromCodePoint(0xac00 + i);
    for (let i = 0; i < IME_TRACE_LIMIT + 50; i += 1) recordImeTrace(w.term, { kind: 'data', data: syllable(i) });
    const entries = imeTraceEntries();
    assert.equal(entries.length, IME_TRACE_LIMIT);
    assert.equal(entries[0].data, syllable(50), 'the oldest 50 dropped');
    assert.equal(entries[entries.length - 1].data, syllable(IME_TRACE_LIMIT + 49));
    assert.match(imeTraceText(), new RegExp(`${IME_TRACE_LIMIT} entries, 50 older dropped`));
  });

  test('IT-06: masked while the terminal asks for a password (typingHidden) — data and bytes hidden, printable keys hidden, named keys kept; afterwards the always-on masking is left', () => {
    let secret = true;
    const w = fresh({ hidden: () => secret });
    setImeTraceEnabled(true);
    w.fire('keydown', { key: 'p', keyCode: 80, isComposing: false });
    w.fire('input', { inputType: 'insertText', data: 'pw', isComposing: false });
    w.fire('compositionupdate', { data: '한' });
    w.term.input('pw');
    w.fire('keydown', { key: 'Backspace', keyCode: 8, isComposing: false });
    secret = false;
    w.fire('input', { inputType: 'insertText', data: 'ok', isComposing: false });
    w.fire('compositionupdate', { data: '한' });
    const [key, input, comp, data, bs, after, afterHangul] = imeTraceEntries();
    assert.equal(key.key, IME_TRACE_HIDDEN);
    assert.equal(key.keyCode, null);
    assert.equal(input.data, `${IME_TRACE_HIDDEN}(2)`);
    assert.equal(comp.data, `${IME_TRACE_HIDDEN}(1)`, 'Hangul too, at a password prompt');
    assert.equal(data.data, `${IME_TRACE_HIDDEN}(2)`);
    assert.equal(bs.key, 'Backspace', 'a named key says nothing typed');
    assert.equal(bs.keyCode, 8);
    assert.ok([key, input, comp, data, bs].every((e) => e.hidden === true));
    // Once the prompt is gone the stronger masking stops, and the always-on
    // masking is what is left: 'ok' only as its count, Hangul readable again.
    assert.equal(after.data, `${IME_TRACE_MASK}${IME_TRACE_MASK}`, 'unmasked from [hidden] once the prompt is gone, but letters stay masked');
    assert.equal(after.hidden, undefined);
    assert.equal(afterHangul.data, '한', 'Hangul unmasked once the prompt is gone');
    assert.equal(afterHangul.hidden, undefined);
    assert.ok(!imeTraceText().includes('"pw"'), 'the export holds no masked text');
    assert.ok(!imeTraceText().includes('"ok"'), 'nor the letters typed after the prompt');
  });
});

describe('IME trace: turned on and exported from the palette', () => {
  test('IT-07: the palette lists Toggle IME Trace and Copy IME Trace', () => {
    const byCommand = Object.fromEntries(paletteCommands().map((c) => [c.command, c]));
    assert.equal(byCommand.toggle_ime_trace?.title, TOGGLE_IME_TRACE_TITLE);
    assert.equal(byCommand.copy_ime_trace?.title, COPY_IME_TRACE_TITLE);
    // The subtitle the user reads before turning it on (review B2, decision Q5), pinned word for word.
    const subtitle = byCommand.toggle_ime_trace?.subtitle;
    assert.equal(subtitle, TOGGLE_IME_TRACE_SUBTITLE);
    assert.equal(
      subtitle,
      'Records Hangul, passwords too: use English for them. Letters, digits and symbols are masked; off by default, never saved or sent'
    );
    assert.ok(!/password prompt/i.test(subtitle), 'no masking tied to a password prompt (Windows cannot detect one)');
    // On screen (review R-B2-1): the palette cuts a subtitle at the row's end.
    // Measured in headless Chromium with the app's CSS, at least 65
    // characters of this one show; the disclosure leads it and ends within 60.
    assert.equal(IME_TRACE_DISCLOSURE, 'Records Hangul, passwords too: use English for them');
    assert.equal(subtitle.indexOf(IME_TRACE_DISCLOSURE), 0, 'the disclosure comes first');
    assert.ok(subtitle.slice(0, 60).includes(IME_TRACE_DISCLOSURE), 'the disclosure is within the first 60 characters');
    assert.ok(subtitle.slice(0, 60).includes('password'), 'the word password is within the first 60 characters');
    assert.ok(subtitle.length <= 130, `the subtitle is short (${subtitle.length} characters, cap 130)`);
  });

  test('IT-08: toggle turns it on with a fresh trace, off keeps what was recorded; each says so in a toast', () => {
    const w = fresh();
    setImeTraceEnabled(true);
    recordImeTrace(w.term, { kind: 'data', data: 'old' });
    setImeTraceEnabled(false);
    const toasts = [];
    const show = useToastStore.getState().show;
    useToastStore.setState({ show: (t) => toasts.push(t) });
    try {
      assert.equal(toggleImeTraceAndConfirm(), true);
      assert.deepEqual(imeTraceEntries(), [], 'turning it on starts a new trace');
      recordImeTrace(w.term, { kind: 'data', data: 'new' });
      assert.equal(toggleImeTraceAndConfirm(), false);
      assert.equal(imeTraceEntries().length, 1, 'kept after turning off');
      recordImeTrace(w.term, { kind: 'data', data: 'ignored' });
      assert.equal(imeTraceEntries().length, 1, 'nothing recorded while off');
    } finally {
      useToastStore.setState({ show });
    }
    assert.equal(toasts.length, 2);
    // The disclosure again as it turns on (review R-B2-1), pinned word for word.
    assert.equal(toasts[0].text, IME_TRACE_ON_TOAST);
    assert.equal(toasts[0].text, 'IME trace on. Records Hangul, passwords too: use English for them. Reproduce the problem, then run Copy IME Trace');
    assert.ok(toasts[0].text.startsWith(`IME trace on. ${IME_TRACE_DISCLOSURE}.`), 'the disclosure right after "IME trace on"');
    assert.match(toasts[1].text, /IME trace off: 1 entry kept/);
  });

  test('IT-09: Copy IME Trace puts the text on the clipboard (header, one JSON line per entry); with nothing recorded nothing is copied', async () => {
    const w = fresh();
    const copied = [];
    const copy = (text) => {
      copied.push(text);
      return Promise.resolve(true);
    };
    const toasts = [];
    const show = useToastStore.getState().show;
    useToastStore.setState({ show: (t) => toasts.push(t) });
    try {
      assert.equal(await copyImeTraceAndConfirm({ copy }), false, 'empty: nothing copied');
      assert.equal(copied.length, 0);
      setImeTraceEnabled(true);
      typeSome(w);
      assert.equal(await copyImeTraceAndConfirm({ copy }), true);
    } finally {
      useToastStore.setState({ show });
    }
    assert.equal(copied.length, 1);
    const lines = copied[0].split('\n');
    assert.match(lines[0], /^# NexTerm IME trace: 9 entries/);
    const body = lines.filter((l) => !l.startsWith('#'));
    assert.equal(body.length, 9);
    assert.equal(JSON.parse(body[0]).kind, 'keydown');
    assert.equal(toasts[0].text, IME_TRACE_EMPTY);
    assert.equal(toasts[1].text, 'IME trace copied (9 entries)');
  });

  test('IT-10: gone with the terminal — its listeners are removed', () => {
    const w = fresh();
    assert.ok(w.container.listeners.length > 0);
    assert.equal(w.term.dataListeners.size, 1);
    w.term.dispose();
    assert.equal(w.container.listeners.length, 0);
    assert.equal(w.term.dataListeners.size, 0);
    setImeTraceEnabled(false);
    clearImeTrace();
  });
});

describe('IME trace: masked always, on every platform (Windows has no typingHidden)', () => {
  const PASSWORD = 'hunter2!';
  /** What each character of PASSWORD sends on a US layout: key and keyCode. */
  const KEYS = [['h', 72], ['u', 85], ['n', 78], ['t', 84], ['e', 69], ['r', 82], ['2', 50], ['!', 49]];
  const M = (n) => IME_TRACE_MASK.repeat(n);

  test('IT-11: ASCII typed with no password prompt (typingHidden false) — key, keyCode, input data and onData bytes masked, the count kept; the export never holds it', () => {
    const w = fresh({ hidden: () => false });
    setImeTraceEnabled(true);
    for (const [key, keyCode] of KEYS) {
      w.fire('keydown', { key, keyCode, isComposing: false });
      w.fire('beforeinput', { inputType: 'insertText', data: key, isComposing: false });
      w.fire('input', { inputType: 'insertText', data: key, isComposing: false });
      w.term.input(key);
      w.fire('keyup', { key, keyCode, isComposing: false });
    }
    // The whole of it at once, as a paste or a password manager would send it.
    w.fire('input', { inputType: 'insertFromPaste', data: PASSWORD, isComposing: false });
    w.term.input(`\x1b[200~${PASSWORD}\x1b[201~`);
    // The IME in its Latin mode, and the guard's own send on blur.
    w.fire('compositionupdate', { data: 'pw' });
    recordImeTrace(w.term, { kind: 'guard', action: 'sent-on-blur', data: 'pw' });
    const entries = imeTraceEntries();
    assert.equal(entries.length, KEYS.length * 5 + 4);
    const keys = entries.filter((e) => e.kind === 'keydown' || e.kind === 'keyup');
    assert.equal(keys.length, KEYS.length * 2);
    for (const k of keys) {
      assert.equal(k.key, IME_TRACE_MASK, `${k.kind} key masked`);
      assert.equal(k.keyCode, null, `${k.kind} keyCode of a character key is null`);
      assert.equal(k.hidden, undefined, 'not the password-prompt masking: this is the always-on one');
    }
    const typed = entries.filter((e) => (e.kind === 'input' || e.kind === 'beforeinput' || e.kind === 'data') && e.data.length === 1);
    assert.equal(typed.length, KEYS.length * 3);
    assert.ok(typed.every((e) => e.data === IME_TRACE_MASK), 'each character typed is one mask');
    const [paste, pasted, latin, guard] = entries.slice(-4);
    assert.equal(paste.data, M(PASSWORD.length), 'a paste: its count, nothing else');
    assert.equal(pasted.data, `\x1b[200~${M(PASSWORD.length)}\x1b[201~`, 'bracketed paste: the markers kept, the text masked');
    assert.equal(latin.data, M(2), 'composition data');
    assert.equal(guard.data, M(2), 'the guard\'s data');
    const text = imeTraceText();
    assert.ok(!text.includes(PASSWORD), 'the export never holds the password');
    for (const part of ['hunter', 'unter2', '"h"', '"2"', '"!"', '"pw"', '"keyCode":72', '"keyCode":50']) {
      assert.ok(!text.includes(part), `the export never holds ${part}`);
    }
    // Other scripts, space and symbols too; one mask per character (an emoji is one).
    recordImeTrace(w.term, { kind: 'data', data: 'é ж日本😀$' });
    assert.equal(imeTraceEntries().at(-1).data, M(7));
  });

  test('IT-12: kept for the diagnosis — Hangul syllables and jamo, controls and DEL, complete CSI/SS3 sequences; a kitty or modifyOtherKeys key code naming a character is masked', () => {
    const w = fresh();
    setImeTraceEnabled(true);
    const cases = [
      // Hangul: syllables, compatibility jamo, jamo, extended-A and -B.
      ['한글', '한글'],
      ['ㅎㅏㄴ', 'ㅎㅏㄴ'],
      ['한', '한'],
      ['ꥠힰ퟿', 'ꥠힰ퟿'],
      // Controls: DEL (Backspace), CR (Enter), Tab, Ctrl+C, a C1.
      ['\x7f', '\x7f'],
      ['\r', '\r'],
      ['\t\x03\x85', '\t\x03\x85'],
      // Focus reports, SS3 arrow, CSI arrow with Ctrl, Delete, CPR.
      ['\x1b[O\x1b[I', '\x1b[O\x1b[I'],
      ['\x1bOA', '\x1bOA'],
      ['\x1b[1;5D\x1b[3~\x1b[24;80R', '\x1b[1;5D\x1b[3~\x1b[24;80R'],
      // Kitty (flag 1) Shift+Enter, Ctrl+Backspace, Esc, and its flags reply.
      ['\x1b[13;2u', '\x1b[13;2u'],
      ['\x1b[127;5u', '\x1b[127;5u'],
      ['\x1b[27u', '\x1b[27u'],
      ['\x1b[?1u', '\x1b[?1u'],
      // modifyOtherKeys Shift+Enter.
      ['\x1b[27;2;13~', '\x1b[27;2;13~'],
      // Mixed: Hangul, a letter, DEL.
      ['가a\x7f', `가${IME_TRACE_MASK}\x7f`],
      // Kitty Ctrl+C (99 = 'c'), with alternates and text; modifyOtherKeys Ctrl+C.
      ['\x1b[99;5u', `\x1b[${M(2)};5u`],
      ['\x1b[97:65;2;65u', `\x1b[${M(2)}:${M(2)};2;${M(2)}u`],
      ['\x1b[27;5;99~', `\x1b[27;5;${M(2)}~`],
      // Alt+a (ESC a), and a lone Alt+[ or Alt+O: not a complete sequence, so typed text.
      ['\x1ba', `\x1b${IME_TRACE_MASK}`],
      ['\x1b[', `\x1b${IME_TRACE_MASK}`],
      ['\x1bO', `\x1b${IME_TRACE_MASK}`],
    ];
    for (const [sent] of cases) w.term.input(sent);
    const got = imeTraceEntries().map((e) => e.data);
    assert.deepEqual(got, cases.map(([, want]) => want));
    // The same rule on composition and input data.
    w.fire('compositionupdate', { data: '하' });
    w.fire('input', { inputType: 'deleteContentBackward', data: null, isComposing: true });
    const [comp, input] = imeTraceEntries().slice(-2);
    assert.equal(comp.data, '하');
    assert.equal(input.data, null, 'no data stays null');
  });

  test('IT-13: keyCode — a letter, digit, space, keypad or punctuation keyCode is null unless the key is Hangul; 229, 8, 13, 9, 27, 16–18, 20, 33–40, 45, 46 and named keys are kept', () => {
    const w = fresh();
    setImeTraceEnabled(true);
    const characterKeys = [['a', 65], ['Z', 90], ['0', 48], ['9', 57], [' ', 32], ['1', 97], ['/', 111], [';', 186], ['\'', 222], ['ä', 222], ['ж', 70]];
    for (const [key, keyCode] of characterKeys) w.fire('keydown', { key, keyCode, isComposing: false });
    const masked = imeTraceEntries();
    assert.deepEqual(masked.map((e) => [e.key, e.keyCode]), characterKeys.map(() => [IME_TRACE_MASK, null]));
    clearImeTrace();
    const kept = [
      ['Process', 229], ['Backspace', 8], ['Enter', 13], ['Tab', 9], ['Escape', 27], ['Shift', 16], ['Control', 17], ['Alt', 18],
      ['CapsLock', 20], ['PageUp', 33], ['PageDown', 34], ['End', 35], ['Home', 36], ['ArrowLeft', 37], ['ArrowUp', 38],
      ['ArrowRight', 39], ['ArrowDown', 40], ['Insert', 45], ['Delete', 46], ['HangulMode', 21], ['F5', 116],
      // A Hangul key says no more than the composition does: its key and keyCode stay.
      ['ㅎ', 71], ['ㅏ', 75],
    ];
    for (const [key, keyCode] of kept) w.fire('keydown', { key, keyCode, isComposing: false });
    assert.deepEqual(imeTraceEntries().map((e) => [e.key, e.keyCode]), kept);
    clearImeTrace();
    // A named key on a character keyCode (an unidentified letter): the name stays, the letter does not.
    w.fire('keydown', { key: 'Unidentified', keyCode: 65, isComposing: false });
    // A key of more than one character that is not a name (e plus a combining accent).
    w.fire('keyup', { key: 'é', keyCode: 69, isComposing: false });
    // The guard's own entry keeps its Backspace keyCode.
    recordImeTrace(w.term, { kind: 'guard', action: 'backspace-to-ime', keyCode: 8 });
    const [unidentified, combining, guard] = imeTraceEntries();
    assert.deepEqual([unidentified.key, unidentified.keyCode], ['Unidentified', null]);
    assert.deepEqual([combining.key, combining.keyCode], [M(2), null]);
    assert.equal(guard.keyCode, 8);
  });

  test('IT-14: masked whatever typingHidden says — no hidden() given, or hidden() throwing, still masks; while it is true the stronger masking applies on top', () => {
    setImeTraceEnabled(false);
    clearImeTrace();
    const plain = new FakeTerm();
    const plainBox = new FakeContainer();
    installImeTrace(plain, plainBox); // no options at all: a platform with no password lock
    const broken = new FakeTerm();
    const brokenBox = new FakeContainer();
    installImeTrace(broken, brokenBox, { hidden: () => { throw new Error('no store'); } });
    setImeTraceEnabled(true);
    plainBox.dispatch(ev('keydown', plain.textarea, { key: 'x', keyCode: 88, isComposing: false }));
    plain.input(PASSWORD);
    brokenBox.dispatch(ev('keydown', broken.textarea, { key: 'x', keyCode: 88, isComposing: false }));
    broken.input(PASSWORD);
    const [pk, pd, bk, bd] = imeTraceEntries();
    for (const [k, d] of [[pk, pd], [bk, bd]]) {
      assert.deepEqual([k.key, k.keyCode], [IME_TRACE_MASK, null]);
      assert.equal(d.data, M(PASSWORD.length));
    }
    // typingHidden true: never weaker than before — [hidden](n), Hangul included.
    const w = fresh({ hidden: () => true });
    setImeTraceEnabled(true);
    w.fire('keyup', { key: 'ㅎ', keyCode: 71, isComposing: true });
    w.term.input(`한${PASSWORD}`);
    w.fire('keyup', { key: 'é', keyCode: 69, isComposing: false });
    const [hk, hd, hc] = imeTraceEntries();
    assert.deepEqual([hk.key, hk.keyCode, hk.hidden], [IME_TRACE_HIDDEN, null, true]);
    assert.equal(hd.data, `${IME_TRACE_HIDDEN}(${PASSWORD.length + 1})`);
    assert.deepEqual([hc.key, hc.keyCode], [M(2), null], 'a key of several characters: still masked at a prompt');
    assert.ok(!imeTraceText().includes(PASSWORD));
    setImeTraceEnabled(false);
    clearImeTrace();
  });

  test('IT-15: only listed fields are recorded — { kind: \'guard\', text: \'secret\' } never exports secret (review B6)', () => {
    const w = fresh();
    setImeTraceEnabled(true);
    recordImeTrace(w.term, { kind: 'guard', text: 'secret', action: 'backspace-to-ime', note: 'secret', nested: { x: 'secret' }, keyCode: 8 });
    const [entry] = imeTraceEntries();
    assert.deepEqual(IME_TRACE_FIELDS, ['kind', 'action', 'inputType', 'isComposing', 'key', 'keyCode', 'data']);
    assert.equal(entry.kind, 'guard');
    assert.equal(entry.action, 'backspace-to-ime');
    assert.equal(entry.keyCode, 8);
    for (const field of ['text', 'note', 'nested']) assert.equal(field in entry, false, `${field} dropped`);
    assert.ok(!imeTraceText().includes('secret'), 'secret never reaches the export');
    // What recordImeTrace adds itself is still there.
    assert.deepEqual(['t', 'tab', 'len', 'selStart', 'selEnd', 'xterm'].filter((k) => !(k in entry)), []);
    setImeTraceEnabled(false);
    clearImeTrace();
  });

  test('IT-16: keyCode is an allowlist — 0, 223 (OEM_8), 226 (OEM_102), 231 and any unlisted code beside a masked key are null (review B5)', () => {
    const w = fresh();
    setImeTraceEnabled(true);
    const unlisted = [['§', 0], ['`', 223], ['<', 226], ['x', 231], ['Unidentified', 255], ['Unidentified', 'KeyA']];
    for (const [key, keyCode] of unlisted) w.fire('keydown', { key, keyCode, isComposing: false });
    assert.deepEqual(imeTraceEntries().map((e) => e.keyCode), unlisted.map(() => null));
    assert.ok(imeTraceEntries().slice(0, 4).every((e) => e.key === IME_TRACE_MASK), 'their keys masked');
    clearImeTrace();
    // Keys that type nothing keep theirs: 한자 25, F24 135, ScrollLock 145, a media key 179.
    const listed = [['HanjaMode', 25], ['F24', 135], ['ScrollLock', 145], ['MediaPlayPause', 179]];
    for (const [key, keyCode] of listed) w.fire('keydown', { key, keyCode, isComposing: false });
    assert.deepEqual(imeTraceEntries().map((e) => [e.key, e.keyCode]), listed);
    setImeTraceEnabled(false);
    clearImeTrace();
  });

  test('IT-17: in data with ESC or C1 CSI, only sequences ending in a final NexTerm sends are kept; any other keeps its introducer, the rest masked; the kitty keypad\'s digits and operators are masked; Ctrl+letter C0 is kept (review B5)', () => {
    const w = fresh();
    setImeTraceEnabled(true);
    const cases = [
      // Letter finals and intermediates that NexTerm never sends: typed text after Alt+[.
      ['\x1b[abc', `\x1b[${M(3)}`],
      ['\x1b[ !pw', `\x1b[${M(4)}`],
      ['\x9bab', `\x9b${M(2)}`],
      ['\x1b[12x', `\x1b[${M(3)}`],
      ['\x1bOx', `\x1bO${M(1)}`],
      // Kept: every final in the list, and DECRQM's $y.
      ['\x1b[A\x1b[B\x1b[C\x1b[D\x1b[E\x1b[F\x1b[H\x1b[Z', '\x1b[A\x1b[B\x1b[C\x1b[D\x1b[E\x1b[F\x1b[H\x1b[Z'],
      ['\x1bOP\x1bOQ\x1bOR\x1bOS\x1b[1;5P', '\x1bOP\x1bOQ\x1bOR\x1bOS\x1b[1;5P'],
      ['\x1b[?2026;2$y', '\x1b[?2026;2$y'],
      ['\x9bA', '\x9bA'],
      // A sequence that is not kept does not swallow the one after it.
      ['\x1b[1x\x1b[D', `\x1b[${M(2)}\x1b[D`],
      // Kitty keypad: KP_0 57399, KP_9 57408, KP_ADD 57413 masked; KP_ENTER 57414, F13 57376, Left Shift 57441 kept.
      ['\x1b[57399u\x1b[57408;5u\x1b[57413u', `\x1b[${M(5)}u\x1b[${M(5)};5u\x1b[${M(5)}u`],
      ['\x1b[57414u\x1b[57376u\x1b[57441;2u', '\x1b[57414u\x1b[57376u\x1b[57441;2u'],
      // Ctrl+A and Ctrl+Z: their C0 bytes stay (README says so).
      ['\x01\x1a', '\x01\x1a'],
    ];
    for (const [sent] of cases) w.term.input(sent);
    assert.deepEqual(imeTraceEntries().map((e) => e.data), cases.map(([, want]) => want));
    setImeTraceEnabled(false);
    clearImeTrace();
  });

  test('IT-18: the export writes DEL and C1 as \\u00XX — the literal text \\u007f, no raw 0x7F or C1 byte; still valid JSON (review R-B2-2)', () => {
    const w = fresh();
    setImeTraceEnabled(true);
    w.term.input('\x7f');
    w.term.input('\x85\x9b\x9f\x80');
    w.term.input('\r\x1b[D');
    const text = imeTraceText({ platform: 'Win32', userAgent: 'test' });
    const lines = text.split('\n').filter((l) => !l.startsWith('#'));
    assert.equal(lines.length, 3);
    assert.ok(lines[0].includes('"data":"\\u007f"'), `DEL written as the text \\u007f: ${lines[0]}`);
    assert.ok(lines[1].includes('"data":"\\u0085\\u009b\\u009f\\u0080"'), `C1 written as \\u00XX: ${lines[1]}`);
    assert.ok(lines[2].includes('"data":"\\r\\u001b[D"'), `C0 as JSON writes it: ${lines[2]}`);
    assert.ok(!text.includes('\x7f'), 'no raw 0x7F byte');
    assert.ok(!/[\u0080-\u009f]/.test(text), 'no raw C1 byte');
    assert.deepEqual(lines.map((l) => JSON.parse(l).data), ['\x7f', '\x85\x9b\x9f\x80', '\r\x1b[D'], 'the same bytes when read back');
    setImeTraceEnabled(false);
    clearImeTrace();
  });
});
