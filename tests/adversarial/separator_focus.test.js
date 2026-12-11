/**
 * The press that left a split divider focused (bundle 3, U2-F2/F3; AC7 as
 * amended in cycle 3): see src/lib/separatorFocus.js.
 *
 * react-resizable-panels focuses a separator from its own capture
 * pointerdown on the document and never blurs it, and a focused separator
 * stops highlighting across its hit area. `installSeparatorFocusRelease(doc)`
 * remembers the focus before a press (a capture pointerdown on the window,
 * which runs before the library's) and, when the press ends (a capture
 * pointerup or pointercancel on the document), blurs the separator only if
 * this press focused it. Keyboard focus from before the press is left alone,
 * whatever the engine knows about `:focus-visible`.
 *
 * Follow-up item 5 (T-20261207-212239-fac5): after that blur the keyboard
 * goes back to the element focused before the press, when it is still in
 * the document and is not the body, a separator or a BUTTON (DV-15, DV-16);
 * a press of any mouse button is armed, as an engine may focus the separator
 * natively on a right or middle press (review-c3 R1, DV-17); and presses are
 * counted per pointerId, the release waiting for the last pointer of a
 * gesture (review-c3 R2, DV-18).
 *
 * Run on a fake window and document: listeners per target, a dispatch in the
 * browser's order (window capture, document capture, then bubble, then the
 * engine's own focus on mousedown), an `activeElement`, a `body`, and
 * elements whose `matches` knows `[data-separator]` only (it throws on
 * anything else, and logs every selector), whose `blur` counts, whose `focus`
 * logs its options, and which have a `tagName` and an `isConnected` (true
 * until a test detaches one). A stand-in for the library's pointerdown
 * focuses the separator the way the library does. DV-99 puts back the
 * globals DV-8 trapped.
 */
import { readFileSync } from 'node:fs';
import { describe, test, assert } from '../e2e/harness/testFramework.js';
import { installSeparatorFocusRelease, SEPARATOR_SELECTOR } from '../../src/lib/separatorFocus.js';

const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const SOURCE = read('../../src/lib/separatorFocus.js');
const code = (text) => text.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, '');

const captureOf = (options) => options === true || Boolean(options && options.capture);

/** Every selector a fake element was asked to match (DV-14). */
const queried = [];

/** An event target with nothing but listeners and a log of what was added and removed. */
function fakeTarget(name) {
  const target = {
    name,
    listeners: [],
    added: [],
    removed: [],
    addEventListener(type, fn, options) {
      const entry = { on: name, type, fn, capture: captureOf(options) };
      target.added.push(entry);
      target.listeners.push(entry);
    },
    removeEventListener(type, fn, options) {
      const capture = captureOf(options);
      target.removed.push({ on: name, type, fn, capture });
      const at = target.listeners.findIndex((l) => l.type === type && l.fn === fn && l.capture === capture);
      if (at !== -1) target.listeners.splice(at, 1);
    },
  };
  return target;
}

/**
 * A document and, unless `withWindow` is false, a window as its
 * `defaultView`. `dispatch` delivers an event aimed below the document as a
 * browser does: window capture, document capture, document bubble, window
 * bubble, each in the order the listeners were added; then, for a
 * pointerdown with `focuses`, the engine's own focus on mousedown (a press
 * on a text field).
 */
function fakeDocument({ withWindow = true } = {}) {
  const doc = fakeTarget('document');
  const view = withWindow ? fakeTarget('window') : null;
  doc.defaultView = view;
  doc.dispatch = (type, init = {}) => {
    const { focuses, ...rest } = init;
    const event = { type, pointerType: 'mouse', button: 0, ...rest };
    const phase = (target, capture) => {
      if (!target) return;
      for (const l of [...target.listeners]) if (l.type === type && l.capture === capture) l.fn(event);
    };
    phase(view, true);
    phase(doc, true);
    phase(doc, false);
    phase(view, false);
    if (type === 'pointerdown' && focuses) focuses.focus();
    return event;
  };
  doc.body = element(doc, 'body', {}, 'BODY');
  doc.activeElement = doc.body;
  return doc;
}

/**
 * An element of `doc`: `focus` makes it the active element, `blur` gives
 * focus back to the body. Its `matches` knows `[data-separator]` and nothing
 * else: any other selector (`:focus-visible` included) throws out of the
 * listener and fails the test. It is in the document (`isConnected`) until a
 * test sets that false, as when the pane it was in closes.
 */
function element(doc, name, attributes, tagName = 'DIV') {
  const el = {
    name,
    attributes,
    tagName,
    isConnected: true,
    blurs: 0,
    focusCalls: [],
    matches(selector) {
      queried.push(selector);
      if (selector === SEPARATOR_SELECTOR) return Object.prototype.hasOwnProperty.call(attributes, 'data-separator');
      throw new Error(`the fake element knows no selector but ${SEPARATOR_SELECTOR}: ${selector}`);
    },
    focus(options) {
      el.focusCalls.push(options);
      // As in a browser, focusing the focused element changes nothing.
      if (doc.activeElement === el) return;
      doc.activeElement = el;
      if (el.attributes['data-separator'] !== undefined) el.attributes['data-separator'] = 'focus';
    },
    blur() {
      el.blurs += 1;
      if (doc.activeElement === el) doc.activeElement = doc.body;
      if (el.attributes['data-separator'] !== undefined) el.attributes['data-separator'] = 'inactive';
    },
  };
  return el;
}

/**
 * The library's own press handling, cut down: a capture pointerdown on the
 * document that focuses the separator under the press with
 * `focusVisible: false`, for the main mouse button or any touch or pen.
 */
function libraryStandIn(doc, separator) {
  const onPointerDown = (event) => {
    if (event.pointerType === 'mouse' && event.button > 0) return;
    if (!event.overSeparator) return;
    separator.focus({ focusVisible: false, preventScroll: true });
  };
  doc.addEventListener('pointerdown', onPointerDown, true);
  doc.library = onPointerDown;
  return onPointerDown;
}

/** Keyboard focus on `el` (Tab): no pointer event at all. */
function tabTo(doc, el) {
  doc.activeElement = el;
  if (el.attributes['data-separator'] !== undefined) el.attributes['data-separator'] = 'focus';
}

/** A fake window and document with a separator, the library's press handling, and nothing of ours yet. */
function arrange(options) {
  const doc = fakeDocument(options);
  const separator = element(doc, 'separator', { 'data-separator': 'inactive', role: 'separator' });
  const textarea = element(doc, 'textarea', {}, 'TEXTAREA');
  libraryStandIn(doc, separator);
  // Only what the release adds is counted from here.
  doc.added.length = 0;
  return { doc, view: doc.defaultView, separator, textarea };
}

/** The listeners the release left on the window and the document, as `target:type`: everything not the library's. */
const oursOn = (doc) =>
  [...(doc.defaultView?.listeners ?? []), ...doc.listeners].filter((l) => l.fn !== doc.library).map((l) => `${l.on}:${l.type}${l.capture ? ':capture' : ''}`);

const THREE_LISTENERS = ['window:pointerdown:capture', 'document:pointerup:capture', 'document:pointercancel:capture'];

describe('Divider focus after a press (bundle 3, U2; amended AC7): blur only the separator the press focused', () => {
  test('DV-1: a press and release on a separator the library focused blurs it, and it reports its hover/rest state again', () => {
    const { doc, separator } = arrange();
    const uninstall = installSeparatorFocusRelease(doc);
    doc.dispatch('pointerdown', { overSeparator: true });
    // The library focused it: the stuck state.
    assert.equal(doc.activeElement, separator);
    assert.deepEqual(separator.focusCalls, [{ focusVisible: false, preventScroll: true }]);
    assert.equal(separator.attributes['data-separator'], 'focus');
    assert.equal(separator.blurs, 0, 'nothing is blurred on the press itself: the drag is starting');
    doc.dispatch('pointerup');
    assert.equal(separator.blurs, 1);
    assert.equal(doc.activeElement, doc.body);
    assert.notEqual(separator.attributes['data-separator'], 'focus');
    // A second press and release does the same: nothing is spent on the first.
    doc.dispatch('pointerdown', { overSeparator: true });
    doc.dispatch('pointerup');
    assert.equal(separator.blurs, 2);
    // And from a text field (xterm's textarea), the most common path: type, then drag a divider.
    const { doc: doc2, separator: separator2, textarea } = arrange();
    const uninstall2 = installSeparatorFocusRelease(doc2);
    textarea.focus();
    doc2.dispatch('pointerdown', { overSeparator: true });
    assert.equal(doc2.activeElement, separator2, 'setup: the library took focus from the textarea');
    doc2.dispatch('pointerup');
    assert.equal(separator2.blurs, 1);
    // Retargeted for follow-up item 5 (T-20261207-212239-fac5): up to v0.40.0
    // this asserted the body, which was the bug (the keys typed after the drag
    // went nowhere until a click). The separator is still blurred once, and the
    // focus is now checked on the textarea, by identity, as strictly as before.
    assert.equal(doc2.activeElement, textarea, 'the keyboard is back in the textarea the user was typing in');
    uninstall();
    uninstall2();
  });

  test('DV-2: keyboard focus only (Tab, then arrow keys, no pointer press) is never blurred', () => {
    const { doc, separator } = arrange();
    const uninstall = installSeparatorFocusRelease(doc);
    tabTo(doc, separator);
    for (const type of ['keydown', 'focusin', 'focus', 'keyup']) doc.dispatch(type, { key: 'ArrowLeft' });
    assert.equal(separator.blurs, 0);
    assert.equal(doc.activeElement, separator, 'the separator keeps keyboard focus, and its arrow keys');
    // The release listens to nothing a keyboard sends.
    assert.deepEqual(oursOn(doc), THREE_LISTENERS);
    uninstall();
  });

  test('DV-3: a press that ends with something other than a separator focused does nothing, and so does a release with no press', () => {
    const { doc, separator, textarea } = arrange();
    const uninstall = installSeparatorFocusRelease(doc);
    // A press on a text field: the engine focuses it.
    doc.dispatch('pointerdown', { overSeparator: false, focuses: textarea });
    assert.equal(doc.activeElement, textarea, 'setup');
    doc.dispatch('pointerup');
    assert.equal(textarea.blurs, 0);
    assert.equal(doc.activeElement, textarea);
    // Nothing focused at all (the body), before and after.
    doc.activeElement = doc.body;
    doc.dispatch('pointerdown', { overSeparator: false });
    doc.dispatch('pointerup');
    assert.equal(doc.body.blurs, 0);
    // No active element, an active element without `matches`/`blur` (an SVG
    // in an old engine, a stand-in), or one that matches but cannot blur:
    // still nothing, and nothing thrown.
    for (const odd of [null, { name: 'bare' }, { name: 'no blur', matches: () => true }]) {
      doc.dispatch('pointerdown', { overSeparator: false });
      doc.activeElement = odd;
      doc.dispatch('pointerup');
    }
    // A release with no press before it (one that began before the install):
    // nothing is known about that press, so nothing is undone.
    doc.activeElement = separator;
    doc.dispatch('pointerup');
    doc.dispatch('pointercancel');
    assert.equal(separator.blurs, 0);
    assert.equal(doc.activeElement, separator);
    uninstall();
  });

  test('DV-4: install adds exactly a capture pointerdown on the window and a capture pointerup and pointercancel on the document; uninstall removes exactly those', () => {
    const { doc, view, separator } = arrange();
    const uninstall = installSeparatorFocusRelease(doc);
    assert.deepEqual(view.added.map((l) => `${l.type}:${l.capture}`), ['pointerdown:true'], 'the pointerdown is on the window, capture, so it runs before the library\'s on the document');
    assert.deepEqual(doc.added.map((l) => `${l.type}:${l.capture}`), ['pointerup:true', 'pointercancel:true'], 'capture, so a component that stops the release cannot keep the separator focused');
    assert.deepEqual(oursOn(doc), THREE_LISTENERS);
    assert.equal(typeof uninstall, 'function');
    uninstall();
    assert.deepEqual(view.removed.map((l) => [l.type, l.fn, l.capture]), view.added.map((l) => [l.type, l.fn, l.capture]));
    assert.deepEqual(doc.removed.map((l) => [l.type, l.fn, l.capture]), doc.added.map((l) => [l.type, l.fn, l.capture]));
    assert.deepEqual(oursOn(doc), [], 'the listeners are gone');
    assert.equal(doc.listeners.length, 1, 'the library\'s own pointerdown is untouched');
    // Twice is harmless: nothing more is removed.
    uninstall();
    assert.equal(view.removed.length, 1);
    assert.equal(doc.removed.length, 2);
    // And gone means gone: a press and release now leaves the separator focused.
    doc.dispatch('pointerdown', { overSeparator: true });
    doc.dispatch('pointerup');
    assert.equal(separator.blurs, 0);
    assert.equal(doc.activeElement, separator);
  });

  // Retargeted for follow-up item 5 (review-c3 R1): the title said "arms
  // nothing", but every press is armed now (DV-17 covers a right or middle
  // press the engine focuses). What this case checks is unchanged, and every
  // assertion stays: such a press that focuses nothing blurs nothing.
  test('DV-5: a non-main press that focuses nothing blurs nothing; a main press ending in a chord is still released', () => {
    const { doc, separator } = arrange();
    const uninstall = installSeparatorFocusRelease(doc);
    // Keyboard focus, then a right or middle click elsewhere, or on the
    // separator: the library does not focus for it, and the keyboard focus stays.
    tabTo(doc, separator);
    for (const button of [1, 2]) {
      for (const overSeparator of [false, true]) {
        doc.dispatch('pointerdown', { button, overSeparator });
        doc.dispatch('pointerup', { button });
      }
    }
    assert.equal(separator.blurs, 0);
    assert.equal(doc.activeElement, separator);
    // A right press after the separator lost focus: nothing is focused, nothing blurred.
    separator.blur();
    doc.dispatch('pointerdown', { button: 2, overSeparator: true });
    doc.dispatch('pointerup', { button: 2 });
    assert.equal(doc.activeElement, doc.body);
    assert.equal(separator.blurs, 1, 'only the setup blur');
    // A main press on the separator whose release reports another button (the
    // right one went down during the drag and came up last): the press is the
    // main button's, and the separator it focused is blurred.
    doc.dispatch('pointerdown', { overSeparator: true });
    doc.dispatch('pointerup', { button: 2 });
    assert.equal(separator.blurs, 2);
    assert.equal(doc.activeElement, doc.body);
    uninstall();
  });

  test('DV-6: a touch or pen press on a separator is released like a mouse one', () => {
    for (const pointerType of ['touch', 'pen']) {
      const { doc, separator } = arrange();
      const uninstall = installSeparatorFocusRelease(doc);
      doc.dispatch('pointerdown', { pointerType, overSeparator: true });
      assert.equal(doc.activeElement, separator, `${pointerType}: setup`);
      doc.dispatch('pointerup', { pointerType });
      assert.equal(separator.blurs, 1, pointerType);
      assert.equal(doc.activeElement, doc.body, pointerType);
      uninstall();
    }
  });

  test('DV-7: no document (a server render, a test without one) installs nothing and returns a harmless uninstall', () => {
    for (const doc of [null, undefined, {}, { addEventListener: 'not a function' }]) {
      const uninstall = installSeparatorFocusRelease(doc);
      assert.equal(typeof uninstall, 'function');
      uninstall();
      uninstall();
    }
  });

  // DV-8 traps these; DV-99 checks they are back.
  const TRAPPED = ['document', 'window', 'navigator'];
  const before = Object.fromEntries(TRAPPED.map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));

  test('DV-8: importing the module touches no DOM global; its code names none', async () => {
    const touched = [];
    const trapped = [];
    try {
      for (const name of TRAPPED) {
        if (before[name] && !before[name].configurable) continue;
        Object.defineProperty(globalThis, name, {
          configurable: true,
          get() {
            touched.push(name);
            return undefined;
          },
        });
        trapped.push(name);
      }
      assert.ok(trapped.includes('document') && trapped.includes('window'), `setup: could not trap ${TRAPPED.filter((n) => !trapped.includes(n)).join(', ')}`);
      const fresh = await import(new URL(`../../src/lib/separatorFocus.js?dv-8=${Date.now()}`, import.meta.url).href);
      assert.equal(typeof fresh.installSeparatorFocusRelease, 'function');
      // And installing it on a fake document reads only that document and its own window.
      const { doc } = arrange();
      const uninstall = fresh.installSeparatorFocusRelease(doc);
      doc.dispatch('pointerdown', { overSeparator: true });
      doc.dispatch('pointerup');
      uninstall();
      assert.deepEqual(touched, []);
    } finally {
      for (const name of trapped) {
        if (before[name]) Object.defineProperty(globalThis, name, before[name]);
        else delete globalThis[name];
      }
    }
    const moduleCode = code(SOURCE);
    for (const name of ['document', 'window', 'navigator', 'globalThis', 'self']) {
      assert.ok(!new RegExp(`\\b${name}\\b`).test(moduleCode), `separatorFocus.js names ${name}`);
    }
    // The selector is the attribute the library puts on every separator.
    assert.equal(SEPARATOR_SELECTOR, '[data-separator]');
  });

  test('DV-9: PanelLayout installs it once, from a mount-only effect that returns the uninstall', () => {
    const layout = code(read('../../src/components/layout/PanelLayout.jsx'));
    assert.match(layout, /import \{ installSeparatorFocusRelease \} from '\.\.\/\.\.\/lib\/separatorFocus\.js';/);
    assert.equal((layout.match(/installSeparatorFocusRelease\(/g) ?? []).length, 1);
    assert.match(layout, /useEffect\(\(\) => \{\s*if \(typeof document === 'undefined'\) return undefined;\s*return installSeparatorFocusRelease\(document\);\s*\}, \[\]\);/);
  });

  test('DV-10: a Tab-focused separator is not blurred when a press elsewhere that moves no focus ends (A-R4)', () => {
    const { doc, separator, textarea } = arrange();
    const uninstall = installSeparatorFocusRelease(doc);
    tabTo(doc, separator);
    // A ContextMenu item, the strip overlay, a Dismiss: the press keeps focus
    // where it is, and its release reaches our listener all the same.
    for (const pointerType of ['mouse', 'touch', 'pen']) {
      doc.dispatch('pointerdown', { pointerType, overSeparator: false });
      doc.dispatch('pointerup', { pointerType });
      assert.equal(separator.blurs, 0, pointerType);
      assert.equal(doc.activeElement, separator, `${pointerType}: the separator keeps keyboard focus, and its arrow keys`);
      assert.equal(separator.attributes['data-separator'], 'focus', pointerType);
    }
    // A press on a text field takes the focus itself; nothing is blurred by us.
    doc.dispatch('pointerdown', { overSeparator: false, focuses: textarea });
    doc.dispatch('pointerup');
    assert.equal(doc.activeElement, textarea);
    assert.equal(separator.blurs, 0);
    assert.equal(textarea.blurs, 0);
    // Then a press on the separator focuses it the library's way: that one
    // is blurred on release (DV-1).
    doc.dispatch('pointerdown', { overSeparator: true });
    assert.equal(doc.activeElement, separator);
    doc.dispatch('pointerup');
    assert.equal(separator.blurs, 1);
    // Retargeted for follow-up item 5 (T-20261207-212239-fac5): the textarea
    // had the keyboard before this press, so the keyboard goes back to it
    // (DV-15); up to v0.40.0 this asserted the body. Same strength: one
    // element, by identity.
    assert.equal(doc.activeElement, textarea);
    uninstall();
  });

  test('DV-11: a Tab-focused separator pressed and dragged keeps keyboard focus after the release (R2, by design)', () => {
    for (const pointerType of ['mouse', 'touch', 'pen']) {
      const { doc, separator } = arrange();
      const uninstall = installSeparatorFocusRelease(doc);
      tabTo(doc, separator);
      doc.dispatch('pointerdown', { pointerType, overSeparator: true });
      assert.equal(separator.focusCalls.length, 1, `${pointerType}: setup: the library focused it again (a no-op)`);
      for (const type of ['pointermove', 'pointerup']) doc.dispatch(type, { pointerType });
      assert.equal(separator.blurs, 0, `${pointerType}: the user chose keyboard focus, and the press did not move it`);
      assert.equal(doc.activeElement, separator, pointerType);
      // A second drag of it, still focused from the keyboard: the same.
      doc.dispatch('pointerdown', { pointerType, overSeparator: true });
      doc.dispatch('pointerup', { pointerType });
      assert.equal(separator.blurs, 0, pointerType);
      assert.equal(doc.activeElement, separator, pointerType);
      uninstall();
    }
  });

  test('DV-12: a pointercancel ends a focusing press like a pointerup, and the press is forgotten after either', () => {
    for (const pointerType of ['touch', 'pen', 'mouse']) {
      const { doc, separator } = arrange();
      const uninstall = installSeparatorFocusRelease(doc);
      doc.dispatch('pointerdown', { pointerType, overSeparator: true });
      assert.equal(doc.activeElement, separator, `${pointerType}: setup`);
      // The engine took the pointer over (a touch that became a scroll).
      doc.dispatch('pointercancel', { pointerType });
      assert.equal(separator.blurs, 1, pointerType);
      assert.equal(doc.activeElement, doc.body, pointerType);
      // Forgotten: a stray release after the cancel, with the separator now
      // focused from the keyboard, undoes nothing.
      tabTo(doc, separator);
      doc.dispatch('pointerup', { pointerType });
      doc.dispatch('pointercancel', { pointerType });
      assert.equal(separator.blurs, 1, `${pointerType}: the keyboard focus after the cancel stays`);
      assert.equal(doc.activeElement, separator, pointerType);
      uninstall();
    }
  });

  test('DV-13: a document with no window falls back to a capture pointerdown on the document', () => {
    for (const shape of ['no defaultView', 'a defaultView without addEventListener']) {
      const doc = fakeDocument({ withWindow: false });
      if (shape !== 'no defaultView') doc.defaultView = { name: 'odd window' };
      const separator = element(doc, 'separator', { 'data-separator': 'inactive' });
      // Installed before the library, as when PanelLayout mounts before a group.
      const uninstall = installSeparatorFocusRelease(doc);
      assert.deepEqual(doc.added.map((l) => `${l.type}:${l.capture}`), ['pointerdown:true', 'pointerup:true', 'pointercancel:true'], shape);
      libraryStandIn(doc, separator);
      doc.dispatch('pointerdown', { overSeparator: true });
      doc.dispatch('pointerup');
      assert.equal(separator.blurs, 1, `${shape}: the separator the press focused is blurred`);
      tabTo(doc, separator);
      doc.dispatch('pointerdown', { overSeparator: false });
      doc.dispatch('pointerup');
      assert.equal(doc.activeElement, separator, `${shape}: keyboard focus stays`);
      uninstall();
      assert.deepEqual(doc.removed.map((l) => `${l.type}:${l.capture}`), ['pointerdown:true', 'pointerup:true', 'pointercancel:true'], shape);
      assert.deepEqual(doc.listeners.map((l) => l.fn), [doc.library], `${shape}: only the library's listener is left`);
    }
    // Installed after the library on a document with no window, the
    // pointerdown runs after the library's focus: the pressed separator counts
    // as focused before, and is kept (the doc block says so). The failure is
    // the old stuck highlight, never a lost keyboard focus.
    const { doc, separator } = arrange({ withWindow: false });
    const uninstall = installSeparatorFocusRelease(doc);
    doc.dispatch('pointerdown', { overSeparator: true });
    doc.dispatch('pointerup');
    assert.equal(separator.blurs, 0);
    assert.equal(doc.activeElement, separator);
    uninstall();
  });

  test('DV-14: the rule never asks :focus-visible (or any selector but [data-separator]), and the code names no focus-visible', () => {
    queried.length = 0;
    const { doc, separator, textarea } = arrange();
    const uninstall = installSeparatorFocusRelease(doc);
    // Every path: a focusing press, a cancel, a Tab-focused press elsewhere and on it, a text field.
    doc.dispatch('pointerdown', { overSeparator: true });
    doc.dispatch('pointerup');
    doc.dispatch('pointerdown', { overSeparator: true });
    doc.dispatch('pointercancel');
    tabTo(doc, separator);
    doc.dispatch('pointerdown', { overSeparator: false });
    doc.dispatch('pointerup');
    doc.dispatch('pointerdown', { overSeparator: true });
    doc.dispatch('pointerup');
    doc.dispatch('pointerdown', { overSeparator: false, focuses: textarea });
    doc.dispatch('pointerup');
    uninstall();
    assert.equal(separator.blurs, 2, 'setup: the two focusing presses were released');
    assert.ok(queried.length > 0, 'setup: the rule asked something');
    assert.deepEqual([...new Set(queried)], [SEPARATOR_SELECTOR], `asked: ${[...new Set(queried)].join(', ')}`);
    assert.ok(!/focus-?visible/i.test(code(SOURCE)), 'separatorFocus.js still uses :focus-visible or focusVisible');
  });

  test('DV-15: a press on a separator the library focused, from a text field, gives the keyboard back to that field on release (item 5)', () => {
    const runs = [
      ['mouse', 'pointerup', undefined],
      ['mouse', 'pointerup', 1],
      ['touch', 'pointerup', 7],
      ['pen', 'pointerup', 3],
      ['mouse', 'pointercancel', undefined],
      ['touch', 'pointercancel', 8],
    ];
    for (const [pointerType, end, pointerId] of runs) {
      const where = `${pointerType} ${end}${pointerId === undefined ? ' (no pointerId)' : ` #${pointerId}`}`;
      const { doc, separator, textarea } = arrange();
      const uninstall = installSeparatorFocusRelease(doc);
      // Typing in a terminal: xterm's helper textarea has the keyboard.
      textarea.focus();
      doc.dispatch('pointerdown', { pointerType, pointerId, overSeparator: true });
      assert.equal(doc.activeElement, separator, `${where}: setup: the library took the focus from the textarea`);
      assert.equal(textarea.focusCalls.length, 1, `${where}: nothing is focused back on the press itself: the drag is starting`);
      doc.dispatch('pointermove', { pointerType, pointerId });
      doc.dispatch(end, { pointerType, pointerId });
      assert.equal(separator.blurs, 1, `${where}: the separator is blurred exactly once`);
      assert.notEqual(separator.attributes['data-separator'], 'focus', where);
      assert.equal(doc.activeElement, textarea, `${where}: the keyboard is back in the textarea`);
      assert.deepEqual(textarea.focusCalls.slice(1), [{ preventScroll: true }], `${where}: focused back once, without scrolling`);
      // Nothing is left armed: a stray release afterwards changes nothing.
      doc.dispatch('pointerup', { pointerType, pointerId });
      assert.equal(separator.blurs, 1, where);
      assert.equal(textarea.focusCalls.length, 2, where);
      assert.equal(doc.activeElement, textarea, where);
      uninstall();
    }
  });

  test('DV-16: the keyboard goes back only to an element still in the document that is not the body, a separator or a BUTTON; otherwise focus stays on the body', () => {
    const cases = [
      // Nothing focused before the press.
      ['the body', () => null],
      // The pane it was in closed during the drag.
      ['a textarea no longer in the document', ({ textarea }) => {
        textarea.focus();
        return () => {
          textarea.isConnected = false;
        };
      }],
      // A divider tabbed to, then another one dragged: the drag moved the keyboard off the first.
      ['another separator', ({ doc, other }) => {
        tabTo(doc, other);
        return null;
      }],
      // A button focused by its own click is no place to type.
      ['a BUTTON', ({ button }) => {
        button.focus();
        return null;
      }],
    ];
    for (const [where, focusFirst] of cases) {
      const { doc, separator, textarea } = arrange();
      const other = element(doc, 'other separator', { 'data-separator': 'inactive' });
      const button = element(doc, 'button', {}, 'BUTTON');
      const all = [doc.body, separator, textarea, other, button];
      const uninstall = installSeparatorFocusRelease(doc);
      const duringDrag = focusFirst({ doc, textarea, other, button });
      doc.dispatch('pointerdown', { overSeparator: true });
      assert.equal(doc.activeElement, separator, `${where}: setup: the library focused the separator`);
      if (duringDrag) duringDrag();
      const calls = all.map((el) => el.focusCalls.length);
      doc.dispatch('pointerup');
      assert.equal(separator.blurs, 1, `${where}: the separator the press focused is blurred`);
      assert.equal(doc.activeElement, doc.body, `${where}: the focus stays on the body`);
      assert.deepEqual(all.map((el) => el.focusCalls.length), calls, `${where}: nothing else is focused`);
      assert.equal(other.blurs, 0, `${where}: no other separator is blurred`);
      uninstall();
    }
    // Something else took the focus as the separator let it go (a blur
    // handler): it keeps it, and the textarea is not focused over it.
    const { doc, separator, textarea } = arrange();
    const panel = element(doc, 'panel', {});
    const blur = separator.blur;
    separator.blur = () => {
      blur();
      panel.focus();
    };
    const uninstall = installSeparatorFocusRelease(doc);
    textarea.focus();
    doc.dispatch('pointerdown', { overSeparator: true });
    doc.dispatch('pointerup');
    assert.equal(separator.blurs, 1, 'a blur handler: setup');
    assert.equal(doc.activeElement, panel, 'a blur handler: what it focused keeps the focus');
    assert.equal(textarea.focusCalls.length, 1, 'a blur handler: the textarea is not focused over it');
    uninstall();
  });

  test('DV-17: a right or middle press that the engine focuses natively on the separator is released like a main one, and the keyboard goes back (review-c3 R1)', () => {
    for (const button of [2, 1]) {
      const where = `button ${button}`;
      const { doc, separator, textarea } = arrange();
      const uninstall = installSeparatorFocusRelease(doc);
      textarea.focus();
      // The library ignores the button; the engine focuses the tabIndex=0
      // separator on its own mousedown.
      doc.dispatch('pointerdown', { button, overSeparator: true, focuses: separator });
      assert.equal(doc.activeElement, separator, `${where}: setup: the engine focused the separator`);
      assert.deepEqual(separator.focusCalls, [undefined], `${where}: setup: the engine's focus, not the library's`);
      doc.dispatch('pointerup', { button });
      assert.equal(separator.blurs, 1, `${where}: the separator the press focused is blurred`);
      assert.equal(doc.activeElement, textarea, `${where}: the keyboard is back in the textarea`);
      assert.deepEqual(textarea.focusCalls.slice(1), [{ preventScroll: true }], where);
      // From the body: blurred, and the focus stays on the body.
      textarea.blur();
      doc.dispatch('pointerdown', { button, overSeparator: true, focuses: separator });
      doc.dispatch('pointerup', { button });
      assert.equal(separator.blurs, 2, `${where}: from the body`);
      assert.equal(doc.activeElement, doc.body, `${where}: from the body`);
      // Tabbed to, then such a press on it: the keyboard focus stays (DV-2, DV-11).
      tabTo(doc, separator);
      doc.dispatch('pointerdown', { button, overSeparator: true, focuses: separator });
      doc.dispatch('pointerup', { button });
      assert.equal(separator.blurs, 2, `${where}: a Tab-focused separator keeps its focus`);
      assert.equal(doc.activeElement, separator, `${where}: a Tab-focused separator keeps its focus`);
      uninstall();
    }
  });

  test('DV-18: presses are counted per pointerId: a second finger never resets the focus before, and the release waits for the last pointer (review-c3 R2)', () => {
    const touch = (pointerId, isPrimary, more = {}) => ({ pointerType: 'touch', pointerId, isPrimary, ...more });
    {
      // AC4: the first finger elsewhere, the second on the separator; the first lifts, then the second.
      const { doc, separator, textarea } = arrange();
      const uninstall = installSeparatorFocusRelease(doc);
      textarea.focus();
      doc.dispatch('pointerdown', touch(11, true, { overSeparator: false }));
      assert.equal(doc.activeElement, textarea, 'setup: the first finger moved no focus');
      doc.dispatch('pointerdown', touch(12, false, { overSeparator: true }));
      assert.equal(doc.activeElement, separator, 'setup: the library focused the separator under the second finger');
      // The end of a pointer that never went down here changes nothing.
      doc.dispatch('pointerup', touch(99, false));
      doc.dispatch('pointerup', touch(11, true));
      assert.equal(separator.blurs, 0, 'the first finger lifted while the second still drags: nothing is blurred yet');
      assert.equal(doc.activeElement, separator, 'the first finger lifted: the separator is still focused');
      assert.equal(textarea.focusCalls.length, 1, 'the first finger lifted: nothing is focused back yet');
      doc.dispatch('pointerup', touch(12, false));
      assert.equal(separator.blurs, 1, 'the last finger lifted: the separator is blurred');
      assert.equal(doc.activeElement, textarea, 'the keyboard is back where it was before the first touch');
      assert.deepEqual(textarea.focusCalls.slice(1), [{ preventScroll: true }]);
      uninstall();
    }
    {
      // The first finger on the separator, a second elsewhere, cancelled
      // first: the focus before is still the one from before the first finger.
      const { doc, separator, textarea } = arrange();
      const uninstall = installSeparatorFocusRelease(doc);
      textarea.focus();
      doc.dispatch('pointerdown', touch(21, true, { overSeparator: true }));
      assert.equal(doc.activeElement, separator, 'setup: the library focused the separator under the first finger');
      doc.dispatch('pointerdown', touch(22, false, { overSeparator: false }));
      doc.dispatch('pointercancel', touch(22, false));
      assert.equal(separator.blurs, 0, 'the second finger was cancelled while the first still drags');
      assert.equal(doc.activeElement, separator);
      doc.dispatch('pointerup', touch(21, true));
      assert.equal(separator.blurs, 1, 'the first finger lifted last: the separator is blurred');
      assert.equal(doc.activeElement, textarea, 'and the keyboard is back in the textarea, not kept on the separator');
      uninstall();
    }
    {
      // An end that never reached us cannot hold the rule off.
      const { doc, separator, textarea } = arrange();
      const uninstall = installSeparatorFocusRelease(doc);
      textarea.focus();
      // A finger whose end was lost; the next first finger (primary) drops it.
      doc.dispatch('pointerdown', touch(31, true, { overSeparator: false }));
      doc.dispatch('pointerdown', touch(32, true, { overSeparator: true }));
      doc.dispatch('pointerup', touch(32, true));
      assert.equal(separator.blurs, 1, 'a lost finger: the next gesture is released');
      assert.equal(doc.activeElement, textarea, 'a lost finger: the keyboard is back in the textarea');
      // A mouse press whose release was lost, then Tab to the separator and a
      // press on it: the same pointer going down again starts afresh, so the
      // focus before is the Tab focus, and it stays. Both as an engine sends
      // it (a pointerId, primary) and with neither (the anonymous pointer of
      // an old engine or a fake, which re-arms on every press as before).
      for (const [shape, ids] of [['a mouse', { pointerId: 1, isPrimary: true }], ['no pointerId', {}]]) {
        textarea.focus();
        doc.dispatch('pointerdown', { ...ids, overSeparator: false });
        tabTo(doc, separator);
        doc.dispatch('pointerdown', { ...ids, overSeparator: true });
        doc.dispatch('pointerup', { ...ids });
        assert.equal(separator.blurs, 1, `${shape}, a lost release: the Tab-focused separator is not blurred`);
        assert.equal(doc.activeElement, separator, `${shape}, a lost release: the separator keeps its keyboard focus`);
      }
      uninstall();
    }
  });

  test('DV-99: teardown \u{2014} the DOM globals as the next suite expects', () => {
    for (const name of TRAPPED) {
      assert.deepEqual(Object.getOwnPropertyDescriptor(globalThis, name), before[name], `${name} is not back`);
    }
  });
});
