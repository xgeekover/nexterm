/**
 * Toasts (bundle 3, U6-F1/F2): src/stores/toastStore.js and
 * src/components/common/ToastHost.jsx.
 *
 * The store runs on fake timers handed in (`fakeTimers`, through
 * `setToastTimers`), which count the timers alive and fire them as the clock
 * is moved on, so no real timer is ever set and nothing waits 3 s. Every case
 * ends with `resetToasts`, and TO-99 checks the store is back as it started.
 * The host is mounted with real React on the hand-written page of
 * react_page.js (TO-9, TO-10, TO-11): what focus, a press on Dismiss, a window
 * resize and a notice's size do is out of reach of a server render. The page
 * lays nothing out, so TO-11 gives it a window width and stand-in notices
 * with a height, and a ResizeObserver of its own (put back afterwards, TO-99
 * checks). RN-239 (tests/render/runner.js) draws it in the app and reads
 * index.css.
 *
 * Taking an error down from the keyboard (follow-up item 2, after v0.40.0):
 * TO-13 the store's two actions, TO-14 Escape through the keybinding table
 * with the context useKeybindings builds — its lines for the fields the
 * 'escape' command reads are pinned, and the palette's own Escape (which
 * comes first) is played before the window's listener. TO-15 the bell's list
 * open: its own window listener and the hook's, in both orders, the list
 * still in the page or already gone. The palette's Dismiss Error Toasts entry
 * is PM-21 (palette_mounted.test.js).
 */
import { build } from 'esbuild';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import React from 'react';
import { readFileSync } from 'node:fs';
import { describe, test, assert } from '../e2e/harness/testFramework.js';
import { dispatch, onPage } from './react_page.js';
import { COMMANDS, DEFAULT_RESOLVED, bellListOpen, dispatchKeydown, dispatchKeydownCapture } from '../../src/lib/keybindings.js';
import { dialogOnScreen, menuOnScreen } from '../../src/lib/workspaceFocus.js';
import { MAX_TOASTS, TOAST_MS, resetToasts, setToastTimers, useToastStore } from '../../src/stores/toastStore.js';
import { useEditorStore } from '../../src/stores/editorStore.js';
import { useTerminalStore } from '../../src/stores/terminalStore.js';

// ---- The host, bundled ---------------------------------------------------------
//
// Node cannot import a .jsx file, so ToastHost is bundled with esbuild and
// imported from a data: URL, as in confirm_dialog.test.js. React, lucide and
// the stores stay outside the bundle: the stores it reads must be the very
// ones this suite sets, not copies of them.

const COMMON_DIR = fileURLToPath(new URL('../../src/components/common/', import.meta.url));
const REAL = new Set(['react', 'react/jsx-runtime', 'lucide-react']);

let loading = null;
function loadHost() {
  loading ??= build({
    stdin: { contents: "export * from './ToastHost.jsx';", resolveDir: COMMON_DIR, sourcefile: 'toast-host-under-test.js', loader: 'js' },
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'neutral',
    jsx: 'automatic',
    logLevel: 'silent',
    plugins: [
      {
        name: 'real-modules',
        setup(b) {
          b.onResolve({ filter: /\/stores\/\w+Store\.js$/ }, (args) => ({
            path: pathToFileURL(resolve(args.resolveDir || dirname(args.importer), args.path)).href,
            external: true,
          }));
          b.onResolve({ filter: /.*/ }, (args) =>
            REAL.has(args.path) ? { path: import.meta.resolve(args.path), external: true } : undefined
          );
        },
      },
    ],
  }).then(({ outputFiles }) => import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].text).toString('base64')}`));
  return loading;
}

/**
 * Timers on a clock of their own: `live` is how many are set and not yet
 * fired or cleared, `delays` every delay asked for, `cleared` every handle
 * cleared, `advance(ms)` moves the clock on, firing each timer due on the
 * way, earliest first.
 */
function fakeTimers() {
  let now = 0;
  let nextId = 1;
  const timers = new Map();
  const delays = [];
  const cleared = [];
  return {
    setTimeout: (fn, ms) => {
      const id = nextId++;
      delays.push(ms);
      timers.set(id, { fn, at: now + ms });
      return id;
    },
    clearTimeout: (id) => {
      cleared.push(id);
      timers.delete(id);
    },
    get live() {
      return timers.size;
    },
    delays,
    cleared,
    advance(ms) {
      const target = now + ms;
      for (;;) {
        let due = null;
        for (const [id, timer] of timers) if (timer.at <= target && (!due || timer.at < due[1].at)) due = [id, timer];
        if (!due) break;
        timers.delete(due[0]);
        now = due[1].at;
        due[1].fn();
      }
      now = target;
    },
  };
}

/** What was there before TO-11 put in its ResizeObserver: TO-99 checks it is back. */
const RESIZE_OBSERVER_BEFORE = Object.getOwnPropertyDescriptor(globalThis, 'ResizeObserver');

/**
 * A ResizeObserver for one case, installed as the global: `live` the ones
 * observing something and not disconnected, `fire()` calls every live one's
 * callback as a notice's resize would. `restore()` puts the global back.
 */
function fakeResizeObservers() {
  const all = [];
  class FakeResizeObserver {
    constructor(callback) {
      this.callback = callback;
      this.targets = [];
      this.disconnected = false;
      all.push(this);
    }
    observe(target) {
      this.targets.push(target);
    }
    unobserve(target) {
      this.targets = this.targets.filter((t) => t !== target);
    }
    disconnect() {
      this.targets = [];
      this.disconnected = true;
    }
  }
  Object.defineProperty(globalThis, 'ResizeObserver', { value: FakeResizeObserver, configurable: true, writable: true });
  return {
    all,
    get live() {
      return all.filter((o) => !o.disconnected && o.targets.length > 0);
    },
    fire() {
      for (const o of all) if (!o.disconnected) o.callback([], o);
    },
    restore() {
      if (RESIZE_OBSERVER_BEFORE) Object.defineProperty(globalThis, 'ResizeObserver', RESIZE_OBSERVER_BEFORE);
      else delete globalThis.ResizeObserver;
    },
  };
}


// ---- Escape, as the window's listeners take it (TO-14) --------------------------

/** An element as the keybindings ask one: inside the containers named (`closest`). */
const inside = (...containers) => ({ closest: (selector) => (containers.includes(selector) ? {} : null) });

/** A keydown of Escape on `target`, recording whether it was stopped. */
function escapeOn(target) {
  const e = {
    type: 'keydown',
    key: 'Escape',
    code: 'Escape',
    shiftKey: false,
    ctrlKey: false,
    altKey: false,
    metaKey: false,
    repeat: false,
    isComposing: false,
    target,
    defaultPrevented: false,
    stopped: false,
    preventDefault() {
      e.defaultPrevented = true;
    },
    stopPropagation() {
      e.stopped = true;
    },
  };
  return e;
}

/** A document for dialogOnScreen, menuOnScreen and bellListOpen: one shown element when `open`. */
const docWith = (open) => {
  const el = { isConnected: true, getClientRects: () => [{}], closest: () => null };
  return {
    querySelectorAll: () => (open ? [el] : []),
    querySelector: () => (open ? el : null),
  };
};

/**
 * The context useKeybindings' `contextFor` builds for `e`: the fields the
 * 'escape' command and the table read, made the way the hook makes them
 * (TO-14 pins the hook's lines). `ui` holds what is on screen: the palette as
 * the hook's listener last saw it, a dialog, a menu.
 */
function contextFor(e, ui) {
  return {
    bindings: DEFAULT_RESOLVED,
    isMod: false,
    isInMonacoEditor: Boolean(e.target?.closest?.('.monaco-editor')),
    isInTerminal: Boolean(e.target?.closest?.('.xterm')),
    blockReload: true,
    isWindows: false,
    modalOpen: () => false,
    isDialogOpen: () => dialogOnScreen(docWith(ui.dialog)),
    isMenuOpen: () => menuOnScreen(docWith(ui.menu)),
    isBellListOpen: () => bellListOpen(docWith(ui.bell)),
    defaultPrevented: Boolean(e.defaultPrevented),
    dismissNewestErrorToast: () => useToastStore.getState().dismissNewestError(),
    isCommandPaletteOpen: ui.palette,
    setCommandPaletteOpen: (open) => {
      ui.palette = open;
      ui.paletteClosed += 1;
    },
  };
}

/**
 * Escape pressed on `target`: the hook's capture listener, then `onTheWay`
 * (the handler of the field that has focus, which React runs below the
 * window), then the hook's bubble listener — each with a context made for
 * that moment, as the hook makes one per listener call.
 */
function pressEscape(target, ui, onTheWay = null) {
  const e = escapeOn(target);
  const captured = dispatchKeydownCapture(e, contextFor(e, ui));
  if (e.stopped) return { e, captured, fired: undefined };
  onTheWay?.(e);
  if (e.stopped) return { e, captured, fired: undefined };
  return { e, captured, fired: dispatchKeydown(e, contextFor(e, ui)) };
}

const screen = (extra = {}) => ({ palette: false, dialog: false, menu: false, bell: false, paletteClosed: 0, bellClosed: 0, ...extra });

/**
 * The bell's list's own keydown listener on the window (NotificationCenter.jsx
 * `onKey`, TO-15 pins its lines): on Escape it takes the key, and closes the
 * list. `setOpen(false)` is a discrete update, which React 18 commits in a
 * microtask, and a real keypress runs microtasks between one listener and the
 * next — so with `goneAtOnce` the list is already out of the page when the
 * next listener asks; without, it is still there.
 */
const bellListener = (ui, goneAtOnce) => (e) => {
  if (e.key !== 'Escape') return;
  e.preventDefault();
  ui.bellClosed += 1;
  if (goneAtOnce) ui.bell = false;
};

/**
 * Escape on `target` with the window's two bubble listeners in `order`: the
 * hook's ('hook') and the bell list's ('bell'). Which runs first is the order
 * they were added in: the list adds its own as it opens, and the hook adds
 * its own again whenever what it reads changes (the palette opening, another
 * editor tab), so either can come first. The hook's capture listener first.
 */
function pressEscapeWithBell(target, ui, order, goneAtOnce) {
  const e = escapeOn(target);
  dispatchKeydownCapture(e, contextFor(e, ui));
  let fired;
  for (const who of order) {
    if (who === 'hook') fired = dispatchKeydown(e, contextFor(e, ui));
    else if (ui.bell) bellListener(ui, goneAtOnce)(e);
  }
  return { e, fired };
}

const store = () => useToastStore.getState();
const texts = () => store().toasts.map((t) => t.text);
const START = { ...useToastStore.getState() };

/**
 * A case that ends clean whether it passes or fails (the framework runs no
 * afterEach after a failure): no toast, no timer, the global timers back and
 * no corner notice, so a failing case cannot leak into the next one or into
 * the suites after this one.
 */
const cleanly = (body) => async () => {
  try {
    await body();
  } finally {
    resetToasts();
    useEditorStore.setState({ openFailure: null });
    useTerminalStore.setState({ agentHistoryNotice: null });
  }
};

/** Fake timers installed for one case; `resetToasts` (in `cleanly`) puts the real ones back. */
function onFakeTime() {
  const time = fakeTimers();
  setToastTimers(time);
  return time;
}

describe('Toasts (bundle 3, U6)', () => {
  test('TO-1: a confirmation is up until TOAST_MS (3000) and then taken away, by one timer of TOAST_MS', cleanly(() => {
    assert.equal(TOAST_MS, 3000);
    const time = onFakeTime();
    const id = store().show({ text: 'Path copied' });
    assert.equal(typeof id, 'number');
    assert.deepEqual(store().toasts, [{ id, kind: 'confirm', text: 'Path copied' }], 'the default kind is a confirmation');
    assert.deepEqual(time.delays, [TOAST_MS]);
    time.advance(TOAST_MS - 1);
    assert.deepEqual(texts(), ['Path copied'], 'still up 1 ms before TOAST_MS');
    time.advance(1);
    assert.deepEqual(store().toasts, [], 'gone at TOAST_MS');
    assert.equal(time.live, 0, 'no timer left behind');
  }));

  test('TO-2: an error is never taken away by a timer, however long it is up; dismiss takes it away', cleanly(() => {
    const time = onFakeTime();
    const id = store().show({ kind: 'error', text: 'Path not copied' });
    assert.deepEqual(store().toasts, [{ id, kind: 'error', text: 'Path not copied' }]);
    assert.equal(time.live, 0, 'an error sets no timer');
    time.advance(TOAST_MS * 100);
    assert.deepEqual(texts(), ['Path not copied'], 'still up after 300 s');
    store().dismiss(id);
    assert.deepEqual(store().toasts, []);
  }));

  test('TO-3: dismissing a confirmation early clears its timer; a dismiss of an unknown id changes nothing', cleanly(() => {
    const time = onFakeTime();
    const a = store().show({ text: 'A' });
    const b = store().show({ text: 'B' });
    assert.equal(time.live, 2);
    store().dismiss(a);
    assert.deepEqual(texts(), ['B']);
    assert.equal(time.live, 1, "A's timer went with it");
    const before = store().toasts;
    store().dismiss(9999);
    store().dismiss(a);
    assert.ok(store().toasts === before, 'the same list: nothing was set');
    time.advance(TOAST_MS);
    assert.deepEqual(store().toasts, [], 'B still went at its time');
    assert.ok(b > a, 'ids grow');
  }));

  test('TO-4: at most MAX_TOASTS (3), newest last; a 4th drops the oldest and clears its timer', cleanly(() => {
    assert.equal(MAX_TOASTS, 3);
    const time = onFakeTime();
    const first = store().show({ text: 'one' });
    store().show({ kind: 'error', text: 'two' });
    store().show({ text: 'three' });
    assert.deepEqual(texts(), ['one', 'two', 'three']);
    store().show({ text: 'four' });
    assert.deepEqual(texts(), ['two', 'three', 'four'], 'the oldest dropped');
    assert.ok(time.cleared.includes(1) && !store().toasts.some((t) => t.id === first), "the oldest's timer cleared");
    assert.equal(time.live, 2, 'only three and four are timed (two is an error)');
    store().show({ text: 'five' });
    assert.deepEqual(texts(), ['three', 'four', 'five'], 'an error is dropped as the oldest too');
    time.advance(TOAST_MS);
    assert.deepEqual(store().toasts, []);
    assert.equal(time.live, 0);
  }));

  test('TO-5: the same text twice leaves one toast, at the bottom, with a new id and its TOAST_MS started again', cleanly(() => {
    const time = onFakeTime();
    const first = store().show({ text: 'Path copied' });
    store().show({ text: 'Session ID copied' });
    time.advance(2000);
    const second = store().show({ text: 'Path copied' });
    assert.deepEqual(texts(), ['Session ID copied', 'Path copied'], 'one Path copied, now the newest');
    assert.ok(second !== first, 'a new toast, so it is drawn (and fades in) afresh');
    assert.ok(time.cleared.includes(1), "the older one's timer is cleared");
    assert.equal(time.live, 2);
    time.advance(1000);
    assert.deepEqual(texts(), ['Path copied'], 'Session ID copied went at its 3 s; Path copied did not go at the old 3 s');
    time.advance(TOAST_MS - 1000 - 1);
    assert.deepEqual(texts(), ['Path copied'], 'still up 1 ms before its restarted TOAST_MS');
    time.advance(1);
    assert.deepEqual(store().toasts, [], 'gone TOAST_MS after the repeat');
    assert.equal(time.live, 0);
  }));

  test('TO-6: a repeated text never takes a 4th place: three up and a repeat of the middle one leaves all three, none dropped', cleanly(() => {
    onFakeTime();
    store().show({ text: 'one' });
    store().show({ text: 'two' });
    store().show({ text: 'three' });
    store().show({ text: 'two' });
    assert.deepEqual(texts(), ['one', 'three', 'two'], 'the oldest is kept: the repeat took the old place, not a 4th');
    assert.equal(new Set(store().toasts.map((t) => t.id)).size, 3);
  }));

  test('TO-7: a repeated text takes the new kind: an error repeated as a confirmation goes by itself, and the other way round stays', cleanly(() => {
    const time = onFakeTime();
    store().show({ kind: 'error', text: 'Nothing to copy' });
    store().show({ text: 'Nothing to copy' });
    assert.deepEqual(store().toasts.map((t) => t.kind), ['confirm']);
    store().show({ kind: 'error', text: 'Nothing to copy' });
    assert.deepEqual(store().toasts.map((t) => t.kind), ['error']);
    assert.equal(time.live, 0, "the confirmation's timer went with it");
    time.advance(TOAST_MS * 2);
    assert.deepEqual(texts(), ['Nothing to copy']);
  }));

  test('TO-8: nothing to say shows nothing; an unknown kind is a confirmation; the text is trimmed', cleanly(() => {
    const time = onFakeTime();
    for (const text of ['', '   ', null, undefined]) assert.equal(store().show({ text }), null, JSON.stringify(text));
    assert.equal(store().show(), null, 'no argument at all');
    assert.equal(store().show({ kind: 'error' }), null, 'an error with no text');
    assert.deepEqual(store().toasts, []);
    assert.equal(time.live, 0);
    store().show({ kind: 'warning', text: '  Copied 1 line (secrets masked)  ' });
    assert.deepEqual(store().toasts.map((t) => [t.kind, t.text]), [['confirm', 'Copied 1 line (secrets masked)']]);
    store().show({ text: 42 });
    assert.deepEqual(texts(), ['Copied 1 line (secrets masked)', '42']);
  }));

  test('TO-9: ToastHost mounted: with no toasts only an empty hidden polite region, always there; roles; newest at the bottom; never takes focus; Dismiss keeps focus and dismisses', cleanly(async () => {
    const { ToastHost } = await loadHost();
    onFakeTime();
    await onPage(async (p) => {
      const terminal = p.el('textarea', { 'data-terminal': '' });
      terminal.focus();
      p.render(React.createElement(ToastHost));
      assert.ok(p.document.querySelector('[data-toast-host]') === null, 'no host with no toasts');
      assert.equal(p.document.querySelectorAll('[data-toast]').length, 0, 'no toast drawn');
      // The polite region is there before the first toast, so a screen
      // reader that only hears regions it already knows still says it.
      const live = p.document.querySelector('[data-toast-live]');
      assert.ok(live, 'the polite region is mounted with no toast up');
      assert.equal(live.getAttribute('role'), 'status');
      assert.equal(live.getAttribute('aria-live'), 'polite');
      assert.equal(live.getAttribute('aria-atomic'), 'false', 'each confirmation is said as it is added, not the whole list');
      const liveClasses = live.getAttribute('class').split(/\s+/);
      assert.ok(liveClasses.includes('sr-only'), 'the region is visually hidden: drawn nowhere, taking no room');
      assert.ok(liveClasses.includes('pointer-events-none'), 'the region takes no clicks');
      assert.equal(live.textContent, '', 'the region is empty with no toast');
      assert.equal(live.childNodes.length, 0);
      p.settled(() => {
        store().show({ text: 'Path copied' });
        store().show({ kind: 'error', text: 'Path not copied' });
      });
      assert.ok(p.document.querySelector('[data-toast-live]') === live, 'the confirmation landed in the region that was already there');
      assert.equal(live.textContent, 'Path copied', 'the region says the confirmation and not the error (an alert of its own)');
      const host = p.document.querySelector('[data-toast-host]');
      assert.ok(host, 'the host is drawn');
      assert.ok(/(^|\s)pointer-events-none(\s|$)/.test(host.getAttribute('class')), 'the host lets clicks through');
      const [confirm, error] = host.querySelectorAll('[data-toast]');
      // The drawn confirmation's words are for the eye only: the polite region
      // is their one accessible copy, so browse mode does not read them twice.
      // An error's words are read where they are drawn (its own alert).
      const wordsOf = (toast) => toast.childNodes.filter((c) => c.nodeType === 1 && c.tagName === 'DIV');
      assert.equal(wordsOf(confirm).length, 1);
      assert.equal(wordsOf(confirm)[0].textContent, 'Path copied');
      assert.equal(wordsOf(confirm)[0].getAttribute('aria-hidden'), 'true', "the drawn confirmation's words are read besides the region's");
      assert.equal(wordsOf(error)[0].textContent, 'Path not copied');
      assert.equal(wordsOf(error)[0].getAttribute('aria-hidden'), null, "an error's words are hidden from a screen reader");
      for (const toast of [confirm, error]) {
        assert.equal(toast.getAttribute('aria-hidden'), null, 'a whole toast is hidden, its Dismiss with it');
        assert.equal(toast.querySelector('button').getAttribute('aria-hidden'), null, 'Dismiss is hidden from a screen reader');
      }
      assert.equal(confirm.getAttribute('role'), null, 'the drawn confirmation is not a second live region: said once');
      assert.equal(confirm.getAttribute('aria-live'), null);
      assert.equal(host.querySelectorAll('[role="status"]').length + host.querySelectorAll('[aria-live]').length, 0, 'no live region inside the host');
      assert.equal(p.document.querySelectorAll('[role="status"]').length, 1, 'one polite region in all');
      assert.equal(error.getAttribute('role'), 'alert');
      assert.equal(error.getAttribute('aria-live'), null, 'an alert is assertive by its role');
      assert.ok(confirm.textContent.includes('Path copied') && error.textContent.includes('Path not copied'), 'newest at the bottom');
      assert.ok(/(^|\s)pointer-events-auto(\s|$)/.test(confirm.getAttribute('class')), 'a toast takes its own clicks');
      assert.ok(p.document.activeElement === terminal, 'showing a toast took no focus');
      const dismiss = error.querySelector('button');
      assert.equal(dismiss.getAttribute('title'), 'Dismiss');
      const press = p.settled(() => dispatch(p.window, dismiss, { type: 'mousedown' }));
      assert.ok(press.defaultPrevented, 'a press on Dismiss does not take focus');
      p.click(dismiss);
      assert.deepEqual(texts(), ['Path copied'], 'Dismiss took the error away');
      assert.ok(p.document.activeElement === terminal, 'focus is still in the terminal');
      // A second confirmation is a line of its own in the same region.
      p.settled(() => store().show({ text: 'Session ID copied' }));
      assert.deepEqual(live.childNodes.filter((c) => c.nodeType === 1).map((c) => c.textContent), ['Path copied', 'Session ID copied']);
      p.settled(() => {
        for (const t of [...store().toasts]) store().dismiss(t.id);
      });
      assert.ok(p.document.querySelector('[data-toast-host]') === null, 'the host goes with the last toast');
      assert.ok(p.document.querySelector('[data-toast-live]') === live, 'the polite region stays mounted after the last toast');
      assert.equal(live.textContent, '', 'and is empty again');
      assert.ok(p.document.activeElement === terminal, 'focus is still in the terminal');
    });
  }));

  test('TO-10: ToastHost mounted: right-2 with no corner notice, right-[416px] with one (either), right-[824px] with both', cleanly(async () => {
    const { ToastHost } = await loadHost();
    onFakeTime();
    await onPage(async (p) => {
      store().show({ text: 'Path copied' });
      p.render(React.createElement(ToastHost));
      const offset = () => {
        const cls = p.document.querySelector('[data-toast-host]').getAttribute('class').split(/\s+/);
        return cls.filter((c) => c.startsWith('right-'));
      };
      assert.deepEqual(offset(), ['right-2']);
      p.settled(() => useEditorStore.setState({ openFailure: { path: '/w/a.bin', fileName: 'a.bin', reason: 'Binary file' } }));
      assert.deepEqual(offset(), ['right-[416px]'], 'beside the open failure');
      p.settled(() => useTerminalStore.setState({ agentHistoryNotice: { kind: 'gone', text: 'x', key: null, tabId: null, seq: 1 } }));
      assert.deepEqual(offset(), ['right-[824px]'], 'beside both');
      p.settled(() => useEditorStore.setState({ openFailure: null }));
      assert.deepEqual(offset(), ['right-[416px]'], 'beside the agent session notice alone');
      p.settled(() => useTerminalStore.setState({ agentHistoryNotice: null }));
      assert.deepEqual(offset(), ['right-2']);
    });
  }));

  test('TO-11: ToastHost mounted in a narrow window — right-2 just above the notices when their column does not fit (960px and 1100px with both, 800px with one), the AC16 classes when it does (1300px with both, 960px with one); measured from the notices; nothing left behind', cleanly(async () => {
    const { ToastHost, CORNER_NOTICE_SELECTOR } = await loadHost();
    assert.equal(CORNER_NOTICE_SELECTOR, '[data-corner-notice]');
    onFakeTime();
    const observers = fakeResizeObservers();
    try {
      await onPage(async (p) => {
        const heights = { failure: 60, agent: 90 };
        /** A stand-in for a corner notice's root: the attribute the real ones carry, and a height. */
        const notice = (which) => {
          const el = p.el('div', { 'data-corner-notice': '' });
          el.getBoundingClientRect = () => ({ width: 400, height: heights[which] });
          return el;
        };
        const resizeListeners = () => p.window.listeners.filter((l) => l.type === 'resize');
        const resizeTo = (width) =>
          p.settled(() => {
            p.window.innerWidth = width;
            for (const l of resizeListeners()) l.fn.call(p.window, { type: 'resize' });
          });
        const host = () => p.document.querySelector('[data-toast-host]');
        const placed = () => ({
          offset: host().getAttribute('class').split(/\s+/).filter((c) => c.startsWith('right-')),
          marginBottom: host().style.marginBottom || '',
        });
        let commits = 0;
        p.window.innerWidth = 960;
        store().show({ text: 'Path copied' });
        p.render(React.createElement(React.Profiler, { id: 'toasts', onRender: () => (commits += 1) }, React.createElement(ToastHost)));
        assert.deepEqual(placed(), { offset: ['right-2'], marginBottom: '' }, 'no notice: right-2, as before');
        assert.equal(resizeListeners().length, 0, 'nothing listens with no notice up');
        assert.equal(observers.all.length, 0, 'nothing observes with no notice up');

        // Both notices in a 960px window (the smallest NexTerm allows): the
        // third column would start 264px off screen, so right-2 above them,
        // the taller one's 90px and the 8px gap over mb-2's 8px.
        const failureEl = notice('failure');
        const agentEl = notice('agent');
        p.settled(() => {
          useEditorStore.setState({ openFailure: { path: '/w/a.bin', fileName: 'a.bin', reason: 'Binary file' } });
          useTerminalStore.setState({ agentHistoryNotice: { kind: 'gone', text: 'x', key: null, tabId: null, seq: 1 } });
        });
        assert.deepEqual(placed(), { offset: ['right-2'], marginBottom: '106px' }, '960px, both notices');
        assert.equal(resizeListeners().length, 1, 'one resize listener');
        assert.equal(observers.live.length, 1, 'one observer');
        assert.deepEqual(observers.live[0].targets, [failureEl, agentEl], 'it observes both notices');
        resizeTo(1100);
        assert.deepEqual(placed(), { offset: ['right-2'], marginBottom: '106px' }, '1100px, both notices');
        resizeTo(1300);
        assert.deepEqual(placed(), { offset: ['right-[824px]'], marginBottom: '' }, '1300px, both notices: the AC16 class');
        resizeTo(1232);
        assert.deepEqual(placed(), { offset: ['right-[824px]'], marginBottom: '' }, '1232px: the column just fits');
        resizeTo(1231);
        assert.deepEqual(placed(), { offset: ['right-2'], marginBottom: '106px' }, '1231px: it does not');
        // A resize that changes nothing draws nothing again.
        const before = commits;
        resizeTo(1200);
        resizeTo(1000);
        assert.equal(commits, before, 'a resize within the same room re-rendered the host');

        // A notice grows: the toasts move up with it, from the observer, no polling.
        heights.agent = 130;
        p.settled(() => observers.fire());
        assert.deepEqual(placed(), { offset: ['right-2'], marginBottom: '146px' }, 'above the grown notice');
        const settledCommits = commits;
        p.settled(() => observers.fire());
        assert.equal(commits, settledCommits, 'the same height again re-rendered the host');

        // One notice left, in a window narrower than 824px: right-2 above it;
        // at 824px and over, beside it (right-[416px]).
        p.settled(() => {
          agentEl.parentNode.removeChild(agentEl);
          useTerminalStore.setState({ agentHistoryNotice: null });
        });
        assert.equal(observers.live.length, 1, 'the old observer went, a new one came');
        assert.deepEqual(observers.live[0].targets, [failureEl], 'it observes the notice still up');
        assert.equal(resizeListeners().length, 1, 'still one resize listener');
        assert.deepEqual(placed(), { offset: ['right-[416px]'], marginBottom: '' }, '1000px, one notice: the AC16 class');
        resizeTo(960);
        assert.deepEqual(placed(), { offset: ['right-[416px]'], marginBottom: '' }, '960px, one notice: the AC16 class');
        resizeTo(800);
        assert.deepEqual(placed(), { offset: ['right-2'], marginBottom: '76px' }, '800px, one notice: above it');
        resizeTo(824);
        assert.deepEqual(placed(), { offset: ['right-[416px]'], marginBottom: '' }, '824px, one notice: beside it');

        // The last toast goes: the listener and the observer go with it.
        resizeTo(800);
        p.settled(() => {
          for (const t of [...store().toasts]) store().dismiss(t.id);
        });
        assert.ok(host() === null);
        assert.equal(resizeListeners().length, 0, 'the resize listener outlived the toasts');
        assert.equal(observers.live.length, 0, 'the observer outlived the toasts');
        // Back with a toast, then unmounted: nothing left behind either.
        p.settled(() => store().show({ kind: 'error', text: 'Not copied: the clipboard refused it' }));
        assert.deepEqual(placed(), { offset: ['right-2'], marginBottom: '76px' }, 'an error is placed the same way');
        assert.equal(resizeListeners().length, 1);
        p.unmount();
        assert.equal(resizeListeners().length, 0, 'the resize listener outlived the host');
        assert.equal(observers.live.length, 0, 'the observer outlived the host');
        assert.ok(observers.all.every((o) => o.disconnected), 'an observer was never disconnected');
      });
    } finally {
      observers.restore();
    }
  }));

  test('TO-12: columnsThatFit and toastPlacement — the AC16 offset while its column fits, else right-2 lifted by the tallest notice and 8px', async () => {
    const { columnsThatFit, toastPlacement } = await loadHost();
    for (const [width, columns] of [[1232, 3], [1231, 2], [1300, 3], [1100, 2], [960, 2], [824, 2], [823, 1], [800, 1], [416, 1], [415, 0]]) {
      assert.equal(columnsThatFit(width), columns, `${width}px`);
    }
    for (const width of [undefined, null, NaN, Infinity, '960']) assert.equal(columnsThatFit(width), Infinity, `${String(width)}: fits all`);
    assert.deepEqual(toastPlacement(0, 1, 0), { offset: 'right-2', lift: 0 });
    assert.deepEqual(toastPlacement(0, 0, 50), { offset: 'right-2', lift: 0 }, 'no notice: never lifted');
    assert.deepEqual(toastPlacement(1, 2, 60), { offset: 'right-[416px]', lift: 0 });
    assert.deepEqual(toastPlacement(1, 1, 60), { offset: 'right-2', lift: 68 });
    assert.deepEqual(toastPlacement(2, 3, 90), { offset: 'right-[824px]', lift: 0 });
    assert.deepEqual(toastPlacement(2, 2, 90), { offset: 'right-2', lift: 98 });
    assert.deepEqual(toastPlacement(2, Infinity, 90), { offset: 'right-[824px]', lift: 0 }, 'unmeasured width');
    for (const height of [0, NaN, undefined, -5]) {
      assert.deepEqual(toastPlacement(2, 2, height), { offset: 'right-[824px]', lift: 0 }, `no notice height (${String(height)}): beside, never over`);
    }
  });

  test('TO-13: dismissNewestError takes down the newest error and nothing else, and says whether it did; dismissAllErrors takes down every error and keeps the confirmations, their timers running', cleanly(() => {
    const time = onFakeTime();
    const confirm = store().show({ text: 'Path copied' });
    const a = store().show({ kind: 'error', text: 'A failed' });
    store().show({ kind: 'error', text: 'B failed' });
    assert.equal(time.live, 1, "the confirmation's timer");
    assert.equal(store().dismissNewestError(), true);
    assert.deepEqual(store().toasts.map((t) => t.id), [confirm, a], 'only B, the newest error, went');
    assert.equal(time.live, 1, "the confirmation's timer is left running");
    assert.deepEqual(time.cleared, [], 'and never cleared');
    assert.equal(store().dismissNewestError(), true);
    assert.deepEqual(texts(), ['Path copied'], 'then A');
    const before = store().toasts;
    assert.equal(store().dismissNewestError(), false, 'only a confirmation up');
    assert.ok(store().toasts === before, 'nothing was set');
    assert.equal(time.live, 1);
    // The newest error, not the newest toast: a confirmation after it stays.
    store().show({ kind: 'error', text: 'C failed' });
    store().show({ text: 'Saved' });
    assert.equal(store().dismissNewestError(), true);
    assert.deepEqual(texts(), ['Path copied', 'Saved']);
    time.advance(TOAST_MS);
    assert.deepEqual(store().toasts, [], 'both confirmations still went at their time');
    assert.equal(store().dismissNewestError(), false, 'nothing up');

    // Every error at once (the palette's Dismiss Error Toasts).
    store().show({ kind: 'error', text: 'D failed' });
    store().show({ text: 'Copied' });
    store().show({ kind: 'error', text: 'E failed' });
    assert.equal(store().dismissAllErrors(), 2);
    assert.deepEqual(texts(), ['Copied'], 'the confirmation kept');
    assert.equal(time.live, 1, 'its timer running');
    const kept = store().toasts;
    assert.equal(store().dismissAllErrors(), 0, 'no error up');
    assert.ok(store().toasts === kept, 'nothing was set');
    time.advance(TOAST_MS);
    assert.deepEqual(store().toasts, [], 'and it went at its time');
    assert.equal(time.live, 0);
  }));

  test('TO-14: Escape through the keybinding table takes down the newest error outside a terminal — not from a terminal, not over the palette (which closes instead, its own Escape first), a dialog or a menu, and not once another handler took the key; never preventDefault-ed by the command', cleanly(() => {
    onFakeTime();
    const errors = () => store().toasts.filter((t) => t.kind === 'error').map((t) => t.text);
    store().show({ text: 'Path copied' });
    store().show({ kind: 'error', text: 'A failed' });
    store().show({ kind: 'error', text: 'B failed' });

    // From a terminal: neither listener takes it, and the error stays.
    for (const target of [inside('.xterm'), inside('.xterm', '[data-pane-body]')]) {
      const { e, captured } = pressEscape(target, screen());
      assert.equal(captured, null, 'not claimed over a terminal');
      assert.equal(e.defaultPrevented, false);
      assert.equal(e.stopped, false, 'the terminal keeps its Escape');
      assert.deepEqual(errors(), ['A failed', 'B failed'], 'Escape from a terminal takes nothing down');
    }

    // The palette open: it closes, and the error stays — whether the window's
    // listener still sees it open or already closed by the palette's own
    // Escape, which comes first and takes the key (CommandPalette.jsx).
    const paletteField = (closedBeforeTheWindow) => (e) => {
      e.preventDefault();
      if (closedBeforeTheWindow) ui.palette = false;
    };
    let ui = screen({ palette: true });
    let pressed = pressEscape(inside(), ui);
    assert.equal(pressed.fired, 'escape');
    assert.equal(ui.paletteClosed, 1, 'the palette closes');
    assert.deepEqual(errors(), ['A failed', 'B failed'], 'and nothing else happens');
    for (const closedBeforeTheWindow of [false, true]) {
      ui = screen({ palette: true });
      pressed = pressEscape(inside(), ui, paletteField(closedBeforeTheWindow));
      assert.equal(ui.palette, false, 'closed');
      assert.deepEqual(errors(), ['A failed', 'B failed'], `the palette's Escape takes no toast down (${closedBeforeTheWindow ? 'its state already closed' : 'the listener still sees it open'})`);
    }

    // A dialog or a menu on screen: it is theirs.
    for (const extra of [{ dialog: true }, { menu: true }]) {
      pressed = pressEscape(inside(), screen(extra));
      assert.equal(pressed.fired, 'escape');
      assert.equal(pressed.e.defaultPrevented, false);
      assert.deepEqual(errors(), ['A failed', 'B failed'], JSON.stringify(extra));
    }

    // Another handler took it first (a field's own Escape).
    pressed = pressEscape(inside(), screen(), (e) => e.preventDefault());
    assert.deepEqual(errors(), ['A failed', 'B failed'], 'already default-prevented');

    // Nothing else on screen: the newest error goes, one per press, and the
    // key is not swallowed — outside any pane, and in the editor.
    pressed = pressEscape(inside(), screen());
    assert.equal(pressed.captured, null);
    assert.equal(pressed.fired, 'escape');
    assert.equal(pressed.e.defaultPrevented, false, 'never preventDefault-ed by the escape command');
    assert.deepEqual(errors(), ['A failed'], 'B, the newest, went');
    pressed = pressEscape(inside('.monaco-editor'), screen());
    assert.equal(pressed.e.defaultPrevented, false);
    assert.deepEqual(errors(), [], 'then A, from the editor');
    pressed = pressEscape(inside(), screen());
    assert.deepEqual(texts(), ['Path copied'], 'a confirmation is never taken down by Escape');

    // The command stays what it was: not configurable, not preventDefault-ed,
    // never claimed over a terminal.
    assert.equal(COMMANDS.escape.configurable, false);
    assert.equal(COMMANDS.escape.preventDefault, false);
    assert.equal(Boolean(COMMANDS.escape.overTerminal), false);

    // The hook builds the context these cases use.
    const hook = readFileSync(new URL('../../src/hooks/useKeybindings.js', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
    const at = hook.indexOf('const contextFor = (e) => ({');
    const ctx = hook.slice(at, hook.indexOf('\n    });', at));
    assert.match(ctx, /^\s+isInTerminal: Boolean\(e\.target\?\.closest\?\.\('\.xterm'\)\),$/m);
    assert.match(ctx, /^\s+isInMonacoEditor: Boolean\(e\.target\?\.closest\?\.\('\.monaco-editor'\)\),$/m);
    assert.match(ctx, /^\s+isDialogOpen: \(\) => dialogOnScreen\(\),$/m);
    assert.match(ctx, /^\s+isMenuOpen: \(\) => menuOnScreen\(\),$/m);
    assert.match(ctx, /^\s+defaultPrevented: Boolean\(e\.defaultPrevented\),$/m);
    assert.match(ctx, /^\s+dismissNewestErrorToast: \(\) => useToastStore\.getState\(\)\.dismissNewestError\(\),$/m);
    assert.match(ctx, /^\s+isCommandPaletteOpen,$/m);
    assert.match(hook, /import \{ useToastStore \} from '\.\.\/stores\/toastStore\.js';/);
    assert.match(hook, /const handleKeyDown = \(e\) => \{\n\s+if \(switcherOwnsKey\(e\)\) return;\n\s+dispatchKeydown\(e, contextFor\(e\)\);/);
    assert.match(hook, /window\.addEventListener\('keydown', handleKeyDown\);/, 'the bubble phase, after the fields');
    // And the palette's own Escape takes the key before the window sees it.
    const palette = readFileSync(new URL('../../src/components/command/CommandPalette.jsx', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
    assert.match(palette, /\} else if \(e\.key === 'Escape'\) \{\n\s+e\.preventDefault\(\);\n\s+close\(\);/);
  }));

  test('TO-15: Escape with the bell\'s list open closes the list and takes no toast down, whichever window listener runs first and whether the list is still in the page then or already gone; the next Escape, the list closed, takes the newest error', cleanly(() => {
    onFakeTime();
    const errors = () => store().toasts.filter((t) => t.kind === 'error').map((t) => t.text);
    store().show({ text: 'Path copied' });
    store().show({ kind: 'error', text: 'A failed' });
    store().show({ kind: 'error', text: 'B failed' });

    const orders = [['hook', 'bell'], ['bell', 'hook']];
    for (const order of orders) {
      for (const goneAtOnce of [false, true]) {
        for (const target of [inside(), inside('.monaco-editor'), inside('[data-bell-list]')]) {
          const ui = screen({ bell: true });
          const { e, fired } = pressEscapeWithBell(target, ui, order, goneAtOnce);
          const how = `${order.join(' then ')}, the list ${goneAtOnce ? 'gone at once' : 'still in the page'}`;
          assert.equal(fired, 'escape', `the table still answers Escape (${how})`);
          assert.equal(ui.bellClosed, 1, `the list closes, once (${how})`);
          assert.equal(e.defaultPrevented, true, `the list took the key (${how})`);
          assert.equal(e.stopped, false, `nobody stops it (${how})`);
          assert.equal(ui.paletteClosed, 0);
          assert.deepEqual(errors(), ['A failed', 'B failed'], `the Escape that closes the list takes no error down (${how})`);
        }
      }
    }

    // The list closed: the next Escape is nobody else's, and the newest
    // error goes, as TO-14 has it — in either order, the list's listener gone
    // with the list.
    for (const [order, left] of [[orders[0], ['A failed']], [orders[1], []]]) {
      const ui = screen({ bell: false });
      const { e, fired } = pressEscapeWithBell(inside(), ui, order, true);
      assert.equal(fired, 'escape');
      assert.equal(ui.bellClosed, 0);
      assert.equal(e.defaultPrevented, false, 'never preventDefault-ed by the escape command');
      assert.deepEqual(errors(), left, `the list closed, the newest error went (${order.join(' then ')})`);
    }
    assert.deepEqual(texts(), ['Path copied'], 'a confirmation is never taken down by Escape');

    // Each check alone holds: the list in the page with nobody having taken
    // the key (the hook first), and the key taken with the list gone (the
    // list first, React's commit in between).
    store().show({ kind: 'error', text: 'C failed' });
    const ctxOnly = (bell, prevented) => {
      const e = escapeOn(inside());
      if (prevented) e.preventDefault();
      dispatchKeydown(e, contextFor(e, screen({ bell })));
    };
    ctxOnly(true, false);
    assert.deepEqual(errors(), ['C failed'], 'the list in the page holds Escape off the toasts');
    ctxOnly(false, true);
    assert.deepEqual(errors(), ['C failed'], 'the list having taken the key holds Escape off the toasts');
    ctxOnly(false, false);
    assert.deepEqual(errors(), [], 'neither: the error goes');

    // bellListOpen: the list in the page, seen or not, and nothing to ask.
    assert.equal(bellListOpen(docWith(true)), true);
    assert.equal(bellListOpen(docWith(false)), false);
    assert.equal(bellListOpen(null), false);
    assert.equal(bellListOpen(undefined), false, 'no page (this suite has no document)');
    let asked = null;
    bellListOpen({ querySelector: (selector) => ((asked = selector), null) });
    assert.equal(asked, '[data-bell-list]');
    // And dialogOnScreen and menuOnScreen still do not count it (attention
    // AT pins the jump past it): only Escape asks.
    // (`closest` is asked with a list of selectors; the list is in it.)
    const listEl = { isConnected: true, getClientRects: () => [{}], closest: (s) => (s.split(',').map((x) => x.trim()).includes('[data-bell-list]') ? {} : null) };
    assert.equal(dialogOnScreen({ querySelectorAll: () => [listEl] }), false);
    assert.equal(dialogOnScreen({ querySelectorAll: () => [{ ...listEl, closest: () => null }] }), true, 'the fake counts a dialog that is not the list');

    // The lines these cases stand in for.
    const hook = readFileSync(new URL('../../src/hooks/useKeybindings.js', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
    const at = hook.indexOf('const contextFor = (e) => ({');
    const ctx = hook.slice(at, hook.indexOf('\n    });', at));
    assert.match(ctx, /^\s+isBellListOpen: \(\) => bellListOpen\(\),$/m);
    // bellListOpen lives in keybindings.js beside the 'escape' command, so
    // workspaceFocus.js and the hook's import from it stay as v0.40.0 had
    // them (attention AT-65 pins that line). The whole import line, as before.
    assert.match(hook, /import \{ bellListOpen, dispatchKeydown, dispatchKeydownCapture \} from '\.\.\/lib\/keybindings\.js';/);
    const center = readFileSync(new URL('../../src/components/layout/NotificationCenter.jsx', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
    assert.match(center, /const onKey = \(e\) => \{\n\s+if \(e\.key !== 'Escape'\) return;\n(?:\s+\/\/.*\n)*\s+e\.preventDefault\(\);\n\s+const back = escapeFocusTarget\(/, 'the list takes the key before it closes');
    assert.match(center, /window\.addEventListener\('keydown', onKey\);/, 'on the window, in the bubble phase, as the hook\'s');
    assert.match(center, /\sdata-bell-list=""\n/, 'the list says what it is');
  }));

  test('TO-16: a toast with an action (B7 updates): the label drawn as a button after the words; a click runs it once, takes the toast down and keeps focus; such a confirmation stays until then and only fades in (no fade-out), the plain ones still fade out; an action without a label or a function is left off', cleanly(async () => {
    const { ToastHost } = await loadHost();
    const time = onFakeTime();
    const ran = [];
    store().show({ text: 'NexTerm 2.0.0 is available', action: { label: ' Download and Install… ', run: () => ran.push('download') } });
    assert.deepEqual(store().toasts.map((t) => t.action?.label), ['Download and Install…'], 'the label, trimmed');
    assert.equal(time.live, 0, 'a confirmation with an action was put on a timer');
    store().show({ text: 'No label', action: { label: '  ', run: () => ran.push('no-label') } });
    store().show({ text: 'No function', action: { label: 'Go', run: 'nope' } });
    assert.deepEqual(store().toasts.map((t) => 'action' in t), [true, false, false], 'a broken action was kept');
    assert.equal(time.live, 2, 'the two without an action go by themselves');
    await onPage(async (p) => {
      const terminal = p.el('textarea', { 'data-terminal': '' });
      terminal.focus();
      p.render(React.createElement(ToastHost));
      const buttons = p.document.querySelectorAll('[data-toast-action]');
      assert.equal(buttons.length, 1, 'one action button for one action');
      // A toast with an action has no timer, so it only fades in, as an
      // error does: the confirmation's fade-out would leave it up at opacity
      // 0 with its buttons still taking clicks (B7 review B-R1). The two
      // plain confirmations still fade out.
      const animations = [...p.document.querySelectorAll('[data-toast]')].map((el) =>
        el.getAttribute('class').split(/\s+/).filter((c) => c.startsWith('animate-toast'))
      );
      assert.deepEqual(animations, [['animate-toast-in'], ['animate-toast-in-out'], ['animate-toast-in-out']], 'an action toast fades out, or a plain confirmation stays');
      assert.equal(buttons[0].textContent, 'Download and Install…');
      const press = p.settled(() => dispatch(p.window, buttons[0], { type: 'mousedown' }));
      assert.ok(press.defaultPrevented, 'a press on the action takes focus');
      p.click(buttons[0]);
      assert.deepEqual(ran, ['download'], 'the action ran other than once');
      assert.deepEqual(texts(), ['No label', 'No function'], 'the acted-on toast stayed up');
      assert.ok(p.document.activeElement === terminal, 'focus left the terminal');
    });
  }));

  test('TO-99: teardown — no toast, no timer, the global timers back, the store as it started', cleanly(() => {
    const time = onFakeTime();
    store().show({ text: 'left behind' });
    assert.equal(time.live, 1);
    resetToasts();
    assert.equal(time.live, 0, 'resetToasts cleared the timer it was handed');
    assert.deepEqual(store().toasts, []);
    assert.deepEqual(Object.keys(store()).sort(), Object.keys(START).sort());
    assert.equal(store().show, START.show);
    assert.equal(store().dismiss, START.dismiss);
    // setToastTimers hands back the timers it replaced.
    const restore = setToastTimers(fakeTimers());
    restore();
    const later = fakeTimers();
    const restoreLater = setToastTimers(later);
    store().show({ text: 'x' });
    assert.equal(later.live, 1, 'the timers handed in are the ones used');
    restoreLater();
    resetToasts();
    assert.equal(useEditorStore.getState().openFailure, null);
    assert.equal(useTerminalStore.getState().agentHistoryNotice, null);
    assert.deepEqual(Object.getOwnPropertyDescriptor(globalThis, 'ResizeObserver'), RESIZE_OBSERVER_BEFORE, 'TO-11 left its ResizeObserver behind');
  }));
});

