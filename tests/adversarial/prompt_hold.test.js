/**
 * Lines typed on the user's behalf wait for a shell that reports its first
 * prompt (task A, item 1).
 *
 * NexTerm types lines into a new shell on its own: an agent (startAgent), a
 * resume, a fork, a template's startup command, a project command. It used to
 * wait for the shell's first OSC 133 "D" for at most AGENT_PROMPT_WAIT_MS and
 * then type anyway. A slow rc file, or one asking a question (compinit's
 * insecure-directories prompt, a `read`), took the line as its answer.
 *
 * Now a shell the backend says reports its first prompt (`reports_prompt` on
 * the spawn result, the tab's `reportsPrompt`) is HELD past that wait, with no
 * time limit: the line goes in on the D (watched, as ever), on the user's Type
 * Now (unwatched, as at the old timeout), or not at all on Cancel, a closed
 * terminal, an exited shell. `tab.promptHold` names what waits, for the strip.
 * A program's `nexterm-cli send` (typeForProgram) never holds.
 *
 * The mock bridge reports only when a case turns `mockBridge.reportsPrompt`
 * on, so every other suite keeps the old behaviour (AC3). The prompt wait is
 * shortened to WAIT_MS here, as the other suites do.
 */
import { describe, test, assert } from '../e2e/harness/testFramework.js';
import * as terminalStore from '../../src/stores/terminalStore.js';
import { mockBridge } from '../../src/lib/ipc.js';
import { setTerminalNoticeSink } from '../../src/lib/terminalNotice.js';
import { startCommand } from '../../src/lib/agents.js';
import { CLAUDE_LOOKUP_TIMEOUT_MS, __setClaudeLookupTimeoutMs } from '../../src/lib/claudeConversations.js';

const T = terminalStore.useTerminalStore;
const WAIT_MS = 80;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const tabById = (id) => T.getState().tabs.find((t) => t.id === id);
const prompt = (tabId, exitCode = 0) => mockBridge.emit('pty-command-done', { session_id: tabById(tabId).sessionId, exit_code: exitCode });
const started = (tabId) => mockBridge.emit('pty-command-started', { session_id: tabById(tabId).sessionId });

async function until(check, what, ms = 2000) {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await sleep(5);
  }
}

/** What the strip would name for `tabId`, or null with no hold. */
const held = (tabId) => tabById(tabId)?.promptHold?.items ?? null;
const holding = (tabId, n = 1) => until(() => (held(tabId)?.length ?? 0) >= n, `${n} line(s) held in ${tabId}`);

const notes = [];

/**
 * Each case: the mock reports the first prompt (unless `reports: false`),
 * the prompt wait is WAIT_MS, every pty_write is caught and goes nowhere
 * (no echo, no C or D), `pty_input_hidden` answers `hidden()`, notices are
 * caught. Everything put back and closed after; no wait may be left
 * subscribed.
 */
async function fresh(fn, { reports = true } = {}) {
  const original = mockBridge.invoke;
  const previousWait = terminalStore.__setAgentPromptWaitMs(WAIT_MS);
  const previousReports = mockBridge.reportsPrompt;
  const previousTranscripts = mockBridge.claudeTranscripts;
  const ctx = { writes: [], asked: [], hidden: false };
  notes.length = 0;
  const unsink = setTerminalNoticeSink((tabId, message) => {
    notes.push({ tabId, message });
    return true;
  });
  mockBridge.reportsPrompt = reports;
  mockBridge.claudeTranscripts = null;
  mockBridge.invoke = async function (command, args, ...rest) {
    ctx.asked.push(command);
    if (command === 'pty_write') {
      ctx.writes.push({ session: args?.session_id, data: args?.data });
      return null;
    }
    if (command === 'pty_input_hidden') return ctx.hidden;
    return original.call(this, command, args, ...rest);
  };
  try {
    await T.getState().init();
    await fn(ctx);
  } finally {
    mockBridge.invoke = original;
    mockBridge.reportsPrompt = previousReports;
    mockBridge.claudeTranscripts = previousTranscripts;
    terminalStore.__setAgentPromptWaitMs(previousWait);
    __setClaudeLookupTimeoutMs(CLAUDE_LOOKUP_TIMEOUT_MS);
    unsink();
    for (const t of [...T.getState().tabs]) await T.getState().closeTab(t.id);
  }
  await until(() => terminalStore.__typingWaitCount() === 0, 'every wait to unsubscribe');
}

async function reportingTab() {
  const tab = await T.getState().createTab();
  assert.ok(tab, 'setup: a terminal');
  assert.equal(tab.reportsPrompt, true, 'premise: the spawn result said it reports its first prompt');
  return tab.id;
}

const writtenTo = (ctx, tabId) => ctx.writes.filter((w) => w.session === tabById(tabId)?.sessionId).map((w) => w.data);

describe('A shell that reports its first prompt holds what NexTerm types (task A, item 1)', () => {
  test('PH-00: the mock reports only when turned on; a tab records what its spawn said', async () => {
    await fresh(async () => {
      const off = await T.getState().createTab();
      assert.equal(off.reportsPrompt, false, 'the mock reported without being asked: every suite would hold');
      mockBridge.reportsPrompt = true;
      const on = await T.getState().createTab();
      assert.equal(on.reportsPrompt, true);
    }, { reports: false });
  });

  test('PH-01: past the prompt wait with no D, nothing is typed by any of the five, and the strip names each (AC2)', async () => {
    await fresh(async (ctx) => {
      const agentTab = await reportingTab();
      const resumeTab = await reportingTab();
      const startupTab = await reportingTab();
      const projectTab = await reportingTab();
      const { agent } = startCommand('claude');
      T.setState((s) => ({ tabs: s.tabs.map((t) => (t.id === resumeTab ? { ...t, agent, agentResumeOffered: true } : t)) }));
      const source = startCommand('claude').agent.sessionId;

      const pending = {
        start: T.getState().startAgent(agentTab, 'claude'),
        resume: T.getState().resumeAgent(resumeTab),
        startup: T.getState().typeStartupCommand(startupTab, 'npm run dev'),
        project: T.getState().typeProjectCommand(projectTab, 'make test', { fresh: true }),
        fork: T.getState().forkConversation({ sessionId: source, cwd: '/workspace/src' }),
      };
      let forkTab = null;
      await until(() => {
        forkTab = T.getState().tabs.find((t) => ![agentTab, resumeTab, startupTab, projectTab].includes(t.id) && t.reportsPrompt)?.id ?? null;
        return Boolean(forkTab);
      }, 'the fork terminal');
      for (const id of [agentTab, resumeTab, startupTab, projectTab, forkTab]) await holding(id);
      await sleep(WAIT_MS * 3);
      assert.deepEqual(ctx.writes, [], 'typed past the prompt wait into a shell that had not drawn its prompt');
      assert.deepEqual(held(agentTab), ['Claude Code']);
      assert.deepEqual(held(resumeTab), ['Claude Code (resume)']);
      assert.deepEqual(held(startupTab), ['startup command: npm run dev']);
      assert.deepEqual(held(projectTab), ['project command: make test']);
      assert.deepEqual(held(forkTab), ['Claude Code (fork)']);
      assert.equal(typeof tabById(agentTab).promptHold.since, 'number');

      // The first prompt comes: each is typed, once, and the strip goes.
      for (const id of [agentTab, resumeTab, startupTab, projectTab, forkTab]) await prompt(id);
      const started0 = await pending.start;
      assert.ok(started0, 'the agent was not started on the D');
      assert.equal(await pending.resume, true);
      assert.equal(await pending.startup, true);
      assert.equal(await pending.project, true);
      const forked = await pending.fork;
      assert.equal(forked.typed, true, JSON.stringify(forked));
      assert.deepEqual(writtenTo(ctx, agentTab), [`claude --session-id ${started0.sessionId}\r`]);
      assert.deepEqual(writtenTo(ctx, resumeTab), [`claude --resume ${agent.sessionId}\r`]);
      assert.deepEqual(writtenTo(ctx, startupTab), ['npm run dev\r']);
      assert.deepEqual(writtenTo(ctx, projectTab), ['make test\r']);
      assert.equal(writtenTo(ctx, forkTab).length, 1, 'the fork line, once');
      assert.ok(writtenTo(ctx, forkTab)[0].startsWith(`claude --resume ${source} --fork-session`), writtenTo(ctx, forkTab)[0]);
      for (const id of [agentTab, resumeTab, startupTab, projectTab, forkTab]) assert.equal(held(id), null, `the strip stayed up on ${id}`);

      // Typed at the prompt, the agent is watched: its exit ends the record.
      assert.deepEqual(tabById(agentTab).agent, started0);
      await started(agentTab);
      await prompt(agentTab);
      assert.equal(tabById(agentTab).agent ?? null, null, 'an agent typed on the D was not watched');
    });
  });

  test('PH-02: Type Now types the held line unwatched, as the old timeout did (AC4)', async () => {
    await fresh(async (ctx) => {
      const tab = await reportingTab();
      const pending = T.getState().startAgent(tab, 'claude');
      await holding(tab);
      assert.deepEqual(ctx.writes, []);
      assert.equal(T.getState().typeHeldNow(tab), true);
      const agent = await pending;
      assert.ok(agent, 'Type Now started nothing');
      assert.deepEqual(writtenTo(ctx, tab), [`claude --session-id ${agent.sessionId}\r`]);
      assert.equal(held(tab), null, 'the strip stayed up');
      // Unwatched: a late first prompt and a command after it leave the record.
      await prompt(tab);
      await started(tab);
      await prompt(tab);
      assert.deepEqual(tabById(tab).agent, agent, 'a line typed without a prompt was watched');
      // Nothing held any more: both actions do nothing.
      assert.equal(T.getState().typeHeldNow(tab), false);
      assert.equal(T.getState().cancelHeldTyping(tab), false);
    });
  });

  test('PH-03: Type Now while the terminal asks for a password types nothing and says so, as the old timeout (AC4)', async () => {
    await fresh(async (ctx) => {
      const agentTab = await reportingTab();
      const startupTab = await reportingTab();
      const pendingAgent = T.getState().startAgent(agentTab, 'claude');
      const pendingStartup = T.getState().typeStartupCommand(startupTab, 'npm run dev');
      await holding(agentTab);
      await holding(startupTab);
      ctx.hidden = true;
      T.getState().typeHeldNow(agentTab);
      T.getState().typeHeldNow(startupTab);
      assert.equal(await pendingAgent, null);
      assert.equal(await pendingStartup, false);
      assert.deepEqual(ctx.writes, [], 'typed into a password prompt');
      assert.equal(ctx.asked.includes('pty_write'), false);
      const said = Object.fromEntries(notes.map((n) => [n.tabId, n.message]));
      assert.match(said[agentTab] ?? '', /Claude Code not started — this terminal was asking for a password/);
      assert.equal(said[startupTab], 'startup command not typed — this terminal is asking for a password, and typing is hidden: npm run dev');
      assert.equal(tabById(agentTab).agent ?? null, null, 'recorded an agent that was never typed');
    });
  });

  test('PH-04: Cancel types nothing for any of the five, each ends as it does when nothing may be typed (AC5)', async () => {
    await fresh(async (ctx) => {
      const agentTab = await reportingTab();
      const resumeTab = await reportingTab();
      const startupTab = await reportingTab();
      const projectTab = await reportingTab();
      const { agent } = startCommand('claude');
      T.setState((s) => ({ tabs: s.tabs.map((t) => (t.id === resumeTab ? { ...t, agent, agentResumeOffered: true } : t)) }));
      const source = startCommand('claude').agent.sessionId;
      const pending = {
        start: T.getState().startAgent(agentTab, 'claude'),
        resume: T.getState().resumeAgent(resumeTab),
        startup: T.getState().typeStartupCommand(startupTab, 'npm run dev'),
        project: T.getState().typeProjectCommand(projectTab, 'make test', { fresh: true }),
        fork: T.getState().forkConversation({ sessionId: source, cwd: '/workspace/src' }),
      };
      let forkTab = null;
      await until(() => {
        forkTab = T.getState().tabs.find((t) => ![agentTab, resumeTab, startupTab, projectTab].includes(t.id) && t.reportsPrompt)?.id ?? null;
        return Boolean(forkTab);
      }, 'the fork terminal');
      for (const id of [agentTab, resumeTab, startupTab, projectTab, forkTab]) await holding(id);
      assert.equal(tabById(resumeTab).agentResumeOffered, false, 'premise: the offer was taken while held');
      for (const id of [agentTab, resumeTab, startupTab, projectTab, forkTab]) {
        assert.equal(T.getState().cancelHeldTyping(id), true, `no hold to cancel on ${id}`);
      }
      assert.equal(await pending.start, null, 'startAgent claimed an agent');
      assert.equal(await pending.resume, false);
      assert.equal(await pending.startup, false);
      assert.equal(await pending.project, false);
      const forked = await pending.fork;
      assert.equal(forked.outcome, 'opened');
      assert.equal(forked.typed, false);
      assert.deepEqual(ctx.writes, [], 'typed after a Cancel');

      assert.equal(tabById(agentTab).agent ?? null, null, 'recorded an agent after a Cancel');
      assert.equal(tabById(resumeTab).agentResumeOffered, true, 'the resume offer did not come back');
      assert.deepEqual(tabById(resumeTab).agent, agent, 'with the record it was taken with');
      assert.equal(tabById(forkTab).agent ?? null, null);
      const said = notes.map((n) => [n.tabId, n.message]);
      assert.deepEqual(
        said.filter(([id]) => id === startupTab || id === projectTab).sort(),
        [
          [projectTab, 'project command not typed — cancelled: make test'],
          [startupTab, 'startup command not typed — cancelled: npm run dev'],
        ].sort()
      );
      for (const id of [agentTab, resumeTab, startupTab, projectTab, forkTab]) assert.equal(held(id), null, `the strip stayed up on ${id}`);

      // A later D types nothing that was cancelled.
      for (const id of [agentTab, resumeTab, startupTab, projectTab, forkTab]) await prompt(id);
      await sleep(20);
      assert.deepEqual(ctx.writes, []);
    });
  });

  test('PH-05: closing the terminal, its shell exiting, or a restart during a hold types nothing, clears the hold, leaves no wait subscribed (AC6)', async () => {
    await fresh(async (ctx) => {
      const before = terminalStore.__typingWaitCount();
      // Closed.
      const closed = await reportingTab();
      const pendingClosed = T.getState().startAgent(closed, 'claude');
      await holding(closed);
      assert.equal(terminalStore.__typingWaitCount(), before + 1, 'premise: the held wait is subscribed');
      await T.getState().closeTab(closed);
      assert.equal(await pendingClosed, null);
      assert.equal(terminalStore.__typingWaitCount(), before, 'a wait stayed subscribed after its terminal closed');

      // Exited, then restarted.
      const exited = await reportingTab();
      const pendingStartup = T.getState().typeStartupCommand(exited, 'npm run dev');
      const pendingAgent = T.getState().startAgent(exited, 'claude');
      await holding(exited, 2);
      const oldSession = tabById(exited).sessionId;
      await mockBridge.emit('pty-exit', { session_id: oldSession, exit_code: 0 });
      assert.equal(await pendingStartup, false);
      assert.equal(await pendingAgent, null);
      assert.equal(held(exited), null, 'the strip stayed up on an exited shell');
      assert.equal(terminalStore.__typingWaitCount(), before, 'a wait stayed subscribed after its shell exited');
      assert.equal(T.getState().typeHeldNow(exited), false, 'a hold outlived its shell');

      assert.equal(await T.getState().restartShell(exited), true, 'setup: restart');
      assert.notEqual(tabById(exited).sessionId, oldSession);
      assert.equal(tabById(exited).reportsPrompt, true, 'the new shell did not record what its spawn said');
      assert.equal(held(exited), null);
      // The new shell is held again, and its strip goes with it on a restart-close.
      const pendingNew = T.getState().startAgent(exited, 'claude');
      await holding(exited);
      await T.getState().closeTab(exited);
      assert.equal(await pendingNew, null);
      assert.deepEqual(ctx.writes, [], 'typed into a closed or exited terminal');
      assert.equal(terminalStore.__typingWaitCount(), before, 'a wait stayed subscribed');
    });
  });

  test("PH-06: typeForProgram never holds: 'starting', no strip, no wait left behind (AC7)", async () => {
    await fresh(async (ctx) => {
      const tab = await reportingTab();
      await sleep(WAIT_MS + 20);
      const seen = [];
      const stop = T.subscribe((s) => seen.push(s.tabs.find((t) => t.id === tab)?.promptHold ?? null));
      try {
        const outcome = await T.getState().typeForProgram(tab, 'echo hi\r', { waitMs: 120 });
        assert.deepEqual(outcome, { status: 'starting' });
      } finally {
        stop();
      }
      assert.ok(seen.every((h) => h === null), 'a program put a hold up');
      assert.equal(held(tab), null);
      assert.equal(terminalStore.__typingWaitCount(), 0, 'its wait was left behind');
      assert.deepEqual(ctx.writes, []);

      // Beside a held line it neither joins nor ends that hold.
      const pending = T.getState().startAgent(tab, 'claude');
      await holding(tab);
      const outcome = await T.getState().typeForProgram(tab, 'echo hi\r', { waitMs: 60 });
      assert.deepEqual(outcome, { status: 'starting' });
      assert.deepEqual(held(tab), ['Claude Code'], 'a program joined the hold');
      assert.equal(terminalStore.__typingWaitCount(), 1, 'only the held agent waits');
      T.getState().cancelHeldTyping(tab);
      assert.equal(await pending, null);
      assert.deepEqual(ctx.writes, []);
    });
  });

  test('PH-07: two lines held on one terminal go together on one Type Now, each through its own checks (AC7)', async () => {
    await fresh(async (ctx) => {
      const tab = await reportingTab();
      const pendingStartup = T.getState().typeStartupCommand(tab, 'npm run dev');
      const pendingAgent = T.getState().startAgent(tab, 'claude');
      await holding(tab, 2);
      assert.deepEqual([...held(tab)].sort(), ['Claude Code', 'startup command: npm run dev']);
      assert.equal(T.getState().typeHeldNow(tab), true);
      assert.equal(await pendingStartup, true);
      const agent = await pendingAgent;
      assert.ok(agent);
      assert.deepEqual(writtenTo(ctx, tab).sort(), [`claude --session-id ${agent.sessionId}\r`, 'npm run dev\r'].sort());
      assert.equal(held(tab), null);

      // Its own checks: with a password prompt up, each refuses in its own words.
      const other = await reportingTab();
      const second = {
        startup: T.getState().typeStartupCommand(other, 'npm run dev'),
        agent: T.getState().startAgent(other, 'claude'),
      };
      await holding(other, 2);
      ctx.hidden = true;
      T.getState().typeHeldNow(other);
      assert.equal(await second.startup, false);
      assert.equal(await second.agent, null);
      assert.deepEqual(writtenTo(ctx, other), []);
      const said = notes.filter((n) => n.tabId === other).map((n) => n.message);
      assert.equal(said.length, 2, JSON.stringify(said));
      assert.ok(said.some((m) => m.startsWith('startup command not typed — this terminal is asking for a password')), JSON.stringify(said));
      assert.ok(said.some((m) => m.startsWith('Claude Code not started')), JSON.stringify(said));
    });
  });

  test('PH-08: after Type Now, the same shell is not held again: resume types after its lookup without a second strip', async () => {
    await fresh(async (ctx) => {
      const tab = await reportingTab();
      const { agent } = startCommand('claude');
      T.setState((s) => ({ tabs: s.tabs.map((t) => (t.id === tab ? { ...t, agent, agentResumeOffered: true } : t)) }));
      const pending = T.getState().resumeAgent(tab);
      await holding(tab);
      T.getState().typeHeldNow(tab);
      // Held again, it would wait for ever: give it a while, then cancel it.
      const outcome = await Promise.race([pending, sleep(1500).then(() => 'still held')]);
      if (outcome === 'still held') {
        T.getState().cancelHeldTyping(tab);
        await pending;
      }
      assert.equal(outcome, true, 'the resume held again after Type Now');
      assert.deepEqual(writtenTo(ctx, tab), [`claude --resume ${agent.sessionId}\r`]);
      assert.equal(held(tab), null);
    });
  });

  test('PH-09: a shell that does not report keeps the old prompt wait: typed at the wait, never held (AC3)', async () => {
    await fresh(async (ctx) => {
      const tab = (await T.getState().createTab()).id;
      assert.equal(tabById(tab).reportsPrompt, false);
      const seen = [];
      const stop = T.subscribe((s) => seen.push(s.tabs.find((t) => t.id === tab)?.promptHold ?? null));
      let agent;
      try {
        agent = await T.getState().startAgent(tab, 'claude');
      } finally {
        stop();
      }
      assert.ok(agent);
      assert.deepEqual(writtenTo(ctx, tab), [`claude --session-id ${agent.sessionId}\r`]);
      assert.ok(seen.every((h) => h === null), 'a shell that never reports was held');
    }, { reports: false });
  });
});
