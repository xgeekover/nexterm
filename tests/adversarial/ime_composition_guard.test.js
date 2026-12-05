/**
 * The IME composition guard (src/lib/imeCompositionGuard.js), rule by rule,
 * in Node: synthetic Windows/Chromium event streams through the real guard
 * addon, ahead of a stand-in for the part of xterm 6.0.0 that turns what
 * reaches it into bytes.
 *
 * The stand-in restates CompositionHelper.ts:60-206 (compositionstart /
 * update / end, keydown, _finalizeComposition, _handleAnyTextareaChanges),
 * the blur handler of CoreBrowserTerminal.ts:289-298 (empty the textarea,
 * then `CSI O` with focus reporting on) and the keys of Keyboard.ts it is
 * given here: Backspace (DEL), Enter (CR) and Ctrl+C (ETX), both of which
 * empty the textarea first (CoreBrowserTerminal.ts:1086-1088), Delete, the
 * arrows and a printable key. Like xterm it prevents the default of every
 * key it sends. Its timeouts and the guard's run from one queue (`flush`,
 * `step`), in the order setTimeout(0) runs them.
 *
 * What the browser does is modelled as headless Chromium did it
 * (evidence-run2 of T-20261205-073945-8a18): a Backspace keydown nobody
 * prevented runs the default `deleteContentBackward` — during a
 * composition it deletes the whole uncommitted syllable and drops the
 * composition with no compositionend (`beforeinput` and `input` both say
 * isComposing false); a script setting the textarea's value (xterm on
 * Enter, Ctrl+C, blur) drops a composition silently too; the IME cancelling
 * a composition sends `beforeinput` composing, `input` deleteContentBackward
 * not composing, then compositionend. `CompositionEvent` exists only through
 * the textarea's window, so the guard's synthetic compositionend is counted
 * (`synthetic`).
 *
 * The streams follow the order Chromium dispatched in the headless repro
 * (ime_composition_headless.test.js; evidence-run1 of T-20261205-073945-8a18):
 * keydown, compositionstart/update, the textarea rewritten, keyup; a commit's
 * compositionend after the textarea holds the syllable; on a focus change,
 * compositionend and then blur in one task.
 *
 * IG-01 checks the stand-in first: with no guard it must send exactly what
 * real xterm 6.0.0 sent under headless Chromium for IC-08, IC-09 and IC-10.
 */
import { describe, test, assert } from '../e2e/harness/testFramework.js';
import {
  createImeCompositionGuard,
  installImeCompositionGuard,
  imeCompositionGuardFor,
} from '../../src/lib/imeCompositionGuard.js';
import { installHangulInlineIme } from '../../src/lib/hangulInlineIme.js';
import { isMac } from '../../src/lib/platform.js';

const ESC = '\x1b';
const DEL = '\x7f';

/** The browser's CompositionEvent, as the guard builds it through the textarea's window: never trusted. */
class FakeCompositionEvent {
  constructor(type, init = {}) {
    Object.assign(this, domEvent(type, null, { data: init.data ?? '', bubbles: init.bubbles === true, isTrusted: false }));
  }
}

/**
 * xterm's helper textarea: a value, a selection, its own (target-phase)
 * listeners. A script setting `value` calls `onScriptSet` (the browser drops
 * a composition then); the IME writes through `imeWrite`. `dispatchEvent` is
 * wired by `world`.
 */
class FakeTextarea {
  constructor() {
    this.tagName = 'TEXTAREA';
    this._value = '';
    this.selectionStart = 0;
    this.selectionEnd = 0;
    this.listeners = [];
    this.onScriptSet = null;
    this.ownerDocument = { defaultView: { CompositionEvent: FakeCompositionEvent } };
  }
  get value() {
    return this._value;
  }
  set value(v) {
    this._value = v;
    this.onScriptSet?.();
  }
  imeWrite(v) {
    this._value = v;
  }
  addEventListener(type, fn) {
    this.listeners.push({ type, fn });
  }
}

/** The terminal's container: capture listeners, run before the textarea's own. */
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
}

function domEvent(type, target, fields = {}) {
  return {
    type,
    target,
    ...fields,
    defaultPrevented: false,
    propagationStopped: false,
    immediatePropagationStopped: false,
    preventDefault() {
      this.defaultPrevented = true;
    },
    stopPropagation() {
      this.propagationStopped = true;
    },
    stopImmediatePropagation() {
      this.propagationStopped = true;
      this.immediatePropagationStopped = true;
    },
  };
}

/** Capture listeners on the container, then — unless stopped — the textarea's own. */
function dispatch(container, textarea, event) {
  for (const l of container.listeners.filter((x) => x.type === event.type && x.capture)) {
    l.fn(event);
    if (event.immediatePropagationStopped) break;
  }
  if (event.propagationStopped) return event;
  for (const l of textarea.listeners.filter((x) => x.type === event.type)) l.fn(event);
  return event;
}

/** Enough of an xterm `Terminal`: a textarea, input() → onData, addons. */
class FakeTerm {
  constructor(textarea) {
    this.textarea = textarea;
    this.addons = [];
    this.dataListeners = new Set();
    this.sent = [];
  }
  loadAddon(addon) {
    this.addons.push(addon);
    addon.activate(this);
  }
  /** CoreService.triggerDataEvent: every chunk, '' included, to every onData listener. */
  triggerDataEvent(data) {
    this.sent.push(data);
    for (const fn of [...this.dataListeners]) fn(data);
  }
  input(data) {
    this.triggerDataEvent(data);
  }
  onData(fn) {
    this.dataListeners.add(fn);
    return { dispose: () => this.dataListeners.delete(fn) };
  }
  dispose() {
    for (const addon of this.addons) addon.dispose();
  }
}

const ARROWS = { 37: `${ESC}[D`, 38: `${ESC}[A`, 39: `${ESC}[C`, 40: `${ESC}[B` };

/** xterm 6.0.0's CompositionHelper, blur handler and the keys above, on `term`'s textarea. */
function installXtermStandIn(term, defer, { sendFocus = true } = {}) {
  const ta = term.textarea;
  const send = (d) => term.triggerDataEvent(d);
  let isComposing = false;
  let isSendingComposition = false;
  const position = { start: 0, end: 0 };
  let dataAlreadySent = '';

  const finalize = (waitForPropagation) => {
    isComposing = false;
    if (!waitForPropagation) {
      isSendingComposition = false;
      send(ta.value.substring(position.start, position.end));
      return;
    }
    const current = { start: position.start, end: position.end };
    isSendingComposition = true;
    defer(() => {
      if (!isSendingComposition) return;
      isSendingComposition = false;
      current.start += dataAlreadySent.length;
      const input = isComposing ? ta.value.substring(current.start, position.start) : ta.value.substring(current.start);
      if (input.length > 0) send(input);
    });
  };
  const handleAnyTextareaChanges = () => {
    const oldValue = ta.value;
    defer(() => {
      if (isComposing) return;
      const newValue = ta.value;
      const diff = newValue.replace(oldValue, '');
      dataAlreadySent = diff;
      if (newValue.length > oldValue.length) send(diff);
      else if (newValue.length < oldValue.length) send(DEL);
      else if (newValue.length === oldValue.length && newValue !== oldValue) send(newValue);
    });
  };
  ta.addEventListener('compositionstart', () => {
    isComposing = true;
    position.start = ta.value.length;
    dataAlreadySent = '';
  });
  ta.addEventListener('compositionupdate', () => {
    defer(() => {
      position.end = ta.value.length;
    });
  });
  ta.addEventListener('compositionend', () => finalize(true));
  ta.addEventListener('keydown', (e) => {
    if (isComposing || isSendingComposition) {
      if (e.keyCode === 20 || e.keyCode === 229) return;
      if (e.keyCode === 16 || e.keyCode === 17 || e.keyCode === 18) return;
      finalize(false);
    }
    if (e.keyCode === 229) {
      handleAnyTextareaChanges();
      return;
    }
    let key = null;
    if (e.keyCode === 8) key = DEL;
    else if (e.keyCode === 13) key = '\r';
    else if (e.keyCode === 67 && e.ctrlKey) key = '\x03';
    else if (e.keyCode === 46) key = `${ESC}[3~`;
    else if (ARROWS[e.keyCode]) key = ARROWS[e.keyCode];
    else if (typeof e.key === 'string' && e.key.length === 1 && !e.ctrlKey && !e.altKey && !e.metaKey) key = e.key;
    if (key === null) return;
    // CoreBrowserTerminal.ts:1086-1088: Ctrl+C and Enter empty the textarea first.
    if (key === '\r' || key === '\x03') ta.value = '';
    send(key);
    // xterm cancels the keys it sends (CoreBrowserTerminal `cancel`).
    e.preventDefault();
  });
  ta.addEventListener('blur', () => {
    ta.value = '';
    if (sendFocus) send(`${ESC}[O`);
  });
  ta.addEventListener('focus', () => {
    if (sendFocus) send(`${ESC}[I`);
  });
  return { state: () => ({ composing: isComposing, sending: isSendingComposition }) };
}

/**
 * A terminal with the stand-in (and the guard unless `guard: false`), and an
 * IME driving its textarea as Chromium did in the headless repro.
 *
 * `editsSayComposing: false` is an engine that reports `isComposing:false`
 * on every composition edit — a `beforeinput` and an `input` for each
 * update, both false — the WebKitGTK risk of review A2-1 (unverified either
 * way). `keysSayComposing: false` makes its keydowns and keyups say false
 * too.
 */
function world({ guard = true, editsSayComposing = true, keysSayComposing = true } = {}) {
  const queue = [];
  const defer = (fn) => queue.push(fn);
  const textarea = new FakeTextarea();
  const container = new FakeContainer();
  const term = new FakeTerm(textarea);
  const xterm = installXtermStandIn(term, defer);
  const synthetic = [];
  textarea.dispatchEvent = (event) => {
    event.target = textarea;
    synthetic.push(event);
    dispatch(container, textarea, event);
    return !event.defaultPrevented;
  };
  const addon = guard ? installImeCompositionGuard(term, container, { mac: false, defer }) : null;
  let compStart = null; // where the syllable being composed starts in the textarea
  // A script set the value (xterm on Enter, Ctrl+C, blur): the browser drops the composition, with no event.
  textarea.onScriptSet = () => {
    compStart = null;
  };
  const fire = (type, fields = {}) => dispatch(container, textarea, domEvent(type, textarea, fields));
  const composing = () => compStart !== null;
  const write = (text) => {
    textarea.imeWrite(textarea.value.slice(0, compStart) + text);
    textarea.selectionStart = textarea.selectionEnd = textarea.value.length;
  };
  /** The browser's default action of a Backspace nobody prevented. */
  const deleteBackward = () => {
    if (!composing() && textarea.value === '') return;
    const keep = composing() ? compStart : Array.from(textarea.value).slice(0, -1).join('').length;
    // The composition is gone before the edit's events: both say not composing.
    compStart = null;
    fire('beforeinput', { inputType: 'deleteContentBackward', data: null, isComposing: false });
    textarea.imeWrite(textarea.value.slice(0, keep));
    textarea.selectionStart = textarea.selectionEnd = textarea.value.length;
    fire('input', { inputType: 'deleteContentBackward', data: null, isComposing: false });
  };
  const w = {
    term,
    container,
    textarea,
    addon,
    xterm,
    queue,
    sent: () => term.sent.slice(),
    /** The compositionend events the guard dispatched. */
    synthetic,
    /** Run every queued timeout, the ones they queue included. */
    flush() {
      while (queue.length) queue.shift()();
    },
    /** Run the first `n` queued timeouts only. */
    step(n) {
      for (let i = 0; i < n && queue.length; i += 1) queue.shift()();
    },
    fire,
    /** The IME shows `text` as the syllable being composed ('' ends the composition). */
    compose(text) {
      if (!composing()) {
        if (text === '') return;
        compStart = textarea.value.length;
        fire('compositionstart', { data: '' });
      }
      if (text === '') {
        // Chromium's cancel: beforeinput composing, input not composing, then compositionend.
        fire('beforeinput', { inputType: 'insertCompositionText', data: '', isComposing: true });
        write('');
        fire('input', { inputType: 'deleteContentBackward', data: null, isComposing: false });
        compStart = null;
        fire('compositionend', { data: '' });
        return;
      }
      fire('compositionupdate', { data: text });
      if (!editsSayComposing) fire('beforeinput', { inputType: 'insertCompositionText', data: text, isComposing: false });
      write(text);
      fire('input', { inputType: 'insertCompositionText', data: text, isComposing: editsSayComposing });
    },
    /** The IME commits `text`. */
    commit(text) {
      if (!composing()) compStart = textarea.value.length;
      write(text);
      compStart = null;
      fire('compositionend', { data: text });
    },
    /** A key the IME takes: keydown 229, what the IME does, keyup. */
    imeKey({ commit = null, composing: text = null } = {}) {
      const ev = fire('keydown', { key: 'Process', keyCode: 229, isComposing: keysSayComposing && composing() });
      if (commit !== null) w.commit(commit);
      if (text !== null) w.compose(text);
      fire('keyup', { key: 'x', keyCode: 65, isComposing: keysSayComposing && composing() });
      w.flush();
      return ev;
    },
    /**
     * A key with its own keyCode; then, for a Backspace nobody prevented, the
     * browser's default deletion; then `composing`, what the IME shows if it
     * answers (headless Chromium ran the deletion first, then the IME's
     * composition: IC-08's trace).
     */
    key(keyCode, key, { composing: text = undefined, mods = {}, isComposing = keysSayComposing && composing() } = {}) {
      const ev = fire('keydown', { key, keyCode, isComposing, ...mods });
      if (keyCode === 8 && !ev.defaultPrevented && !mods.ctrlKey && !mods.altKey && !mods.metaKey) deleteBackward();
      if (text !== undefined) w.compose(text);
      fire('keyup', { key, keyCode, isComposing: keysSayComposing && composing() });
      w.flush();
      return ev;
    },
    /** Focus taken mid-composition: Blink commits, then the textarea blurs, in one task. */
    blur() {
      if (composing()) w.commit(textarea.value.slice(compStart));
      fire('blur');
    },
    focus() {
      fire('focus');
      w.flush();
    },
  };
  return w;
}

/** 가 committed. */
function typeGa(w) {
  w.imeKey({ composing: 'ㄱ' });
  w.imeKey({ composing: '가' });
  w.commit('가');
  w.flush();
}
/** 한, composition left open. */
function typeHan(w) {
  w.imeKey({ composing: 'ㅎ' });
  w.imeKey({ composing: '하' });
  w.imeKey({ composing: '한' });
}
/** 글 after `previous`, whose commit the first jamo brings; then 글 committed. */
function typeGeulAfter(w, previous) {
  w.imeKey({ commit: previous, composing: 'ㄱ' });
  w.imeKey({ composing: '그' });
  w.imeKey({ composing: '글' });
  w.commit('글');
  w.flush();
}
function typeGeulFresh(w) {
  w.imeKey({ composing: 'ㄱ' });
  w.imeKey({ composing: '그' });
  w.imeKey({ composing: '글' });
  w.commit('글');
  w.flush();
}

/** IC-08: 가, 한, Backspace keyCode 8 mid-syllable (하), ㄴ (한), 글. */
function ic08(w) {
  typeGa(w);
  typeHan(w);
  const bs = w.key(8, 'Backspace', { composing: '하' });
  w.imeKey({ composing: '한' });
  typeGeulAfter(w, '한');
  return bs;
}
/** IC-09: 가, ㅎ, 하, two keyCode-8 Backspaces until empty, 글. */
function ic09(w) {
  typeGa(w);
  w.imeKey({ composing: 'ㅎ' });
  w.imeKey({ composing: '하' });
  const first = w.key(8, 'Backspace', { composing: 'ㅎ' });
  const second = w.key(8, 'Backspace', { composing: '' });
  typeGeulFresh(w);
  return [first, second];
}
/** IC-10: 한, focus taken, back, 글. */
function ic10(w) {
  typeHan(w);
  w.blur();
  w.flush();
  w.focus();
  typeGeulFresh(w);
}

describe('IME composition guard: the stand-in is xterm 6.0.0', () => {
  test('IG-01: with no guard the stand-in sends what real xterm 6.0.0 sent under headless Chromium (IC-08, IC-09, IC-10 on 3959127)', () => {
    let w = world({ guard: false });
    ic08(w);
    assert.deepEqual(w.sent(), ['가', '한', DEL, '가한', '한', '글'], 'IC-08 on base');
    w = world({ guard: false });
    ic09(w);
    assert.deepEqual(w.sent(), ['가', '하', DEL, DEL, '글'], 'IC-09 on base');
    w = world({ guard: false });
    ic10(w);
    assert.deepEqual(w.sent(), [`${ESC}[O`, `${ESC}[I`, '글'], 'IC-10 on base: 한 lost');
  });
});

describe('IME composition guard: Backspace during a composition goes to the IME', () => {
  test('IG-02: a Backspace with keyCode 8 during a composition is stopped before xterm and not prevented', () => {
    const w = world();
    typeGa(w);
    typeHan(w);
    const ev = w.key(8, 'Backspace', { composing: '하' });
    assert.equal(ev.immediatePropagationStopped, true, 'stopped before xterm');
    assert.equal(ev.defaultPrevented, false, 'not prevented: the IME still edits its syllable');
    assert.deepEqual(w.xterm.state(), { composing: true, sending: false }, 'xterm still composing with the IME');
    assert.deepEqual(w.sent(), ['가'], 'nothing sent for the Backspace');
  });

  test('IG-03: IC-08 sends 가, 한, 글 once each — what a correct terminal sends', () => {
    const w = world();
    ic08(w);
    assert.deepEqual(w.sent(), ['가', '한', '글']);
    assert.deepEqual(w.xterm.state(), { composing: false, sending: false });
  });

  test('IG-04: IC-09 sends 가 and 글 — two Backspaces until the composition is empty delete nothing committed', () => {
    const w = world();
    const [first, second] = ic09(w);
    assert.deepEqual(w.sent(), ['가', '글']);
    assert.equal(first.immediatePropagationStopped, true);
    assert.equal(second.immediatePropagationStopped, true);
    assert.equal(first.defaultPrevented || second.defaultPrevented, false);
  });

  test('IG-05: a Backspace with no composition reaches xterm: one DEL (IC-07)', () => {
    const w = world();
    typeHan(w);
    w.commit('한');
    w.flush();
    const ev = w.key(8, 'Backspace', { isComposing: false });
    assert.equal(ev.immediatePropagationStopped, false);
    typeGeulFresh(w);
    assert.deepEqual(w.sent(), ['한', DEL, '글']);
  });

  test('IG-06: Enter during a composition reaches xterm: the syllable, then CR (IC-11); the guard neither stops nor prevents it, xterm prevents it', () => {
    const w = world();
    typeHan(w);
    // The guard's own listener alone: it neither stops nor prevents Enter.
    const probe = domEvent('keydown', w.textarea, { key: 'Enter', keyCode: 13, isComposing: true });
    for (const l of w.container.listeners.filter((x) => x.type === 'keydown')) l.fn(probe);
    assert.equal(probe.immediatePropagationStopped, false, 'the guard does not stop Enter');
    assert.equal(probe.defaultPrevented, false, 'the guard does not prevent Enter');
    assert.equal(w.addon.composing, false, 'and stops following the composition xterm ends for it');
    // The whole path: xterm sends the syllable and CR and prevents the key, as CoreBrowserTerminal's cancel() does.
    const w2 = world();
    typeHan(w2);
    const ev = w2.key(13, 'Enter');
    assert.equal(ev.immediatePropagationStopped, false);
    assert.equal(ev.defaultPrevented, true, 'xterm handled it and prevented its default');
    assert.deepEqual(w2.sent(), ['한', '\r']);
    assert.equal(w2.textarea.value, '', 'xterm emptied the textarea');
    assert.deepEqual(w2.synthetic, [], 'no compositionend dispatched: xterm ended its composition itself');
  });

  test('IG-07: other keys keep today\'s path — Backspace as 229, Ctrl/Alt+Backspace and Delete during a composition are not stopped', () => {
    const w = world();
    typeHan(w);
    const as229 = w.fire('keydown', { key: 'Process', keyCode: 229, isComposing: true });
    assert.equal(as229.immediatePropagationStopped, false, '229: xterm keeps composing on its own');
    for (const mods of [{ ctrlKey: true }, { altKey: true }, { metaKey: true }]) {
      const ev = w.fire('keydown', { key: 'Backspace', keyCode: 8, isComposing: true, ...mods });
      assert.equal(ev.immediatePropagationStopped, false, `Backspace with ${Object.keys(mods)[0]}`);
    }
    const del = w.fire('keydown', { key: 'Delete', keyCode: 46, isComposing: true });
    assert.equal(del.immediatePropagationStopped, false, 'Delete left alone');
  });

  test('IG-08: a keydown that says it is composing counts even without a compositionstart seen (installed mid-composition)', () => {
    const guard = createImeCompositionGuard();
    assert.equal(guard.keyDown({ key: 'Backspace', keyCode: 8, isComposing: true }).stop, true);
    assert.equal(guard.keyDown({ key: 'Backspace', keyCode: 8, isComposing: false }).stop, false);
    assert.equal(guard.keyDown({ key: 'Backspace', keyCode: 8 }).stop, false, 'no composition, no isComposing');
  });

  test('IG-09: a held Backspace the IME never answers, then a keydown that is not composing: the next Backspace reaches xterm (never held for long)', () => {
    const w = world();
    typeGa(w);
    // A compositionstart whose compositionend never reaches here.
    w.fire('compositionstart', { data: '' });
    const first = w.fire('keydown', { key: 'Backspace', keyCode: 8, isComposing: false });
    assert.equal(first.immediatePropagationStopped, true, 'held: a composition was started');
    const second = w.fire('keydown', { key: 'Backspace', keyCode: 8, isComposing: false });
    assert.equal(second.immediatePropagationStopped, false, 'no IME answer and not composing: passed on');
    // Answered by the IME, the same keydowns stay held.
    const g = createImeCompositionGuard();
    g.compositionStart();
    assert.equal(g.keyDown({ key: 'Backspace', keyCode: 8, isComposing: false }).stop, true);
    g.compositionUpdate();
    assert.equal(g.keyDown({ key: 'Backspace', keyCode: 8, isComposing: false }).stop, true, 'the IME answered the first');
    // Still composing by the browser's word: held however many go unanswered.
    assert.equal(g.keyDown({ key: 'Backspace', keyCode: 8, isComposing: true }).stop, true);
  });
});

describe('IME composition guard: a composition xterm or the browser ended without a compositionend', () => {
  test('IG-18: 한, Enter, ASCII a, Backspace (keyCode 8) — sends 한, CR, a, DEL: the Backspace after Enter is not held (review A-R1)', () => {
    const w = world();
    typeHan(w);
    w.key(13, 'Enter');
    // xterm emptied the textarea: the browser dropped its composition, with no compositionend.
    assert.equal(w.addon.composing, false, 'the guard stopped following it as Enter reached xterm');
    w.key(65, 'a');
    const bs = w.key(8, 'Backspace');
    assert.equal(bs.immediatePropagationStopped, false, 'the Backspace reaches xterm');
    assert.deepEqual(w.sent(), ['한', '\r', 'a', DEL]);
    assert.deepEqual(w.xterm.state(), { composing: false, sending: false });
    assert.deepEqual(w.synthetic, []);
  });

  test('IG-19: 한, Ctrl+C, an arrow, Backspace (keyCode 8) — sends 한, ETX, CSI D, DEL (review A-R1)', () => {
    const w = world();
    typeHan(w);
    w.key(17, 'Control', { mods: { ctrlKey: true } });
    assert.equal(w.addon.composing, true, 'Ctrl alone: xterm keeps composing, so does the guard');
    w.key(67, 'c', { mods: { ctrlKey: true } });
    assert.equal(w.addon.composing, false, 'Ctrl+C reached xterm, which ended its composition');
    w.key(37, 'ArrowLeft');
    const bs = w.key(8, 'Backspace');
    assert.equal(bs.immediatePropagationStopped, false);
    assert.deepEqual(w.sent(), ['한', '\x03', `${ESC}[D`, DEL]);
    assert.deepEqual(w.xterm.state(), { composing: false, sending: false });
  });

  test('IG-20: the rules apart — a key xterm ends its composition for clears the guard; a let-through keydown that says isComposing false clears it too; 229, CapsLock and the modifiers while composing do not', () => {
    // Rule (a): no isComposing at all, as some webviews send it.
    let g = createImeCompositionGuard();
    g.compositionStart();
    assert.equal(g.keyDown({ key: 'Enter', keyCode: 13 }).stop, false);
    assert.equal(g.composing, false, 'Enter: xterm ends its composition, so does the guard');
    assert.equal(g.keyDown({ key: 'Backspace', keyCode: 8 }).stop, false, 'the next Backspace reaches xterm');
    // xterm keeps composing through 229, CapsLock, Shift, Ctrl, Alt: so does the guard while the browser composes.
    for (const keyCode of [229, 20, 16, 17, 18]) {
      g = createImeCompositionGuard();
      g.compositionStart();
      g.keyDown({ key: 'x', keyCode, isComposing: true });
      assert.equal(g.composing, true, `keyCode ${keyCode} while composing`);
    }
    // Rule (b): a let-through keydown xterm keeps composing through, but the browser says nothing is composing.
    const ended = [];
    g = createImeCompositionGuard({ endComposition: () => ended.push(1) });
    g.compositionStart();
    assert.equal(g.keyDown({ key: 'Process', keyCode: 229, isComposing: false }).stop, false);
    assert.equal(g.composing, false, 'isComposing false: stopped following');
    assert.equal(g.keyDown({ key: 'Backspace', keyCode: 8, isComposing: false }).stop, false, 'the next Backspace reaches xterm');
    // A held Backspace during a live composition stays held.
    g = createImeCompositionGuard();
    g.compositionStart();
    assert.equal(g.keyDown({ key: 'Backspace', keyCode: 8, isComposing: true }).stop, true);
    assert.equal(g.composing, true);
    // After rule (b) xterm is still composing: a beforeinput that says not composing still ends it
    // (once this composition's edits have said composing, as Chromium's do).
    g = createImeCompositionGuard({ endComposition: () => ended.push(2) });
    g.compositionStart();
    g.inputEvent({ inputType: 'insertCompositionText', data: 'ㅎ', isComposing: true }, true);
    g.inputEvent({ inputType: 'insertCompositionText', data: 'ㅎ', isComposing: true }, false);
    g.keyDown({ key: 'Shift', keyCode: 16, isComposing: false });
    assert.equal(g.inputEvent({ inputType: 'insertText', data: 'x', isComposing: false }, true), true);
    assert.deepEqual(ended, [2]);
  });

  test('IG-21: 가 committed, ㅎ→하, a Backspace (keyCode 8) no IME answers, then another — sends 가 and one DEL; xterm finalized at once, nothing sent for the deleted syllable (review A-R2)', () => {
    const w = world();
    typeGa(w);
    w.imeKey({ composing: 'ㅎ' });
    w.imeKey({ composing: '하' });
    const first = w.key(8, 'Backspace');
    assert.equal(first.immediatePropagationStopped, true, 'held from xterm');
    assert.equal(first.defaultPrevented, false, 'not prevented: the browser deletes the syllable');
    assert.equal(w.textarea.value, '가', 'the uncommitted 하 deleted');
    assert.equal(w.synthetic.length, 1, 'one compositionend dispatched');
    assert.deepEqual([w.synthetic[0].type, w.synthetic[0].data, w.synthetic[0].isTrusted], ['compositionend', '', false]);
    assert.deepEqual(w.xterm.state(), { composing: false, sending: false }, 'xterm finalized through its own path');
    assert.deepEqual(w.sent(), ['가'], 'nothing for the deleted syllable');
    const second = w.key(8, 'Backspace');
    assert.equal(second.immediatePropagationStopped, false);
    assert.deepEqual(w.sent(), ['가', DEL], 'one DEL, no empty chunk before it');
    w.key(8, 'Backspace');
    assert.deepEqual(w.sent(), ['가', DEL, DEL], 'a third Backspace: exactly one more DEL');
    assert.equal(w.synthetic.length, 1);
  });

  test('IG-22: the compositionend is never dispatched during a live composition — beforeinput/input composing, Chromium\'s cancel, unknown isComposing, an untrusted event, nothing followed; the streams of IC-03..IC-11 dispatch none', () => {
    const ended = [];
    let g = createImeCompositionGuard({ endComposition: () => ended.push('x') });
    g.compositionStart();
    assert.equal(g.inputEvent({ inputType: 'insertCompositionText', data: 'ㅎ', isComposing: true }, true), false);
    assert.equal(g.inputEvent({ inputType: 'insertCompositionText', data: 'ㅎ', isComposing: true }, false), false);
    // Chromium's cancel (IC-06): beforeinput composing, then input not composing, then compositionend.
    assert.equal(g.inputEvent({ inputType: 'insertCompositionText', data: '', isComposing: true }, true), false);
    assert.equal(g.inputEvent({ inputType: 'deleteContentBackward', data: null, isComposing: false }, false), false, 'the cancel\'s input is not a drop');
    assert.equal(g.composing, true);
    // isComposing not given: unknown, never a drop.
    assert.equal(g.inputEvent({ inputType: 'deleteContentBackward' }, true), false);
    assert.equal(g.inputEvent({ inputType: 'deleteContentBackward' }, false), false);
    assert.deepEqual(ended, []);
    // An input with no beforeinput before it counts on its own.
    assert.equal(g.inputEvent({ inputType: 'deleteContentBackward', data: null, isComposing: false }, false), true);
    assert.deepEqual(ended, ['x']);
    // Nothing followed: typing with no composition dispatches nothing.
    g = createImeCompositionGuard({ endComposition: () => ended.push('y') });
    assert.equal(g.inputEvent({ inputType: 'insertText', data: 'a', isComposing: false }, true), false);
    assert.deepEqual(ended, ['x']);
    // The DOM side ignores an untrusted beforeinput.
    const w = world();
    typeHan(w);
    w.fire('beforeinput', { inputType: 'deleteContentBackward', data: null, isComposing: false, isTrusted: false });
    assert.equal(w.addon.composing, true, 'a script\'s event is not a drop');
    assert.deepEqual(w.synthetic, []);
    // The IG streams of every other case: no compositionend dispatched.
    const streams = {
      'IC-03': (x) => { typeHan(x); typeGeulAfter(x, '한'); },
      'IC-05': (x) => { typeHan(x); x.imeKey({ composing: '하' }); x.imeKey({ composing: '한' }); typeGeulAfter(x, '한'); },
      'IC-06': (x) => { x.imeKey({ composing: 'ㅎ' }); x.imeKey({ composing: '하' }); x.imeKey({ composing: 'ㅎ' }); x.imeKey({ composing: '' }); typeGeulFresh(x); },
      'IC-07': (x) => { typeHan(x); x.commit('한'); x.flush(); x.key(8, 'Backspace'); typeGeulFresh(x); },
      'IC-10': ic10,
      'IC-11': (x) => { typeHan(x); x.key(13, 'Enter'); typeGeulFresh(x); },
    };
    const expected = {
      'IC-03': ['한', '글'], 'IC-05': ['한', '글'], 'IC-06': ['글'], 'IC-07': ['한', DEL, '글'],
      'IC-10': ['한', `${ESC}[O`, `${ESC}[I`, '글'], 'IC-11': ['한', '\r', '글'],
    };
    for (const [id, run] of Object.entries(streams)) {
      const x = world();
      run(x);
      assert.deepEqual(x.synthetic, [], `${id}: no compositionend dispatched`);
      assert.deepEqual(x.sent(), expected[id], `${id}: bytes`);
    }
  });

  test('IG-23: a pending commit is dropped on any non-empty onData chunk, so a blur cannot send it again (review A-R7)', () => {
    const sent = [];
    const g = createImeCompositionGuard({ send: (t) => sent.push(t), defer: () => {} });
    g.compositionEnd('한');
    g.data('');
    assert.equal(g.pending, '한', 'an empty chunk is not a send');
    g.data('ㄴ'); // xterm's timeout sent from an offset: not the whole commit
    assert.equal(g.pending, '');
    assert.equal(g.blur(), '');
    assert.deepEqual(sent, []);
  });

  test('IG-24: an engine whose composition edits always say isComposing false (the WebKitGTK risk) — typing 한 sends exactly 한 and no compositionend is dispatched; rule 3 arms only after a composing edit of the same composition (review A2-1)', () => {
    // The rule apart: no composing edit seen since compositionstart, so false means nothing.
    const ended = [];
    let g = createImeCompositionGuard({ endComposition: () => ended.push('x') });
    g.compositionStart();
    assert.equal(g.inputEvent({ inputType: 'insertCompositionText', data: 'ㅎ', isComposing: false }, true), false);
    assert.equal(g.inputEvent({ inputType: 'insertCompositionText', data: 'ㅎ', isComposing: false }, false), false);
    assert.equal(g.inputEvent({ inputType: 'deleteContentBackward', data: null, isComposing: false }, false), false);
    assert.equal(g.composing, true, 'still followed');
    assert.deepEqual(ended, []);
    // A composing edit arms it for this composition; the next compositionstart disarms it.
    g.inputEvent({ inputType: 'insertCompositionText', data: 'ㅎ', isComposing: true }, false);
    g.compositionStart();
    assert.equal(g.inputEvent({ inputType: 'insertCompositionText', data: 'ㅎ', isComposing: false }, true), false, 'reset at compositionstart');
    assert.deepEqual(ended, []);
    g = createImeCompositionGuard({ endComposition: () => ended.push('y') });
    g.compositionStart();
    g.inputEvent({ inputType: 'insertCompositionText', data: 'ㅎ', isComposing: true }, false);
    assert.equal(g.inputEvent({ inputType: 'deleteContentBackward', data: null, isComposing: false }, true), true, 'armed: a drop');
    assert.deepEqual(ended, ['y']);
    // The event streams, with keydowns that say composing (WebKit derives a key's isComposing
    // from the editor's composition) and with keydowns that say false as well.
    for (const keysSayComposing of [true, false]) {
      const label = `keydowns say isComposing ${keysSayComposing && 'true while composing'}`;
      const w = world({ editsSayComposing: false, keysSayComposing });
      typeHan(w);
      assert.deepEqual(w.synthetic, [], `${label}: no compositionend while 한 is composed`);
      assert.deepEqual(w.sent(), [], `${label}: nothing sent before the commit`);
      assert.deepEqual(w.xterm.state(), { composing: true, sending: false }, `${label}: xterm still composing`);
      w.commit('한');
      w.flush();
      assert.deepEqual(w.sent(), ['한'], `${label}: exactly 한, no ㅎ or 하`);
      assert.deepEqual(w.synthetic, [], `${label}: no compositionend dispatched`);
      assert.deepEqual(w.xterm.state(), { composing: false, sending: false }, `${label}: xterm finalized by the real compositionend`);
      typeGeulFresh(w);
      assert.deepEqual(w.sent(), ['한', '글'], `${label}: the next syllable too`);
      assert.deepEqual(w.synthetic, []);
    }
  });

  test('IG-25: an orphaned xterm on the DOM path — 한 composed, the textarea emptied by a script (silent drop), keydown 229 that says isComposing false, then a trusted beforeinput insertText: one compositionend, xterm finalized, exact bytes (review A2-2)', () => {
    const w = world();
    typeHan(w);
    // A script empties the textarea: the browser drops the composition with no event.
    w.textarea.value = '';
    const key = w.fire('keydown', { key: 'Process', keyCode: 229, isComposing: false });
    assert.equal(key.immediatePropagationStopped, false, 'the key reaches xterm');
    assert.equal(w.addon.composing, false, 'the guard stops following: the browser says nothing is composing');
    assert.deepEqual(w.xterm.state(), { composing: true, sending: false }, 'xterm keeps composing through 229: orphaned');
    assert.deepEqual(w.synthetic, [], 'nothing dispatched yet');
    // The browser's own insertText, which says not composing.
    w.fire('beforeinput', { inputType: 'insertText', data: 'a', isComposing: false });
    assert.equal(w.synthetic.length, 1, 'one compositionend dispatched');
    assert.deepEqual([w.synthetic[0].type, w.synthetic[0].data, w.synthetic[0].isTrusted], ['compositionend', '', false]);
    w.textarea.imeWrite('a');
    w.textarea.selectionStart = w.textarea.selectionEnd = 1;
    w.fire('input', { inputType: 'insertText', data: 'a', isComposing: false });
    w.fire('keyup', { key: 'a', keyCode: 65, isComposing: false });
    w.flush();
    assert.deepEqual(w.xterm.state(), { composing: false, sending: false }, 'xterm finalized through its own path');
    assert.deepEqual(w.sent(), ['a'], 'exactly a: the dropped 한 is not sent, a is sent once');
    assert.equal(w.synthetic.length, 1, 'the input after it dispatches nothing more');
  });
});

describe('IME composition guard: no syllable lost when focus leaves mid-composition', () => {
  test('IG-10: IC-10 sends 한 once, before xterm\'s CSI O, then CSI I and 글', () => {
    const w = world();
    ic10(w);
    assert.deepEqual(w.sent(), ['한', `${ESC}[O`, `${ESC}[I`, '글']);
  });

  test('IG-11: the blur send happens exactly once — xterm\'s own timeout reads the emptied textarea and sends nothing', () => {
    const w = world();
    typeHan(w);
    w.blur();
    assert.deepEqual(w.sent(), ['한', `${ESC}[O`], 'sent before xterm\'s focus-out report');
    assert.ok(w.queue.length > 0, 'xterm\'s read of the textarea is still queued');
    w.flush();
    assert.deepEqual(w.sent(), ['한', `${ESC}[O`], 'nothing after xterm\'s timeout');
    w.fire('blur');
    w.flush();
    assert.deepEqual(w.sent(), ['한', `${ESC}[O`, `${ESC}[O`], 'a second blur sends no syllable');
  });

  test('IG-12: a commit xterm has already sent is not sent again at a later blur', () => {
    const w = world();
    typeHan(w);
    w.commit('한');
    w.flush();
    w.fire('blur');
    assert.deepEqual(w.sent(), ['한', `${ESC}[O`]);
  });

  test('IG-13: a blur after xterm\'s send but before the guard\'s own clear sends nothing again (xterm\'s onData is checked)', () => {
    const w = world();
    typeHan(w);
    w.commit('한');
    // The guard's outer timeout, then xterm's (which sends 한); the guard's
    // inner clear has not run yet.
    w.step(2);
    assert.deepEqual(w.sent(), ['한']);
    w.fire('blur');
    w.flush();
    assert.deepEqual(w.sent(), ['한', `${ESC}[O`]);
  });

  test('IG-14: a blur with nothing composed or committed sends only xterm\'s CSI O', () => {
    const w = world();
    w.fire('blur');
    w.flush();
    assert.deepEqual(w.sent(), [`${ESC}[O`]);
  });
});

describe('IME composition guard: installed where the macOS inline IME is not', () => {
  test('IG-15: never on macOS, never on a terminal with the inline IME (hangulImeFor)', () => {
    const term = new FakeTerm(new FakeTextarea());
    const container = new FakeContainer();
    assert.equal(installImeCompositionGuard(term, container, { mac: true }), null);
    assert.equal(container.listeners.length, 0, 'nothing added on macOS');
    assert.equal(term.addons.length, 0);
    assert.equal(imeCompositionGuardFor(term), null);

    const withIme = new FakeTerm(new FakeTextarea());
    const imeContainer = new FakeContainer();
    assert.ok(installHangulInlineIme(withIme, imeContainer, { mac: true }), 'the inline IME installs');
    const before = imeContainer.listeners.length;
    assert.equal(installImeCompositionGuard(withIme, imeContainer, { mac: false }), null);
    assert.equal(imeContainer.listeners.length, before, 'no guard listener beside the inline IME');
    assert.equal(imeCompositionGuardFor(withIme), null);
    withIme.dispose();
  });

  test('IG-16: by default it follows the platform; once per terminal, capture phase, gone with the terminal', () => {
    const plain = new FakeTerm(new FakeTextarea());
    assert.equal(Boolean(installImeCompositionGuard(plain, new FakeContainer())), !isMac, `isMac is ${isMac} in this process`);

    const term = new FakeTerm(new FakeTextarea());
    const container = new FakeContainer();
    const first = installImeCompositionGuard(term, container, { mac: false });
    const second = installImeCompositionGuard(term, container, { mac: false });
    assert.ok(first);
    assert.equal(first, second);
    assert.equal(term.addons.length, 1);
    assert.equal(imeCompositionGuardFor(term), first);
    assert.deepEqual(container.listeners.map((l) => l.type).sort(), ['beforeinput', 'blur', 'compositionend', 'compositionstart', 'compositionupdate', 'input', 'keydown']);
    assert.ok(container.listeners.every((l) => l.capture), 'capture phase, ahead of xterm');
    assert.equal(term.dataListeners.size, 1);
    term.dispose();
    assert.equal(container.listeners.length, 0);
    assert.equal(term.dataListeners.size, 0);
  });

  test('IG-17: events from elsewhere in the container are ignored', () => {
    const w = world();
    const other = new FakeTextarea();
    w.fire('compositionstart', { data: '' });
    w.fire('compositionend', { data: '한' });
    const ev = domEvent('keydown', other, { key: 'Backspace', keyCode: 8, isComposing: true });
    for (const l of w.container.listeners.filter((x) => x.type === 'keydown')) l.fn(ev);
    assert.equal(ev.immediatePropagationStopped, false);
    const blur = domEvent('blur', other);
    for (const l of w.container.listeners.filter((x) => x.type === 'blur')) l.fn(blur);
    assert.deepEqual(w.sent(), [], 'a blur elsewhere sends nothing');
  });
});
