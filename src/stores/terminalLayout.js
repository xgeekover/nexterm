/**
 * The terminal store's layout model, moved out of terminalStore.js unchanged
 * (T-20261211-174713-c8f9, plan task P2): the id counters, the editor bridge
 * and the editor leaves waiting for the editor restore, the tree helpers,
 * the selectors, the group helpers and `settle`. None of it is store state
 * or an action: the store's actions call it.
 *
 * terminalStore.js stays the facade. It re-exports the names declared here
 * with `export`, and every file outside src/stores/terminal*.js keeps
 * importing them from there, never from here; the list at the end is for
 * the store and its sibling modules. This module never imports
 * terminalStore.js. tests/adversarial/terminal_store_surface.test.js pins
 * both rules (TSS-03, TSS-04) and the store's exports and state (TSS-01,
 * TSS-02).
 *
 * What stays in terminalStore.js: the description of the model (Pane, Split,
 * Group and the zoom) above `renameRequests`, and every `let` the store
 * assigns, because an imported binding cannot be assigned: `renameRequests`,
 * `editorWaitTimer` and its `DEFAULT_EDITOR_WAIT_MS`. The lets here are
 * assigned only here: the counters by their make and bump functions, and
 * `editorBridge` by `setEditorBridge`, which the store reads as a live
 * binding.
 *
 * "This file" in the comments moved here (the FC1 note, `updateGroup`) still
 * means terminalStore.js, where they were written.
 */
import { useSettingsStore } from './settingsStore.js';
import { EDITOR_KIND, TERMINAL_KIND, equalizeLineOf, leafKind } from '../components/terminal/splitLayout.js';

let paneCounter = 1;
const makePaneId = () => `pane-${paneCounter++}`;

let groupCounter = 1;
const makeGroupId = () => `group-${groupCounter++}`;

// Split ids are counter-based, not `Date.now()`-based: two splits created in
// the same millisecond used to share an id, and `setPaneSizes` addresses a
// split by id.
let splitCounter = 1;
const makeSplitId = () => `split-${splitCounter++}`;

// Same reason, and the same bug: tab ids used to be
// `tab-term-${Date.now()}-${tabs.length + 1}`. `tabs.length` REWINDS when a
// terminal is closed, so a terminal spawned in the same millisecond as an
// earlier one could inherit its id — and everything that keys on a tab id
// (the xterm registry, `settle`'s placement sweep, `closeTab`, PTY reaping)
// then acts on the wrong terminal. Counters do not rewind.
let tabCounter = 1;
const makeTabId = () => `tab-term-${tabCounter++}`;

function bumpTabCounter(tabId) {
  const match = /^tab-term-(\d+)$/.exec(typeof tabId === 'string' ? tabId : '');
  if (!match) return;
  const next = Number(match[1]) + 1;
  if (next > tabCounter) tabCounter = next;
}

/**
 * Push the id counters past anything that came back from disk (or out of a
 * saved group), so a freshly created pane/split can never collide with a
 * restored one.
 */
function bumpNodeCounters(node) {
  walkNodes(node, (n) => {
    const match = /^(pane|split)-(\d+)$/.exec(typeof n.id === 'string' ? n.id : '');
    if (!match) return;
    const next = Number(match[2]) + 1;
    if (match[1] === 'pane') {
      if (next > paneCounter) paneCounter = next;
    } else if (next > splitCounter) {
      splitCounter = next;
    }
  });
}

function bumpGroupCounter(groupId) {
  const match = /^group-(\d+)$/.exec(typeof groupId === 'string' ? groupId : '');
  if (!match) return;
  const next = Number(match[1]) + 1;
  if (next > groupCounter) groupCounter = next;
}

// --- The editor bridge (editor placement, sibling B) ----------------------
//
// A group's tree is the workbench: besides terminal leaves it holds editor
// leaves (`kind: 'editor'`, see splitLayout.js), whose tab ids are file tabs
// of editorStore. This store never imports editorStore — editorStore imports
// this one — so it learns which editor tab ids exist, and closes the ones a
// layout change leaves in no leaf, through a bridge editorStore registers at
// load (the pattern of `setAgentLaunchObserver`). With no bridge there are no
// editor tabs: editor leaves are kept, empty.

const NO_EDITOR_IDS = new Set();
const NO_EDITORS = Object.freeze({
  /** The editor tab ids that exist, as a Set (or any iterable). */
  tabIds: () => NO_EDITOR_IDS,
  /** Close these editor tabs, with no prompt: they are in no leaf any more. */
  closeTabs: () => {},
  /** The ids among `tabIds` with unsaved changes. */
  dirtyTabIds: () => [],
  /**
   * Ask Save / Don't Save / Cancel about the dirty tabs among `tabIds` before
   * `kind` closes them; resolves true to go on, false to leave everything as
   * it is. Null: nothing is ever dirty, go on.
   */
  confirmClose: null,
});
let editorBridge = NO_EDITORS;

/** Register (or, with null, remove) the editor bridge — editorStore does, at load. */
export function setEditorBridge(bridge) {
  editorBridge = bridge && typeof bridge === 'object' ? { ...NO_EDITORS, ...bridge } : NO_EDITORS;
}

/** The registered bridge — what the test harness puts back between cases. */
export function __editorBridge() {
  return editorBridge;
}

/** The editor tab ids that exist right now, as a Set. */
function editorTabIds() {
  try {
    const ids = editorBridge.tabIds();
    return ids instanceof Set ? ids : new Set(ids || []);
  } catch {
    return NO_EDITOR_IDS;
  }
}

/**
 * Editor leaves waiting for the editor restore (sibling B, FB8): a saved
 * layout's editor leaves come back empty and are kept until the editor
 * session of the open folder fills them — or the deadline passes. Transient:
 * never persisted. Empty editor leaves are pruned by the editor actions that
 * empty them; a waiting leaf is never one of those.
 */
const waitingEditorLeaves = new Set();

/** Whether editor leaf `paneId` is waiting for the editor restore. */
export function isWaitingEditorLeaf(paneId) {
  return waitingEditorLeaves.has(paneId);
}

/** A fresh workbench id — 'pane' or 'split' — for leaves editorStore builds (the restore). */
export function newWorkbenchId(kind) {
  return kind === 'split' ? makeSplitId() : makePaneId();
}

/** The ids of the editor leaves waiting for the editor restore (a copy). */
export function __waitingEditorLeaves() {
  return new Set(waitingEditorLeaves);
}

const isEditorLeaf = (leaf) => leafKind(leaf) === EDITOR_KIND;

/** `leaf` marked as `kind`: an editor leaf says so, a terminal leaf carries no `kind` at all. */
function withLeafKind(leaf, kind) {
  if (kind === EDITOR_KIND) return leaf.kind === EDITOR_KIND ? leaf : { ...leaf, kind: EDITOR_KIND };
  if (!('kind' in leaf)) return leaf;
  const { kind: _dropped, ...rest } = leaf;
  return rest;
}

/** Which kind of tab `tabId` is: a terminal of `state.tabs`, an editor tab the bridge knows, or null. */
function kindOfTab(state, tabId) {
  if (!tabId) return null;
  if (state.tabs.some((t) => t.id === tabId)) return TERMINAL_KIND;
  return editorTabIds().has(tabId) ? EDITOR_KIND : null;
}

/** Where a file opened into a group with no editor leaf goes: a vertical split, editors first. */
export const EDITOR_WRAP_SIZES = Object.freeze([60, 40]);

/** `tree` wrapped in a vertical split under `leaf`: [leaf 60, tree 40] (FB4). */
function wrapWithEditorLeaf(tree, leaf) {
  if (!tree) return leaf;
  return { type: 'split', id: makeSplitId(), direction: 'vertical', children: [leaf, tree], sizes: [...EDITOR_WRAP_SIZES] };
}

/** An empty editor leaf, with a pane id from the same counter as terminal panes (ids stay unique across kinds). */
const emptyEditorLeaf = () => ({ type: 'leaf', kind: EDITOR_KIND, id: makePaneId(), tabIds: [], activeTabId: null });

// --- Tree helpers (all operate on ONE group's tree) ----------------------

/** Visit every node (splits included) of a tree. */
function walkNodes(node, fn) {
  if (!node || typeof node !== 'object') return;
  fn(node);
  if (node.type === 'split' && Array.isArray(node.children)) {
    for (const child of node.children) walkNodes(child, fn);
  }
}

/**
 * The id of a tree's first pane of `kind` in DOM order — a terminal pane
 * unless asked otherwise, because every caller hands it to `activePaneId`,
 * which names a terminal leaf (sibling B, FB2). Null when there is none.
 */
function firstLeafId(node, kind = TERMINAL_KIND) {
  return collectLeaves(node).find((leaf) => leafKind(leaf) === kind)?.id ?? null;
}

/** Collects every pane of a tree, in DOM order. */
function collectLeaves(node, acc = []) {
  if (!node) return acc;
  if (node.type === 'leaf') {
    acc.push(node);
    return acc;
  }
  for (const child of node.children) collectLeaves(child, acc);
  return acc;
}

/** Collects every split node of a tree, in DOM order. */
function collectSplits(node, acc = []) {
  if (!node || node.type !== 'split') return acc;
  acc.push(node);
  for (const child of node.children) collectSplits(child, acc);
  return acc;
}

/**
 * Rebuild a tree, letting `fn` replace any node. A leaf that `fn` turns into a
 * split is returned as-is (we must not recurse into the replacement, which
 * still contains the original leaf).
 */
function mapTree(node, fn) {
  if (!node) return null;
  if (node.type === 'leaf') return fn(node);
  const replaced = fn(node);
  if (replaced !== node) return replaced;
  return { ...node, children: node.children.map((child) => mapTree(child, fn)) };
}

/**
 * Replace exactly the node carrying `id`. Unlike `mapTree` this keeps
 * recursing past non-matching splits, so it is safe for nested layouts.
 */
function replaceNode(node, id, fn) {
  if (!node) return null;
  if (node.id === id) return fn(node);
  if (node.type !== 'split') return node;
  return { ...node, children: node.children.map((child) => replaceNode(child, id, fn)) };
}

const round2 = (value) => Math.round(value * 100) / 100;

/** An even percentage split across `count` children, summing to exactly 100. */
function evenSizes(count) {
  if (count <= 0) return [];
  const each = round2(100 / count);
  const sizes = new Array(count).fill(each);
  sizes[count - 1] = round2(100 - each * (count - 1));
  return sizes;
}

/**
 * Coerce `values` into `count` positive percentages summing to 100. Anything
 * missing, non-finite or non-positive makes the whole row fall back to an even
 * split — a zero-width pane is never a layout the user asked for.
 */
function normalizeSizes(values, count = values?.length ?? 0) {
  if (!Array.isArray(values) || values.length !== count || count === 0) return evenSizes(count);
  if (!values.every((v) => typeof v === 'number' && Number.isFinite(v) && v > 0)) return evenSizes(count);
  const total = values.reduce((a, b) => a + b, 0);
  const scaled = values.map((v) => round2((v / total) * 100));
  scaled[count - 1] = round2(100 - scaled.slice(0, -1).reduce((a, b) => a + b, 0));
  return scaled;
}

/** The sizes of `node` restricted to the children at `keptIndexes`, renormalized. */
function keepSizes(node, keptIndexes) {
  const has = Array.isArray(node.sizes) && node.sizes.length === node.children.length;
  return normalizeSizes(has ? keptIndexes.map((i) => node.sizes[i]) : null, keptIndexes.length);
}

/**
 * Enforce the structural invariants of a tree: a split has ≥2 children (one
 * child collapses into it, none removes it), `sizes` has exactly one entry per
 * child, and a pane's `activeTabId` is one of its own `tabIds` (null iff empty).
 */
function normalizeTree(node) {
  if (!node || typeof node !== 'object') return null;
  if (node.type === 'leaf') {
    const tabIds = Array.isArray(node.tabIds) ? node.tabIds : [];
    const activeTabId = tabIds.includes(node.activeTabId) ? node.activeTabId : tabIds[0] ?? null;
    if (tabIds === node.tabIds && activeTabId === node.activeTabId) return node;
    return { ...node, tabIds, activeTabId };
  }
  if (node.type !== 'split' || !Array.isArray(node.children)) return null;
  const kept = [];
  node.children.forEach((child, i) => {
    const next = normalizeTree(child);
    if (next) kept.push({ node: next, i });
  });
  if (kept.length === 0) return null;
  if (kept.length === 1) return kept[0].node;
  return {
    ...node,
    id: typeof node.id === 'string' && node.id ? node.id : makeSplitId(),
    direction: node.direction === 'vertical' ? 'vertical' : 'horizontal',
    children: kept.map((k) => k.node),
    sizes: keepSizes(node, kept.map((k) => k.i)),
  };
}

/** The pane that currently hosts `tabId` inside one tree, or null. */
function leafHoldingTab(node, tabId) {
  return collectLeaves(node).find((leaf) => leaf.tabIds.includes(tabId)) || null;
}

// --- The one active pane (sibling C, FC1) ----------------------------------
//
// A group has ONE active pane of either kind. B's two fields keep their
// meaning — `activePaneId` the last active terminal leaf, which every
// terminal command and reader acts on, and `editorPaneId` the last active
// editor leaf, whose shown tab is editorStore's `activeTabId` — and the
// optional `activeKind: 'editor'` says the editor one is THE active pane.
// Absent, the terminal one is. Coexisting fields rather than one merged id:
// `activePaneId` is read as a terminal leaf throughout this file and beyond
// (createTab, closeActivePane, workspaceFocus, controlDispatcher), and each
// of those stays right untouched.

/**
 * The fields that make terminal leaf `paneId` its group's active pane.
 * `activeKind: undefined` is dropped by `settle`, which every writer of
 * these goes through.
 */
const terminalFocus = (paneId) => ({ activePaneId: paneId, activeKind: undefined });

/** The fields that make editor leaf `paneId` its group's active pane. */
const editorFocus = (paneId) => ({ editorPaneId: paneId, activeKind: EDITOR_KIND });

/**
 * The id of `group`'s one active pane, of either kind: its editor pane while
 * `activeKind` is 'editor' and that leaf is in the tree, else its terminal
 * active pane. Read defensively, as `zoomedPaneOf` is, so a hand-made or
 * half-restored group never names a pane that is not there. Null without a
 * group.
 */
export function activePaneOf(group) {
  if (!group) return null;
  if (group.activeKind === EDITOR_KIND && group.editorPaneId) {
    const leaf = collectLeaves(group.tree).find((l) => l.id === group.editorPaneId);
    if (leaf && isEditorLeaf(leaf)) return leaf.id;
  }
  return group.activePaneId ?? null;
}

/**
 * The kind of `group`'s one active pane: 'editor' or 'terminal'. 'editor'
 * only when the group says so and its editor pane is the one `activePaneOf`
 * names (C1 review M-02): compared with `activePaneId` instead, a group
 * with no terminal active pane yet (`activePaneId` undefined, `activePaneOf`
 * null) answered 'editor' with no editor pane in it.
 */
export function activeKindOf(group) {
  if (!group) return TERMINAL_KIND;
  return group.activeKind === EDITOR_KIND && group.editorPaneId != null && activePaneOf(group) === group.editorPaneId
    ? EDITOR_KIND
    : TERMINAL_KIND;
}

// --- Zoom ----------------------------------------------------------------

/**
 * The pane `group` is zoomed on — the one filling the group's whole area while
 * its siblings are hidden — or null when it is not zoomed.
 *
 * Read defensively rather than trusted: a zoom only means something on a pane
 * that is still in the tree, in a tree that still has other panes to hide. A
 * group whose zoom outlived either is shown whole. `settle` drops such a zoom
 * as well; this is what keeps a group that never went through it — a test's
 * hand-made state, a render from an arranged store — from drawing nothing.
 */
export function zoomedPaneOf(group) {
  const id = group?.zoomedPaneId;
  if (!id) return null;
  const leaves = collectLeaves(group.tree);
  if (leaves.length < 2) return null;
  return leaves.find((leaf) => leaf.id === id) || null;
}

/**
 * What of `group`'s tree is drawn: the zoomed pane alone, or the whole tree.
 *
 * The one place that decides which panes are on screen. TerminalSplitContainer
 * renders exactly this, so a hidden pane is not mounted at all — its terminal
 * stays alive in the registry, as the terminals of a group that is not on
 * screen do, and its program keeps running.
 */
export function treeOnScreen(group) {
  return zoomedPaneOf(group) ?? group?.tree ?? null;
}

/** The panes of `group` that are drawn, in DOM order — see `treeOnScreen`. */
export function panesOnScreen(group) {
  return collectLeaves(treeOnScreen(group));
}

/**
 * The TERMINAL tab ids a zoom of `group` hides — what the zoom chip counts
 * unread attention over (FC8). A zoom hides panes of both kinds now, but
 * attention is a terminal's alone, and a file tab id is no terminal's.
 * Empty when the group is not zoomed.
 */
export function hiddenTabIdsOf(group) {
  const zoomed = zoomedPaneOf(group);
  if (!zoomed) return [];
  return collectLeaves(group.tree)
    .filter((leaf) => leaf.id !== zoomed.id && !isEditorLeaf(leaf))
    .flatMap((leaf) => leaf.tabIds);
}

/**
 * Why `group`'s panes cannot be swapped right now, in words for the palette
 * and the pane menu — or null when they can.
 *
 * A zoomed group refuses (spec P3): the other panes are hidden, so there is
 * nothing on screen to choose from or to see change, and a swap made blind
 * would only show itself when the zoom ended. Unzooming first is one key.
 */
export function swapBlockedReason(group, kind = null) {
  if (!group?.tree) return 'No group is on screen';
  if (zoomedPaneOf(group)) return 'Unavailable while a pane is zoomed: the other panes are hidden. Unzoom it first (Toggle Pane Zoom).';
  // `kind`: count only panes of that kind — what a view of one kind offers (sibling B).
  const panes = collectLeaves(group.tree).filter((leaf) => !kind || leafKind(leaf) === kind);
  if (panes.length < 2) return 'This group has one pane: there is no other pane to swap it with.';
  return null;
}

/** `group` with no zoom: the key goes, rather than staying behind as null. */
function withoutZoom(group) {
  if (!group || !('zoomedPaneId' in group)) return group;
  const { zoomedPaneId: _unzoomed, ...rest } = group;
  return rest;
}

/**
 * Whether `tabId` is drawn right now: the tab a pane of the group on screen
 * is showing. Every pane shows its active tab, so a split shows several — and
 * a zoomed group only the zoomed pane's.
 */
function tabOnScreen(state, tabId) {
  const group = state.groups.find((g) => g.id === state.activeGroupId);
  return Boolean(group) && panesOnScreen(group).some((leaf) => leaf.activeTabId === tabId);
}

/** Remove a tab from whichever pane holds it, keeping that pane's active tab valid. */
function removeTabFromTree(node, tabId) {
  return mapTree(node, (n) => {
    if (n.type !== 'leaf' || !n.tabIds.includes(tabId)) return n;
    const tabIds = n.tabIds.filter((id) => id !== tabId);
    return {
      ...n,
      tabIds,
      activeTabId: n.activeTabId === tabId ? tabIds[0] ?? null : n.activeTabId,
    };
  });
}

/**
 * Drop panes that hold no tabs and collapse splits left with a single child,
 * carrying the surviving children's `sizes` through. Returns null when the
 * whole tree is empty.
 */
function pruneTree(node, keepEmpty = null) {
  if (!node) return null;
  if (node.type === 'leaf') return node.tabIds.length > 0 || keepEmpty?.(node) ? node : null;
  const kept = [];
  node.children.forEach((child, i) => {
    const pruned = pruneTree(child, keepEmpty);
    if (pruned) kept.push({ node: pruned, i });
  });
  if (kept.length === 0) return null;
  if (kept.length === 1) return kept[0].node;
  return {
    ...node,
    children: kept.map((k) => k.node),
    sizes: keepSizes(node, kept.map((k) => k.i)),
  };
}

/** Remove one pane by id, collapsing the split it leaves behind. */
function removePane(node, paneId) {
  if (!node) return null;
  if (node.type === 'leaf') return node.id === paneId ? null : node;
  const kept = [];
  node.children.forEach((child, i) => {
    const next = removePane(child, paneId);
    if (next) kept.push({ node: next, i });
  });
  if (kept.length === 0) return null;
  if (kept.length === 1) return kept[0].node;
  return {
    ...node,
    children: kept.map((k) => k.node),
    sizes: keepSizes(node, kept.map((k) => k.i)),
  };
}

/**
 * Append a tab of `kind` to a pane of that kind (falling back to the first
 * pane of that kind) and make it active there. A tree with no pane of the
 * kind gets one: an editor leaf wrapped above it (FB4), a terminal leaf below.
 */
function addTabToPane(node, paneId, tabId, kind = TERMINAL_KIND) {
  let placed = false;
  const next = replaceNode(node, paneId, (n) => {
    if (n.type !== 'leaf' || leafKind(n) !== kind) return n;
    placed = true;
    return { ...n, tabIds: [...n.tabIds, tabId], activeTabId: tabId };
  });
  if (placed) return next;
  const first = collectLeaves(node).find((leaf) => leafKind(leaf) === kind);
  if (!first) {
    const leaf = withLeafKind({ type: 'leaf', id: node ? makePaneId() : paneId || makePaneId(), tabIds: [tabId], activeTabId: tabId }, kind);
    if (!node) return leaf;
    if (kind === EDITOR_KIND) return wrapWithEditorLeaf(node, leaf);
    return { type: 'split', id: makeSplitId(), direction: 'vertical', children: [node, leaf], sizes: [...EDITOR_WRAP_SIZES] };
  }
  return replaceNode(node, first.id, (n) => ({
    ...n,
    tabIds: [...n.tabIds, tabId],
    activeTabId: tabId,
  }));
}

/** Turn the pane `paneId` into a split of itself and `newLeaf`. */
function splitAt(node, paneId, newLeaf, direction, insertFirst) {
  return replaceNode(node, paneId, (n) => ({
    type: 'split',
    id: makeSplitId(),
    direction,
    children: insertFirst ? [newLeaf, n] : [n, newLeaf],
    sizes: evenSizes(2),
  }));
}

/**
 * `tree` after a split that made pane `newPaneId`: with "Equal Splits" on
 * (`terminalEqualizeOnSplit`), the line that split belongs to at equal shares
 * (`equalizeLineOf`); off, as it was — the split pane halved, the rest of
 * the line keeping the sizes the user gave it. Every way of making a split
 * goes through here: Split Right/Down, a pane's buttons, a tab dropped on a
 * pane's edge, Move to New Pane.
 */
function equalizedAfterSplit(tree, newPaneId) {
  if (useSettingsStore.getState().terminalEqualizeOnSplit !== true) return tree;
  const parent = collectSplits(tree).find((split) => split.children.some((child) => child.id === newPaneId));
  return parent ? equalizeLineOf(tree, parent.id) : tree;
}

/**
 * `ids` with `id` moved to SLOT `index`, or null when `index` is not a number.
 *
 * A slot is counted in `ids` as it is BEFORE the move, `id` included: slot i
 * is "just before whatever is at position i now", and slot `ids.length` is
 * "after the last". That is the number a drag produces — the dragged chip
 * stays in its row, faded, until it is let go, so the pointer is measured
 * against the row as it stands — and it means the slots either side of `id`
 * both leave it where it is, and one place to the right is two slots on.
 *
 * `id` need not be in `ids` (a tab dropped on another pane's strip); it is
 * then simply inserted at the slot. A slot outside the row is clamped into it
 * and a fraction rounds down. Anything that is not a number is refused rather
 * than read as "the end": a caller that lost track of where the pointer was
 * must not move something to a place the user never pointed at.
 */
function moveToSlot(ids, id, index) {
  if (typeof index !== 'number' || Number.isNaN(index)) return null;
  const from = ids.indexOf(id);
  const slot = Math.min(Math.max(Math.floor(index), 0), ids.length);
  // Lifting `id` out of the row first shifts everything after it one place left.
  const at = from !== -1 && slot > from ? slot - 1 : slot;
  const rest = from === -1 ? ids : ids.filter((x) => x !== id);
  return [...rest.slice(0, at), id, ...rest.slice(at)];
}

/** Whether two id lists hold the same ids in the same order. */
const sameOrder = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);

/** An empty pane, used when the last group loses its last terminal. */
const emptyPane = () => ({ type: 'leaf', id: makePaneId(), tabIds: [], activeTabId: null });

/** A brand-new single-pane group holding `tabIds`. */
/**
 * `tree` with its empty terminal leaves pruned and every editor leaf kept,
 * empty or not (FB1) — except that a tree with editor leaves keeps one
 * terminal leaf (FB2): `preferredPaneId` when it is one, else the first, and
 * when it has none at all an empty one is put below the editors. So the
 * terminal view, New Terminal, Ctrl+W and the control API always have a
 * terminal pane to act on in a group that shows files.
 */
function pruneTerminalLeaves(tree, preferredPaneId) {
  const pruned = pruneTree(tree, isEditorLeaf);
  if (!pruned || collectLeaves(pruned).some((leaf) => !isEditorLeaf(leaf))) return pruned;
  const terminals = collectLeaves(tree).filter((leaf) => !isEditorLeaf(leaf));
  const keep = terminals.find((leaf) => leaf.id === preferredPaneId) ?? terminals[0];
  if (keep) return pruneTree(tree, (leaf) => isEditorLeaf(leaf) || leaf.id === keep.id);
  return { type: 'split', id: makeSplitId(), direction: 'vertical', children: [pruned, emptyPane()], sizes: [...EDITOR_WRAP_SIZES] };
}

/**
 * `tree` without its empty editor leaves, except the waiting ones and those
 * `keepIds` names — what closing or moving a file does to the leaves it
 * empties (FB5). Terminal leaves are left to `settle`.
 */
function pruneEditorLeaves(tree, keepIds = []) {
  const keep = new Set(keepIds);
  return pruneTree(tree, (leaf) => !isEditorLeaf(leaf) || waitingEditorLeaves.has(leaf.id) || keep.has(leaf.id));
}

/** `pruneEditorLeaves` on the groups `groupIds` names, a fresh array. */
function pruneEditorLeavesIn(groups, groupIds, keepIds = []) {
  const touched = new Set(groupIds.filter(Boolean));
  return groups.map((g) => {
    if (!touched.has(g.id)) return g;
    const tree = pruneEditorLeaves(g.tree, keepIds);
    return tree === g.tree ? g : { ...g, tree };
  });
}

/**
 * The editor leaf that becomes a group's editor pane when `paneId` closes:
 * the next editor leaf in DOM order, else the one before — the neighbour the
 * editor area always handed focus to. Undefined when it was the only one.
 */
function neighbourEditorLeaf(tree, paneId) {
  const editors = collectLeaves(tree).filter(isEditorLeaf);
  const i = editors.findIndex((l) => l.id === paneId);
  if (i === -1) return undefined;
  return (editors[i + 1] ?? editors[i - 1])?.id;
}

/**
 * The editor leaf of `after` that takes over from editor leaf `paneId` of
 * `before` once it is gone: the nearest one after it in DOM order that is
 * still there, else the nearest before it — `neighbourEditorLeaf` when
 * several leaves went at once. Undefined when none is left.
 */
function survivingNeighbourEditorLeaf(before, after, paneId) {
  const order = collectLeaves(before).filter(isEditorLeaf).map((l) => l.id);
  const left = new Set(collectLeaves(after).filter(isEditorLeaf).map((l) => l.id));
  const i = order.indexOf(paneId);
  if (i === -1) return undefined;
  return order.slice(i + 1).find((id) => left.has(id)) ?? order.slice(0, i).reverse().find((id) => left.has(id));
}

/**
 * `groups` with every file tab of `state`'s groups moved into group
 * `targetGroupId` as ONE editor leaf, wrapped above its tree (FB4, FB6) —
 * what replacing the groups that held them does. Nothing is closed and
 * nothing asked. The file shown is the one the group on screen showed.
 */
function editorsMovedInto(state, groups, targetGroupId) {
  const ids = [...editorIdsHeld(state.groups)];
  if (ids.length === 0) return groups;
  const activeOld = state.groups.find((g) => g.id === state.activeGroupId);
  const shownLeaf = activeOld && collectLeaves(activeOld.tree).find((l) => l.id === activeOld.editorPaneId);
  const shown = shownLeaf && ids.includes(shownLeaf.activeTabId) ? shownLeaf.activeTabId : ids[0];
  const leaf = { ...emptyEditorLeaf(), tabIds: ids, activeTabId: shown };
  return groups.map((g) => (g.id === targetGroupId ? { ...g, tree: wrapWithEditorLeaf(g.tree, leaf), editorPaneId: leaf.id } : g));
}

/** Every editor tab id the groups hold. */
function editorIdsHeld(groups) {
  return new Set(groups.flatMap((g) => collectLeaves(g.tree).filter(isEditorLeaf).flatMap((l) => l.tabIds)));
}

function makeGroup({ name, tabIds = [], createdAt = Date.now() } = {}) {
  const paneId = makePaneId();
  return {
    id: makeGroupId(),
    name: name || 'Group',
    createdAt,
    tree: { type: 'leaf', id: paneId, tabIds: [...tabIds], activeTabId: tabIds[0] ?? null },
    activePaneId: paneId,
  };
}

// --- Group-level helpers -------------------------------------------------

/**
 * Replace one group, ALWAYS returning a brand-new `groups` array.
 *
 * The persist subscription at the bottom of this file compares `groups` by
 * reference; an action that rebuilt a group's tree but handed back the same
 * array would silently stop being saved. Every group write goes through here
 * (or through `settle`, which also rebuilds the array) so that cannot happen.
 * Accepts either the store state or a bare groups array, so two group edits in
 * one action can be chained.
 */
function updateGroup(stateOrGroups, groupId, fn) {
  const groups = Array.isArray(stateOrGroups) ? stateOrGroups : stateOrGroups.groups;
  return groups.map((group) => (group.id === groupId ? fn(group) || group : group));
}

/** The group that owns `paneId` (pane ids are unique across all groups), or null. */
function groupOfPane(state, paneId) {
  if (!paneId) return null;
  return state.groups.find((g) => collectLeaves(g.tree).some((l) => l.id === paneId)) || null;
}

/** The group whose tree currently holds `tabId`, or null. */
function groupOfTab(state, tabId) {
  if (!tabId) return null;
  return state.groups.find((g) => leafHoldingTab(g.tree, tabId)) || null;
}

/**
 * Which group an action should act on: an explicit `groupId` wins, else the
 * group that owns `paneId`, else the active group. Every pane-addressed action
 * takes an optional trailing `groupId` for callers that already know it.
 */
function resolveGroup(state, groupId, paneId) {
  if (groupId) return state.groups.find((g) => g.id === groupId) || null;
  const byPane = groupOfPane(state, paneId);
  if (byPane) return byPane;
  return state.groups.find((g) => g.id === state.activeGroupId) || state.groups[0] || null;
}

/**
 * Repair the whole layout slice so every invariant holds, whatever the caller
 * did. EVERY structural action funnels through here.
 *
 *  - a tab id lives in exactly one pane of exactly one group (duplicates and
 *    ids with no matching tab are dropped — so removing a tab from `tabs` is
 *    enough to sweep it out of all groups)
 *  - empty panes are pruned; a group that prunes to nothing is removed, except
 *    the last group, which is emptied instead
 *  - a split has ≥2 children and one `sizes` entry per child
 *  - `pane.activeTabId ∈ pane.tabIds` (null iff empty)
 *  - `group.activePaneId` names a pane in THAT group's tree
 *  - a group is zoomed on its ACTIVE pane or not at all, and only while it
 *    has more than one pane (see below)
 *  - `activeGroupId` names an existing group
 *  - `activeTabId` is real and lives in the ACTIVE group
 *
 * The zoom rule is how a zoom ends whenever it would stop being true, without
 * every action having to remember it — tmux's behaviour, stated once:
 *
 *  - the zoomed pane closed, or lost its last tab and was pruned: the active
 *    pane moves to one that survived, so the zoom goes;
 *  - focus moved to another pane — Focus Next/Previous Pane, a click on a
 *    hidden pane's terminal in the TERMINALS panel, a tab moved into a hidden
 *    pane: the active pane is no longer the zoomed one, so the zoom goes, and
 *    the user sees the whole layout with the pane they went to;
 *  - the other panes all closed: there is nothing left to hide.
 *
 * A split is the one thing this cannot see — the active pane may stay where
 * it was — so `splitPane` and `dropTabOnPane` drop the zoom themselves.
 *
 * Returns a partial state ready to hand to `set()`. `groups` is always a fresh
 * array, so the persist subscription always sees the change.
 */
function settle(state, patch = {}) {
  const tabs = patch.tabs ?? state.tabs;
  const inputGroups = patch.groups ?? state.groups;
  const validTabIds = new Set(tabs.map((t) => t.id));
  // Each leaf is checked against the ids of ITS kind (sibling B, FB1): a
  // terminal id in an editor leaf, or a file tab in a terminal leaf, is
  // dropped like an id with no tab at all.
  const validEditorIds = editorTabIds();
  const claimed = new Set();

  let groups = inputGroups.map((group) => {
    let tree = mapTree(group.tree, (n) => {
      if (n.type !== 'leaf') return n;
      const valid = isEditorLeaf(n) ? validEditorIds : validTabIds;
      const tabIds = (Array.isArray(n.tabIds) ? n.tabIds : []).filter((id) => {
        if (!valid.has(id) || claimed.has(id)) return false;
        claimed.add(id);
        return true;
      });
      if (tabIds.length === n.tabIds?.length) return n;
      return { ...n, tabIds, activeTabId: tabIds.includes(n.activeTabId) ? n.activeTabId : tabIds[0] ?? null };
    });
    // Empty editor leaves are never pruned here: they exist on purpose (a
    // split made to receive a file, a leaf waiting for the editor restore).
    tree = normalizeTree(pruneTerminalLeaves(tree, group.activePaneId));
    return tree === group.tree ? group : { ...group, tree };
  });

  const wantedActiveGroupId = patch.activeGroupId ?? state.activeGroupId;

  // A group with nothing left in it disappears — unless it is the only one,
  // which is emptied so there is always somewhere to put a terminal.
  const surviving = groups.filter((g) => g.tree);
  if (surviving.length === 0) {
    const foundIdx = groups.findIndex((g) => g.id === wantedActiveGroupId);
    const idx = foundIdx === -1 ? 0 : foundIdx;
    const base = groups[idx];
    // Reuse the pane that is already sitting there (it pruned away precisely
    // because it is empty) rather than minting a fresh pane id on every settle.
    const existing = inputGroups[idx] ? collectLeaves(inputGroups[idx].tree).find((l) => !isEditorLeaf(l)) : null;
    const pane = existing && existing.tabIds?.length === 0 ? { ...existing, activeTabId: null } : emptyPane();
    groups = [base ? { ...base, tree: pane, activePaneId: pane.id } : makeGroup({ name: 'Group 1' })];
  } else {
    groups = surviving;
  }

  groups = groups.map((group) => {
    const leaves = collectLeaves(group.tree);
    // `activePaneId` names a TERMINAL leaf (FB2): every terminal command and
    // reader acts on it. `editorPaneId` names the group's last active editor
    // leaf, and goes when the group has none.
    const terminalLeaves = leaves.filter((l) => !isEditorLeaf(l));
    const editorLeaves = leaves.filter(isEditorLeaf);
    const activePaneId = terminalLeaves.some((l) => l.id === group.activePaneId)
      ? group.activePaneId
      : terminalLeaves[0]?.id ?? firstLeafId(group.tree);
    const editorPaneId = editorLeaves.some((l) => l.id === group.editorPaneId)
      ? group.editorPaneId
      : editorLeaves[0]?.id;
    const editorSettled = editorPaneId === undefined ? !('editorPaneId' in group) : editorPaneId === group.editorPaneId;
    // The editor pane is THE active pane only while there is one (FC1):
    // 'editor' or nothing — any other value, a restored or hand-made one
    // included, means the terminal pane is.
    const activeKind = group.activeKind === EDITOR_KIND && editorPaneId !== undefined ? EDITOR_KIND : undefined;
    const kindSettled = activeKind === undefined ? !('activeKind' in group) : group.activeKind === activeKind;
    const name = typeof group.name === 'string' && group.name ? group.name : 'Group';
    // Checked against the REPAIRED active pane: a zoomed pane that was pruned
    // has just handed the active pane to a survivor, which it is not. One
    // tree draws both kinds (sibling C, FC8), so a zoom hides every other
    // pane of either kind, and holds while there is any other pane to hide.
    const shownActive = activeKind === EDITOR_KIND ? editorPaneId : activePaneId;
    const zoomHolds = Boolean(group.zoomedPaneId) && group.zoomedPaneId === shownActive && leaves.length > 1;
    const zoomSettled = zoomHolds || !('zoomedPaneId' in group);
    if (activePaneId === group.activePaneId && name === group.name && zoomSettled && editorSettled && kindSettled) return group;
    const next = { ...group, name, activePaneId };
    if (editorPaneId === undefined) delete next.editorPaneId;
    else next.editorPaneId = editorPaneId;
    if (activeKind === undefined) delete next.activeKind;
    else next.activeKind = activeKind;
    return zoomHolds ? next : withoutZoom(next);
  });

  const activeGroupId = groups.some((g) => g.id === wantedActiveGroupId) ? wantedActiveGroupId : groups[0].id;
  const activeGroup = groups.find((g) => g.id === activeGroupId);

  // The active tab must be one the active group actually shows — switching
  // group therefore moves it.
  const activeLeaves = collectLeaves(activeGroup.tree).filter((l) => !isEditorLeaf(l));
  const inActiveGroup = new Set(activeLeaves.flatMap((l) => l.tabIds));
  let activeTabId = patch.activeTabId !== undefined ? patch.activeTabId : state.activeTabId;
  if (!activeTabId || !inActiveGroup.has(activeTabId)) {
    const activePane = activeLeaves.find((l) => l.id === activeGroup.activePaneId);
    activeTabId = activePane?.activeTabId ?? activeLeaves.find((l) => l.tabIds.length > 0)?.tabIds[0] ?? null;
  }

  const next = { tabs, groups, activeGroupId, activeTabId };
  if (patch.cwd !== undefined) next.cwd = patch.cwd;
  return next;
}

/** `settle`, for tests that check its repairs on a hand-made state. */
export const __settleLayout = (state, patch = {}) => settle(state, patch);

export {
  NO_EDITOR_IDS, addTabToPane, bumpGroupCounter, bumpNodeCounters, bumpTabCounter, collectLeaves,
  collectSplits, editorBridge, editorFocus, editorIdsHeld, editorTabIds, editorsMovedInto,
  emptyEditorLeaf, emptyPane, equalizedAfterSplit, evenSizes, firstLeafId, groupOfPane, groupOfTab,
  isEditorLeaf, kindOfTab, leafHoldingTab, makeGroup, makeGroupId, makePaneId, makeSplitId,
  makeTabId, mapTree, moveToSlot, neighbourEditorLeaf, normalizeSizes, normalizeTree,
  pruneEditorLeavesIn, pruneTerminalLeaves, pruneTree, removePane, removeTabFromTree, replaceNode,
  resolveGroup, sameOrder, settle, splitAt, survivingNeighbourEditorLeaf, tabOnScreen,
  terminalFocus, updateGroup, waitingEditorLeaves, walkNodes, withLeafKind, withoutZoom,
  wrapWithEditorLeaf,
};
