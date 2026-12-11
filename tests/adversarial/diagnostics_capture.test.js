/**
 * Copy Diagnostics, the page's half (T-20261207-212239-a374, AC6 and AC15):
 * the page ring and its capture, src/lib/diagnostics.js.
 *
 * AC6 (DC-01 … DC-11) runs the capture on targets of its own — a fake
 * window, console, toast store and system store — so nothing of the real
 * console is wrapped: window 'error' and 'unhandledrejection', console.error
 * and console.warn (the original called first, with the very arguments),
 * error toasts (the real zustand store too, DC-05), the ring's bounds,
 * repeat-collapse, a formatter that throws or logs while it is recorded,
 * install once, masking as an entry is kept, and main.jsx installing it once
 * before the first render.
 *
 * AC15 (DC-15a … DC-15c) drives the terminal store's own fallbacks — a
 * notice no terminal can show, a terminal that could not be restored — with
 * the capture on the global console (its warn and error stubbed silent for
 * the case), each with a canary in the user's own text: a project command
 * line, a resumed conversation's folder and title, a saved terminal's
 * title. The canary must be on the console (it stays useful) and nowhere in
 * the ring, where a command-free entry for the event must be. DC-15d … DC-15f
 * are the report's half: the same fallbacks, then the full report built as
 * Copy Diagnostics builds it (src/lib/diagnosticsReport.js) from the real
 * ring and the real stores — the terminals holding those folders and titles
 * still open — and no canary in it, while the command-free entry is listed
 * under the page's problems. Every case starts from an empty ring and ends
 * with the capture removed; DC-99 checks that.
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, test, assert } from '../e2e/harness/testFramework.js';
import {
  CONSOLE_LIBRARY_ENTRY,
  TOAST_DIAGNOSTIC_MAX_CHARS,
  TOAST_ENTRY,
  PAGE_MESSAGE_MAX_BYTES,
  PAGE_RING_MAX_BYTES,
  PAGE_RING_MAX_ENTRIES,
  PAGE_STACK_MAX_LINES,
  installDiagnosticsCapture,
  pageDiagnostics,
  resetPageDiagnostics,
} from '../../src/lib/diagnostics.js';
import { resetToasts, setToastTimers, useToastStore } from '../../src/stores/toastStore.js';
import * as terminalStore from '../../src/stores/terminalStore.js';
import { mockBridge } from '../../src/lib/ipc.js';
import { SCHEMA_VERSION } from '../../src/lib/persistence.js';
import { setTerminalNoticeSink } from '../../src/lib/terminalNotice.js';
import { buildDiagnosticsReport, collectDiagnosticFacts } from '../../src/lib/diagnosticsReport.js';

const SRC = new URL('../../src/', import.meta.url);
const utf8 = (text) => Buffer.byteLength(text, 'utf8');
const ringText = () => JSON.stringify(pageDiagnostics().entries);

// ---- Targets of the suite's own ------------------------------------------------

function fakeWindow() {
  const listeners = new Map();
  return {
    addEventListener: (type, fn) => (listeners.get(type) ?? listeners.set(type, new Set()).get(type)).add(fn),
    removeEventListener: (type, fn) => listeners.get(type)?.delete(fn),
    dispatch: (type, event) => {
      for (const fn of listeners.get(type) ?? []) fn(event);
    },
    count: () => [...listeners.values()].reduce((n, set) => n + set.size, 0),
  };
}

/** A console whose every call is noted, with the ring's length at the moment the original ran. */
function fakeConsole() {
  const calls = [];
  const target = {};
  for (const method of ['error', 'warn', 'log']) {
    target[method] = (...args) => calls.push({ method, args, ringAtCall: pageDiagnostics().entries.length });
  }
  return { target, calls, originals: { error: target.error, warn: target.warn, log: target.log } };
}

/** A store shaped as zustand's: getState, setState, subscribe(listener(state, before)). */
function fakeStore(initial) {
  let state = initial;
  const listeners = new Set();
  return {
    getState: () => state,
    setState: (next) => {
      const before = state;
      state = { ...state, ...next };
      for (const fn of [...listeners]) fn(state, before);
    },
    subscribe: (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    listeners: () => listeners.size,
  };
}

/** `fn` with the capture installed on the given targets, every original back after. */
async function captured(targets, fn) {
  resetPageDiagnostics();
  const uninstall = installDiagnosticsCapture({ win: null, console: null, toastStore: null, systemStore: null, ...targets });
  try {
    await fn();
  } finally {
    uninstall();
  }
}

const errorWithStack = (name, message, lines) => {
  const error = new Error(message);
  error.name = name;
  error.stack = [`${name}: ${message}`, ...Array.from({ length: lines }, (_, i) => `    at frame${i} (tauri://localhost/assets/index-abc123.js:${i + 1}:1)`)].join('\n');
  return error;
};

describe('Diagnostics capture: what the page ring records (AC6)', () => {
  test('DC-01: nothing is recorded before installDiagnosticsCapture runs, everything after, nothing once it is removed', async () => {
    resetPageDiagnostics();
    const win = fakeWindow();
    const { target, calls, originals } = fakeConsole();
    const toasts = fakeStore({ toasts: [] });
    const fire = (n) => {
      target.error(`console error ${n}`);
      target.warn(`console warn ${n}`);
      win.dispatch('error', { message: `window error ${n}`, filename: 'x.js', lineno: 1, colno: 2 });
      win.dispatch('unhandledrejection', { reason: new Error(`rejected ${n}`) });
      toasts.setState({ toasts: [{ id: n, kind: 'error', text: `toast ${n}` }] });
    };
    fire(1);
    assert.deepEqual(pageDiagnostics(), { entries: [], dropped: 0 }, 'recorded before the capture was installed');
    const uninstall = installDiagnosticsCapture({ win, console: target, toastStore: toasts, systemStore: null });
    try {
      fire(2);
      assert.deepEqual(
        pageDiagnostics().entries.map((e) => [e.level, e.area]),
        [['error', 'console'], ['warn', 'console'], ['error', 'window'], ['error', 'promise'], ['error', 'toast']]
      );
    } finally {
      uninstall();
    }
    assert.equal(target.error, originals.error, 'console.error put back');
    assert.equal(target.warn, originals.warn, 'console.warn put back');
    assert.equal(target.log, originals.log, 'console.log never touched');
    assert.equal(win.count(), 0, 'the window listeners removed');
    assert.equal(toasts.listeners(), 0, 'the toast subscription removed');
    fire(3);
    assert.equal(pageDiagnostics().entries.length, 5, 'recorded after the capture was removed');
    assert.equal(calls.length, 6, 'the console saw every call, before, during and after');
    resetPageDiagnostics();
  });

  // Retargeted in run 7 (failure-1 section 2, fail closed): the stack keeps its frames only — V8's first
  // line repeats the error's message, which can quote the user's data — and a frame's URL is its
  // basename:line:col, as the event's own filename is. Still exact: 8 lines, the first frame first.
  // Retargeted in run 10 (failure-2 section 3): the entry keeps the error's name and where it ran, never
  // its message (free text no scrubber can bound); an event with nothing in it is 'Uncaught Error'.
  // Still exact on the whole message, and the message's words are checked absent.
  test("DC-02: window 'error' keeps the error's name, the script's basename:line:col and at most 8 frames of stack — never the message", async () => {
    const win = fakeWindow();
    await captured({ win }, () => {
      win.dispatch('error', {
        message: 'Uncaught TypeError: x is not a function',
        filename: 'tauri://localhost/assets/index-abc123.js?v=1#top',
        lineno: 12,
        colno: 34,
        error: errorWithStack('TypeError', 'x is not a function', 20),
      });
      win.dispatch('error', { message: '', filename: '', error: undefined });
      const [first, second] = pageDiagnostics().entries;
      assert.equal(first.message, 'Uncaught TypeError at index-abc123.js:12:34');
      assert.ok(!JSON.stringify(first).includes('not a function'), 'no word of the message, in the entry or its stack');
      assert.deepEqual([first.level, first.area, first.repeat], ['error', 'window', 1]);
      assert.equal(first.stack.split('\n').length, 8);
      assert.ok(first.stack.startsWith('    at frame0 (index-abc123.js:1:1)\n    at frame1 '), first.stack);
      assert.ok(!first.stack.includes('x is not a function'), 'the message is not repeated in the stack');
      assert.equal(second.message, 'Uncaught Error', 'an error event that says nothing is still one');
      assert.equal(second.stack, null);
    });
  });

  // Retargeted in run 7 (failure-1 section 2, fail closed): a reason that is neither text nor an error is
  // kept as its kind ('[object]'), never its JSON, which can carry any data; the stack keeps its frames.
  // Retargeted in run 10 (failure-2 section 3): an error reason keeps its name and its first frame's place,
  // never its message; a text reason only its length. Still exact on every message.
  test("DC-03: 'unhandledrejection' keeps an error reason's name, place and frames, a text reason's length, any other value's kind — never a message", async () => {
    const win = fakeWindow();
    await captured({ win }, () => {
      win.dispatch('unhandledrejection', { reason: errorWithStack('RangeError', 'too far', 3) });
      win.dispatch('unhandledrejection', { reason: { code: 7, why: 'refused' } });
      win.dispatch('unhandledrejection', { reason: undefined });
      win.dispatch('unhandledrejection', { reason: 'pty_write failed' });
      const entries = pageDiagnostics().entries;
      assert.deepEqual(
        entries.map((e) => e.message),
        ['Unhandled rejection: RangeError at index-abc123.js:1:1', 'Unhandled rejection: [object]', 'Unhandled rejection: undefined', 'Unhandled rejection (text, 16 chars)']
      );
      assert.ok(!/too far|pty_write/.test(JSON.stringify(entries)), 'no word of a message or a text reason');
      assert.equal(entries[0].stack.split('\n').length, 3, 'three frames, the message line not among them');
      assert.ok(entries[0].stack.startsWith('    at frame0 '), entries[0].stack);
      assert.ok(entries.every((e) => e.level === 'error' && e.area === 'promise'));
    });
  });

  // Retargeted in run 7 (failure-1 section 2, fail closed): the entry keeps the first argument and the
  // names (and codes) of the errors after it — never a further value, an error's message or its stack.
  // Still exact on the whole message, and the console still gets every argument as it was.
  // Run 11 (failure-3 N1): the ring keeps a console line's first words only when they start with a head of NexTerm's (CONSOLE_HEADS):
  // '[Terminal] ' in place of the made-up '[x] ', whose line is now a library's fixed words (DF-30). Still exact.
  test('DC-04: console.error and console.warn: the original runs first with the very arguments; the entry keeps the first argument and the errors\' names', async () => {
    const { target, calls } = fakeConsole();
    await captured({ console: target }, () => {
      const error = errorWithStack('Error', 'pty_spawn failed', 2);
      const object = { tab: 3, ok: false };
      const big = { list: Array.from({ length: 200 }, (_, i) => i) };
      const fn = function namedThing() {};
      const args = ['[TerminalStore] could not:', error, object, 42, undefined, null, fn];
      const result = target.error(...args);
      target.warn('[Terminal] long one:', big);
      assert.equal(result, 1, "the original's own return value, handed back");
      assert.equal(calls.length, 2);
      assert.equal(calls[0].method, 'error');
      assert.equal(calls[0].args.length, args.length);
      args.forEach((arg, i) => assert.ok(Object.is(calls[0].args[i], arg), `argument ${i} handed on as it was`));
      assert.equal(calls[0].ringAtCall, 0, 'the original ran before the entry was kept');
      assert.equal(calls[1].ringAtCall, 1);
      const [first, second] = pageDiagnostics().entries;
      assert.equal(first.message, '[TerminalStore] could not: [Error]');
      assert.deepEqual([first.level, first.area], ['error', 'console']);
      assert.equal(first.stack, null, "no stack from a console argument: V8's first line is the error's message");
      assert.deepEqual([second.level, second.area], ['warn', 'console']);
      assert.equal(second.message, '[Terminal] long one:', 'a further value is never kept');
    });
  });

  // Retargeted in run 7 (failure-1 section 1, R1): an error toast is kept as the fixed words TOAST_ENTRY,
  // never its text (a toast can quote a tab's title). Still exact: one entry per toast that came up,
  // none for a confirmation, a repeat counted.
  test("DC-05: every error toast is kept as fixed words, a confirmation is not — on a store of the suite's own and on the app's toast store", async () => {
    const toasts = fakeStore({ toasts: [] });
    await captured({ toastStore: toasts }, () => {
      toasts.setState({ toasts: [{ id: 1, kind: 'confirm', text: 'Path copied' }] });
      toasts.setState({ toasts: [{ id: 1, kind: 'confirm', text: 'Path copied' }, { id: 2, kind: 'error', text: 'Not opened: it is gone' }] });
      toasts.setState({ toasts: [{ id: 2, kind: 'error', text: 'Not opened: it is gone' }] });
      assert.deepEqual(pageDiagnostics().entries.map((e) => [e.level, e.area, e.message]), [['error', 'toast', TOAST_ENTRY]], 'kept once, when it came up');
      assert.equal(TOAST_ENTRY, 'error toast');
    });

    const restoreTimers = setToastTimers({ setTimeout: () => 0, clearTimeout: () => {} });
    try {
      await captured({ toastStore: useToastStore }, () => {
        useToastStore.getState().show({ text: 'Saved' });
        useToastStore.getState().show({ kind: 'error', text: 'Not saved: the disk is full' });
        useToastStore.getState().show({ kind: 'error', text: 'Not saved: the disk is full' });
        const entries = pageDiagnostics().entries;
        assert.deepEqual(entries.map((e) => [e.area, e.message, e.repeat]), [['toast', TOAST_ENTRY, 2]], 'shown twice: one entry, twice');
        assert.ok(!JSON.stringify(entries).includes('disk is full'), 'the toast text is not kept');
      });
    } finally {
      restoreTimers();
      resetToasts();
    }
  });

  test('DC-06: the ring keeps at most 200 entries and 64 KiB, the oldest dropped and counted; a message is cut to 1 KiB on a character boundary', async () => {
    const { target } = fakeConsole();
    // The bounds AC6 names, as numbers: the constants are checked against them, not used for them.
    // Run 7: CONSOLE_VALUE_MAX_CHARS (300) is gone with what it bounded — a further console value is never
    // kept now (DC-04, DF-04) — and the toast diagnostic's cut (80) is checked in its place.
    assert.deepEqual(
      [PAGE_RING_MAX_ENTRIES, PAGE_RING_MAX_BYTES, PAGE_MESSAGE_MAX_BYTES, PAGE_STACK_MAX_LINES, TOAST_DIAGNOSTIC_MAX_CHARS],
      [200, 65536, 1024, 8, 80]
    );
    // Run 11 (failure-3 N1): the ring keeps a console line's first words only when they start with a head of NexTerm's: each line
    // here starts with '[Terminal] ', so the bounds are still met by kept text. Same counts, same checks.
    await captured({ console: target }, () => {
      for (let i = 1; i <= 250; i += 1) target.warn(`[Terminal] warning number ${i}`);
      let ring = pageDiagnostics();
      assert.equal(ring.entries.length, 200);
      assert.equal(ring.dropped, 50);
      assert.equal(ring.entries[0].message, '[Terminal] warning number 51', 'oldest first, the first 50 gone');
      assert.equal(ring.entries[0].seq, 51);

      resetPageDiagnostics();
      // Run 10 (failure-2 section 4): the cut leaves out the word it lands in, so one 3000-byte word would be
      // dropped whole; words of three 3-byte characters keep the case about 1 KiB entries (2500 bytes each).
      const wide = '한한한 '.repeat(250);
      for (let i = 0; i < 100; i += 1) target.error(`[Terminal] ${i} ${wide}`);
      ring = pageDiagnostics();
      const total = ring.entries.reduce((n, e) => n + utf8(e.message) + (e.stack ? utf8(e.stack) : 0), 0);
      assert.ok(total <= 65536, `${total} bytes kept`);
      assert.ok(ring.entries.length < 100 && ring.entries.length >= 60, `${ring.entries.length} entries kept`);
      assert.equal(ring.dropped, 100 - ring.entries.length);
      for (const e of ring.entries) {
        assert.ok(utf8(e.message) <= 1024, `${utf8(e.message)} bytes`);
        assert.ok(e.message.endsWith('…'), 'cut, and says so');
        assert.ok(!e.message.includes('�'), 'no character cut in half');
        assert.ok(/^[한 ]+…$/.test(e.message.replace(/^\[Terminal\] \d+ /, '')), 'nothing but whole characters');
        assert.ok(e.message.replace(/^\[Terminal\] \d+ /, '').slice(0, -1).split(' ').every((w) => w === '한한한'), `nothing but whole words: ${e.message.slice(-12)}`);
        assert.ok(utf8(e.message) > 1000, `about 1 KiB kept: ${utf8(e.message)} bytes`);
      }
    });
  });

  test('DC-07: the same problem back to back is one entry with a repeat count and the last time; another one between starts a new entry', async () => {
    const { target, calls } = fakeConsole();
    await captured({ console: target }, () => {
      for (let i = 0; i < 5; i += 1) target.warn('[readOnly] refused a chunk');
      target.error('[readOnly] refused a chunk');
      target.warn('[readOnly] refused a chunk');
      target.warn('[readOnly] refused a chunk');
      const entries = pageDiagnostics().entries;
      assert.deepEqual(entries.map((e) => [e.level, e.repeat, e.seq]), [['warn', 5, 1], ['error', 1, 2], ['warn', 2, 3]]);
      assert.ok(entries[1].time_ms >= entries[0].time_ms && entries[2].time_ms >= entries[1].time_ms, 'the last time kept');
      assert.equal(calls.length, 8, 'the console saw every one');
    });
  });

  // Retargeted in run 7 (failure-1 section 2): a further value is never read now, so the value that logs
  // while it is read is an error whose `code` getter logs and throws (the capture reads an error's name
  // and code). Same strength: both calls reach the console, only the outer one is recorded, nothing throws.
  // Run 11 (failure-3 N1): the ring keeps a console line's first words only when they start with a head of NexTerm's: the lines
  // kept start with '[Terminal] '; a first argument that is not text is a library's line (fixed words, then its kind).
  test('DC-08: a value that logs or throws while it is read, and an original that throws, never recurse or break the caller', async () => {
    const { target, calls } = fakeConsole();
    await captured({ console: target }, () => {
      const loud = new Error('loud');
      Object.defineProperty(loud, 'code', {
        get() {
          target.error('inner: logged while the outer call is recorded');
          throw new Error('code getter failed');
        },
      });
      target.error('[Terminal] outer:', loud);
      assert.equal(calls.length, 2, 'both calls reached the console');
      const entries = pageDiagnostics().entries;
      assert.equal(entries.length, 1, `only the outer call is recorded: ${JSON.stringify(entries)}`);
      assert.equal(entries[0].message, '[Terminal] outer: [Error]');

      const hostile = new Proxy(
        {},
        {
          get() {
            throw new Error('no reading me');
          },
          has() {
            throw new Error('no asking me');
          },
          getPrototypeOf() {
            throw new Error('no prototype either');
          },
        }
      );
      target.warn('[Terminal] hostile:', hostile);
      assert.equal(pageDiagnostics().entries.at(-1).message, '[Terminal] hostile:', 'a further value that cannot be read is dropped as any other');
      target.warn(hostile);
      assert.equal(pageDiagnostics().entries.at(-1).message, `${CONSOLE_LIBRARY_ENTRY.warn} [object]`, "as a first argument: a library's line, and its kind, read without touching it");
    });

    // An original that throws: the caller sees its throw, as without the capture, and the entry is still kept.
    const throwing = { error: () => { throw new Error('console is gone'); }, warn: () => {} };
    await captured({ console: throwing }, () => {
      assert.throws(() => throwing.error('[Terminal] it failed'), /console is gone/);
      assert.deepEqual(pageDiagnostics().entries.map((e) => e.message), ['[Terminal] it failed']);
    });
  });

  test('DC-09: installed once — a second install wraps nothing twice and hands back the same removal', async () => {
    const { target, calls, originals } = fakeConsole();
    resetPageDiagnostics();
    const first = installDiagnosticsCapture({ win: null, console: target, toastStore: null, systemStore: null });
    const wrapped = target.error;
    const other = fakeConsole();
    const second = installDiagnosticsCapture({ win: null, console: other.target, toastStore: null, systemStore: null });
    try {
      assert.equal(second, first, 'the same removal');
      assert.notEqual(wrapped, originals.error, 'setup: wrapped');
      assert.equal(target.error, wrapped, 'not wrapped again');
      assert.equal(other.target.error, other.originals.error, 'a second console is not taken on');
      // Run 11 (failure-3 N1): the ring keeps a console line's first words only when they start with a head of NexTerm's.
      target.error('[Terminal] once');
      assert.equal(calls.length, 1, 'the original ran once');
      assert.deepEqual(pageDiagnostics().entries.map((e) => [e.message, e.repeat]), [['[Terminal] once', 1]]);
    } finally {
      first();
    }
    assert.equal(target.error, originals.error);
    first();
    assert.equal(target.error, originals.error, 'removing twice changes nothing');
    resetPageDiagnostics();
  });

  test('DC-10: an entry is masked as it is kept: secrets and any home always, the home, user and host the page learns once it learns them', async () => {
    const { target } = fakeConsole();
    const system = fakeStore({ homeDir: null, hostname: null });
    await captured({ console: target, systemStore: system }, () => {
      const token = `ghp_${'Zq7'.repeat(12)}`;
      // Run 11 (failure-3 N1): the ring keeps a console line's first words only when they start with a head of NexTerm's; the
      // masking is what this case checks, so each line starts with one. Still exact.
      target.error(`[Terminal] could not read /Users/zedcanary/notes.md with ${token}`);
      target.error('[Terminal] alicecanary on alicecanary-mbp, before the page knew');
      system.setState({ homeDir: '/Users/alicecanary', hostname: 'alicecanary-mbp' });
      target.error('[Terminal] alicecanary on alicecanary-mbp.local: /Users/alicecanary/x failed');
      const [first, second, third] = pageDiagnostics().entries.map((e) => e.message);
      // Run 7 (failure-1 section 2): a path is scrubbed before it is masked, so the whole path is gone, not
      // only its user segment — stricter than before; the token is still masked.
      assert.equal(first, '[Terminal] could not read <path> with ghp_[hidden]');
      assert.equal(second, '[Terminal] alicecanary on alicecanary-mbp, before the page knew', 'not known yet: the report masks again');
      assert.equal(third, '[Terminal] <user> on <host>: <path> failed');
    });
  });

  test('DC-11: main.jsx installs the capture once, before the first render, and no other file of src/ does', () => {
    const main = readFileSync(new URL('main.jsx', SRC), 'utf8');
    const calls = main.match(/installDiagnosticsCapture\(\)/g) ?? [];
    assert.equal(calls.length, 1, 'called once');
    assert.ok(/^import \{ installDiagnosticsCapture \} from '\.\/lib\/diagnostics\.js';$/m.test(main), 'imported from the module');
    assert.ok(main.indexOf('installDiagnosticsCapture();') < main.indexOf('createRoot('), 'before the render');
    const others = [];
    const walk = (dir) => {
      for (const name of readdirSync(dir)) {
        const path = join(dir, name);
        if (statSync(path).isDirectory()) walk(path);
        else if (/\.(js|jsx)$/.test(name) && !path.endsWith(join('src', 'main.jsx')) && !path.endsWith(join('lib', 'diagnostics.js'))) {
          if (readFileSync(path, 'utf8').includes('installDiagnosticsCapture(')) others.push(path);
        }
      }
    };
    // A file: URL's own path, not its .pathname: on Windows that is /D:/a/…, which
    // readdirSync read as D:\D:\a\… (run 6).
    walk(fileURLToPath(SRC));
    assert.deepEqual(others, [], 'installed elsewhere');
  });
});

// ---- AC15: the user's own text never reaches the ring -----------------------------

const T = terminalStore.useTerminalStore;
const { PERSIST_KEY } = terminalStore;
const tabById = (id) => T.getState().tabs.find((t) => t.id === id);
const prompt = (tab) => mockBridge.emit('pty-command-done', { session_id: tab.sessionId, exit_code: 0 });

const PROJECT_FIXED = '[TerminalStore] A project command was not typed, and no terminal could show why:';
const RESUME_FIXED = '[TerminalStore] A resume continues the most recent conversation, and no terminal could show why:';
const RESTORE_FIXED = '[TerminalStore] Could not restore a terminal — skipping it:';

/**
 * `fn` with the capture on the global console, its warn and error stubbed
 * (silent, every call noted: what the developer console would show), and a
 * notice sink that shows nothing — no terminal can show a notice.
 */
async function onTheConsole(fn) {
  const { warn, error } = console;
  const shown = [];
  console.warn = (...args) => shown.push(args.map(String).join(' '));
  console.error = (...args) => shown.push(args.map(String).join(' '));
  const unsink = setTerminalNoticeSink(() => false);
  resetPageDiagnostics();
  const uninstall = installDiagnosticsCapture({ win: null, console, toastStore: null, systemStore: null });
  try {
    await fn(shown);
  } finally {
    uninstall();
    unsink();
    console.warn = warn;
    console.error = error;
    resetPageDiagnostics();
  }
}

// A disk of the suite's own, as agent_resume_opencode.test.js keeps one.
const backing = new Map();
const shim = {
  getItem: (k) => (backing.has(k) ? backing.get(k) : null),
  setItem: (k, v) => backing.set(k, String(v)),
  removeItem: (k) => backing.delete(k),
  clear: () => backing.clear(),
};

/** Relaunched into `seed` on that disk, every restored shell at its prompt; `fn` gets the tab ids; all closed after. */
async function relaunchedInto(seed, fn) {
  const borrowed = globalThis.localStorage;
  globalThis.localStorage = shim;
  try {
    T.getState().dispose();
    backing.clear();
    backing.set(PERSIST_KEY, JSON.stringify({ version: SCHEMA_VERSION, data: seed }));
    T.setState({ tabs: [], activeTabId: null, isInitialized: false });
    await T.getState().init();
    for (const t of T.getState().tabs) await prompt(t);
    await fn(T.getState().tabs.map((t) => t.id));
  } finally {
    for (const t of [...T.getState().tabs]) await T.getState().closeTab(t.id);
    mockBridge.agentSessions = [];
    T.getState().dispose();
    globalThis.localStorage = borrowed;
  }
}

/** A saved workspace: one terminal per `tabs` entry ({ cwd, title, agent }), in one pane. */
const workspaceOf = (tabs) => ({
  workspaceName: 'Default',
  activeGroupId: 'group-dc',
  groups: [
    {
      id: 'group-dc', name: 'DC', createdAt: 1, activePaneId: 'pane-dc',
      tree: { type: 'leaf', id: 'pane-dc', tabIds: tabs.map((_, i) => `tab-term-${901 + i}`), activeTabId: 'tab-term-901' },
    },
  ],
  tabs: tabs.map((t, i) => ({ id: `tab-term-${901 + i}`, title: t.title ?? `Terminal ${i + 1}`, cwd: t.cwd ?? '/workspace', agent: t.agent ?? null })),
});

/** No canary anywhere in the ring; the entries that carry `fixed`, exactly. */
function ringHolds(fixed, canaries) {
  const text = ringText();
  for (const canary of canaries) assert.ok(!text.includes(canary), `${canary} reached the page ring: ${text}`);
  return pageDiagnostics().entries.filter((e) => e.message === fixed);
}

describe("Diagnostics capture: the user's own text never reaches the page ring (AC15)", () => {
  test('DC-15a: a project command no terminal can say was refused — the line, with its canary, on the console only', async () => {
    await onTheConsole(async (shown) => {
      const line = 'npm run deploy -- --tag CMDCANARY-15a';
      const S = T.getState();
      assert.equal(await S.runProjectCommand({ target: 'this', tabId: 'tab-term-90001', sessionId: 'gone', line }), false);
      assert.equal(await S.runProjectCommand({ target: 'split', tabId: 'tab-term-90002', sessionId: 'gone', line: `${line} --split` }), false);
      assert.equal(shown.length, 2, `setup: both fell back to the console: ${JSON.stringify(shown)}`);
      assert.ok(shown.every((s) => s.includes('CMDCANARY-15a')), 'the console still shows the line');
      const kept = ringHolds(PROJECT_FIXED, ['CMDCANARY', 'npm run deploy']);
      assert.equal(kept.length, 1, `one command-free entry for the event: ${ringText()}`);
      assert.deepEqual([kept[0].level, kept[0].area, kept[0].repeat, kept[0].stack], ['warn', 'console', 2, null]);
    });
  });

  test("DC-15b: a resume that continues the folder's most recent conversation, said nowhere but the console — its folder and title, with canaries, kept out", async () => {
    await onTheConsole(async (shown) => {
      const folder = '/work/CWDCANARY-15b';
      const opencode = (title) => ({ kind: 'opencode', sessionId: null, startedAt: 1, title });
      await relaunchedInto(workspaceOf([{ cwd: folder, agent: opencode('Alpha') }, { cwd: '/workspace', agent: opencode('TITLECANARY-15b plan') }]), async ([inFolder, named]) => {
        assert.equal(tabById(inFolder).cwd, folder, 'setup: restored in its folder');
        mockBridge.agentSessions = [{ id: 'ses_dddddddddddddDDDDDDDDDDDDD', title: 'Something else', updated: 1, created: 1, directory: '/workspace' }];
        resetPageDiagnostics();
        shown.length = 0;
        assert.equal(await T.getState().resumeAgent(inFolder), true, 'resumed: nothing listed for its folder');
        assert.equal(await T.getState().resumeAgent(named), true, 'resumed: no conversation of its title');
        assert.ok(shown.some((s) => s.includes(folder) && s.includes('most recent')), `the console names the folder: ${JSON.stringify(shown)}`);
        assert.ok(shown.some((s) => s.includes('TITLECANARY-15b') && s.includes('or below')), `the console names the title: ${JSON.stringify(shown)}`);
        const kept = ringHolds(RESUME_FIXED, ['CWDCANARY', 'TITLECANARY', '/work/']);
        assert.equal(kept.length, 1, `one command-free entry for both: ${ringText()}`);
        assert.deepEqual([kept[0].level, kept[0].area, kept[0].repeat], ['warn', 'console', 2]);
      });
    });
  });

  test("DC-15c: a saved terminal that cannot be restored — its title, with a canary, on the console only", async () => {
    await onTheConsole(async (shown) => {
      const original = mockBridge.invoke;
      let refused = 0;
      mockBridge.invoke = async function (command, args, ...rest) {
        if (command === 'pty_spawn' && refused < 2) {
          refused += 1;
          throw new Error('ConPTY refused');
        }
        return original.call(this, command, args, ...rest);
      };
      try {
        await relaunchedInto(workspaceOf([{ title: 'TITLECANARY-15c deploy box' }, { title: 'Terminal 2' }]), async (ids) => {
          assert.equal(refused, 2, 'setup: the first terminal failed both tries');
          assert.equal(ids.length, 1, 'setup: it was skipped, the other restored');
        });
      } finally {
        mockBridge.invoke = original;
      }
      assert.ok(shown.some((s) => s.includes('TITLECANARY-15c') && s.includes('ConPTY refused')), `the console names it: ${JSON.stringify(shown)}`);
      const kept = ringHolds(RESTORE_FIXED, ['TITLECANARY']);
      assert.deepEqual(kept.map((e) => [e.level, e.area]), [['error', 'console']], ringText());
    });
  });
});

/** The full report, now, as Copy Diagnostics builds it: the mock backend's snapshot, the real ring and stores. */
async function fullReport() {
  const snapshot = await mockBridge.invoke('diagnostics_snapshot', {});
  return buildDiagnosticsReport(await collectDiagnosticFacts({ snapshot, renderers: null }));
}

/** No canary anywhere in the report; the page-problem lines that carry `fixed`, as `[level, repeat text]`. */
function reportHolds(report, fixed, canaries) {
  for (const canary of canaries) assert.ok(!report.includes(canary), `${canary} reached the report:\n${report}`);
  const page = report.slice(report.indexOf('\n== Page problems'));
  return page
    .split('\n')
    .map((line) => / (error|warn|info) \[console\] (.*)$/.exec(line))
    .filter((m) => m && m[2].startsWith(fixed))
    .map((m) => [m[1], m[2].slice(fixed.length)]);
}

describe("Diagnostics capture: the user's own text never reaches the full report (AC15, the report's half)", () => {
  test('DC-15d: a project command no terminal can say was refused — not in the report; the command-free entry is', async () => {
    await onTheConsole(async (shown) => {
      const line = 'npm run deploy -- --tag CMDCANARY-15d';
      const S = T.getState();
      assert.equal(await S.runProjectCommand({ target: 'this', tabId: 'tab-term-90011', sessionId: 'gone', line }), false);
      assert.equal(await S.runProjectCommand({ target: 'split', tabId: 'tab-term-90012', sessionId: 'gone', line: `${line} --split` }), false);
      assert.ok(shown.length === 2 && shown.every((s) => s.includes('CMDCANARY-15d')), `setup: both fell back to the console: ${JSON.stringify(shown)}`);
      const report = await fullReport();
      const kept = reportHolds(report, PROJECT_FIXED, ['CMDCANARY', 'npm run deploy']);
      assert.equal(kept.length, 1, `one command-free entry for the event:\n${report}`);
      assert.equal(kept[0][0], 'warn');
      assert.match(kept[0][1], /^ \(repeated 2 times, the last at [0-9T:.-]+Z\)$/);
    });
  });

  test("DC-15e: a resume that continues the folder's most recent conversation — the folder and title, still on open terminals, not in the report; the command-free entry is", async () => {
    await onTheConsole(async (shown) => {
      const folder = '/work/CWDCANARY-15e';
      const opencode = (title) => ({ kind: 'opencode', sessionId: null, startedAt: 1, title });
      await relaunchedInto(workspaceOf([{ cwd: folder, agent: opencode('Alpha'), title: 'TABCANARY-15e one' }, { cwd: '/workspace', agent: opencode('TITLECANARY-15e plan') }]), async ([inFolder, named]) => {
        mockBridge.agentSessions = [{ id: 'ses_eeeeeeeeeeeeeEEEEEEEEEEEEE', title: 'Something else', updated: 1, created: 1, directory: '/workspace' }];
        resetPageDiagnostics();
        shown.length = 0;
        assert.equal(await T.getState().resumeAgent(inFolder), true);
        assert.equal(await T.getState().resumeAgent(named), true);
        assert.ok(shown.some((s) => s.includes(folder)) && shown.some((s) => s.includes('TITLECANARY-15e')), `setup: the console names both: ${JSON.stringify(shown)}`);
        assert.ok(T.getState().tabs.some((t) => t.cwd === folder), 'setup: the terminal in that folder is still open');
        const report = await fullReport();
        const kept = reportHolds(report, RESUME_FIXED, ['CWDCANARY', 'TITLECANARY', 'TABCANARY', '/work/']);
        assert.equal(kept.length, 1, `one command-free entry for both:\n${report}`);
        assert.equal(kept[0][0], 'warn');
        assert.match(kept[0][1], /^ \(repeated 2 times, the last at [0-9T:.-]+Z\)$/);
        assert.match(report, /\nTerminals: 2, groups: 1\nT1: [^\n]+\nT2: [^\n]+\n\n/, 'the open terminals, as T1 and T2 only');
      });
    });
  });

  test('DC-15f: a saved terminal that cannot be restored — its title not in the report; the command-free entry is', async () => {
    await onTheConsole(async (shown) => {
      const original = mockBridge.invoke;
      let refused = 0;
      mockBridge.invoke = async function (command, args, ...rest) {
        if (command === 'pty_spawn' && refused < 2) {
          refused += 1;
          throw new Error('ConPTY refused');
        }
        return original.call(this, command, args, ...rest);
      };
      let report = null;
      try {
        await relaunchedInto(workspaceOf([{ title: 'TITLECANARY-15f deploy box' }, { title: 'TITLECANARY-15f kept' }]), async (ids) => {
          assert.equal(ids.length, 1, 'setup: the first skipped, the other restored');
          report = await fullReport();
        });
      } finally {
        mockBridge.invoke = original;
      }
      assert.ok(shown.some((s) => s.includes('TITLECANARY-15f deploy box')), `setup: the console names it: ${JSON.stringify(shown)}`);
      const kept = reportHolds(report, RESTORE_FIXED, ['TITLECANARY']);
      assert.deepEqual(kept, [['error', '']], report);
    });
  });
});

describe('Diagnostics capture: teardown', () => {
  test('DC-99: the ring is empty, the global console is its own again, and no capture is left installed', () => {
    resetPageDiagnostics();
    assert.deepEqual(pageDiagnostics(), { entries: [], dropped: 0 });
    assert.notEqual(console.warn.name, 'diagnosticsConsole', 'console.warn still wrapped');
    assert.notEqual(console.error.name, 'diagnosticsConsole', 'console.error still wrapped');
    // A capture left behind would make this install a no-op: the fresh console would stay unwrapped.
    const { target, originals } = fakeConsole();
    const uninstall = installDiagnosticsCapture({ win: null, console: target, toastStore: null, systemStore: null });
    try {
      assert.notEqual(target.warn, originals.warn, 'a capture was still installed');
    } finally {
      uninstall();
    }
    assert.equal(target.warn, originals.warn);
    resetPageDiagnostics();
  });
});
