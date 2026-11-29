/**
 * Claude Code's OSC 7501 status reports on the page (Orca bundle 6, B1,
 * step P2): src/lib/programStatus.js, the `blocked` state and the immediate
 * turn end in src/lib/agentActivity.js, the store's `noteProgramStatus` and
 * its ownership of a run (src/stores/terminalStore.js), and the setting
 * (src/stores/settingsStore.js `terminalProgramStatus`).
 *
 * AC3 — the mapping, the trust gate, done without the settle time.
 * AC4 — precedence with the title path. AC8 — the setting off.
 * F7 — the message helper (cleaned, masked, cut to 200).
 * H1 — PS-50 to PS-54 replay what Claude Code 2.1.332 really sent
 * (tests/fixtures/claude-2.1.332-*.json) through the store.
 *
 * The store is driven through `mockBridge.emit('pty-program-status', …)`,
 * the payload the backend sends (src-tauri/src/models.rs), on injected clocks
 * and an injected timer (`__setAgentActivityClocks`). Writes to the
 * terminals are held. PS-99 puts the clocks, the attention source, the
 * desktop gate, the settings and the store back.
 */
import { readFileSync } from 'node:fs';
import { describe, test, assert } from '../e2e/harness/testFramework.js';
import * as terminalStore from '../../src/stores/terminalStore.js';
import {
  useSettingsStore,
  SETTINGS_DEFAULTS,
  programStatusEnabled,
  pushProgramStatusSetting,
} from '../../src/stores/settingsStore.js';
import { mockBridge } from '../../src/lib/ipc.js';
import { setTerminalNoticeSink } from '../../src/lib/terminalNotice.js';
import { claudeTitleWhileReporting } from '../../src/lib/agents.js';
import { terminalStatus } from '../../src/lib/terminalStatus.js';
import { AGENT_IDLE_SETTLE_MS, NO_AGENT_ACTIVITY, agentDoneBody, endAgentTurn, nextAgentActivity } from '../../src/lib/agentActivity.js';
import {
  BLOCKED_KIND_LABELS,
  PROGRAM_STATUS_AGENTS,
  PROGRAM_STATUS_MESSAGE_INTERVAL_MS,
  PROGRAM_STATUS_MESSAGE_MAX,
  blockedKindLabel,
  conversationTitleOf,
  programStatusAccepted,
  programStatusAgentOf,
  programStatusBlockedBody,
  programStatusDoneBody,
  programStatusMessage,
  programStatusReport,
  programStatusStep,
} from '../../src/lib/programStatus.js';

const T = terminalStore.useTerminalStore;
const { __setAgentActivityClocks, __setAttentionSource, setProgramDesktopGate, onAgentTitleShown } = terminalStore;
const tabById = (id) => T.getState().tabs.find((t) => t.id === id);

const TOKEN = `ghp_${'a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8'}`;
const IDLE = '✳';
const SPIN = '◐';
const TITLE = 'Fix the flaky login test';

const FOCUSED = Object.freeze({ focused: true, visible: true });
const BACKGROUND = Object.freeze({ focused: false, visible: true });

const prompt = (tab, exitCode = 0) => mockBridge.emit('pty-command-done', { session_id: tab.sessionId, exit_code: exitCode });
const started = (tab) => mockBridge.emit('pty-command-started', { session_id: tab.sessionId });
const show = (tab, title) => mockBridge.emit('pty-title', { session_id: tab.sessionId, title });
/** A report as the backend sends it: every field present, null when the report did not carry it. */
const report = (tab, state, fields = {}) =>
  mockBridge.emit('pty-program-status', {
    session_id: tab.sessionId,
    state,
    kind: null,
    app: 'claude-code',
    id: null,
    progress: null,
    msg: null,
    title: null,
    ...fields,
  });
const reset = (tab, reason) => mockBridge.emit('pty-program-status-reset', { session_id: tab.sessionId, reason });

/** Clocks: `now` monotonic, `wall` a `Date.now()`, and timers that fire only when `advance` passes them (agent_activity.test.js's). */
function fakeClocks() {
  let mono = 1_000;
  let wall = 1_700_000_000_000;
  const timers = [];
  return {
    now: () => mono,
    wall: () => wall,
    schedule: (fn, ms) => {
      const timer = { at: mono + ms, fn, live: true };
      timers.push(timer);
      return () => {
        timer.live = false;
      };
    },
    pending: () => timers.filter((t) => t.live).length,
    advance(ms) {
      const end = mono + ms;
      for (;;) {
        const due = timers.filter((t) => t.live && t.at <= end).sort((a, b) => a.at - b.at)[0];
        if (!due) break;
        wall += due.at - mono;
        mono = due.at;
        due.live = false;
        due.fn();
      }
      wall += end - mono;
      mono = end;
    },
  };
}

let clocks = null;
let focused = true;
let saved = null;

/** `fn` with fresh clocks, a started store, writes held, and two terminals: `claude` running Claude Code and `other`, active. */
async function withClaude(fn, { agent = 'claude' } = {}) {
  if (!saved) {
    saved = {
      clocks: __setAgentActivityClocks({}),
      source: __setAttentionSource(() => (focused ? FOCUSED : BACKGROUND)),
      gate: setProgramDesktopGate(null),
    };
  }
  clocks = fakeClocks();
  __setAgentActivityClocks(clocks);
  __setAttentionSource(() => (focused ? FOCUSED : BACKGROUND));
  focused = true;
  useSettingsStore.setState({
    terminalAgentDoneAfterSeconds: SETTINGS_DEFAULTS.terminalAgentDoneAfterSeconds,
    terminalAttentionFlashFocused: false,
    terminalProgramStatus: true,
  });
  const unsink = setTerminalNoticeSink(() => true);
  const original = mockBridge.invoke;
  mockBridge.invoke = async function (command, args, ...rest) {
    if (command === 'pty_write') return null;
    return original.call(this, command, args, ...rest);
  };
  try {
    await T.getState().init();
    const a = await T.getState().createTab({ cwd: '/workspace' });
    await prompt(tabById(a.id));
    const b = await T.getState().createTab({ cwd: '/workspace' });
    await prompt(tabById(b.id));
    if (agent === 'claude' || agent === 'opencode') await T.getState().startAgent(a.id, agent);
    T.setState({ activeTabId: b.id, notifications: [] });
    mockBridge.desktopNotifications.length = 0;
    await fn({ claude: tabById(a.id), other: tabById(b.id) });
  } finally {
    mockBridge.invoke = original;
    unsink();
    for (const t of [...T.getState().tabs]) await T.getState().closeTab(t.id);
    T.setState({ notifications: [] });
    mockBridge.desktopNotifications.length = 0;
    useSettingsStore.setState({ terminalProgramStatus: true });
  }
}

const activity = (tab) => T.getState().agentActivity[tab.id];
const stateOf = (tab) => activity(tab)?.state ?? null;
const entriesOf = (tab) => T.getState().notifications.filter((n) => n.tabId === tab.id);
const desktops = () => mockBridge.desktopNotifications;

describe('Program status: the pure model (F4, F5, F7)', () => {
  test('PS-01: each state maps as F5 says — working, blocked with its kind, done and error closing the turn at once, idle with no completion, clear releasing', () => {
    let step = programStatusStep(NO_AGENT_ACTIVITY, { state: 'working' }, 100, 5000);
    assert.deepEqual([step.record.shown, step.changed, step.record.turn.startedAt, step.release], ['working', true, 100, false]);
    const working = step.record;
    for (const kind of ['permission', 'question', 'auth']) {
      step = programStatusStep(working, { state: 'blocked', kind }, 200, 5100);
      assert.deepEqual([step.record.shown, step.kind, step.changed], ['blocked', kind, true], kind);
      assert.equal(step.record.turn, working.turn, `${kind}: the turn stays open, as it was`);
    }
    assert.equal(programStatusStep(working, { state: 'blocked', kind: 'rm -rf' }, 200, 5100).kind, null, 'an unknown kind is none');
    step = programStatusStep(working, { state: 'done' }, 12_100, 17_000);
    assert.deepEqual([step.record.shown, step.record.turn, step.record.pending, step.error], ['idle', null, null, false]);
    assert.deepEqual([step.done.durationMs, step.done.from], [12_000, 5000], 'measured to the report, no settle time');
    step = programStatusStep(working, { state: 'error' }, 3_100, 8_000);
    assert.deepEqual([step.record.shown, step.error, step.done.durationMs], ['idle', true, 3_000]);
    step = programStatusStep(working, { state: 'idle' }, 3_100, 8_000);
    assert.deepEqual([step.record.shown, step.done, step.error], ['idle', null, null], 'idle: no completion, the error mark kept');
    step = programStatusStep(NO_AGENT_ACTIVITY, { state: 'done' }, 1, 2);
    assert.deepEqual([step.record.shown, step.done], ['idle', null], 'done with no turn open: nothing to tell');
    step = programStatusStep(working, { state: 'clear' }, 1, 2);
    assert.deepEqual([step.record, step.release, step.changed], [NO_AGENT_ACTIVITY, true, true]);
  });

  test('PS-02: agentActivity.js — blocked from a title path record cancels its wait; endAgentTurn ends at once, and keeps an idle since', () => {
    const working = nextAgentActivity(NO_AGENT_ACTIVITY, 'working', 100, 5000).record;
    const waiting = nextAgentActivity(working, 'idle', 900, 5800).record;
    assert.ok(waiting.pending, 'premise: an idle title waits');
    const blocked = nextAgentActivity(waiting, 'blocked', 1000, 5900);
    assert.deepEqual([blocked.record.shown, blocked.record.pending, blocked.settle, blocked.record.since], ['blocked', null, 'cancel', 5900]);
    assert.equal(nextAgentActivity(blocked.record, 'blocked', 1100, 6000).changed, false, 'blocked again: nothing shown changes');
    const ended = endAgentTurn(waiting, 1500, 6400);
    assert.deepEqual([ended.record.shown, ended.settle, ended.done.durationMs], ['idle', 'cancel', 1400]);
    const idle = ended.record;
    const again = endAgentTurn(idle, 2000, 7000);
    assert.deepEqual([again.changed, again.record.since, again.done], [false, 6400, null]);
    assert.equal(endAgentTurn(working, 300, 5200, { report: false }).done, null);
    assert.equal(agentDoneBody(12_000, null, { error: true }), 'Stopped with an error after 12s of work');
    assert.equal(agentDoneBody(12_000, null), 'Waiting for you after 12s of work', 'unchanged without it');
  });

  test('PS-03: the gate — root record, a known app, that agent’s running record, not offered, the setting on', () => {
    const running = { agent: { kind: 'claude' }, agentResumeOffered: false, sessionId: 's1', agentTyped: { sessionId: 's1' } };
    const ok = programStatusReport({ state: 'working', app: 'claude-code', id: null });
    assert.equal(programStatusAccepted(running, ok), true);
    assert.equal(programStatusAccepted(running, ok, { enabled: false }), false, 'the setting off');
    assert.equal(programStatusAccepted(running, programStatusReport({ state: 'working', app: 'claude-code', id: 'agent-1' })), false, 'a child id');
    assert.equal(programStatusAccepted(running, programStatusReport({ state: 'working', app: 'codex' })), false, 'another app');
    assert.equal(programStatusAccepted(running, programStatusReport({ state: 'working', app: null })), false, 'no app');
    assert.equal(programStatusAccepted({ ...running, agent: { kind: 'opencode' } }, ok), false, 'another agent’s record');
    assert.equal(programStatusAccepted({ ...running, agent: null }, ok), false, 'no record');
    assert.equal(programStatusAccepted({ ...running, agentResumeOffered: true }, ok), false, 'offered back');
    assert.equal(programStatusAccepted({ ...running, agentTyped: null }, ok), false, 'not believed to run');
    assert.equal(programStatusAccepted({ ...running, exited: { code: 0 } }, ok), false, 'its shell exited');
    assert.equal(programStatusReport({ state: 'busy' }), null, 'an unknown state is no report');
    assert.equal(programStatusReport(null), null);
    assert.deepEqual(PROGRAM_STATUS_AGENTS, { 'claude-code': 'claude' }, 'one row today; B5 adds codex and gemini');
    assert.equal(programStatusAgentOf('claude-code'), 'claude');
    assert.equal(programStatusAgentOf('toString'), null, 'not a prototype key');
    assert.deepEqual(BLOCKED_KIND_LABELS, { permission: 'Needs approval', question: 'Question', auth: 'Sign-in needed' });
    assert.equal(blockedKindLabel('nope'), 'Blocked');
  });

  test('PS-04: the message — C0, C1, DEL and bidi characters gone, whitespace one space, a token hidden, at most 200 characters (F7)', () => {
    const hostile = `Run\x1b[31m\x07 rm\u0085\u009b now?‮⁧‏  \t\n${TOKEN}\x7f end`;
    const shown = programStatusMessage(hostile);
    assert.ok(shown, 'something is left');
    assert.equal(/[\u0000-\u001f\u007f-\u009f؜‎‏‪-‮⁦-⁩]/.test(shown), false, JSON.stringify(shown));
    assert.equal(shown.includes(TOKEN), false, 'the token is hidden');
    assert.ok(shown.includes('[hidden]'), shown);
    assert.equal(/\s{2}/.test(shown), false, 'runs of whitespace collapse');
    const long = programStatusMessage(`${'word '.repeat(80)}${TOKEN}`);
    assert.ok(long.length <= PROGRAM_STATUS_MESSAGE_MAX, `${long.length}`);
    assert.equal(PROGRAM_STATUS_MESSAGE_MAX, 200);
    assert.equal(long.includes('ghp_'), false, 'a token cut at the end is hidden from its prefix on');
    for (const none of [null, undefined, 42, '', ' \x1b\x07 ', '‮']) assert.equal(programStatusMessage(none), null, JSON.stringify(none));
    assert.equal(programStatusMessage('Allow Bash: npm test'), 'Allow Bash: npm test', 'plain text is kept as it is');
  });

  test('PS-05: the conversation title while owned — with or without its glyph; the default and blanks name none; not owned, the glyph is required (F6)', () => {
    assert.equal(claudeTitleWhileReporting(TITLE), TITLE);
    assert.equal(claudeTitleWhileReporting(`  ${TITLE} `), TITLE);
    assert.equal(claudeTitleWhileReporting(`${SPIN} ${TITLE}`), TITLE);
    assert.equal(claudeTitleWhileReporting(`${IDLE} Claude Code`), null);
    for (const none of ['Claude Code', '', '   ', IDLE, `${IDLE}x`, null, 7]) assert.equal(claudeTitleWhileReporting(none), null, JSON.stringify(none));
    assert.equal(conversationTitleOf(TITLE, true), TITLE);
    assert.equal(conversationTitleOf(TITLE, false), null, 'the title path needs the glyph, as always');
    assert.equal(conversationTitleOf(`${IDLE} ${TITLE}`, false), TITLE);
  });
});

describe('Program status: the store applies the reports (AC3)', () => {
  test('PS-10: working, blocked with each kind and its cleaned message, done, error and idle shown as F5 says', async () => {
    await withClaude(async ({ claude }) => {
      await report(claude, 'working', { msg: 'Reading files' });
      assert.deepEqual({ ...activity(claude) }, { state: 'working', since: clocks.wall(), kind: null, message: 'Reading files', error: false });
      assert.equal(Object.isFrozen(activity(claude)), true);
      for (const kind of ['permission', 'question', 'auth']) {
        clocks.advance(100);
        await report(claude, 'blocked', { kind, msg: `Allow?\x1b[2J ${TOKEN}` });
        const entry = activity(claude);
        assert.deepEqual([entry.state, entry.kind], ['blocked', kind], kind);
        assert.equal(entry.message.includes(TOKEN) || /\x1b/.test(entry.message), false, `${kind}: cleaned and masked`);
      }
      await report(claude, 'working');
      assert.deepEqual([stateOf(claude), activity(claude).kind, activity(claude).message], ['working', null, null]);
      await report(claude, 'done', { msg: 'All tests pass' });
      assert.deepEqual([stateOf(claude), activity(claude).error, activity(claude).message], ['idle', false, 'All tests pass']);
      await report(claude, 'working');
      await report(claude, 'error', { msg: 'API error' });
      assert.deepEqual([stateOf(claude), activity(claude).error], ['idle', true], 'error: idle with its mark');
      await report(claude, 'idle');
      assert.deepEqual([stateOf(claude), activity(claude).error], ['idle', true], 'idle after it keeps the mark');
      await report(claude, 'working');
      assert.equal(activity(claude).error, false, 'the next turn clears it');
      await report(claude, 'idle');
      assert.equal(stateOf(claude), 'idle');
      // Bundle 6 P3: a blocked turn is told now (Q4b, PS-41) — but no turn's end.
      assert.equal(entriesOf(claude).filter((e) => e.origin !== 'agent-blocked').length, 0, 'turns of no time list nothing, and idle never does');
      assert.equal(clocks.pending(), 0, 'no settle timer ever');
    });
  });

  test('PS-11: refused — no Claude record, an opencode record, offered back, the agent exited, another app, a child id: nothing changes and the title path stays', async () => {
    await withClaude(async ({ claude, other }) => {
      await report(other, 'working');
      assert.equal(activity(other), undefined, 'a terminal with no agent record');
      assert.equal(T.getState().noteProgramStatus(other.id, { state: 'working', app: 'claude-code', id: null }), false);

      await report(claude, 'working', { app: 'codex' });
      await report(claude, 'working', { app: null });
      await report(claude, 'working', { id: 'sub-1' });
      assert.equal(activity(claude), undefined, 'another app, no app or a child record');
      await show(claude, `${SPIN} Claude Code`);
      assert.equal(stateOf(claude), 'working', 'premise: the title path still drives it');
      await show(claude, TITLE);
      assert.equal(activity(claude), undefined, 'not owned: a title without a glyph forgets the state, as today');

      T.setState((s) => ({ tabs: s.tabs.map((t) => (t.id === claude.id ? { ...t, agentResumeOffered: true } : t)) }));
      await report(claude, 'working');
      assert.equal(activity(claude), undefined, 'an offered record');
      T.setState((s) => ({ tabs: s.tabs.map((t) => (t.id === claude.id ? { ...t, agentResumeOffered: false } : t)) }));

      await started(claude);
      await prompt(claude, 0);
      assert.equal(tabById(claude.id).agent, null, 'premise: the agent ended');
      await report(claude, 'working');
      assert.equal(activity(claude), undefined, 'an exited agent');
    });
    await withClaude(
      async ({ claude }) => {
        assert.equal(tabById(claude.id).agent?.kind, 'opencode', 'premise');
        await report(claude, 'working');
        assert.equal(activity(claude), undefined, 'an opencode record');
      },
      { agent: 'opencode' }
    );
  });

  test('PS-12: done closes the turn at once — no settle time — and is told at and above the threshold only (AC3)', async () => {
    await withClaude(async ({ claude }) => {
      focused = false;
      await report(claude, 'working');
      clocks.advance(9_999);
      await report(claude, 'done');
      assert.equal(stateOf(claude), 'idle', 'idle at once');
      assert.equal(clocks.pending(), 0, 'nothing waits out a settle time');
      assert.equal(entriesOf(claude).length, 0, '9.999 s is under the 10 s threshold');
      assert.equal(desktops().length, 0);

      await report(claude, 'working');
      clocks.advance(10_000);
      await report(claude, 'done');
      const [entry] = entriesOf(claude);
      assert.equal(entriesOf(claude).length, 1, 'at the threshold: one entry, at once');
      assert.equal(entry.origin, 'agent-done');
      assert.equal(entry.durationMs, 10_000);
      assert.equal(entry.body, 'Waiting for you after 10s of work');
      assert.equal('error' in entry, false);
      assert.equal(desktops().length, 1, 'and the desktop, unfocused');

      useSettingsStore.setState({ terminalAgentDoneAfterSeconds: 0 });
      await report(claude, 'working');
      clocks.advance(60_000);
      await report(claude, 'done');
      assert.equal(entriesOf(claude).length, 1, '0 is off');
    });
  });

  test('PS-13: error is the done path in error wording; a blocked turn stays open and is measured whole', async () => {
    await withClaude(async ({ claude }) => {
      focused = false;
      await report(claude, 'working');
      clocks.advance(5_000);
      await report(claude, 'blocked', { kind: 'permission' });
      clocks.advance(4_000);
      await report(claude, 'working');
      clocks.advance(3_000);
      await report(claude, 'error');
      const [entry] = entriesOf(claude);
      assert.equal(entry?.body, 'Stopped with an error after 12s of work', JSON.stringify(entriesOf(claude)));
      assert.equal(entry.error, true);
      // The newest: the blocked turn was told first (Q4b, PS-41).
      assert.deepEqual(desktops().at(-1), { title: `Claude Code in ${entry.tabTitle}`, body: entry.body });
    });
  });

  test('PS-14: a store write only when the state, kind or error changes; a message alone at most once a second, the latest kept', async () => {
    await withClaude(async ({ claude }) => {
      let writes = 0;
      const stop = T.subscribe((s, prev) => {
        if (s.agentActivity !== prev.agentActivity) writes += 1;
      });
      try {
        await report(claude, 'working', { msg: 'one' });
        assert.equal(writes, 1);
        await report(claude, 'working', { msg: 'one' });
        assert.equal(writes, 1, 'the same report again: no write');
        await report(claude, 'working', { msg: 'two' });
        await report(claude, 'working', { msg: 'three' });
        assert.equal(writes, 1, 'held back within the second');
        assert.equal(activity(claude).message, 'one');
        clocks.advance(PROGRAM_STATUS_MESSAGE_INTERVAL_MS - 1);
        assert.equal(writes, 1);
        clocks.advance(1);
        assert.equal(writes, 2, 'one write once the second is up');
        assert.equal(activity(claude).message, 'three', 'the latest');
        await report(claude, 'blocked', { kind: 'question', msg: 'Which one?' });
        assert.equal(writes, 3, 'a state change is written at once');
        await report(claude, 'blocked', { kind: 'permission', msg: 'Which one?' });
        assert.equal(writes, 4, 'a kind change is written at once');
        clocks.advance(5_000);
        await report(claude, 'blocked', { kind: 'permission', msg: 'Allow it?' });
        assert.equal(writes, 5, 'a message a second or more after the last write goes at once');
        await report(claude, 'blocked', { kind: 'permission', msg: 'Allow that?' });
        assert.equal(clocks.pending(), 1, 'one held-back write');
        await report(claude, 'working');
        assert.equal(clocks.pending(), 0, 'a state change takes the held-back message with it');
        assert.equal(writes, 6);
        await report(claude, 'working');
        assert.equal(clocks.pending(), 0, 'the same report again holds nothing back');
        clocks.advance(5_000);
        assert.equal(writes, 6, 'and is never written later either');
      } finally {
        stop();
      }
    });
  });
});

describe('Program status: precedence with the title path (AC4, F6)', () => {
  test('PS-20: owned — a glyph title moves nothing; a title without one names the conversation; none keeps the last', async () => {
    await withClaude(async ({ claude }) => {
      const named = [];
      const unshown = onAgentTitleShown((e) => named.push(e.title));
      try {
        focused = false;
        await report(claude, 'working');
        await show(claude, `${IDLE} Claude Code`);
        clocks.advance(AGENT_IDLE_SETTLE_MS * 4);
        assert.equal(stateOf(claude), 'working', 'an idle glyph does not end an owned turn');
        assert.equal(clocks.pending(), 0, 'nor starts a settle timer');
        await show(claude, TITLE);
        assert.equal(stateOf(claude), 'working', 'a title without a glyph does not forget the state');
        assert.deepEqual(named, [TITLE], 'and names the conversation');
        await show(claude, `${SPIN} Another`);
        assert.deepEqual(named, [TITLE, 'Another']);
        await show(claude, 'Claude Code');
        await show(claude, '');
        clocks.advance(12_000);
        await report(claude, 'done');
        // 6 s of glyph titles, then 12 s: measured from the working report.
        assert.equal(entriesOf(claude)[0]?.body, 'Waiting for you after 18s of work \u{2014} Another', 'the last title named stands');
        await report(claude, 'working');
        await show(claude, `${TOKEN} deploy`);
        clocks.advance(12_000);
        await report(claude, 'done');
        assert.equal(entriesOf(claude)[0].body.includes(TOKEN), false, 'masked in the entry');
      } finally {
        unshown();
      }
    });
  });

  test('PS-21: after a prompt, a full reset, clear, the agent’s end or a new record, glyph titles drive the state again', async () => {
    for (const end of ['prompt', 'ris', 'clear', 'exit', 'record']) {
      await withClaude(async ({ claude }) => {
        await report(claude, 'blocked', { kind: 'permission', msg: 'Allow?' });
        assert.equal(stateOf(claude), 'blocked', `${end}: premise`);
        if (end === 'prompt' || end === 'ris') await reset(claude, end);
        if (end === 'clear') await report(claude, 'clear');
        if (end === 'record') await T.getState().startAgent(claude.id, 'claude');
        if (end === 'exit') {
          await started(claude);
          await prompt(claude, 0);
          assert.equal(tabById(claude.id).agent, null, 'premise: ended');
          await T.getState().startAgent(claude.id, 'claude');
        }
        assert.equal(activity(claude), undefined, `${end}: what was reported is forgotten`);
        await show(claude, `${SPIN} Claude Code`);
        assert.equal(stateOf(claude), 'working', `${end}: the glyph drives it again`);
        assert.deepEqual(Object.keys(activity(claude)), ['state', 'since'], `${end}: the title path’s entry`);
        await show(claude, `${IDLE} Claude Code`);
        clocks.advance(AGENT_IDLE_SETTLE_MS);
        assert.equal(stateOf(claude), 'idle', `${end}: with its settle time`);
        await show(claude, TITLE);
        assert.equal(activity(claude), undefined, `${end}: a title without a glyph forgets it again`);
      });
    }
  });

  test('PS-22: a reset for a run that never reported changes nothing', async () => {
    await withClaude(async ({ claude }) => {
      await show(claude, `${SPIN} Claude Code`);
      await reset(claude, 'prompt');
      assert.equal(stateOf(claude), 'working');
      await report(claude, 'clear');
      assert.equal(stateOf(claude), 'working', 'clear owns nothing it never had');
    });
  });
});

describe('Program status: the setting (AC8, F9)', () => {
  test('PS-30: off — every report ignored, the title path exactly as v0.37.0; turned off while owned, the run goes back to it at once', async () => {
    await withClaude(async ({ claude }) => {
      useSettingsStore.setState({ terminalProgramStatus: false });
      await report(claude, 'working');
      await report(claude, 'blocked', { kind: 'permission' });
      assert.equal(activity(claude), undefined, 'no state change');
      await show(claude, `${SPIN} Claude Code`);
      assert.deepEqual(Object.keys(activity(claude)), ['state', 'since']);
      await report(claude, 'done');
      assert.equal(stateOf(claude), 'working', 'done ignored too');
      await show(claude, TITLE);
      assert.equal(activity(claude), undefined, 'and a title without a glyph forgets, as today');

      useSettingsStore.setState({ terminalProgramStatus: true });
      await report(claude, 'blocked', { kind: 'question' });
      assert.equal(stateOf(claude), 'blocked', 'premise: owned');
      useSettingsStore.setState({ terminalProgramStatus: false });
      assert.equal(activity(claude), undefined, 'released at once');
      await show(claude, `${SPIN} Claude Code`);
      assert.equal(stateOf(claude), 'working', 'the title path again');
    });
  });

  test('PS-31: the value is pushed to the backend on every change, and at launch', async () => {
    assert.equal(SETTINGS_DEFAULTS.terminalProgramStatus, true, 'on by default (Q1)');
    assert.equal(programStatusEnabled({}), true);
    assert.equal(programStatusEnabled({ terminalProgramStatus: false }), false);
    const calls = [];
    const original = mockBridge.invoke;
    mockBridge.invoke = async function (command, args, ...rest) {
      if (command === 'pty_set_program_status') calls.push(args);
      return original.call(this, command, args, ...rest);
    };
    const backing = new Map();
    const borrowed = globalThis.localStorage;
    try {
      useSettingsStore.getState().setSetting('terminalProgramStatus', false);
      useSettingsStore.getState().setSetting('terminalFontSize', 19);
      useSettingsStore.getState().setSetting('terminalProgramStatus', true);
      await Promise.resolve();
      assert.deepEqual(calls, [{ enabled: false }, { enabled: true }], 'once per change of this setting, and no other');
      calls.length = 0;
      assert.equal(await pushProgramStatusSetting({ terminalProgramStatus: false }), true);
      assert.deepEqual(calls, [{ enabled: false }]);

      calls.length = 0;
      globalThis.localStorage = {
        getItem: (k) => (backing.has(k) ? backing.get(k) : null),
        setItem: (k, v) => backing.set(k, String(v)),
        removeItem: (k) => backing.delete(k),
        clear: () => backing.clear(),
      };
      const first = await import(`../../src/stores/settingsStore.js?program-status=${Math.random()}`);
      first.useSettingsStore.getState().setSetting('terminalProgramStatus', false);
      calls.length = 0;
      await import(`../../src/stores/settingsStore.js?program-status=${Math.random()}`);
      await Promise.resolve();
      assert.deepEqual(calls, [{ enabled: false }], 'a launch with it saved off tells the backend so');

      mockBridge.invoke = async () => {
        throw new Error('no backend');
      };
      assert.equal(await pushProgramStatusSetting({}), false, 'a failure is reported, never thrown');
    } finally {
      globalThis.localStorage = borrowed;
      mockBridge.invoke = original;
      useSettingsStore.getState().setSetting('terminalFontSize', SETTINGS_DEFAULTS.terminalFontSize);
      useSettingsStore.getState().setSetting('terminalProgramStatus', SETTINGS_DEFAULTS.terminalProgramStatus);
    }
  });
});

/**
 * A message as hostile as a program can send (AC5): an escape sequence, a
 * bell, a C1 CSI, bidi overrides and an isolate, a token, and far more than
 * 200 characters.
 */
const HOSTILE = `Allow \u{1b}]0;pwned\u{7} Bash(\u{202e}rm -rf build\u{202c}) \u{9b}31m \u{2066}with ${TOKEN}\u{2069} ${'y'.repeat(400)}`;
/** Nothing a line can be made to read differently with, and no token. */
function assertClean(text, what) {
  assert.equal(typeof text, 'string', what);
  assert.ok(!/[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/u.test(text), `${what}: a control or bidi character: ${JSON.stringify(text)}`);
  assert.ok(!text.includes(TOKEN) && !text.includes('a1B2c3D4e5F6'), `${what}: the token: ${text}`);
  assert.ok(!text.includes('pwned\u{7}') && !text.includes('\u{1b}'), what);
}
const CLEAN = programStatusMessage(HOSTILE);

describe('Program status: messages in notifications, and blocked told (AC5, Q4, Q4b)', () => {
  test('PS-40: the bodies — the kind\'s wording, then the message cleaned, masked and cut to 200; never the raw text', () => {
    assert.ok(CLEAN && CLEAN.length <= PROGRAM_STATUS_MESSAGE_MAX && CLEAN.length > 100, CLEAN);
    assertClean(CLEAN, 'the message');
    assert.ok(CLEAN.startsWith('Allow ]0;pwned Bash(rm -rf build)'), CLEAN);
    for (const [kind, label] of Object.entries(BLOCKED_KIND_LABELS)) {
      const body = programStatusBlockedBody(kind, HOSTILE);
      assert.equal(body, `${label}: ${CLEAN}`, kind);
      assertClean(body, kind);
      assert.equal(programStatusBlockedBody(kind, null), label, `${kind}: no message, the wording alone`);
      assert.equal(programStatusBlockedBody(kind, '\u{7}\u{202e} '), label, `${kind}: nothing left`);
    }
    assert.equal(programStatusBlockedBody(null, 'Pick one'), 'Blocked: Pick one');
    const head = agentDoneBody(12_000, TITLE);
    assert.equal(programStatusDoneBody(head, HOSTILE), `${head} \u{00B7} ${CLEAN}`);
    assertClean(programStatusDoneBody(head, HOSTILE), 'done');
    assert.equal(programStatusDoneBody(head, null), head, 'no message: the title path\'s body');
    assert.equal(programStatusDoneBody(head, '\u{9b}'), head);
  });

  test('PS-41: blocked in a terminal not looked at — one entry and one desktop notification per turn and kind, kind wording and cleaned message', async () => {
    await withClaude(async ({ claude }) => {
      focused = false;
      await report(claude, 'working');
      clocks.advance(3_000);
      await report(claude, 'blocked', { kind: 'permission', msg: HOSTILE });
      const want = `Needs approval: ${CLEAN}`;
      let entries = entriesOf(claude);
      assert.equal(entries.length, 1, JSON.stringify(entries));
      assert.deepEqual(
        [entries[0].origin, entries[0].kind, entries[0].agent, entries[0].title, entries[0].body, entries[0].blocked, entries[0].read],
        ['agent-blocked', 'program', 'claude', 'Claude Code', want, 'permission', false]
      );
      assertClean(entries[0].body, 'the entry');
      assert.deepEqual(desktops(), [{ title: `Claude Code in ${entries[0].tabTitle}`, body: want }]);
      // The same kind again in the turn — a new message, or after working — is not told again.
      clocks.advance(3_000);
      await report(claude, 'blocked', { kind: 'permission', msg: 'Allow Bash(ls)?' });
      clocks.advance(3_000);
      await report(claude, 'working');
      clocks.advance(3_000);
      await report(claude, 'blocked', { kind: 'permission', msg: 'Allow Edit?' });
      assert.equal(entriesOf(claude).length, 1, 'once per turn and kind');
      assert.equal(desktops().length, 1);
      // Another kind in the same turn is.
      clocks.advance(3_000);
      await report(claude, 'blocked', { kind: 'question', msg: 'Which test?' });
      entries = entriesOf(claude);
      assert.deepEqual([entries.length, entries[0].body, entries[0].blocked, desktops().length], [2, 'Question: Which test?', 'question', 2]);
      // A blocked with no kind is told once too, in the plain wording.
      clocks.advance(3_000);
      await report(claude, 'blocked', { kind: null });
      assert.deepEqual([entriesOf(claude)[0].body, entriesOf(claude)[0].blocked, desktops().length], ['Blocked', null, 3]);
      // The next turn may tell the first kind again.
      clocks.advance(3_000);
      await report(claude, 'done');
      const afterDone = entriesOf(claude).length;
      clocks.advance(3_000);
      await report(claude, 'working');
      clocks.advance(3_000);
      await report(claude, 'blocked', { kind: 'permission', msg: 'Allow Write?' });
      assert.equal(entriesOf(claude).length, afterDone + 1, 'a new turn');
      assert.equal(entriesOf(claude)[0].body, 'Needs approval: Allow Write?');
      // Sign-in needed, blocked with no turn open at all (an auth error at start).
      await report(claude, 'idle');
      clocks.advance(3_000);
      await report(claude, 'blocked', { kind: 'auth', msg: 'Run /login' });
      assert.equal(entriesOf(claude)[0].body, 'Sign-in needed: Run /login');
    });
  });

  test('PS-42: the terminal being typed into gets none; Notify When an Agent Is Done at 0 or the channel off gets none', async () => {
    await withClaude(async ({ claude }) => {
      T.setState({ activeTabId: claude.id });
      focused = true;
      await report(claude, 'working');
      await report(claude, 'blocked', { kind: 'question', msg: 'Which one?' });
      assert.deepEqual([entriesOf(claude).length, desktops().length], [0, 0], 'looked at: nothing');
      // Told at the moment it asked: looking away later does not tell it then.
      focused = false;
      clocks.advance(3_000);
      await report(claude, 'blocked', { kind: 'question', msg: 'Which one, then?' });
      assert.deepEqual([entriesOf(claude).length, desktops().length], [0, 0]);
      // The active tab with the window in the background is not looked at.
      clocks.advance(3_000);
      await report(claude, 'blocked', { kind: 'permission', msg: 'Allow?' });
      assert.deepEqual([entriesOf(claude).length, desktops().length], [1, 1]);

      useSettingsStore.setState({ terminalAgentDoneAfterSeconds: 0 });
      clocks.advance(3_000);
      await report(claude, 'blocked', { kind: 'auth' });
      assert.deepEqual([entriesOf(claude).length, desktops().length], [1, 1], '0 turns agent notes off');
      useSettingsStore.setState({ terminalAgentDoneAfterSeconds: 10, terminalProgramStatus: false });
      await report(claude, 'working');
      await report(claude, 'blocked', { kind: 'permission' });
      assert.deepEqual([entriesOf(claude).length, desktops().length], [1, 1], 'the channel off: no report read');
    });
  });

  test('PS-43: done and error carry the cleaned, masked message — the entry and the desktop alike', async () => {
    await withClaude(async ({ claude }) => {
      focused = false;
      await report(claude, 'working');
      clocks.advance(10_000);
      await report(claude, 'done', { msg: HOSTILE });
      let [entry] = entriesOf(claude);
      assert.equal(entry.body, `Waiting for you after 10s of work \u{00B7} ${CLEAN}`);
      assertClean(entry.body, 'done entry');
      assert.deepEqual(desktops().at(-1), { title: `Claude Code in ${entry.tabTitle}`, body: entry.body });
      clocks.advance(3_000);
      await report(claude, 'working', { msg: 'Running the tests' });
      clocks.advance(12_000);
      await report(claude, 'error', { msg: `API Error: 529 ${TOKEN}` });
      [entry] = entriesOf(claude);
      assert.ok(entry.body.startsWith('Stopped with an error after 12s of work \u{00B7} API Error: 529 '), entry.body);
      assertClean(entry.body, 'error entry');
      assert.equal(entry.error, true);
      assert.equal(desktops().at(-1).body, entry.body);
      // A done with no message of its own says none — not the working one's.
      clocks.advance(3_000);
      await report(claude, 'working', { msg: 'Thinking' });
      clocks.advance(10_000);
      await report(claude, 'done');
      assert.equal(entriesOf(claude)[0].body, 'Waiting for you after 10s of work');
    });
  });

  test('PS-44: a question told does not use up the allowance the turn\'s end is told with', async () => {
    await withClaude(async ({ claude }) => {
      focused = false;
      await report(claude, 'working');
      clocks.advance(9_500);
      await report(claude, 'blocked', { kind: 'permission', msg: 'Allow?' });
      clocks.advance(500);
      await report(claude, 'working');
      clocks.advance(500);
      await report(claude, 'done', { msg: 'Fixed it' });
      assert.deepEqual(
        entriesOf(claude).map((e) => e.origin),
        ['agent-done', 'agent-blocked'],
        'both, a second apart'
      );
      assert.equal(desktops().length, 2);
    });
  });
});

// ---- What Claude Code 2.1.332 really sent (the H1 capture) ------------------
//
// tests/fixtures/claude-2.1.332-osc7501.json holds every title and report a
// real Claude Code wrote with its probe answered, in order and with its
// times; claude-2.1.332-titles-unanswered.json the titles of the same run
// unanswered. src-tauri/src/pty/osc.rs (claude_2_1_332_*) checks the backend
// reads those bytes into exactly the fields `capturedReport` hands the page.

const capture = (name) => JSON.parse(readFileSync(new URL(`../fixtures/${name}`, import.meta.url), 'utf8'));
const ANSWERED = capture('claude-2.1.332-osc7501.json');
const UNANSWERED = capture('claude-2.1.332-titles-unanswered.json');
const CONVERSATION = 'sleep 12 실행';
const QUESTION = 'answer: 다음 작업에서 결과를 어떤 형식으로 받아 보고 싶으세요? (간단한 요약 · 자세한 설명)';

/** The `pty-program-status` payload the backend sends for a captured report. */
function capturedReport(tab, { fields, decoded }) {
  return {
    session_id: tab.sessionId,
    state: fields.state,
    kind: fields.kind ?? null,
    app: fields.app ?? null,
    id: fields.id ?? null,
    progress: fields.progress === undefined ? null : Number(fields.progress),
    msg: decoded.msg ?? null,
    title: decoded.title ?? null,
  };
}

/**
 * Claude Code started in `tab` (its command running), then `sequences`
 * replayed in time order on the test clocks: a title as `pty-title`, a report
 * as `pty-program-status`. The probe is the backend's to answer and reaches
 * the page as nothing. Returns one step per sequence, `{ seq, before, after,
 * named }`: the tab's `agentActivity` entry before and after it, and the
 * conversation titles told so far (`onAgentTitleShown`).
 */
async function replayCapture(tab, sequences) {
  const named = [];
  const unshown = onAgentTitleShown((e) => named.push(e.title));
  const steps = [];
  try {
    await started(tab);
    let ms = 0;
    for (const seq of sequences) {
      const at = Math.round(seq.t * 1000);
      clocks.advance(at - ms);
      ms = at;
      const before = activity(tab);
      if (seq.kind === 'title') await show(tab, seq.title);
      else if (seq.kind === 'status') await mockBridge.emit('pty-program-status', capturedReport(tab, seq));
      steps.push({ seq, before, after: activity(tab), named: [...named] });
    }
  } finally {
    unshown();
  }
  return steps;
}

/** The steps of the replay a report with `body` made, in order. */
const stepsOf = (steps, body) => steps.filter((s) => s.seq.body === body);
const shownWord = (tab) => terminalStatus(tabById(tab.id), { activity: activity(tab) }).word;

describe('Program status: the Claude Code 2.1.332 capture replayed (H1)', () => {
  test('PS-50: start-up idle owns the run; glyph-less titles name the conversation and move nothing; working with its messages; child records ignored; done closes the turn with no message', async () => {
    assert.deepEqual(
      [ANSWERED.program, ANSWERED.answered, ANSWERED.sequences.filter((s) => s.kind === 'probe').length],
      ['Claude Code 2.1.332', true, 1],
      'the fixture'
    );
    await withClaude(async ({ claude }) => {
      focused = false;
      const steps = await replayCapture(claude, ANSWERED.sequences);
      const [first, probe, idle, defaultTitle] = steps;
      assert.equal(first.seq.title, `${IDLE} Claude Code`, 'premise: the first title, before any report');
      assert.deepEqual(Object.keys(first.after), ['state', 'since'], 'read on the title path, as any start-up');
      assert.equal(probe.seq.kind, 'probe');
      assert.equal(probe.after, probe.before, 'the probe changes nothing on the page');
      assert.equal(idle.seq.body, 'state=idle:app=claude-code', 'premise');
      assert.deepEqual(
        [idle.after.state, Object.keys(idle.after)],
        ['idle', ['state', 'since', 'kind', 'message', 'error']],
        'the start-up idle report owns the run'
      );
      assert.equal(defaultTitle.seq.title, 'Claude Code', 'premise: no glyph');
      assert.equal(defaultTitle.after, defaultTitle.before, 'owned: a title with no glyph does not forget the state');

      // Every title once the run is owned names the conversation, or none,
      // and never touches the state.
      const owned = steps.slice(3).filter((s) => s.seq.kind === 'title');
      assert.deepEqual(owned.map((s) => s.seq.title), ['Claude Code', CONVERSATION, ''], 'premise: no glyph in any');
      for (const s of owned) assert.equal(s.after, s.before, `${JSON.stringify(s.seq.title)} changes no state`);
      assert.deepEqual(steps.at(-1).named, [CONVERSATION], 'the conversation named once, from the title without a glyph');

      // The first turn: working, its messages as they come, child records
      // and their clear ignored.
      const turn = steps.slice(4, 12);
      assert.deepEqual(
        turn.map((s) => [s.after.state, s.after.message]),
        [
          ['working', null],
          ['working', null],
          ['working', 'Waiting 12 seconds'],
          ['working', 'Waiting 12 seconds'],
          ['working', '1 shell still running'],
          ['working', null],
          ['working', null],
          ['idle', null],
        ]
      );
      const children = steps.filter((s) => s.seq.fields?.id);
      assert.deepEqual(
        children.map((s) => s.seq.fields.state),
        ['working', 'clear', 'working', 'clear'],
        'premise: two child records and their clear'
      );
      for (const s of children) assert.equal(s.after, s.before, `${s.seq.body}: changes nothing`);
      assert.equal(turn[0].after.since, turn[6].after.since, 'one Working, from the first working report');

      // done: Idle at once, the turn of 20 s told, and with no message — done
      // carries none.
      const [firstDone] = stepsOf(steps, 'state=done:app=claude-code');
      assert.equal(firstDone, turn[7]);
      const done = entriesOf(claude).filter((e) => e.origin === 'agent-done');
      assert.equal(done.at(-1).body, `Waiting for you after 20s of work \u{2014} ${CONVERSATION}`);
      assert.equal(done.at(-1).body.includes('\u{00B7}'), false, 'no message suffix');
      assert.equal(done.at(-1).durationMs, 84_611 - 64_329, 'measured to the done report: no settle time');
    });
  });

  test('PS-51: the question — Blocked as a Question with its message cleaned and told once; a 9 s turn gives no entry, a 36 s one does', async () => {
    await withClaude(async ({ claude }) => {
      focused = false;
      const steps = await replayCapture(claude, ANSWERED.sequences);
      const asked = steps.find((s) => s.seq.fields?.state === 'blocked');
      assert.equal(asked.seq.decoded.msg, QUESTION, 'premise: what Claude Code asked');
      assert.deepEqual(
        [asked.after.state, asked.after.kind, asked.after.message],
        ['blocked', 'question', programStatusMessage(QUESTION)]
      );
      assert.equal(asked.after.message, QUESTION, 'nothing in it to clean away');
      const answered = steps[steps.indexOf(asked) + 1];
      assert.deepEqual([answered.after.state, answered.after.kind, answered.after.message], ['working', null, null]);
      assert.equal(answered.after.since > asked.after.since, true, 'Working again from the answer');

      const entries = entriesOf(claude);
      assert.deepEqual(entries.map((e) => e.origin), ['agent-done', 'agent-blocked', 'agent-done'], 'newest first; the 9 s turn gave none');
      assert.deepEqual([entries[1].body, entries[1].blocked], [`Question: ${QUESTION}`, 'question']);
      assert.equal(entries[0].body, `Waiting for you after 36s of work \u{2014} ${CONVERSATION}`, 'the third turn, 35.6 s');
      assert.deepEqual(
        desktops().map((d) => d.body),
        [entries[2].body, entries[1].body, entries[0].body],
        'a desktop notification for each, the window in the background'
      );
    });
  });

  test('PS-52: /exit — working, clear, clear and an empty title, then the prompt: no tab shows Working, and the conversation is not renamed to nothing', async () => {
    await withClaude(async ({ claude, other }) => {
      focused = false;
      const steps = await replayCapture(claude, ANSWERED.sequences);
      const exit = steps.slice(-4);
      assert.deepEqual(
        exit.map((s) => s.seq.body ?? `title ${JSON.stringify(s.seq.title)}`),
        ['state=working:app=claude-code', 'state=clear', 'state=clear', 'title ""'],
        'premise: what Claude Code sends as it quits'
      );
      assert.equal(exit[0].after.state, 'working');
      assert.deepEqual(exit.slice(1).map((s) => s.after), [undefined, undefined, undefined], 'clear lets go of the state, and nothing brings it back');
      assert.notEqual(shownWord(claude), 'Working', 'before the prompt is back');
      assert.deepEqual(exit.at(-1).named, [CONVERSATION], 'the empty title names nothing');
      const entries = entriesOf(claude).length;

      // The shell's prompt: OSC 133 D, then A — which the backend sends on
      // as the reset (osc.rs's claude_2_1_332_answered_capture_reads_as_it_was_sent).
      await prompt(claude, 0);
      await reset(claude, 'prompt');
      assert.equal(tabById(claude.id).agent, null, 'Claude Code has exited');
      for (const tab of [claude, other]) assert.notEqual(shownWord(tab), 'Working', tab.id);
      assert.deepEqual(T.getState().agentActivity, {}, 'no state left for any terminal');
      assert.equal(entriesOf(claude).length, entries, 'the turn /exit cleared is told as nothing');
      assert.equal(clocks.pending(), 0, 'no timer left');
    });
  });

  test('PS-53: unanswered, the same Claude Code is read from its glyph titles as before — Working, then Idle after the settle time', async () => {
    assert.deepEqual([UNANSWERED.answered, UNANSWERED.sequences.every((s) => s.kind === 'title')], [false, true], 'the fixture');
    await withClaude(async ({ claude }) => {
      const steps = await replayCapture(claude, UNANSWERED.sequences);
      // What the side bar showed, in order: an idle glyph's settle time runs
      // out while the clock moves on to the next title.
      const shown = [];
      for (const s of steps) {
        for (const state of [s.before?.state ?? null, s.after?.state ?? null]) {
          if (shown.at(-1) !== state) shown.push(state);
        }
      }
      assert.deepEqual(shown, [null, 'idle', 'working', 'idle', 'working', 'idle', 'working', null], 'and the empty title forgets it, as before');
      for (const s of steps) {
        if (s.after) assert.deepEqual(Object.keys(s.after), ['state', 'since'], `${s.seq.title}: the title path's entry`);
      }
      const settled = steps.find((s) => s.seq.title === `${IDLE} Sleep 12초 실행`);
      assert.equal(settled.after.state, 'working', 'the idle glyph waits out its settle time first');
      assert.deepEqual(steps.at(-1).named, ['Sleep 12초 실행'], 'named from the title with its glyph');
    });
  });

  test('PS-54: the gate believes a root clear that names no program, as Claude Code sends it — and no other report without its app', async () => {
    const running = { agent: { kind: 'claude' }, agentResumeOffered: false, sessionId: 's1', agentTyped: { sessionId: 's1' } };
    const clear = (fields) => programStatusReport({ state: 'clear', app: null, id: null, ...fields });
    assert.equal(programStatusAccepted(running, clear()), true, 'state=clear alone');
    assert.equal(programStatusAccepted(running, clear({ app: 'claude-code' })), true, 'and with its app');
    assert.equal(programStatusAccepted(running, clear({ app: 'codex' })), false, 'another program’s');
    assert.equal(programStatusAccepted(running, clear({ id: 'bqz8la63c' })), false, 'a child record’s');
    assert.equal(programStatusAccepted(running, clear(), { enabled: false }), false, 'the setting off');
    assert.equal(programStatusAccepted({ ...running, agent: { kind: 'opencode' } }, clear()), false, 'an agent no row names');
    assert.equal(programStatusAccepted({ ...running, agentResumeOffered: true }, clear()), false, 'offered back');
    assert.equal(programStatusAccepted({ ...running, agentTyped: null }, clear()), false, 'not believed to run');
    for (const state of ['working', 'blocked', 'done', 'error', 'idle']) {
      assert.equal(programStatusAccepted(running, programStatusReport({ state, app: null })), false, `${state} with no app`);
    }
    // In the store: an unnamed clear lets go of an owned run only, and of
    // nothing on the title path.
    await withClaude(async ({ claude }) => {
      await show(claude, `${SPIN} ${TITLE}`);
      await report(claude, 'clear', { app: null });
      assert.deepEqual([stateOf(claude), Object.keys(activity(claude))], ['working', ['state', 'since']], 'the title path is untouched');
      await report(claude, 'working');
      await report(claude, 'clear', { app: 'codex' });
      assert.equal(stateOf(claude), 'working', 'another program’s clear');
      await report(claude, 'clear', { app: null });
      assert.equal(activity(claude), undefined, 'released');
    });
  });
});

describe('Program status: teardown', () => {
  test('PS-99: the clocks, the attention source, the desktop gate, the settings and the store as the next suite expects', async () => {
    if (saved) {
      __setAgentActivityClocks(saved.clocks);
      __setAttentionSource(saved.source);
      setProgramDesktopGate(saved.gate);
      saved = null;
    }
    useSettingsStore.setState({
      terminalAgentDoneAfterSeconds: SETTINGS_DEFAULTS.terminalAgentDoneAfterSeconds,
      terminalAttentionFlashFocused: SETTINGS_DEFAULTS.terminalAttentionFlashFocused,
      terminalProgramStatus: SETTINGS_DEFAULTS.terminalProgramStatus,
    });
    for (const t of [...T.getState().tabs]) await T.getState().closeTab(t.id);
    T.setState({ notifications: [] });
    assert.deepEqual(T.getState().agentActivity, {}, 'nothing left');
  });
});
