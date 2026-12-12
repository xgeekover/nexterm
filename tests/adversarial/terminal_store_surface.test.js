/**
 * The terminal store's surface, pinned before the store is split
 * (T-20261211-174713-c8f9, plan task P1; AC1, AC2) (TSS-*).
 *
 * src/stores/terminalStore.js is split into sibling modules in src/stores/
 * (terminalLayout.js, terminalPersistence.js, terminalGroupActions.js,
 * terminalPaneActions.js) with no change in behaviour. terminalStore.js stays
 * the facade: every file outside the store keeps importing it, and it keeps
 * the same exports and the same state. This file is the proof. It was written
 * against the unsplit store and no step of the split edits it:
 *
 *   - TSS-01: the module's export names, sorted, with the typeof of each (the
 *     default export included);
 *   - TSS-02: Object.keys(useTerminalStore.getState()) in order, with the
 *     typeof of each — the state fields, then the actions — read when this
 *     file loads, before any case runs, and checked against what the
 *     store's creator returned (getInitialState), which the keys other
 *     suites add while they run never reach;
 *   - TSS-03: no src/stores/terminal*.js module other than terminalStore.js
 *     reaches terminalStore.js through its relative imports, directly or
 *     through other modules. A sibling that imported its facade back would
 *     be a cycle, and a cycle reads bindings in their temporal dead zone at
 *     load;
 *   - TSS-04: no file of src/ or tests/ outside src/stores/terminal*.js
 *     imports one of the sibling modules. Components keep importing the
 *     facade, so the path-based module stubs of the mounted tests
 *     (palette_mounted, agent_history_palette, project_commands_dialog_mounted,
 *     explorer_row_menu) keep covering them;
 *   - TSS-05: the import scanner behind TSS-03 and TSS-04, run on hand-made
 *     sources, so neither check can pass because it saw nothing. Until the
 *     first sibling module exists, TSS-03 has nothing to walk.
 *
 * A change to the lists below is a change to the store's surface: make it on
 * purpose, in a task of its own, never as part of a move.
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, posix, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, test, assert } from '../e2e/harness/testFramework.js';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const FACADE = 'src/stores/terminalStore.js';

const store = await import('../../src/stores/terminalStore.js');

/** What getState() holds when this file loads: what the store's creator built. */
const stateAtLoad = store.useTerminalStore.getState();
const STATE_AT_LOAD = Object.keys(stateAtLoad).map((key) => [key, typeof stateAtLoad[key]]);

/** [export name, typeof], sorted by name. */
const EXPORTS = [
  ['AGENT_PROMPT_WAIT_MS', 'number'],
  ['AGENT_RESOLVE_DELAY_MS', 'number'],
  ['AGENT_RESOLVE_RETRY_MS', 'object'],
  ['ATTENTION_FLASH_MS', 'number'],
  ['BELL_FOLD_MS', 'number'],
  ['CONTROLLED_MARK_MS', 'number'],
  ['EDITOR_WRAP_SIZES', 'object'],
  ['FORK_BUSY_NOTE', 'string'],
  ['FORK_HIDDEN_NOTE', 'string'],
  ['FORK_NEVER_SAVED_NOTE', 'string'],
  ['NEVER_SAVED_NOTE', 'string'],
  ['PERSIST_BACKUP_KEY', 'string'],
  ['PERSIST_KEY', 'string'],
  ['POINTER_SAFETY_MS', 'number'],
  ['PROGRAM_TYPING_WAIT_MS', 'number'],
  ['SAVED_GROUPS_KEY', 'string'],
  ['SAVED_WORKSPACES_KEY', 'string'],
  ['SPAWN_GATE_MAX_MS', 'number'],
  ['SUBMIT_GRACE_MS', 'number'],
  ['__attentionKept', 'function'],
  ['__closedTerminals', 'function'],
  ['__editorBridge', 'function'],
  ['__forgetClosedTerminals', 'function'],
  ['__setAgentActivityClocks', 'function'],
  ['__setAgentPromptWaitMs', 'function'],
  ['__setAgentResolveDelayMs', 'function'],
  ['__setAgentResolveRetryMs', 'function'],
  ['__setAttentionFlashMs', 'function'],
  ['__setAttentionSource', 'function'],
  ['__setBellClock', 'function'],
  ['__setBellFoldMs', 'function'],
  ['__setControlledMarkMs', 'function'],
  ['__setPointerSafetyMs', 'function'],
  ['__setProgressIntervalMs', 'function'],
  ['__setSubmitInfersRunning', 'function'],
  ['__setTerminalFocus', 'function'],
  ['__setTypingGuardProbe', 'function'],
  ['__settleLayout', 'function'],
  ['__typingWaitCount', 'function'],
  ['__waitingEditorLeaves', 'function'],
  ['activeKindOf', 'function'],
  ['activePaneOf', 'function'],
  ['attachInputGate', 'function'],
  ['default', 'function'],
  ['hiddenTabIdsOf', 'function'],
  ['holdSpawnsUntil', 'function'],
  ['isTabClosing', 'function'],
  ['isWaitingEditorLeaf', 'function'],
  ['migrateV1Workspace', 'function'],
  ['newWorkbenchId', 'function'],
  ['onAgentConversationReplaced', 'function'],
  ['onAgentTitleShown', 'function'],
  ['onCommandEnded', 'function'],
  ['onProgramSignal', 'function'],
  ['panesOnScreen', 'function'],
  ['setAgentLaunchObserver', 'function'],
  ['setEditorBridge', 'function'],
  ['setProgramDesktopGate', 'function'],
  ['setTerminalOutputBarrier', 'function'],
  ['swapBlockedReason', 'function'],
  ['tabRunsCmd', 'function'],
  ['treeOnScreen', 'function'],
  ['untypableLine', 'function'],
  ['useTerminalStore', 'function'],
  ['withoutReplies', 'function'],
  ['zoomedPaneOf', 'function'],
];

/** [state key, typeof], in the order Object.keys gives them. */
const STATE = [
  ['tabs', 'object'],
  ['activeTabId', 'object'],
  ['cwd', 'string'],
  ['isInitialized', 'boolean'],
  ['groups', 'object'],
  ['activeGroupId', 'string'],
  ['savedGroups', 'object'],
  ['savedWorkspaces', 'object'],
  ['workspaceName', 'string'],
  ['notifications', 'object'],
  ['dismissNotification', 'function'],
  ['clearNotifications', 'function'],
  ['markTabRead', 'function'],
  ['markAllNotificationsRead', 'function'],
  ['noteWindowFocused', 'function'],
  ['notePointer', 'function'],
  ['goToNotification', 'function'],
  ['goToLatestUnread', 'function'],
  ['attentionFlash', 'object'],
  ['bellFromTerminal', 'function'],
  ['progress', 'object'],
  ['secretInput', 'object'],
  ['readOnly', 'object'],
  ['setReadOnly', 'function'],
  ['toggleReadOnly', 'function'],
  ['readOnlyKey', 'function'],
  ['noteReadOnlyInput', 'function'],
  ['setTabProgress', 'function'],
  ['reportedStatus', 'object'],
  ['agentActivity', 'object'],
  ['noteAgentActivity', 'function'],
  ['noteProgramStatus', 'function'],
  ['releaseProgramStatus', 'function'],
  ['setReportedStatus', 'function'],
  ['setProgramTitle', 'function'],
  ['controlled', 'object'],
  ['noteControlled', 'function'],
  ['typeHeldNow', 'function'],
  ['cancelHeldTyping', 'function'],
  ['typeForProgram', 'function'],
  ['typeAgentReference', 'function'],
  ['allowProgramNote', 'function'],
  ['notifyFromProgram', 'function'],
  ['find', 'object'],
  ['openFind', 'function'],
  ['closeFind', 'function'],
  ['setFindQuery', 'function'],
  ['toggleFindOption', 'function'],
  ['setFindResults', 'function'],
  ['batchJobOutputArrived', 'function'],
  ['batchJobWaiting', 'function'],
  ['answerBatchJobPrompt', 'function'],
  ['getActiveGroup', 'function'],
  ['getActivePaneId', 'function'],
  ['setActivePane', 'function'],
  ['renameWorkspace', 'function'],
  ['setActiveGroup', 'function'],
  ['focusNextPane', 'function'],
  ['togglePaneZoom', 'function'],
  ['createGroup', 'function'],
  ['closeGroup', 'function'],
  ['renameGroup', 'function'],
  ['reorderGroup', 'function'],
  ['setPaneSizes', 'function'],
  ['equalizeSplits', 'function'],
  ['swapPanes', 'function'],
  ['swapTargets', 'function'],
  ['swapActivePane', 'function'],
  ['renameRequest', 'object'],
  ['typingHiddenNow', 'function'],
  ['noteInputHidden', 'function'],
  ['forgetInputHidden', 'function'],
  ['requestTabRename', 'function'],
  ['takeRenameRequest', 'function'],
  ['closeOthersInGroup', 'function'],
  ['closeTabsToTheRight', 'function'],
  ['moveTabToNewPane', 'function'],
  ['moveTabToNewGroup', 'function'],
  ['moveTabToGroup', 'function'],
  ['moveTerminalToGroup', 'function'],
  ['saveGroup', 'function'],
  ['renameSavedGroup', 'function'],
  ['deleteSavedGroup', 'function'],
  ['setStartupCommands', 'function'],
  ['saveWorkspace', 'function'],
  ['renameSavedWorkspace', 'function'],
  ['deleteSavedWorkspace', 'function'],
  ['setWorkspaceStartupCommands', 'function'],
  ['loadWorkspace', 'function'],
  ['loadSavedGroup', 'function'],
  ['splitPane', 'function'],
  ['splitActivePane', 'function'],
  ['closePane', 'function'],
  ['closeActivePane', 'function'],
  ['bindPaneToTab', 'function'],
  ['dropTabOnPane', 'function'],
  ['moveTabInStrip', 'function'],
  ['placeEditorTab', 'function'],
  ['revealEditorTab', 'function'],
  ['setEditorPane', 'function'],
  ['splitEditorLeaf', 'function'],
  ['removeEditorLeaf', 'function'],
  ['removeEditorTabs', 'function'],
  ['applyEditorLayout', 'function'],
  ['clearEditorLeaves', 'function'],
  ['releaseWaitingEditorLeaves', 'function'],
  ['renameTab', 'function'],
  ['attachListeners', 'function'],
  ['dispose', 'function'],
  ['init', 'function'],
  ['bootstrap', 'function'],
  ['createTab', 'function'],
  ['duplicateTab', 'function'],
  ['reopenClosedTerminal', 'function'],
  ['switchTab', 'function'],
  ['closeTab', 'function'],
  ['clearTerminal', 'function'],
  ['jumpToPrompt', 'function'],
  ['startAgent', 'function'],
  ['resumeAgent', 'function'],
  ['agentHistoryNotice', 'object'],
  ['dismissAgentHistoryNotice', 'function'],
  ['showAgentHistoryNotice', 'function'],
  ['resumeFromHistory', 'function'],
  ['forkConversation', 'function'],
  ['listAgentSessions', 'function'],
  ['resumeFallbackFor', 'function'],
  ['noteAgentTitle', 'function'],
  ['typeStartupCommand', 'function'],
  ['typeProjectCommand', 'function'],
  ['projectCommandBlock', 'function'],
  ['runProjectCommand', 'function'],
  ['dismissAgentResume', 'function'],
  ['writeRaw', 'function'],
  ['restartShell', 'function'],
  ['noteSubmittedLine', 'function'],
  ['resizePty', 'function'],
  ['getActiveTab', 'function'],
];

/** A sibling of the facade: src/stores/terminal*.js, terminalStore.js itself aside. */
const isSibling = (file) => /^src\/stores\/terminal[^/]*\.js$/.test(file) && file !== FACADE;

/** Inside the store: the facade or one of its siblings. */
const inStore = (file) => file === FACADE || isSibling(file);

const IMPORT_PATTERNS = [
  // import … from '…', export … from '…' (named, default, namespace, re-exports)
  /\b(?:import|export)\b[^'"`;]*?\bfrom\s*(['"])([^'"\n]+)\1/g,
  // import '…' (for its side effects)
  /\bimport\s*(['"])([^'"\n]+)\1/g,
  // import('…')
  /\bimport\s*\(\s*(['"`])([^'"`\n]+)\1\s*\)/g,
];

/**
 * The files `source` (the text of `file`, a path relative to the repository
 * root) imports by a relative specifier, resolved to paths relative to the
 * root. A specifier without an extension is read as a .js file; a query
 * (`?raw`, `?worker`) is dropped. Package imports are left out.
 */
function importsOf(file, source) {
  const found = [];
  for (const pattern of IMPORT_PATTERNS) {
    for (const m of source.matchAll(pattern)) {
      const specifier = m[2].split('?')[0];
      if (!specifier.startsWith('./') && !specifier.startsWith('../')) continue;
      let target = posix.normalize(posix.join(posix.dirname(file), specifier));
      if (!/\.[A-Za-z0-9]+$/.test(target)) target += '.js';
      found.push(target);
    }
  }
  return [...new Set(found)];
}

/**
 * The broken rules among `files` (a Map of path -> source): every sibling
 * module that reaches the facade through relative imports (TSS-03), as the
 * chain of files that gets there, and every import of a sibling module from
 * outside the store (TSS-04).
 */
function storeImportProblems(files) {
  const cycles = [];
  const outside = [];
  const graph = new Map([...files].map(([file, source]) => [file, importsOf(file, source)]));
  for (const start of [...files.keys()].filter(isSibling).sort()) {
    const via = new Map([[start, null]]);
    const queue = [start];
    while (queue.length > 0) {
      const file = queue.shift();
      if (file === FACADE) {
        const chain = [];
        for (let at = file; at; at = via.get(at)) chain.unshift(at);
        cycles.push(chain.join(' -> '));
        break;
      }
      for (const next of graph.get(file) ?? []) {
        if (via.has(next) || !graph.has(next)) continue;
        via.set(next, file);
        queue.push(next);
      }
    }
  }
  for (const [file, targets] of [...graph].sort(([a], [b]) => (a < b ? -1 : 1))) {
    if (inStore(file)) continue;
    for (const target of targets) if (isSibling(target)) outside.push(`${file} imports ${target}`);
  }
  return { cycles, outside };
}

/** Every .js, .jsx, .mjs and .cjs file of src/ and tests/, by its path from the root. */
function sourcesOnDisk() {
  const files = new Map();
  const walk = (dir) => {
    for (const name of readdirSync(dir).sort()) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) walk(path);
      else if (/\.(js|jsx|mjs|cjs)$/.test(name)) files.set(relative(ROOT, path).split('\\').join('/'), readFileSync(path, 'utf8'));
    }
  };
  walk(join(ROOT, 'src'));
  walk(join(ROOT, 'tests'));
  return files;
}

describe('The terminal store keeps its surface while it is split (TSS)', () => {
  test('TSS-01: the export names of terminalStore.js, with the type of each', () => {
    const exported = Object.keys(store)
      .sort()
      .map((name) => [name, typeof store[name]]);
    assert.deepEqual(exported, EXPORTS);
  });

  test('TSS-02: the state keys of useTerminalStore, in order, with the type of each', () => {
    assert.deepEqual(STATE_AT_LOAD, STATE);
    // And what the creator returned, which no setState since has changed (other suites add keys of their own while
    // they run): the same keys in the same order, so no file loaded before this one had changed the state either.
    const initial = store.useTerminalStore.getInitialState();
    assert.deepEqual(Object.keys(initial).map((key) => [key, typeof initial[key]]), STATE);
  });

  test('TSS-03 and TSS-04: no sibling module reaches the facade, and only the store imports a sibling', () => {
    const files = sourcesOnDisk();
    assert.ok(files.has(FACADE), `${FACADE} is among the files read`);
    assert.ok(files.has('tests/adversarial/terminal_store_surface.test.js'), 'tests/ is read too');
    const { cycles, outside } = storeImportProblems(files);
    assert.deepEqual(cycles, [], 'a sibling module that reaches terminalStore.js through its imports');
    assert.deepEqual(outside, [], 'a file outside src/stores/terminal*.js that imports a sibling module instead of the facade');
  });

  test('TSS-05: the import scanner finds every kind of import, and the two rules on hand-made sources', () => {
    assert.deepEqual(
      importsOf(
        'src/stores/terminalLayout.js',
        [
          "import { useSettingsStore } from './settingsStore.js';",
          'import {',
          '  EDITOR_KIND,',
          '  // a comment inside the braces',
          '  leafKind,',
          "} from '../components/terminal/splitLayout.js';",
          "import * as all from './everything';",
          "import './sideEffect.js';",
          "export { a, b as c } from './reexported.js';",
          "export * from './star.js';",
          "const lazy = () => import('./lazy.js');",
          "import Worker from '../lib/worker.js?worker';",
          "import { create } from 'zustand';",
        ].join('\n'),
      ),
      [
        'src/stores/settingsStore.js',
        'src/components/terminal/splitLayout.js',
        'src/stores/everything.js',
        'src/stores/reexported.js',
        'src/stores/star.js',
        'src/lib/worker.js',
        'src/stores/sideEffect.js',
        'src/stores/lazy.js',
      ],
    );

    const clean = new Map([
      ['src/stores/terminalStore.js', "import { a } from './terminalLayout.js';\nexport { a } from './terminalLayout.js';"],
      ['src/stores/terminalLayout.js', "import { useSettingsStore } from './settingsStore.js';"],
      ['src/stores/terminalPersistence.js', "import { a } from './terminalLayout.js';\nimport { saveState } from '../lib/persistence.js';"],
      ['src/stores/settingsStore.js', "import { invoke } from '../lib/ipc.js';"],
      ['src/lib/persistence.js', ''],
      ['src/components/App.jsx', "import { useTerminalStore } from '../stores/terminalStore.js';"],
    ]);
    assert.deepEqual(storeImportProblems(clean), { cycles: [], outside: [] });

    const withSource = (file, source) => new Map([...clean, [file, source]]);
    const cyclesOf = (file, source) => storeImportProblems(withSource(file, source)).cycles;
    // Each way a sibling can import its facade back, directly.
    for (const line of [
      "import { useTerminalStore } from './terminalStore.js';",
      "import useTerminalStore from './terminalStore';",
      "export { activePaneOf } from './terminalStore.js';",
      "import './terminalStore.js';",
      "const lazy = () => import('./terminalStore.js');",
      "import { x } from '../stores/terminalStore.js';",
    ]) {
      assert.deepEqual(cyclesOf('src/stores/terminalPaneActions.js', line), ['src/stores/terminalPaneActions.js -> src/stores/terminalStore.js'], line);
    }
    // A sibling that imports one that does carries the cycle too.
    assert.deepEqual(cyclesOf('src/stores/terminalLayout.js', "import { useTerminalStore } from './terminalStore.js';"), [
      'src/stores/terminalLayout.js -> src/stores/terminalStore.js',
      'src/stores/terminalPersistence.js -> src/stores/terminalLayout.js -> src/stores/terminalStore.js',
    ]);
    // And through another module: the cycle is the same.
    assert.deepEqual(cyclesOf('src/stores/settingsStore.js', "import { useTerminalStore } from './terminalStore.js';"), [
      'src/stores/terminalLayout.js -> src/stores/settingsStore.js -> src/stores/terminalStore.js',
      'src/stores/terminalPersistence.js -> src/stores/terminalLayout.js -> src/stores/settingsStore.js -> src/stores/terminalStore.js',
    ]);
    // A module that only names the facade in a comment imports nothing.
    assert.deepEqual(cyclesOf('src/stores/terminalPaneActions.js', '// the facade, terminalStore.js, imports this module'), []);

    const outsideOf = (file, source) => storeImportProblems(withSource(file, source)).outside;
    assert.deepEqual(outsideOf('src/components/App.jsx', "import { collectLeaves } from '../stores/terminalLayout.js';"), [
      'src/components/App.jsx imports src/stores/terminalLayout.js',
    ]);
    assert.deepEqual(outsideOf('src/lib/persistence.js', "export { PERSIST_KEY } from '../stores/terminalPersistence';"), [
      'src/lib/persistence.js imports src/stores/terminalPersistence.js',
    ]);
    // A module that imports nothing of the store, or only the facade, is fine; so are the siblings among themselves.
    assert.deepEqual(outsideOf('src/components/App.jsx', "import { useTerminalStore } from '../stores/terminalStore.js';"), []);
    assert.deepEqual(outsideOf('src/stores/terminalGroupActions.js', "import { makeGroup } from './terminalLayout.js';"), []);
  });
});
