/**
 * In-app updates, what a restart stops (T-20261219-224308-9456, B7, plan
 * step P6; AC9): src/lib/updateRestart.js counted from terminalStore and
 * editorStore fixtures — terminals, agents working, waiting and idle,
 * unsaved tabs — zero, one and many; the warning's words, which promise only
 * what comes back, and why Restart Now is off (T-20261223-114647-7593,
 * F-C3); and `prepareRestart` (src/hooks/useUnsavedGuard.js): the
 * unsaved prompt first, the scrollback flush only after it, nothing flushed
 * on Cancel — on stand-ins and on the real editor store (kind 'restart').
 */
import { readFileSync } from 'node:fs';
import { describe, test, beforeEach, afterEach, assert } from '../e2e/harness/testFramework.js';
import { RESTART_NOT_READY_TEXT, restartErrorText, restartImpact, restartNotReadyText, restartWording } from '../../src/lib/updateRestart.js';
import { prepareRestart } from '../../src/hooks/useUnsavedGuard.js';
import { useEditorStore, isPreviewTab } from '../../src/stores/editorStore.js';
import { useTerminalStore } from '../../src/stores/terminalStore.js';

const source = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const settle = async () => {
  for (let i = 0; i < 20; i += 1) await new Promise((resolve) => setImmediate(resolve));
};

/** A terminal tab; `agent` 'claude' or 'opencode' runs one typed into this shell. */
function term(id, { agent = null, exited = false, offered = false } = {}) {
  const tab = { id, sessionId: `sess-${id}`, title: id, cwd: '/w', running: false, exited: exited ? { code: 0 } : null };
  if (agent) {
    tab.agent = { kind: agent };
    tab.agentTyped = { sessionId: `sess-${id}` };
    if (offered) tab.agentResumeOffered = true;
  }
  return tab;
}

const file = (id, { dirty = false, kind } = {}) => ({ id, fileName: `${id}.txt`, filePath: `/w/${id}.txt`, isDirty: dirty, ...(kind ? { kind } : {}) });
const act = (state) => Object.freeze({ state, since: 1 });

/** Many: 9 terminals, agents working, waiting (blocked), idle, unknown, offered back, in an exited shell, and an OpenCode. */
const MANY = {
  terminal: {
    tabs: [
      term('a', { agent: 'claude' }),
      term('b', { agent: 'claude' }),
      term('c', { agent: 'claude' }),
      term('d', { agent: 'claude' }),
      term('e', { agent: 'opencode' }),
      term('f', { agent: 'claude', offered: true }),
      term('g', { agent: 'claude', exited: true }),
      term('h'),
      term('i', { agent: 'claude' }),
    ],
    agentActivity: { a: act('working'), b: act('blocked'), c: act('idle'), f: act('working'), g: act('blocked'), i: act('blocked'), gone: act('working') },
  },
  editor: {
    tabs: [file('x', { dirty: true }), file('y', { dirty: true }), file('z'), file('p', { dirty: true, kind: 'markdown-preview' })],
  },
};

describe('Restart impact: the counts (AC9)', () => {
  test('UR-01 none: no store state at all, and empty stores, count zero everywhere', () => {
    const zero = { terminals: 0, agents: 0, working: 0, waiting: 0, unsaved: 0 };
    assert.deepEqual({ ...restartImpact() }, zero);
    assert.deepEqual({ ...restartImpact({ terminal: { tabs: [], agentActivity: {} }, editor: { tabs: [] } }) }, zero);
    assert.deepEqual({ ...restartImpact({ terminal: { tabs: null }, editor: { tabs: 'x' } }) }, zero);
  });

  test('UR-02 one of each: one terminal with Claude Code working, one unsaved tab', () => {
    assert.deepEqual(
      { ...restartImpact({ terminal: { tabs: [term('a', { agent: 'claude' })], agentActivity: { a: act('working') } }, editor: { tabs: [file('x', { dirty: true })] } }) },
      { terminals: 1, agents: 1, working: 1, waiting: 0, unsaved: 1 }
    );
    assert.deepEqual(
      { ...restartImpact({ terminal: { tabs: [term('a', { agent: 'claude' })], agentActivity: { a: act('blocked') } } }) },
      { terminals: 1, agents: 1, working: 0, waiting: 1, unsaved: 0 }
    );
    assert.deepEqual(
      { ...restartImpact({ terminal: { tabs: [term('a', { agent: 'claude' })], agentActivity: { a: act('idle') } } }) },
      { terminals: 1, agents: 1, working: 0, waiting: 0, unsaved: 0 },
      'idle is neither working nor waiting'
    );
  });

  test('UR-03 many: exactly what runs — not an agent only offered back, not one in an exited shell, not an activity of a terminal gone; no preview tab', () => {
    assert.deepEqual({ ...restartImpact(MANY) }, { terminals: 9, agents: 6, working: 1, waiting: 2, unsaved: 2 });
  });

  test('UR-04 the real stores’ own fields: counted from terminalStore and editorStore as the fixtures put them there', () => {
    const t0 = useTerminalStore.getState();
    const e0 = useEditorStore.getState();
    try {
      useTerminalStore.setState({ tabs: MANY.terminal.tabs, agentActivity: MANY.terminal.agentActivity });
      useEditorStore.setState({ tabs: MANY.editor.tabs });
      const impact = restartImpact({ terminal: useTerminalStore.getState(), editor: useEditorStore.getState() });
      assert.deepEqual({ ...impact }, { terminals: 9, agents: 6, working: 1, waiting: 2, unsaved: 2 });
      // The editor's own rule for a tab whose close throws edits away.
      const theirs = useEditorStore.getState().tabs.filter((t) => !isPreviewTab(t) && t.isDirty).length;
      assert.equal(impact.unsaved, theirs);
    } finally {
      useTerminalStore.setState({ tabs: t0.tabs, agentActivity: t0.agentActivity });
      useEditorStore.setState({ tabs: e0.tabs });
    }
  });
});

describe('Restart impact: the words (AC9)', () => {
  test('UR-10 the counts said, singular and plural; agents and unsaved tabs only when there are some', () => {
    const one = restartWording({ terminals: 1, agents: 1, working: 1, waiting: 0, unsaved: 1 }, { version: '2.0.0' });
    assert.equal(one.title, 'Restart to Update NexTerm');
    assert.equal(one.lead, 'NexTerm closes, installs 2.0.0 and opens again.');
    assert.deepEqual(one.items, [
      { id: 'terminals', text: '1 terminal closes: its shell and everything running in it stop.' },
      { id: 'agents', text: '1 agent stops (1 working).' },
      { id: 'unsaved', text: '1 editor tab has unsaved changes: you are asked to save it first.' },
    ]);
    const many = restartWording({ terminals: 8, agents: 5, working: 1, waiting: 2, unsaved: 3 });
    assert.equal(many.lead, 'NexTerm closes, installs the update and opens again.');
    assert.deepEqual(many.items.map((i) => i.text), [
      '8 terminals close: their shells and everything running in them stop.',
      '5 agents stop (1 working, 2 waiting for you).',
      '3 editor tabs have unsaved changes: you are asked to save them first.',
    ]);
    const none = restartWording({ terminals: 0, agents: 0, working: 0, waiting: 0, unsaved: 0 });
    assert.deepEqual(none.items, [{ id: 'terminals', text: 'No terminal is open.' }]);
    assert.equal(restartWording({ terminals: 1, agents: 1, working: 0, waiting: 0, unsaved: 0 }).items[1].text, '1 agent stops.');
  });

  test('UR-11 what comes back follows the two settings, and never says anything runs again', () => {
    const on = restartWording({ terminals: 1 }, { restoreScrollback: true, restoreTabs: true }).after;
    assert.equal(
      on,
      'Groups, layouts, folders and each terminal’s last output come back, with new shells. Open files reopen as they are on disk. An agent’s conversation is offered back, not restarted, and nothing else that was running starts again by itself.'
    );
    const off = restartWording({ terminals: 1 }, { restoreScrollback: false, restoreTabs: false }).after;
    assert.ok(!/last output|Open files/.test(off), `promised with both settings off: ${off}`);
    assert.ok(off.startsWith('Groups, layouts and folders come back, with new shells.'), off);
  });

  test('UR-12 a failure says nothing was closed', () => {
    assert.equal(restartErrorText('install-failed', 'The update could not be installed (install-failed)'), 'The update could not be installed (install-failed). NexTerm did not restart: everything is still open.');
    assert.equal(restartErrorText('unsaved-check-failed', 'x'), 'Could not check for unsaved changes. NexTerm did not restart: everything is still open.');
  });

  test('UR-13 why Restart Now is off follows the status: the step under way, else that the update has to be downloaded again (F-C3)', () => {
    assert.equal(restartNotReadyText({ state: 'installing' }), 'The update is already being installed');
    assert.equal(restartNotReadyText({ state: 'downloading' }), 'The update is still downloading');
    assert.equal(restartNotReadyText({ state: 'checking' }), 'NexTerm is checking for updates');
    assert.equal(RESTART_NOT_READY_TEXT, 'The update has to be downloaded again before NexTerm can restart into it');
    for (const status of [{ state: 'idle' }, { state: 'available' }, null, undefined, {}, { state: 7 }, { state: 'a later step' }]) {
      assert.equal(restartNotReadyText(status), RESTART_NOT_READY_TEXT, JSON.stringify(status));
    }
  });
});

describe('prepareRestart: the unsaved prompt, then the flush (AC9)', () => {
  /** A backend stand-in that records the flush and lets it go by hand. */
  function api() {
    const flushed = [];
    let release;
    const gate = new Promise((r) => {
      release = r;
    });
    return { flushed, release: () => release(), flush: () => (flushed.push('flush'), gate) };
  }

  test('UR-20 nothing unsaved: no prompt, the flush, then true', async () => {
    const b = api();
    const asked = [];
    let done = null;
    prepareRestart({ askBeforeLeaving: (kind) => (asked.push(kind), null) }, b).then((v) => (done = v));
    await settle();
    assert.deepEqual(asked, ['restart']);
    assert.deepEqual(b.flushed, ['flush']);
    assert.equal(done, null, 'went on before the flush resolved');
    b.release();
    await settle();
    assert.equal(done, true);
  });

  test('UR-21 unsaved: the prompt first, no flush until it is answered; Cancel (null) is false and nothing is flushed', async () => {
    const b = api();
    let answer;
    let proceed;
    const editor = {
      askBeforeLeaving: (kind, go) => {
        proceed = go;
        return new Promise((r) => {
          answer = r;
        });
      },
    };
    let done = 'pending';
    prepareRestart(editor, b).then((v) => (done = v));
    await settle();
    assert.deepEqual(b.flushed, [], 'flushed while the prompt was up');
    assert.equal(done, 'pending');
    answer(null);
    await settle();
    assert.equal(done, false);
    assert.deepEqual(b.flushed, [], 'Cancel flushed');
    assert.equal(typeof proceed, 'function');
  });

  test('UR-22 the real editor store: an unsaved tab asks Save / Don’t Save / Cancel as kind ‘restart’; Don’t Save flushes and goes on, Cancel does not', async () => {
    const e0 = useEditorStore.getState();
    try {
      useEditorStore.setState({ tabs: [file('x', { dirty: true }), file('p', { dirty: true, kind: 'markdown-preview' })], pendingClose: null });
      const b = api();
      b.release();
      let done = 'pending';
      prepareRestart(useEditorStore.getState(), b).then((v) => (done = v));
      await settle();
      const pending = useEditorStore.getState().pendingClose;
      assert.deepEqual({ kind: pending?.kind, names: pending?.names }, { kind: 'restart', names: ['x.txt'] });
      assert.deepEqual(b.flushed, []);
      await useEditorStore.getState().discardPendingClose();
      await settle();
      assert.deepEqual(b.flushed, ['flush'], 'Don’t Save: then the flush');
      assert.equal(done, true);

      const c = api();
      c.release();
      done = 'pending';
      prepareRestart(useEditorStore.getState(), c).then((v) => (done = v));
      await settle();
      useEditorStore.getState().cancelPendingClose();
      await settle();
      assert.equal(done, false, 'Cancel');
      assert.deepEqual(c.flushed, []);
    } finally {
      useEditorStore.setState({ tabs: e0.tabs, pendingClose: null });
    }
  });

  test('UR-23 the prompt says why for a restart, and the restart waits for saves still writing as a quit does', () => {
    assert.match(source('../../src/components/editor/EditorPrompts.jsx'), /: kind === 'restart'\n\s+\? 'Restarting to update closes every editor tab\. '/);
    assert.match(source('../../src/stores/editorStore.js'), /const LEAVING = new Set\(\['window', 'quit', 'root', 'restart'\]\);/);
  });
});
