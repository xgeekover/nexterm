/**
 * The strip a pane shows while lines NexTerm types on its own are held for
 * the shell's first prompt, mounted (src/components/terminal/
 * PromptWaitStrip.jsx; task A, item 1, AC8).
 *
 * A shell that reports its first prompt is no longer typed into after a fixed
 * wait: the line is held, with no time limit, until the prompt comes (see
 * prompt_hold.test.js for the store). With no limit, the user has to see what
 * waits and have a way on: the strip names the held lines (`tab.promptHold`),
 * Type Now types them (`typeHeldNow`) and Cancel drops them
 * (`cancelHeldTyping`). It shows only during a hold; Type Now is disabled
 * while the terminal asks for a password, as the store would refuse the line
 * then; and it never takes focus on its own, since it comes up while the user
 * may be answering the rc file's question in the terminal. It is a row of its
 * own above the terminal in TerminalSplitContainer.jsx, as the read-only strip
 * is (the source order is read, as read_only.test.js RO-18 does).
 *
 * What a store subscription, a click and focus do is out of reach of
 * `renderToString`, so the strip is rendered with real React on the
 * hand-written page of react_page.js, bundled with esbuild as
 * agent_sessions_rename_mounted.test.js does: React, react-dom and zustand
 * real, the store and the browser mock bundled with it (their own instances,
 * shared with nothing else), lucide's icons stood in for.
 */
import { build } from 'esbuild';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { describe, test, assert } from '../e2e/harness/testFramework.js';
import { onPage, letItRun } from './react_page.js';

const h = React.createElement;
const TERMINAL_DIR = fileURLToPath(new URL('../../src/components/terminal/', import.meta.url));
/** Kept real: the React the page renders with must be the one the component calls. */
const REAL = new Set(['react', 'react/jsx-runtime', 'react-dom', 'zustand']);

/** The names `file` imports from lucide-react, each stood in for by an icon that draws nothing. */
function lucideStandIn(file) {
  const names = new Set();
  const text = readFileSync(file, 'utf8');
  for (const m of text.matchAll(/import\s*\{([^}]*)\}\s*from\s*['"]lucide-react['"]/g)) {
    for (const part of m[1].split(',')) {
      const name = part.trim().split(/\s+as\s+/)[0];
      if (name) names.add(name);
    }
  }
  return `const Icon = () => null; ${[...names].map((n) => `export const ${n} = Icon;`).join(' ')}`;
}

let loading = null;
function loadStrip() {
  loading ??= build({
    stdin: {
      contents: [
        "export * from './PromptWaitStrip.jsx';",
        "export { useTerminalStore, __setAgentPromptWaitMs, __typingWaitCount } from '../../stores/terminalStore.js';",
        "export { TYPING_HIDDEN_LABEL } from '../../lib/secretInput.js';",
        "export { setTerminalNoticeSink } from '../../lib/terminalNotice.js';",
        "export { mockBridge } from '../../lib/ipc.js';",
      ].join('\n'),
      resolveDir: TERMINAL_DIR,
      sourcefile: 'prompt-wait-strip-under-test.js',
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
        name: 'strip-stand-ins',
        setup(b) {
          b.onResolve({ filter: /.*/ }, (args) => {
            if (REAL.has(args.path)) return { path: import.meta.resolve(args.path), external: true };
            return args.path === 'lucide-react' ? { path: args.importer, namespace: 'lucide' } : undefined;
          });
          b.onLoad({ filter: /.*/, namespace: 'lucide' }, (args) => ({ contents: lucideStandIn(args.path), loader: 'js' }));
        },
      },
    ],
  }).then(({ outputFiles }) =>
    import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].text).toString('base64')}`)
  );
  return loading;
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(check, what, ms = 2000) {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await sleep(5);
  }
}

const HELD = ['Claude Code', 'startup command: npm run dev'];
const fakeTab = (id) => ({ id, title: id, cwd: '/workspace/src', promptHold: null });

/**
 * Two panes, each a `[data-pane-body]` box with the terminal's textarea and
 * its strip above it, as TerminalSplitContainer lays them out, on a store
 * holding the two fake terminals; then `fn(it)`. The store's two actions are
 * stood in for (unless `realActions`) and every call is in `it.calls`; the
 * store state is put back after.
 */
async function withStrips(ui, fn, { realActions = false } = {}) {
  const T = ui.useTerminalStore;
  const saved = T.getState();
  const calls = [];
  if (!realActions) {
    T.setState({
      typeHeldNow: (id) => calls.push(['typeHeldNow', id]),
      cancelHeldTyping: (id) => calls.push(['cancelHeldTyping', id]),
    });
  }
  T.setState({ tabs: [fakeTab('t1'), fakeTab('t2')], secretInput: {} });
  try {
    await onPage(async (p) => {
      const proto = Object.getPrototypeOf(p.document.createElement('div'));
      const had = Object.getOwnPropertyDescriptor(proto, 'closest');
      // The one selector the strip asks it: the pane body above it.
      proto.closest = function closest(selector) {
        const name = /^\[([\w-]+)\]$/.exec(selector)?.[1];
        assert.ok(name, `the test page's closest() does not understand ${selector}`);
        for (let n = this; n; n = n.parentNode) if (n.nodeType === 1 && n.hasAttribute(name)) return n;
        return null;
      };
      try {
        const pane = (id) =>
          h(
            'div',
            { key: id, 'data-pane-body': id },
            h(ui.PromptWaitStrip, { tabId: id }),
            h('textarea', { className: 'xterm-helper-textarea', 'data-terminal': id })
          );
        p.render(h('div', null, pane('t1'), pane('t2')));
        await letItRun();
        const it = {
          p,
          T,
          calls,
          hold: (id, items) =>
            p.settled(() =>
              T.setState((s) => ({ tabs: s.tabs.map((t) => (t.id === id ? { ...t, promptHold: items ? { since: Date.now(), items } : null } : t)) }))
            ),
          hidden: (id, on) => p.settled(() => T.setState((s) => ({ secretInput: { ...s.secretInput, [id]: on || undefined } }))),
          strips: () => p.document.querySelectorAll('[data-prompt-wait-strip]'),
          strip: (id) => p.document.querySelector(`[data-prompt-wait-strip="${id}"]`),
          typeNow: (id) => p.document.querySelector(`[data-prompt-wait-type-now="${id}"]`),
          cancel: (id) => p.document.querySelector(`[data-prompt-wait-cancel="${id}"]`),
          terminal: (id) => p.document.querySelector(`[data-terminal="${id}"]`),
        };
        await fn(it);
        p.unmount();
      } finally {
        if (had) Object.defineProperty(proto, 'closest', had);
        else delete proto.closest;
      }
    });
  } finally {
    T.setState({
      tabs: saved.tabs,
      secretInput: saved.secretInput,
      typeHeldNow: saved.typeHeldNow,
      cancelHeldTyping: saved.cancelHeldTyping,
    });
  }
}

describe('The prompt wait strip: shown only during a hold, Type Now and Cancel, no focus taken (task A, item 1, AC8)', () => {
  test('PW-01: nothing without a hold; during one, the terminal\u{2019}s own strip names every held line; gone with the hold', async () => {
    const ui = await loadStrip();
    await withStrips(ui, async (it) => {
      assert.equal(it.strips().length, 0, 'a strip with nothing held');
      it.hold('t1', HELD);
      assert.equal(it.strips().length, 1, 'one terminal holds: one strip');
      const strip = it.strip('t1');
      assert.ok(strip, "the holding terminal's pane shows no strip");
      assert.equal(strip.getAttribute('role'), 'status');
      // A row of its own, never laid over the terminal: thin, in the flow.
      const cls = (strip.getAttribute('class') ?? '').split(/\s+/);
      assert.ok(cls.includes('shrink-0') && cls.includes('h-[24px]') && !cls.includes('absolute'), `the strip is not a thin row of its own: ${cls.join(' ')}`);
      const text = strip.querySelector('[data-prompt-wait-text]').textContent;
      assert.equal(text, `${ui.PROMPT_WAIT_TEXT} Claude Code, startup command: npm run dev`, 'the strip does not say what waits');
      assert.ok(text.startsWith("Waiting for the shell\u{2019}s first prompt to type:"), text);
      assert.equal(strip.getAttribute('title'), text, 'the full words are not in the tooltip of a strip that truncates');
      const buttons = strip.querySelectorAll('button');
      assert.deepEqual(buttons.map((b) => b.textContent), ['Type Now', 'Cancel']);
      assert.ok(buttons.every((b) => !b.hasAttribute('disabled')), 'a button disabled with typing not hidden');
      assert.ok(buttons.every((b) => b.getAttribute('type') === 'button'));
      // A label is drawn as one cleaned line, whatever it holds.
      it.hold('t2', ['project command: make\ttest\nnow']);
      assert.equal(it.strip('t2').querySelector('[data-prompt-wait-text]').textContent, `${ui.PROMPT_WAIT_TEXT} project command: make test now`);
      // The hold ends (the prompt came, or the terminal went): the strip goes.
      it.hold('t1', null);
      assert.equal(it.strip('t1'), null, 'the strip outlived the hold');
      it.hold('t2', []);
      assert.equal(it.strips().length, 0, 'a strip for a hold with nothing in it');
    });
  });

  test('PW-02: Type Now calls typeHeldNow and Cancel calls cancelHeldTyping, for the terminal whose strip it is', async () => {
    const ui = await loadStrip();
    await withStrips(ui, async (it) => {
      it.hold('t1', HELD);
      it.hold('t2', ['Claude Code (resume)']);
      it.p.click(it.typeNow('t2'));
      assert.deepEqual(it.calls, [['typeHeldNow', 't2']]);
      it.p.click(it.cancel('t1'));
      assert.deepEqual(it.calls, [['typeHeldNow', 't2'], ['cancelHeldTyping', 't1']]);
      // The button goes with the strip: the keyboard goes to that pane's terminal.
      await letItRun();
      assert.ok(it.p.document.activeElement === it.terminal('t1'), "Cancel did not hand the keyboard to its pane's terminal");
    });
  });

  test('PW-03: Type Now is disabled, and says why, while the terminal asks for a password; Cancel still works', async () => {
    const ui = await loadStrip();
    await withStrips(ui, async (it) => {
      it.hold('t1', HELD);
      it.hold('t2', HELD);
      it.hidden('t1', true);
      const typeNow = it.typeNow('t1');
      assert.ok(typeNow.hasAttribute('disabled'), 'Type Now offered into a password prompt');
      assert.equal(typeNow.getAttribute('title'), ui.TYPING_HIDDEN_LABEL, 'a disabled Type Now that does not say why');
      assert.ok(!it.typeNow('t2').hasAttribute('disabled'), "another terminal's password prompt disabled this one's Type Now");
      it.p.click(typeNow);
      assert.deepEqual(it.calls, [], 'a disabled Type Now still typed');
      assert.ok(!it.cancel('t1').hasAttribute('disabled'), 'Cancel disabled with typing hidden');
      it.p.click(it.cancel('t1'));
      assert.deepEqual(it.calls, [['cancelHeldTyping', 't1']]);
      // The password prompt is gone, the hold is not: Type Now is back.
      it.hidden('t1', false);
      assert.ok(!it.typeNow('t1').hasAttribute('disabled'), 'Type Now stayed disabled after the password prompt went');
      assert.notEqual(it.typeNow('t1').getAttribute('title'), ui.TYPING_HIDDEN_LABEL);
      it.p.click(it.typeNow('t1'));
      assert.deepEqual(it.calls.at(-1), ['typeHeldNow', 't1']);
    });
  });

  test('PW-04: the strip coming, changing and going leaves focus where it was', async () => {
    const ui = await loadStrip();
    await withStrips(ui, async (it) => {
      const terminal = it.terminal('t1');
      terminal.focus();
      it.hold('t1', ['Claude Code']);
      await letItRun();
      // Compared as a yes or no: a failure message that printed both page
      // elements would print the whole page.
      assert.ok(it.p.document.activeElement === terminal, 'the strip took the focus from the terminal being typed into');
      it.hold('t1', HELD);
      it.hidden('t1', true);
      await letItRun();
      assert.ok(it.p.document.activeElement === terminal, 'a second held line, or a password prompt, moved the focus');
      it.hold('t1', null);
      await letItRun();
      assert.ok(it.p.document.activeElement === terminal, 'the strip going moved the focus');
    });
  });

  test('PW-05: on the real store, a held startup command is named; Cancel drops it, and Type Now types the next', async () => {
    const ui = await loadStrip();
    const { useTerminalStore: T, mockBridge } = ui;
    const original = mockBridge.invoke;
    const previousWait = ui.__setAgentPromptWaitMs(40);
    const previousReports = mockBridge.reportsPrompt;
    const storage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    const backing = new Map();
    Object.defineProperty(globalThis, 'localStorage', {
      value: { getItem: (k) => (backing.has(k) ? backing.get(k) : null), setItem: (k, v) => backing.set(k, String(v)), removeItem: (k) => backing.delete(k), clear: () => backing.clear() },
      configurable: true,
      writable: true,
    });
    const writes = [];
    const notes = [];
    const unsink = ui.setTerminalNoticeSink((tabId, message) => {
      notes.push({ tabId, message });
      return true;
    });
    mockBridge.reportsPrompt = true;
    mockBridge.invoke = async function (command, args, ...rest) {
      if (command === 'pty_write') {
        writes.push(args?.data);
        return null;
      }
      if (command === 'pty_input_hidden') return false;
      return original.call(this, command, args, ...rest);
    };
    try {
      await T.getState().init();
      const tab = await T.getState().createTab();
      assert.equal(tab?.reportsPrompt, true, 'premise: the spawn result said it reports its first prompt');
      await onPage(async (p) => {
        p.render(h('div', { 'data-pane-body': tab.id }, h(ui.PromptWaitStrip, { tabId: tab.id })));
        const strip = () => p.document.querySelector(`[data-prompt-wait-strip="${tab.id}"]`);
        assert.equal(strip(), null, 'a strip before anything is held');

        const first = T.getState().typeStartupCommand(tab.id, 'npm run dev');
        await until(() => strip(), 'the strip');
        assert.ok(strip().textContent.includes('startup command: npm run dev'), strip().textContent);
        p.click(p.document.querySelector(`[data-prompt-wait-cancel="${tab.id}"]`));
        assert.equal(await first, false, 'a cancelled startup command said it was typed');
        await letItRun();
        assert.equal(strip(), null, 'the strip outlived Cancel');
        assert.deepEqual(writes, [], 'Cancel typed the line');
        assert.ok(notes.some((n) => n.message === 'startup command not typed \u{2014} cancelled: npm run dev'), JSON.stringify(notes));

        const second = T.getState().typeStartupCommand(tab.id, 'make test');
        await until(() => strip(), 'the strip again');
        p.click(p.document.querySelector(`[data-prompt-wait-type-now="${tab.id}"]`));
        assert.equal(await second, true, 'Type Now did not type the held line');
        await letItRun();
        assert.equal(strip(), null, 'the strip outlived Type Now');
        assert.deepEqual(writes, ['make test\r']);
        p.unmount();
      });
    } finally {
      mockBridge.invoke = original;
      mockBridge.reportsPrompt = previousReports;
      ui.__setAgentPromptWaitMs(previousWait);
      unsink();
      for (const t of [...T.getState().tabs]) await T.getState().closeTab(t.id);
      if (storage) Object.defineProperty(globalThis, 'localStorage', storage);
      else delete globalThis.localStorage;
    }
    await until(() => ui.__typingWaitCount() === 0, 'every wait to unsubscribe');
  });

  test('PW-06: the strip is mounted in each pane, a row next to the read-only strip, above the terminal', () => {
    const container = readFileSync(new URL('../../src/components/terminal/TerminalSplitContainer.jsx', import.meta.url), 'utf8');
    const mount = '<PromptWaitStrip tabId={boundTab.id} />';
    assert.ok(container.includes("import { PromptWaitStrip } from './PromptWaitStrip.jsx';"), 'the strip is not imported');
    assert.equal(container.split(mount).length - 1, 1, 'the strip is not mounted exactly once');
    const at = container.indexOf(mount);
    assert.ok(at > container.indexOf('<ReadOnlyStrip tabId={boundTab.id} />'), 'the strip is not next to the read-only strip, after it');
    assert.ok(at < container.indexOf('<TerminalView tabId={boundTab.id} active={isActivePane} />'), 'the strip, above the terminal');
    assert.ok(at < container.indexOf('<div className="relative flex-1 min-h-0">'), 'the strip is inside the box the terminal is drawn in, over it');
  });
});
