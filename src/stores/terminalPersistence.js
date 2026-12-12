/**
 * The terminal store's persistence, moved out of terminalStore.js unchanged
 * (T-20261211-174713-c8f9, plan task P3): the four storage keys, the
 * debounced write-behind and its timers, the payload serializers, the v1
 * migration, the loaders of the live workspace and of the saved groups and
 * workspaces, and the helpers a restore or a saved layout uses to rebuild a
 * tree (`sanitizeRestoredTree`, `remapTreeTabIds`, `keepTabsMadeMeanwhile`,
 * `carryEditorLeaves`, `removeLeaves`, `regeneratePaneIds`). None of it is
 * store state or an action: the store's actions and its persist
 * subscription call it.
 *
 * terminalStore.js stays the facade. It re-exports the names declared here
 * with `export`, and every file outside src/stores/terminal*.js keeps
 * importing them from there, never from here; the list at the end is for
 * the store. This module reads the layout model from terminalLayout.js and
 * never imports terminalStore.js. tests/adversarial/terminal_store_surface.test.js
 * pins both rules (TSS-03, TSS-04).
 *
 * What stays in terminalStore.js: the persist subscription and the page-hide
 * flush, which call `schedulePersist` and `flushPersist`, and the actions that
 * read the loaders and rebuild trees. The lets here (`persistTimer`,
 * `persistDeadline`, `pendingPersistState`) are assigned only by
 * `schedulePersist` and `flushPersist`, so they moved with them.
 */
// `loadState` is deliberately NOT used for reads any more: it treats any older
// schema as absent, which for this store's keys would mean silently bootstrapping
// over the user's workspace. Reads go through `loadVersionedState` + an explicit
// version branch; writes still use `saveState` (always the current version).
import { saveState, loadVersionedState, SCHEMA_VERSION } from '../lib/persistence.js';
import { useSettingsStore } from './settingsStore.js';
import { serializeAgent } from '../lib/agents.js';
import { normalizeSlotCommand } from '../lib/startupCommands.js';
import { EDITOR_KIND, TERMINAL_KIND, projectTree } from '../components/terminal/splitLayout.js';
import {
  NO_EDITOR_IDS, addTabToPane, collectLeaves, editorTabIds, evenSizes, isEditorLeaf, makePaneId,
  makeSplitId, makeTabId, mapTree, normalizeTree, pruneTree, removePane, replaceNode, settle,
  waitingEditorLeaves, wrapWithEditorLeaf,
} from './terminalLayout.js';

// --- Persistence ---------------------------------------------------------
//
// We persist only what can be meaningfully restored: every group (id, name,
// creation time, its split tree's shape — pane ids, tab order, each pane's
// active tab, each split's direction and `sizes`) plus each tab's
// `title`/`cwd` and the agent it was running. PTY sessions and scrollback are
// process state and cannot survive a relaunch — `init()` spawns a *fresh* PTY
// per saved tab.
export const PERSIST_KEY = 'nexterm.terminal.workspace';
/** The pre-upgrade payload, kept once so a failed migration is recoverable. */
export const PERSIST_BACKUP_KEY = 'nexterm.terminal.workspace.v1.bak';
/** Named group snapshots the user saves explicitly (separate from the live layout). */
export const SAVED_GROUPS_KEY = 'nexterm.terminal.savedGroups';
/** Snapshots of the WHOLE workspace — every group, its layout and its cwds. */
export const SAVED_WORKSPACES_KEY = 'nexterm.terminal.savedWorkspaces';

const PERSIST_DEBOUNCE_MS = 300;
/** However busy the terminals are, the layout is never more than this stale. */
const PERSIST_MAX_WAIT_MS = 2000;

let persistTimer = null;
let persistDeadline = null;
let pendingPersistState = null;

/**
 * Whether editor placement is saved and restored at all: Settings ▸ Editor ▸
 * Restore Open Files. Off, no editor leaf is written or restored (FB8).
 */
const editorsPersisted = () => useSettingsStore.getState().editorRestoreTabs !== false;

/**
 * Strip a tree node down to the fields worth persisting.
 *
 * An editor leaf is written with `kind` and NO tab ids (sibling B, FB8):
 * which files it shows is the editor session's to save (`pane` there names
 * this leaf), so a file opened, closed or typed into never changes this
 * payload — it is also the persist subscription's key — and a v0.31.0 build
 * reading it prunes the leaf as an empty pane, losing nothing else. A
 * terminal leaf is written exactly as before, without `kind`.
 */
function serializeTreeForPersist(node) {
  if (!node) return null;
  if (node.type === 'leaf' && isEditorLeaf(node)) {
    return { type: 'leaf', kind: EDITOR_KIND, id: node.id, tabIds: [], activeTabId: null };
  }
  if (node.type === 'leaf') {
    return {
      type: 'leaf',
      id: node.id,
      tabIds: [...node.tabIds],
      activeTabId: node.activeTabId,
    };
  }
  return {
    type: 'split',
    id: node.id,
    direction: node.direction,
    children: node.children.map(serializeTreeForPersist),
    ...(Array.isArray(node.sizes) ? { sizes: [...node.sizes] } : {}),
  };
}

/**
 * Field by field, on purpose. `zoomedPaneId` is left out: a relaunch comes back
 * with every pane in view rather than with panes nobody remembers hiding, and
 * since this payload is also the persist subscription's key, zooming and
 * unzooming never schedule a write.
 */
function serializeGroupForPersist(group, withEditors = editorsPersisted()) {
  // Without editor restore the terminal projection is written: the layout a
  // v0.31.0 build would have saved for these terminals.
  const tree = withEditors ? group.tree : projectTree(group.tree, TERMINAL_KIND) ?? group.tree;
  const out = {
    id: group.id,
    name: group.name,
    createdAt: group.createdAt,
    activePaneId: group.activePaneId,
    tree: serializeTreeForPersist(tree),
  };
  if (withEditors && group.editorPaneId) out.editorPaneId = group.editorPaneId;
  // Additive (FC1): which of the two is THE active pane. Older readers
  // build each group field by field and never look at it.
  if (withEditors && group.editorPaneId && group.activeKind === EDITOR_KIND) out.activeKind = EDITOR_KIND;
  return out;
}

function buildPersistedPayload(state) {
  const withEditors = editorsPersisted();
  return {
    workspaceName: state.workspaceName,
    groups: state.groups.map((group) => serializeGroupForPersist(group, withEditors)),
    activeGroupId: state.activeGroupId,
    // `agent` rides along so a restored terminal can offer to pick the
    // conversation back up. `serializeAgent` drops anything unrecognised — an
    // unknown agent, a session id that is not a UUID — so a payload from
    // another build cannot put a command on a shell.
    //
    // A terminal's startup command does NOT ride along, nor the line it last
    // ran: a relaunch brings the shells back and runs nothing in them, as it
    // offers an agent rather than starting one. Templates are opened on
    // purpose (`loadSavedGroup`, `loadWorkspace`).
    tabs: state.tabs.map((t) => ({
      id: t.id,
      title: t.title,
      cwd: t.cwd,
      agent: serializeAgent(t.agent),
    })),
  };
}

/**
 * Debounced write-behind, with a ceiling.
 *
 * A plain restart-on-every-change debounce is starvable, and a terminal was
 * exactly the thing that starved it: `pty-output` used to rebuild `state.tabs`
 * on every chunk, so a shell printing more often than the debounce (a dev
 * server, `tail -f`, a test watcher) pushed the save out forever. Renaming a
 * group or rearranging panes then never reached disk until the output stopped
 * — and if the app was quit while it was still streaming, all of it was lost.
 *
 * So: coalesce bursts as before, but never go longer than PERSIST_MAX_WAIT_MS
 * without writing.
 */
function schedulePersist(state) {
  pendingPersistState = state;
  clearTimeout(persistTimer);
  if (persistDeadline === null) persistDeadline = Date.now() + PERSIST_MAX_WAIT_MS;
  const wait = Math.max(0, Math.min(PERSIST_DEBOUNCE_MS, persistDeadline - Date.now()));
  persistTimer = setTimeout(flushPersist, wait);
}

/** Write whatever is pending right now. Safe to call when nothing is. */
function flushPersist() {
  clearTimeout(persistTimer);
  persistTimer = null;
  persistDeadline = null;
  const state = pendingPersistState;
  pendingPersistState = null;
  if (state) saveState(PERSIST_KEY, buildPersistedPayload(state));
}

/** Tolerantly collect the leaves of an untrusted (possibly hand-edited) tree. */
function collectRawLeaves(node, acc = []) {
  if (!node || typeof node !== 'object') return acc;
  if (node.type === 'split' && Array.isArray(node.children)) {
    for (const child of node.children) collectRawLeaves(child, acc);
    return acc;
  }
  if (node.type === 'leaf') acc.push(node);
  return acc;
}

/**
 * v1 → v2 workspace migration.
 *
 * v1 persisted ONE split tree whose leaves WERE the groups, all rendered side
 * by side, plus a `groupViewMode`/`focusedPaneId` pair that faked showing only
 * one of them. Because a v1 leaf already was a group, the migration is total:
 * every leaf becomes a v2 group with a single pane — the leaf's `name` becomes
 * the group's name, the leaf's id stays the pane id (so ids keep matching what
 * was saved), and sibling order is preserved so the group switcher lists the
 * groups exactly as they were laid out left-to-right.
 *
 * The split nodes BETWEEN v1 leaves are dropped: with groups never rendered
 * side by side they have no referent any more.
 *
 * The active group is the old focus target (only meaningful when v1 was in
 * 'focus' mode), else the group holding `activePaneId`, else the first.
 *
 * Returns a v2 workspace payload (`{ groups, activeGroupId, tabs }`) — i.e.
 * exactly what `restoreSavedLayout` consumes — or null when there is nothing
 * worth restoring.
 */
export function migrateV1Workspace(v1) {
  if (!v1 || typeof v1 !== 'object') return null;

  const tabs = (Array.isArray(v1.tabs) ? v1.tabs : [])
    .filter((t) => t && typeof t.id === 'string' && t.id)
    .map((t) => ({ id: t.id, title: t.title, cwd: t.cwd }));
  const leaves = collectRawLeaves(v1.splitTree);
  if (tabs.length === 0 || leaves.length === 0) return null;

  const createdAt = Date.now();
  const groups = leaves.map((leaf, i) => {
    const paneId = typeof leaf.id === 'string' && leaf.id ? leaf.id : `pane-migrated-${i + 1}`;
    const tabIds = (Array.isArray(leaf.tabIds) ? leaf.tabIds : []).filter((id) => typeof id === 'string');
    return {
      // A distinct prefix keeps migrated ids clear of every `group-N` the
      // counter will ever mint.
      id: `group-migrated-${i + 1}`,
      name: (typeof leaf.name === 'string' && leaf.name.trim()) || `Group ${i + 1}`,
      createdAt,
      activePaneId: paneId,
      tree: {
        type: 'leaf',
        id: paneId,
        tabIds,
        activeTabId: tabIds.includes(leaf.activeTabId) ? leaf.activeTabId : tabIds[0] ?? null,
      },
    };
  });

  const byPaneId = (paneId) => (paneId ? groups.find((g) => g.tree.id === paneId) : null);
  const active =
    (v1.groupViewMode === 'focus' ? byPaneId(v1.focusedPaneId) : null) ||
    byPaneId(v1.activePaneId) ||
    groups[0];

  return { groups, activeGroupId: active.id, tabs };
}

/**
 * Copy the pre-upgrade payload aside before this version can write over it.
 *
 * The upgrade launch is the one launch where the saved workspace is
 * irreplaceable: if the restore fails for any reason the write-behind replaces
 * it with a fresh single-terminal v2 payload, and rolling back does not help
 * because the older build rejects v2. Cheap insurance, written once.
 */
function backUpPreUpgradePayload() {
  try {
    if (typeof localStorage === 'undefined' || localStorage === null) return;
    if (localStorage.getItem(PERSIST_BACKUP_KEY) != null) return;
    const raw = localStorage.getItem(PERSIST_KEY);
    if (raw != null) localStorage.setItem(PERSIST_BACKUP_KEY, raw);
  } catch (_) {
    // storage unavailable or full — the restore still goes ahead
  }
}

/**
 * Read the live workspace payload, migrating an older schema instead of
 * throwing it away.
 *
 * `loadState` deliberately returns the fallback for ANY version mismatch,
 * which for this key would mean: bootstrap a single terminal, then let the
 * 300ms write-behind overwrite the user's real workspace. So this goes through
 * `loadVersionedState` and branches on the version explicitly; anything
 * unrecognised (including a *newer* schema written by a future build) returns
 * null, which bootstraps but — because nothing is understood — is the only
 * safe reading.
 */
function loadWorkspacePayload() {
  const stored = loadVersionedState(PERSIST_KEY);
  if (!stored) return null;
  if (stored.version === SCHEMA_VERSION) {
    return stored.data && typeof stored.data === 'object' ? stored.data : null;
  }
  if (stored.version === 1) {
    backUpPreUpgradePayload();
    return migrateV1Workspace(stored.data);
  }
  return null;
}

/** Give a v1 saved group (a flat tab list, no layout) the single-pane tree v2 expects. */
function migrateV1SavedGroup(entry, index) {
  const tabs = (Array.isArray(entry.tabs) ? entry.tabs : [])
    .filter(Boolean)
    .map((t, i) => ({ slotId: `slot-${i}`, title: t.title, cwd: t.cwd }));
  if (tabs.length === 0) return null;
  const paneId = `saved-pane-${index + 1}`;
  return {
    id: entry.id,
    name: typeof entry.name === 'string' && entry.name ? entry.name : 'Saved group',
    savedAt: typeof entry.savedAt === 'number' ? entry.savedAt : Date.now(),
    tabs,
    activePaneId: paneId,
    tree: {
      type: 'leaf',
      id: paneId,
      tabIds: tabs.map((t) => t.slotId),
      activeTabId: tabs[0].slotId,
    },
  };
}

/**
 * A saved group carries a layout but cannot carry live tab ids, so its tree
 * references stable SLOT ids (`slot-0`, `slot-1`, …) that `loadSavedGroup`
 * maps onto freshly spawned tabs. `tabs` stays a flat array — the Terminals
 * panel renders `entry.tabs.length`.
 *
 * A slot may carry a startup command (`command`, see src/lib/startupCommands.js
 * — what makes a saved group a layout template). It is optional, so every
 * entry saved before it existed reads exactly as it did, and it is cleaned on
 * the way in: a command a hand edit made multi-line is dropped here, never
 * typed into a shell.
 */
function normalizeSavedEntry(entry, index) {
  if (!entry || typeof entry !== 'object') return null;
  if (typeof entry.id !== 'string' || !Array.isArray(entry.tabs) || entry.tabs.length === 0) return null;
  const hasSlots = entry.tabs.every((t) => t && typeof t.slotId === 'string' && t.slotId);
  if (!hasSlots || !entry.tree) return migrateV1SavedGroup(entry, index);
  const slotIds = new Set(entry.tabs.map((t) => t.slotId));
  const tree = normalizeTree(pruneTree(sanitizeRestoredTree(entry.tree, slotIds, new Set())));
  if (!tree) return migrateV1SavedGroup(entry, index);
  return { ...entry, tabs: entry.tabs.map(normalizeSlotCommand), tree };
}

/** The same cleaning for every group a saved workspace holds. */
function normalizeWorkspaceCommands(workspace) {
  return {
    ...workspace,
    groups: workspace.groups.map((group) =>
      group && Array.isArray(group.tabs) ? { ...group, tabs: group.tabs.map(normalizeSlotCommand) } : group
    ),
  };
}

/**
 * Read the saved-group list, tolerating a corrupt or stale payload.
 *
 * v1 entries are migrated on READ and deliberately not written back: the
 * on-disk payload is only rewritten when the user next saves, renames or
 * deletes a group, so a bad migration can never eat the list on its own.
 */
function loadSavedWorkspaces() {
  const stored = loadVersionedState(SAVED_WORKSPACES_KEY);
  if (!stored || stored.version !== SCHEMA_VERSION) return [];
  const list = Array.isArray(stored.data) ? stored.data : [];
  return list
    .filter((w) => w && typeof w.id === 'string' && Array.isArray(w.groups) && w.groups.length > 0)
    .map(normalizeWorkspaceCommands);
}

function loadSavedGroups() {
  const stored = loadVersionedState(SAVED_GROUPS_KEY);
  if (!stored) return [];
  if (stored.version !== SCHEMA_VERSION && stored.version !== 1) return [];
  const list = Array.isArray(stored.data) ? stored.data : [];
  return list.map(normalizeSavedEntry).filter(Boolean);
}

/**
 * Rebuild a saved tree, dropping any reference to a tab that failed to restore
 * and to any tab already claimed by an earlier group (a tab lives in exactly
 * one pane of exactly one group). `pruneTree` then removes any pane that ends
 * up empty and collapses single-child splits.
 */
function sanitizeRestoredTree(node, validTabIds, claimed, withEditors = editorsPersisted()) {
  if (!node || typeof node !== 'object') return null;
  if (node.type === 'leaf' && node.kind === EDITOR_KIND) {
    // An editor leaf comes back EMPTY, whatever a hand-edited payload put in
    // it: its files are the editor session's to restore (FB8, FB9).
    if (!withEditors) return null;
    return { type: 'leaf', kind: EDITOR_KIND, id: typeof node.id === 'string' && node.id ? node.id : makePaneId(), tabIds: [], activeTabId: null };
  }
  if (node.type === 'leaf') {
    const tabIds = (Array.isArray(node.tabIds) ? node.tabIds : []).filter((id) => {
      if (!validTabIds.has(id) || claimed.has(id)) return false;
      claimed.add(id);
      return true;
    });
    const activeTabId = tabIds.includes(node.activeTabId) ? node.activeTabId : tabIds[0] ?? null;
    return {
      type: 'leaf',
      id: typeof node.id === 'string' && node.id ? node.id : makePaneId(),
      tabIds,
      activeTabId,
    };
  }
  if (node.type === 'split' && Array.isArray(node.children)) {
    const children = node.children
      .map((c) => sanitizeRestoredTree(c, validTabIds, claimed, withEditors))
      .filter(Boolean);
    return {
      type: 'split',
      id: typeof node.id === 'string' && node.id ? node.id : makeSplitId(),
      direction: node.direction === 'vertical' ? 'vertical' : 'horizontal',
      children,
      // Sizes only survive intact when nothing was dropped; `normalizeTree`
      // and `pruneTree` renormalize whenever a child disappears.
      ...(Array.isArray(node.sizes) && node.sizes.length === children.length
        ? { sizes: [...node.sizes] }
        : {}),
    };
  }
  return null;
}

/** Rewrite every tabId in a tree through `map`, dropping unmapped ones. */
function remapTreeTabIds(node, map) {
  if (!node) return null;
  if (node.type === 'leaf') {
    const tabIds = node.tabIds.map((id) => map.get(id)).filter(Boolean);
    return {
      ...node,
      tabIds,
      activeTabId: map.get(node.activeTabId) && tabIds.includes(map.get(node.activeTabId))
        ? map.get(node.activeTabId)
        : tabIds[0] ?? null,
    };
  }
  return { ...node, children: node.children.map((c) => remapTreeTabIds(c, map)) };
}

/**
 * The layout a start puts in place — the restored one, or a fresh start's
 * first terminal — with every terminal already in the store kept in it.
 *
 * A start begins with no terminals, and its layout used to replace `tabs`
 * along with the placeholder group: a terminal made while it ran vanished
 * from the screen with its shell still running. New terminals now wait for
 * the start (see `spawnTab`); this keeps one made before it began, or any
 * that gets past that wait, rather than dropping it. It goes into the active
 * pane of the group on screen and is shown, as a new terminal is.
 *
 * A restore keeps the tab ids it saved, and the counter starts from one on
 * every launch, so a terminal made before the restore can hold an id a
 * restored one is about to take. Two tabs with one id would share one xterm
 * (the registry keys on it), so the restored terminal takes a new id instead.
 *
 * `layout` is `{ tabs, groups, activeGroupId, activeTabId }`; so is what
 * comes back, ready for `set()`. `heldAtStart`: the file tabs some leaf
 * already held when this start began (see `carryEditorLeaves`).
 */
function keepTabsMadeMeanwhile(state, layout, heldAtStart = NO_EDITOR_IDS) {
  const kept = state.tabs;
  const carried = carryEditorLeaves(state, layout, heldAtStart);
  if (kept.length === 0) return carried === layout ? layout : settle(state, carried);
  layout = carried;

  const taken = new Set(kept.map((t) => t.id));
  const ids = new Map(layout.tabs.map((t) => [t.id, taken.has(t.id) ? makeTabId() : t.id]));
  const layoutTabs = layout.tabs.map((t) => ({ ...t, id: ids.get(t.id) }));
  const groups = layout.groups.map((g) => ({ ...g, tree: remapTreeTabIds(g.tree, ids) }));
  const active = groups.find((g) => g.id === layout.activeGroupId) || groups[0];
  const tree = kept.reduce((t, tab) => addTabToPane(t, active.activePaneId, tab.id), active.tree);
  return settle(state, {
    tabs: [...layoutTabs, ...kept],
    groups: groups.map((g) => (g === active ? { ...g, tree } : g)),
    activeGroupId: active.id,
    activeTabId: kept[kept.length - 1].id,
  });
}

/**
 * `layout` with the files placed before it landed kept in it (sibling B,
 * FB8): an editor leaf of the layout being replaced (`state.groups`) that
 * holds files fills the layout's editor leaf of the same id — how a session
 * restored before the terminal restore finds its groups — and the rest are
 * wrapped, splits and all, above the active group of `layout` at [60, 40].
 * Nothing is closed. The same `layout` comes back when there is nothing to
 * carry.
 *
 * Only files placed while this start ran: those that exist (the bridge), and
 * not among `heldAtStart`, what some leaf held when the start began. In the
 * app that is nothing — the start runs once a page, from App's mount effect,
 * before the editor's init and before anything can open a file — but a
 * start run again on a store that still holds an earlier run's leaves (the
 * suites' relaunches) must not take that run's files for new ones.
 */
function carryEditorLeaves(state, layout, heldAtStart = NO_EDITOR_IDS) {
  const exists = editorTabIds();
  const live = (id) => exists.has(id) && !heldAtStart.has(id);
  const placed = (tree) =>
    mapTree(tree, (n) => {
      if (n.type !== 'leaf' || !isEditorLeaf(n)) return n;
      const tabIds = n.tabIds.filter(live);
      return tabIds.length === n.tabIds.length ? n : { ...n, tabIds, activeTabId: tabIds.includes(n.activeTabId) ? n.activeTabId : tabIds[0] ?? null };
    });
  const sources = state.groups.map((g) => ({ ...g, tree: placed(g.tree) }));
  const before = sources
    .flatMap((g) => collectLeaves(g.tree).filter(isEditorLeaf))
    .filter((l) => l.tabIds.length > 0);
  if (before.length === 0) return layout;
  const into = new Map();
  for (const g of layout.groups) for (const l of collectLeaves(g.tree)) if (isEditorLeaf(l)) into.set(l.id, g.id);
  const matched = new Map(before.filter((l) => into.has(l.id)).map((l) => [l.id, l]));
  let groups = layout.groups.map((g) => {
    let tree = g.tree;
    let changed = false;
    for (const [id, leaf] of matched) {
      if (into.get(id) !== g.id) continue;
      tree = replaceNode(tree, id, (n) => ({ ...n, tabIds: [...leaf.tabIds], activeTabId: leaf.activeTabId ?? leaf.tabIds[0] }));
      waitingEditorLeaves.delete(id);
      changed = true;
    }
    return changed ? { ...g, tree } : g;
  });
  // What did not match keeps its own arrangement: each old group's editor
  // projection without the matched leaves, one block per group.
  // Fresh ids for them: one minted before the restore could be an id the
  // restored layout gives a pane of its own.
  const renamed = new Map();
  const blocks = sources
    .map((g) => projectTree(removeLeaves(g.tree, matched), EDITOR_KIND))
    .map((tree) => (tree ? regeneratePaneIds(pruneTree(tree), renamed) : null))
    .filter(Boolean);
  if (blocks.length > 0) {
    const block = blocks.length === 1
      ? blocks[0]
      : { type: 'split', id: makeSplitId(), direction: 'horizontal', children: blocks, sizes: evenSizes(blocks.length) };
    const activeId = layout.groups.some((g) => g.id === layout.activeGroupId) ? layout.activeGroupId : layout.groups[0]?.id;
    // The editor pane the group on screen had stays the editor pane, under
    // its new id: an editor restore that landed first set it (`activePane`).
    const shownBefore = state.groups.find((g) => g.id === state.activeGroupId)?.editorPaneId;
    const editorPaneId = renamed.get(shownBefore) ?? collectLeaves(block).find(isEditorLeaf)?.id;
    groups = groups.map((g) => (g.id === activeId ? { ...g, tree: wrapWithEditorLeaf(g.tree, block), editorPaneId } : g));
  }
  return { ...layout, groups };
}

/** `tree` without the leaves whose ids are keys of `ids`. */
function removeLeaves(tree, ids) {
  let out = tree;
  for (const id of ids.keys()) out = out ? removePane(out, id) : null;
  return out;
}

/** Give every pane in a tree a brand-new id, so the same layout can be loaded twice. */
function regeneratePaneIds(node, idMap = new Map()) {
  if (!node) return null;
  if (node.type === 'leaf') {
    const id = makePaneId();
    idMap.set(node.id, id);
    return { ...node, id };
  }
  return {
    ...node,
    id: makeSplitId(),
    children: node.children.map((c) => regeneratePaneIds(c, idMap)),
  };
}

export {
  buildPersistedPayload, collectRawLeaves, editorsPersisted, flushPersist, keepTabsMadeMeanwhile,
  loadSavedGroups, loadSavedWorkspaces, loadWorkspacePayload, regeneratePaneIds, remapTreeTabIds,
  removeLeaves, sanitizeRestoredTree, schedulePersist,
};
