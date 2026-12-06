/**
 * `auto_typed` on the shells NexTerm types into on its own (bundle 7, P1).
 *
 * Oh My Zsh's update question (`read -r -k 1` while .zshrc runs) comes before
 * the first prompt, so the wait for that prompt runs out and the line NexTerm
 * types feeds the question: its first character is eaten. The backend sets
 * DISABLE_AUTO_UPDATE=true for a shell spawned with `auto_typed: true`
 * (`quiet_start_names`, src-tauri/src/pty/manager.rs); the p10k wizard
 * switch goes on every shell regardless. These cases hold the frontend's
 * half: which spawns carry the flag.
 *
 *   - with it: a new agent terminal (createTab, then startAgent), a template
 *     slot with a startup command (a new group, Load into Current Group, a
 *     saved workspace), an agent-history resume and fork, a control-API
 *     split with a command, a project command in a new split or a new tab,
 *     and a restored terminal that offers its agent back;
 *   - without it: a plain New Terminal, New Group, a plain split, a slot
 *     without a command, a control-API split without one, a restarted shell
 *     and a restored terminal with no agent. It is not sent at all there, as
 *     `strict_cwd` is not, so absent is false to the backend.
 *
 * And the invariant behind both lists: every line NexTerm typed went into a
 * shell spawned with the flag.
 *
 * The backend is the browser mock; `pty_spawn` is watched by wrapping
 * `mockBridge.invoke`, and writes are held (nothing answers them).
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, test, assert } from '../e2e/harness/testFramework.js';
import * as terminalStore from '../../src/stores/terminalStore.js';
import { useSettingsStore } from '../../src/stores/settingsStore.js';
import { mockBridge } from '../../src/lib/ipc.js';
import { SCHEMA_VERSION } from '../../src/lib/persistence.js';
import { setTerminalNoticeSink } from '../../src/lib/terminalNotice.js';
import { startCommand } from '../../src/lib/agents.js';
import { createControlDispatcher } from '../../src/lib/controlDispatcher.js';

const S = terminalStore.useTerminalStore;
const { SAVED_GROUPS_KEY, SAVED_WORKSPACES_KEY, PERSIST_KEY } = terminalStore;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const SRC = fileURLToPath(new URL('../../src/', import.meta.url));
const read = (rel) => readFileSync(path.join(SRC, rel), 'utf8').replace(/\r\n/g, '\n');

const UUID = 'd4bef4d0-c043-40ef-b157-640fb31ac0ea';

// --- a disk, a prompt wait and a mock of this file's own -------------------
const backing = new Map();
const shim = {
  getItem: (k) => (backing.has(k) ? backing.get(k) : null),
  setItem: (k, v) => backing.set(k, String(v)),
  removeItem: (k) => backing.delete(k),
  clear: () => backing.clear(),
};
let before = null;

/** Each case: the store started on a disk of its own (`seed`), short waits; all closed and put back after. */
async function inStore(fn, { seed = null } = {}) {
  if (!before) {
    before = {
      storage: Object.getOwnPropertyDescriptor(globalThis, 'localStorage'),
      memory: mockBridge.agentHistoryMemory,
      bad: mockBridge.agentHistoryBad,
      transcripts: mockBridge.claudeTranscripts,
      markers: mockBridge.claudeSessionMarkers,
    };
  }
  S.getState().dispose();
  backing.clear();
  for (const [key, payload] of Object.entries(seed ?? {})) {
    backing.set(key, JSON.stringify({ version: SCHEMA_VERSION, data: payload }));
  }
  Object.defineProperty(globalThis, 'localStorage', { value: shim, configurable: true, writable: true });
  mockBridge.agentHistoryMemory = null;
  mockBridge.agentHistoryBad = [];
  mockBridge.claudeTranscripts = null;
  mockBridge.claudeSessionMarkers = [];
  const wait = terminalStore.__setAgentPromptWaitMs(150);
  const infers = terminalStore.__setSubmitInfersRunning(false);
  const unsink = setTerminalNoticeSink(() => true);
  useSettingsStore.getState().resetSettings();
  S.setState({ tabs: [], activeTabId: null, isInitialized: false, savedGroups: [], savedWorkspaces: [], agentHistoryNotice: null });
  try {
    await fn();
  } finally {
    unsink();
    for (const t of [...S.getState().tabs]) await S.getState().closeTab(t.id);
    S.getState().dispose();
    terminalStore.__setAgentPromptWaitMs(wait);
    terminalStore.__setSubmitInfersRunning(infers);
    useSettingsStore.getState().resetSettings();
    mockBridge.agentHistoryMemory = null;
    mockBridge.agentHistoryBad = [];
    if (before.storage) Object.defineProperty(globalThis, 'localStorage', before.storage);
    else delete globalThis.localStorage;
  }
}

/**
 * Every `pty_spawn` while `fn` runs, as `{ args, session }`, and every
 * `pty_write` as `{ session, data }`, held: nothing answers it.
 */
async function watching(fn) {
  const original = mockBridge.invoke;
  const seen = { spawns: [], writes: [] };
  mockBridge.invoke = async function (command, args, ...rest) {
    if (command === 'pty_write') {
      seen.writes.push({ session: args?.session_id, data: args?.data });
      return null;
    }
    const answer = await original.call(this, command, args, ...rest);
    if (command === 'pty_spawn') seen.spawns.push({ args: { ...args }, session: answer?.session_id ?? null });
    return answer;
  };
  try {
    await fn(seen);
  } finally {
    mockBridge.invoke = original;
  }
  return seen;
}

const tabById = (id) => S.getState().tabs.find((t) => t.id === id);
/** The spawn args of `tabId`'s shell. */
const spawnOf = (seen, tabId) => seen.spawns.find((s) => s.session === tabById(tabId)?.sessionId)?.args ?? null;
/** `auto_typed` as sent for `tabId`'s shell: true, or `'absent'` when not sent at all. */
const flagOf = (seen, tabId) => {
  const args = spawnOf(seen, tabId);
  assert.ok(args, `setup: ${tabId}'s spawn was seen`);
  return Object.prototype.hasOwnProperty.call(args, 'auto_typed') ? args.auto_typed : 'absent';
};
/** Every line NexTerm typed went into a shell spawned with `auto_typed: true`. */
function typedOnlyIntoAutoTyped(seen, what) {
  const flagged = new Set(seen.spawns.filter((s) => s.args.auto_typed === true).map((s) => s.session));
  assert.ok(seen.writes.length > 0, `${what}: premise: something was typed`);
  for (const w of seen.writes) {
    assert.ok(flagged.has(w.session), `${what}: ${JSON.stringify(w.data)} was typed into a shell spawned without auto_typed`);
  }
}

const prompt = (tabId) => mockBridge.emit('pty-command-done', { session_id: tabById(tabId).sessionId, exit_code: 0 });
async function until(check, what, ms = 2000) {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await sleep(5);
  }
}
const leavesOf = (node, acc = []) => {
  if (!node) return acc;
  if (node.type === 'leaf') acc.push(node);
  else node.children.forEach((c) => leavesOf(c, acc));
  return acc;
};
const groupById = (id) => S.getState().groups.find((g) => g.id === id);
const tabsOfGroup = (id) => leavesOf(groupById(id).tree).flatMap((l) => l.tabIds);
const byTitle = (groupId, title) => tabsOfGroup(groupId).map(tabById).find((t) => t.title === title);
/** The tab shown in pane `paneId`, wherever it is. */
const tabInPane = (paneId) => S.getState().groups.flatMap((g) => leavesOf(g.tree)).find((l) => l.id === paneId)?.activeTabId ?? null;

/** A saved group: three terminals side by side, `commands` by title. */
const template = (commands = {}) => ({
  id: 'saved-dev',
  name: 'Dev',
  savedAt: 1,
  tabs: ['server', 'tests', 'shell'].map((title, i) => ({
    slotId: `slot-${i}`,
    title,
    cwd: '/workspace',
    ...(commands[title] ? { command: commands[title] } : {}),
  })),
  activePaneId: 'saved-pane-1',
  tree: {
    type: 'split',
    id: 'saved-split-1',
    direction: 'horizontal',
    sizes: [40, 30, 30],
    children: [0, 1, 2].map((i) => ({ type: 'leaf', id: `saved-pane-${i + 1}`, tabIds: [`slot-${i}`], activeTabId: `slot-${i}` })),
  },
});

describe('auto_typed: what a spawn carries', () => {
  test('ATS-01: a plain New Terminal, New Group and split send no auto_typed; createTab and splitPane pass it on only when asked with true', async () => {
    await inStore(async () => {
      const seen = await watching(async (seen) => {
        await S.getState().init();
        const first = S.getState().activeTabId;
        const plain = await S.getState().createTab();
        const named = await S.getState().createTab('Named', {});
        const group = await S.getState().createGroup({ name: 'G' });
        const paneId = await S.getState().splitPane(group.activePaneId, 'horizontal', group.id);
        const loose = await S.getState().createTab({ autoTyped: 'yes' });
        const asked = await S.getState().createTab({ autoTyped: true });
        const askedTitled = await S.getState().createTab('Typed', { autoTyped: true });
        const askedSplit = await S.getState().splitPane(paneId, 'vertical', group.id, { autoTyped: true });
        const ids = { first, plain: plain.id, named: named.id, group: leavesOf(group.tree)[0].activeTabId, split: tabInPane(paneId), loose: loose.id };
        for (const [what, id] of Object.entries(ids)) {
          assert.equal(flagOf(seen, id), 'absent', `${what}: no auto_typed sent`);
        }
        assert.equal(flagOf(seen, asked.id), true, 'createTab({ autoTyped: true })');
        assert.equal(flagOf(seen, askedTitled.id), true, "createTab('Typed', { autoTyped: true })");
        assert.equal(flagOf(seen, tabInPane(askedSplit)), true, 'splitPane(…, { autoTyped: true })');
      });
      assert.equal(seen.spawns.length, 9, 'one spawn each');
      assert.deepEqual(seen.writes, [], 'and nothing typed into any of them');
    });
  });

  test('ATS-02: the strict history spawn and the fallback spawn both carry it; the mock keeps what it was asked', async () => {
    await inStore(async () => {
      await S.getState().init();
      const seen = await watching(async (seen) => {
        const strict = await S.getState().createTab({ cwd: '/workspace/src', strictCwd: true, autoTyped: true });
        assert.deepEqual([spawnOf(seen, strict.id).strict_cwd, flagOf(seen, strict.id)], [true, true]);
      });
      // A folder the shell refuses falls back to the default one: both tries carry the flag.
      const original = mockBridge.invoke;
      const tries = [];
      mockBridge.invoke = function (command, args, ...rest) {
        if (command === 'pty_spawn') {
          tries.push({ ...args });
          if (args?.cwd === '/workspace/src') return Promise.reject(new Error('Permission denied (os error 13)'));
        }
        return original.call(this, command, args, ...rest);
      };
      try {
        const fell = await S.getState().createTab({ cwd: '/workspace/src', autoTyped: true });
        assert.ok(fell, 'setup: it fell back');
      } finally {
        mockBridge.invoke = original;
      }
      assert.deepEqual(tries.map((t) => [t.cwd, t.auto_typed]), [['/workspace/src', true], [null, true]]);
      // The mock records the argument, as it records claude_normal_screen.
      await S.getState().createTab({ autoTyped: true });
      assert.equal(mockBridge.lastAutoTyped, true);
      await S.getState().createTab();
      assert.equal(mockBridge.lastAutoTyped, null, 'absent');
    });
  });
});

describe('auto_typed: the shells NexTerm types into', () => {
  test('ATS-10: a new agent terminal — both places that open one ask createTab with autoTyped, and its line goes into that shell', async () => {
    // The empty pane's launcher and the pane menu: createTab, then startAgent.
    for (const [file, call] of [
      ['components/terminal/EmptyPaneLauncher.jsx', 'useTerminalStore.getState().createTab(null, { paneId, groupId, autoTyped: true })'],
      ['components/terminal/TerminalSplitContainer.jsx', 'createTab(null, { paneId, groupId, autoTyped: true })'],
    ]) {
      const src = read(file);
      const starts = [...src.matchAll(/startAgent\(created\.id, kind\)/g)];
      assert.equal(starts.length, 1, `${file}: premise: one agent start`);
      const handler = src.slice(Math.max(0, starts[0].index - 400), starts[0].index);
      assert.ok(handler.lastIndexOf(call) > handler.lastIndexOf('=>'), `${file}: the terminal the agent starts in is asked with autoTyped: ${call}`);
    }
    // No other place starts an agent, so none is missed.
    const callers = [];
    const walk = (dir) => {
      for (const name of readdirSync(dir)) {
        const full = path.join(dir, name);
        if (statSync(full).isDirectory()) walk(full);
        else if (/\.(jsx?|tsx?)$/.test(name) && /\bstartAgent\(/.test(readFileSync(full, 'utf8').replace(/^\s*(\*|\/\/).*$/gm, ''))) callers.push(path.relative(SRC, full).split(path.sep).join('/'));
      }
    };
    walk(SRC);
    assert.deepEqual(callers.sort(), ['components/terminal/EmptyPaneLauncher.jsx', 'components/terminal/TerminalSplitContainer.jsx']);
    // The launcher's plain New Terminal stays plain.
    assert.match(read('components/terminal/EmptyPaneLauncher.jsx'), /const newTerminal = \(\) => \{\n\s*useTerminalStore\.getState\(\)\.createTab\(null, \{ paneId, groupId \}\);/);

    await inStore(async () => {
      await S.getState().init();
      const seen = await watching(async (seen) => {
        const created = await S.getState().createTab(null, { autoTyped: true });
        const started = S.getState().startAgent(created.id, 'claude');
        await sleep(20);
        await prompt(created.id);
        assert.ok(await started, 'the agent started');
        assert.equal(flagOf(seen, created.id), true);
      });
      typedOnlyIntoAutoTyped(seen, 'new agent terminal');
    });
  });

  test('ATS-11: a template slot with a startup command is spawned auto_typed, one without is not — a new group, Load into Current Group, a saved workspace', async () => {
    const saved = template({ server: 'npm run dev', tests: 'npm test' });
    await inStore(
      async () => {
        await S.getState().init();
        const seen = await watching(async (seen) => {
          const groupId = await S.getState().loadSavedGroup('saved-dev');
          assert.deepEqual(
            ['server', 'tests', 'shell'].map((t) => flagOf(seen, byTitle(groupId, t).id)),
            [true, true, 'absent'],
            'new group: the slots with a command, and not the one without'
          );
          const here = S.getState().activeGroupId;
          const tabsBefore = new Set(S.getState().tabs.map((t) => t.id));
          assert.equal(await S.getState().loadSavedGroup('saved-dev', { mode: 'replace' }), here);
          const merged = S.getState().tabs.filter((t) => !tabsBefore.has(t.id));
          assert.deepEqual(merged.map((t) => [t.title, flagOf(seen, t.id)]), [['server', true], ['tests', true], ['shell', 'absent']], 'Load into Current Group');
          for (const t of S.getState().tabs) await prompt(t.id);
          await until(() => seen.writes.length === 4, 'the four startup commands');
        });
        typedOnlyIntoAutoTyped(seen, 'template');
        assert.deepEqual(seen.writes.map((w) => w.data).sort(), ['npm run dev\r', 'npm run dev\r', 'npm test\r', 'npm test\r']);
      },
      { seed: { [SAVED_GROUPS_KEY]: [saved] } }
    );

    const { tabs, tree, activePaneId } = template({ tests: 'npm test' });
    const desk = { id: 'ws-desk', name: 'Desk', savedAt: 1, activeIndex: 0, groups: [{ name: 'Dev', tabs, tree, activePaneId }] };
    await inStore(
      async () => {
        await S.getState().init();
        const seen = await watching(async (seen) => {
          await S.getState().loadWorkspace('ws-desk', { mode: 'new-group' });
          const loaded = S.getState().tabs.filter((t) => seen.spawns.some((s) => s.session === t.sessionId));
          assert.deepEqual(loaded.map((t) => [t.title, flagOf(seen, t.id)]), [['server', 'absent'], ['tests', true], ['shell', 'absent']], 'a saved workspace');
          for (const t of loaded) await prompt(t.id);
          await until(() => seen.writes.length === 1, 'the startup command');
        });
        typedOnlyIntoAutoTyped(seen, 'workspace');
      },
      { seed: { [SAVED_WORKSPACES_KEY]: [desk] } }
    );
  });

  test('ATS-12: an agent-history resume and a fork open their terminal auto_typed, and type into it', async () => {
    await inStore(async () => {
      await S.getState().init();
      const { key } = await mockBridge.invoke('agent_history_upsert', {
        entry: { kind: 'claude', sessionId: UUID, cwd: '/workspace/src', title: 'Login', startedAt: 1000, lastUsedAt: 2000, endedAt: 2000, endReason: 'closed' },
      });
      const seen = await watching(async (seen) => {
        const before = new Set(S.getState().tabs.map((t) => t.id));
        const pending = S.getState().resumeFromHistory(key);
        await until(() => S.getState().tabs.some((t) => !before.has(t.id) && t.sessionId), 'the resumed terminal');
        const tab = S.getState().tabs.find((t) => !before.has(t.id));
        await sleep(20);
        await prompt(tab.id);
        const result = await pending;
        assert.equal(result.outcome, 'opened');
        assert.deepEqual([spawnOf(seen, tab.id).strict_cwd, flagOf(seen, tab.id)], [true, true], 'history resume');
      });
      typedOnlyIntoAutoTyped(seen, 'history resume');
      assert.deepEqual(seen.writes.map((w) => w.data), [`claude --resume ${UUID}\r`]);

      const forked = await watching(async (forked) => {
        const before = new Set(S.getState().tabs.map((t) => t.id));
        const pending = S.getState().forkConversation({ sessionId: UUID, cwd: '/workspace/src' });
        await until(() => S.getState().tabs.some((t) => !before.has(t.id) && t.sessionId), 'the fork terminal');
        const tab = S.getState().tabs.find((t) => !before.has(t.id));
        await sleep(20);
        await prompt(tab.id);
        await pending;
        assert.equal(flagOf(forked, tab.id), true, 'fork');
      });
      typedOnlyIntoAutoTyped(forked, 'fork');
    });
  });

  test('ATS-13: a control-API split with a command is spawned auto_typed; one without a command is not', async () => {
    await inStore(async () => {
      await S.getState().init();
      useSettingsStore.getState().setSetting('terminalControlTypeAndRead', true);
      const caller = S.getState().activeTabId;
      await prompt(caller);
      let requestId = 0;
      const dispatcher = createControlDispatcher({
        reply: async () => {},
        readTerminal: async () => null,
        modesOf: () => ({ applicationCursorKeys: false, bracketedPaste: false, modifyOtherKeys: 0 }),
        focusView: () => true,
        attention: () => ({ focused: true, visible: true }),
        requestAttention: async () => {},
        later: (fn) => fn(),
      });
      const ask = (args) =>
        dispatcher.handle({ id: ++requestId, session_id: tabById(caller).sessionId, cmd: 'new-split', args, type_and_read: true, other_terminals: false });
      const seen = await watching(async (seen) => {
        const withCommand = await ask({ command: 'npm run dev' });
        assert.equal(withCommand.ok, true, JSON.stringify(withCommand));
        assert.equal(withCommand.result.typing, true);
        const plain = await ask({ direction: 'down' });
        assert.equal(plain.ok, true, JSON.stringify(plain));
        assert.equal(flagOf(seen, withCommand.result.id), true, 'with a command');
        assert.equal(flagOf(seen, plain.result.id), 'absent', 'without one');
        await sleep(20);
        await prompt(withCommand.result.id);
        await prompt(plain.result.id);
        await until(() => seen.writes.length === 1, 'the command');
      });
      typedOnlyIntoAutoTyped(seen, 'control new-split');
      assert.deepEqual(seen.writes.map((w) => w.data), ['npm run dev\r']);
    });
  });

  test("ATS-14: a project command in a new split or a new tab is spawned auto_typed; 'this' terminal spawns nothing", async () => {
    await inStore(async () => {
      await S.getState().init();
      const here = S.getState().activeTabId;
      await prompt(here);
      const sessionId = tabById(here).sessionId;
      const seen = await watching(async (seen) => {
        const before = new Set(S.getState().tabs.map((t) => t.id));
        const split = S.getState().runProjectCommand({ target: 'split', tabId: here, sessionId, line: 'npm test' });
        await until(() => S.getState().tabs.some((t) => !before.has(t.id) && t.sessionId), 'the split');
        const splitTab = S.getState().tabs.find((t) => !before.has(t.id));
        await sleep(20);
        await prompt(splitTab.id);
        assert.equal(await split, true, 'typed into the split');
        assert.equal(flagOf(seen, splitTab.id), true, 'new split');

        const before2 = new Set(S.getState().tabs.map((t) => t.id));
        const newTab = S.getState().runProjectCommand({ target: 'new-tab', line: 'npm run build' });
        await until(() => S.getState().tabs.some((t) => !before2.has(t.id) && t.sessionId), 'the new tab');
        const made = S.getState().tabs.find((t) => !before2.has(t.id));
        await sleep(20);
        await prompt(made.id);
        assert.equal(await newTab, true, 'typed into the new tab');
        assert.equal(flagOf(seen, made.id), true, 'new tab');
      });
      assert.equal(seen.spawns.length, 2);
      typedOnlyIntoAutoTyped(seen, 'project command');
      // Into the terminal already open: no shell is spawned at all.
      const into = await watching(async () => {
        assert.equal(await S.getState().runProjectCommand({ target: 'this', tabId: here, sessionId, line: 'npm test' }), true);
      });
      assert.deepEqual([into.spawns.length, into.writes.map((w) => [w.session, w.data])], [0, [[sessionId, 'npm test']]]);
    });
  });

  test('ATS-15: a restored terminal that offers its agent back is spawned auto_typed, a plain one is not; Resume types into it; a restarted shell is plain', async () => {
    const { agent } = startCommand('claude');
    const workspace = {
      workspaceName: 'Default',
      activeGroupId: 'group-1',
      groups: [
        {
          id: 'group-1', name: 'Agents', createdAt: 1, activePaneId: 'pane-1',
          tree: { type: 'leaf', id: 'pane-1', tabIds: ['tab-term-41', 'tab-term-42'], activeTabId: 'tab-term-41' },
        },
      ],
      tabs: [
        { id: 'tab-term-41', title: 'Terminal 1', cwd: '/workspace', agent },
        { id: 'tab-term-42', title: 'Terminal 2', cwd: '/workspace' },
      ],
    };
    await inStore(
      async () => {
        const seen = await watching(async (seen) => {
          await S.getState().init();
          assert.equal(tabById('tab-term-41')?.agentResumeOffered, true, 'setup: the saved agent is offered');
          assert.equal(tabById('tab-term-42')?.agentResumeOffered, false);
          assert.equal(flagOf(seen, 'tab-term-41'), true, 'the terminal with a resume offer');
          assert.equal(flagOf(seen, 'tab-term-42'), 'absent', 'the plain one');
          await prompt('tab-term-41');
          assert.equal(await S.getState().resumeAgent('tab-term-41'), true, 'Resume typed');
        });
        typedOnlyIntoAutoTyped(seen, 'restore and Resume');
        assert.deepEqual(seen.writes.map((w) => w.data), [`claude --resume ${agent.sessionId}\r`]);

        // Restarted after it exited: its agent record goes, so nothing will be typed.
        S.setState((s) => ({ tabs: s.tabs.map((t) => (t.id === 'tab-term-41' ? { ...t, exited: true } : t)) }));
        const restarted = await watching(async () => {
          assert.equal(await S.getState().restartShell('tab-term-41'), true);
        });
        assert.equal(restarted.spawns.length, 1);
        assert.equal(Object.prototype.hasOwnProperty.call(restarted.spawns[0].args, 'auto_typed'), false, 'a restarted shell is plain');
      },
      { seed: { [PERSIST_KEY]: workspace } }
    );
  });

  test('ATS-99: teardown — the store disposed, the storage and the mock as they were', async () => {
    S.getState().dispose();
    if (before) {
      mockBridge.agentHistoryMemory = before.memory;
      mockBridge.agentHistoryBad = before.bad;
      mockBridge.claudeTranscripts = before.transcripts;
      mockBridge.claudeSessionMarkers = before.markers;
      if (before.storage) Object.defineProperty(globalThis, 'localStorage', before.storage);
      else delete globalThis.localStorage;
    }
    backing.clear();
    assert.equal(S.getState().tabs.length, 0, 'no terminal left for another suite');
  });
});
