/**
 * The terminal store's split, pane and drag actions, moved out of
 * terminalStore.js unchanged (T-20261211-174713-c8f9, plan task P5):
 * `splitPane`, `splitActivePane`, `closePane`, `closeActivePane`,
 * `bindPaneToTab`, `dropTabOnPane` and `moveTabInStrip`.
 *
 * The store spreads `createPaneActions` where these actions were, so
 * `Object.keys(useTerminalStore.getState())` keeps its order. The actions
 * are the store's, byte for byte and at the same indent: they get `set` and
 * `get` as parameters, and the store's closures they call (`spawnTab`,
 * `rememberClosed`, `killTabIfOrphaned`) from `ctx`, under the same names.
 *
 * terminalStore.js stays the facade. Every file outside src/stores/terminal*.js
 * reaches these actions through `useTerminalStore`, never through this
 * module. This module reads the layout model from terminalLayout.js and never
 * imports terminalStore.js. tests/adversarial/terminal_store_surface.test.js
 * pins the key order (TSS-02) and both import rules (TSS-03, TSS-04).
 *
 * What stays in terminalStore.js: the closures passed in `ctx`, the
 * editor-leaf actions that follow these ones (`placeEditorTab` onwards: they
 * assign the store's `editorWaitTimer`), and every other action. The layout
 * `let` these actions use, `editorBridge`, is only read here, through the
 * live binding terminalLayout.js exports; `setEditorBridge` alone assigns it.
 * `waitingEditorLeaves` is terminalLayout.js's Set, the one object the store
 * uses too: `closePane` deletes from it here, as it did in the store.
 */
import { useSettingsStore } from './settingsStore.js';
import { useSystemStore } from './systemStore.js';
import { splitStartFor } from '../lib/terminalCwd.js';
import { EDITOR_KIND, TERMINAL_KIND, leafKind } from '../components/terminal/splitLayout.js';
import {
  activePaneOf, addTabToPane, collectLeaves, editorBridge, editorFocus, editorIdsHeld, emptyPane,
  equalizedAfterSplit, groupOfTab, isEditorLeaf, kindOfTab, leafHoldingTab, makePaneId, moveToSlot,
  neighbourEditorLeaf, pruneEditorLeavesIn, removePane, removeTabFromTree, replaceNode,
  resolveGroup, sameOrder, settle, splitAt, terminalFocus, updateGroup, waitingEditorLeaves,
  withLeafKind, withoutZoom,
} from './terminalLayout.js';

export function createPaneActions(set, get, ctx) {
  const { spawnTab, rememberClosed, killTabIfOrphaned } = ctx;
  return {
    // ---- Panes ---------------------------------------------------------
    /**
     * Split a pane into two (horizontal or vertical) inside its group. The new
     * tab is spawned directly into the new pane, never into the pane being
     * split, so the same tab can never end up listed in two panes at once.
     * Returns the new pane's id (or null if the split could not be created).
     *
     * A split unzooms the group: a pane made only to be hidden at once would
     * be a terminal the user cannot see, which is why tmux unzooms too.
     */
    splitPane: async (paneId, direction = 'horizontal', groupId = null, { cwd = null, sourceTabId = null, autoTyped = false } = {}) => {
      const group = resolveGroup(get(), groupId, paneId);
      if (!group) return null;
      const targetPaneId = collectLeaves(group.tree).some((l) => l.id === paneId)
        ? paneId
        : group.activePaneId;

      // The split continues the terminal shown in the pane being split — its
      // directory and its shell — unless the Split Directory setting says to
      // start a new terminal like any other (`splitStartFor`). A directory
      // asked for (`cwd`: `nexterm-cli new-split --cwd`, checked by the
      // caller to be a local folder) wins over the inherited one; the shell
      // is still the split's. `sourceTabId` names the terminal continued
      // when it is not the one the pane shows: a program's split continues
      // the terminal the program runs in (stage 7), which may be a tab
      // behind another in its pane. `autoTyped`: the caller will type into
      // the new shell on its own (`spawnTab`).
      const sourceLeaf = collectLeaves(group.tree).find((l) => l.id === targetPaneId);
      const sourceId = sourceTabId && get().tabs.some((t) => t.id === sourceTabId) ? sourceTabId : sourceLeaf?.activeTabId;
      const source = get().tabs.find((t) => t.id === sourceId) ?? null;
      const start = splitStartFor(source, {
        mode: useSettingsStore.getState().terminalSplitCwd,
        os: useSystemStore.getState().os,
      });
      const newTab = await spawnTab(null, cwd || start.cwd, start.shell, { autoTyped });
      if (!newTab) return null;

      const newPaneId = makePaneId();
      set((state) => {
        // What was to be split can be gone by the time the shell is up: the
        // pane closed, its group with it, or — asked for while the store was
        // starting — the placeholder layout replaced by the restore. The split
        // then goes where it would with nothing asked for: beside the active
        // pane of that group, or of the group on screen once the group is
        // gone. Splitting a pane that was not there any more changed nothing
        // and left the new terminal in no pane, its shell running unseen.
        const target = state.groups.find((g) => g.id === group.id) ?? resolveGroup(state, null, null);
        if (!target) return {};
        const at = collectLeaves(target.tree).some((l) => l.id === targetPaneId)
          ? targetPaneId
          : target.activePaneId;
        const newLeaf = { type: 'leaf', id: newPaneId, tabIds: [newTab.id], activeTabId: newTab.id };
        return settle(state, {
          groups: updateGroup(state, target.id, (g) =>
            withoutZoom({
              ...g,
              tree: equalizedAfterSplit(splitAt(g.tree, at, newLeaf, direction, false), newPaneId),
            })
          ),
        });
      });
      return newPaneId;
    },

    /**
     * Split the active group's active pane and focus the newly created one —
     * by the pane alone, which names its group: a split whose group went away
     * while its shell started lands in another one (see `splitPane`).
     */
    splitActivePane: async (direction = 'horizontal') => {
      const group = get().getActiveGroup();
      if (!group) return null;
      const newPaneId = await get().splitPane(group.activePaneId, direction, group.id);
      if (newPaneId) get().setActivePane(newPaneId);
      return newPaneId;
    },

    /**
     * Close a pane inside its group. The sibling takes over the parent split.
     * Kills the pane's PTYs and drops those tabs UNLESS another pane — in ANY
     * group — still references the same tab id.
     */
    closePane: async (paneId, groupId = null) => {
      const group = resolveGroup(get(), groupId, paneId);
      if (!group) return;
      const closing = collectLeaves(group.tree).find((l) => l.id === paneId);
      if (!closing) return;
      const closingTabIds = [...closing.tabIds];
      const editorPane = isEditorLeaf(closing);
      if (editorPane) waitingEditorLeaves.delete(paneId);
      // Its terminals can be reopened (A5-4): taken before the pane goes, as
      // `killTabIfOrphaned` sees them only after.
      else rememberClosed(closingTabIds);

      set((state) => {
        const idx = state.groups.findIndex((g) => g.id === group.id);
        if (idx === -1) return {};
        const others = collectLeaves(state.groups[idx].tree).filter((l) => l.id !== paneId);
        if (!editorPane && others.some(isEditorLeaf) && !others.some((l) => !isEditorLeaf(l))) {
          // The last terminal pane of a group showing files: emptied in place,
          // the group keeps a terminal pane (FB2).
          return settle(state, {
            groups: updateGroup(state, group.id, (g) => ({
              ...g,
              tree: replaceNode(g.tree, paneId, (n) => ({ ...n, tabIds: [], activeTabId: null })),
            })),
          });
        }
        const nextEditorPane = editorPane ? neighbourEditorLeaf(state.groups[idx].tree, paneId) : null;
        const tree = removePane(state.groups[idx].tree, paneId);
        if (tree && editorPane) {
          return settle(state, {
            groups: updateGroup(state, group.id, (g) => ({
              ...g,
              tree,
              editorPaneId: g.editorPaneId === paneId ? nextEditorPane : g.editorPaneId,
            })),
          });
        }
        if (tree) {
          return settle(state, { groups: updateGroup(state, group.id, (g) => ({ ...g, tree })) });
        }
        // That was the group's last pane: the group goes with it, unless it is
        // the only group — then it is emptied instead.
        if (state.groups.length === 1) {
          return settle(state, {
            groups: updateGroup(state, group.id, (g) => ({ ...g, tree: emptyPane() })),
          });
        }
        const groups = state.groups.filter((g) => g.id !== group.id);
        const activeGroupId =
          state.activeGroupId === group.id
            ? groups[Math.min(idx, groups.length - 1)].id
            : state.activeGroupId;
        return settle(state, { groups, activeGroupId });
      });

      if (editorPane) {
        // Files are closed through editorStore (its models are disposed
        // there), and only those no other leaf still shows.
        const held = editorIdsHeld(get().groups);
        const orphans = closingTabIds.filter((id) => !held.has(id));
        if (orphans.length > 0) editorBridge.closeTabs(orphans);
        return;
      }
      for (const tabId of closingTabIds) await killTabIfOrphaned(tabId);
    },

    /**
     * Close whichever pane is active in the active group.
     */
    closeActivePane: () => {
      const group = get().getActiveGroup();
      if (!group) return Promise.resolve();
      return get().closePane(group.activePaneId, group.id);
    },

    /**
     * Make `tabId` the visible tab of `paneId`. If the tab lives in another
     * pane — or another group — move it here first (clicking a tab chip never
     * splits).
     */
    bindPaneToTab: (paneId, tabId, groupId = null) =>
      set((state) => {
        const group = resolveGroup(state, groupId, paneId);
        const target = group && collectLeaves(group.tree).find((l) => l.id === paneId);
        if (!target) return {};
        // One kind per pane (sibling B): a tab is never bound into a pane of the other kind.
        const kind = kindOfTab(state, tabId) ?? TERMINAL_KIND;
        if (kind !== leafKind(target)) return {};
        const focus = kind === EDITOR_KIND ? editorFocus(paneId) : terminalFocus(paneId);
        const source = groupOfTab(state, tabId);
        const holder = source ? leafHoldingTab(source.tree, tabId) : null;

        let groups = state.groups;
        if (!holder || holder.id !== paneId) {
          if (source) {
            groups = updateGroup(groups, source.id, (g) => ({
              ...g,
              tree: removeTabFromTree(g.tree, tabId),
            }));
          }
          groups = updateGroup(groups, group.id, (g) => ({
            ...g,
            tree: addTabToPane(g.tree, paneId, tabId, kind),
            ...focus,
          }));
          // As a file chip's click always did: the editor leaves it empties go.
          if (kind === EDITOR_KIND) groups = pruneEditorLeavesIn(groups, [source?.id, group.id], [paneId]);
        } else {
          groups = updateGroup(groups, group.id, (g) => ({
            ...g,
            tree: replaceNode(g.tree, paneId, (n) => ({ ...n, activeTabId: tabId })),
            ...focus,
          }));
        }

        return settle(state, { groups, activeGroupId: group.id, activeTabId: kind === EDITOR_KIND ? state.activeTabId : tabId });
      }),

    /**
     * Drag & drop a terminal tab onto a pane — possibly one in another group.
     *
     * `zone` is where inside the target pane it was dropped:
     *   'center'                  → move the tab into that pane
     *   'left' | 'right'          → split the pane horizontally, tab on that side
     *   'top'  | 'bottom'         → split the pane vertically, tab on that side
     *
     * In a zoomed group only the zoomed pane can be dropped on from the screen.
     * Into it, the zoom stays: the tab lands where the user is looking. An
     * edge splits, which unzooms (see `splitPane`); and a tab moved into a
     * hidden pane by any other route makes that pane the active one, which
     * unzooms through `settle`.
     */
    dropTabOnPane: (tabId, targetPaneId, zone = 'center', targetGroupId = null) => {
      const state0 = get();
      const kind = kindOfTab(state0, tabId);
      if (!kind) return;
      const targetGroup = resolveGroup(state0, targetGroupId, targetPaneId);
      if (!targetGroup) return;
      const targetLeaf = collectLeaves(targetGroup.tree).find((l) => l.id === targetPaneId);
      if (!targetLeaf) return;
      // One kind per pane (sibling B, FB3): across kinds only an edge does
      // anything — it splits the pane with a new leaf of the dragged kind. The
      // centre would mix kinds in one pane, so it changes nothing.
      if (leafKind(targetLeaf) !== kind && zone === 'center') return;
      const focusOn = (paneId) => (kind === EDITOR_KIND ? editorFocus(paneId) : terminalFocus(paneId));
      const activeTabId = (state) => (kind === EDITOR_KIND ? state.activeTabId : tabId);

      const sourceGroup = groupOfTab(state0, tabId);
      const sourcePane = sourceGroup ? leafHoldingTab(sourceGroup.tree, tabId) : null;

      // Dropping a tab back on its own pane: just focus it. Splitting a pane
      // off its only tab would leave the source empty and is a no-op too.
      if (sourcePane && sourcePane.id === targetPaneId) {
        if (zone === 'center' || sourcePane.tabIds.length === 1) {
          get().bindPaneToTab(targetPaneId, tabId, targetGroup.id);
          return;
        }
      }

      set((state) => {
        let groups = state.groups;
        if (sourceGroup) {
          groups = updateGroup(groups, sourceGroup.id, (g) => ({
            ...g,
            tree: removeTabFromTree(g.tree, tabId),
          }));
        }

        // A file's move prunes the editor leaves it empties, as the editor
        // area's drop always did; `settle` does the same for terminal panes.
        const pruned = (list, keep) =>
          kind === EDITOR_KIND ? pruneEditorLeavesIn(list, [sourceGroup?.id, targetGroup.id], [keep]) : list;

        if (zone === 'center') {
          groups = updateGroup(groups, targetGroup.id, (g) => ({
            ...g,
            tree: addTabToPane(g.tree, targetPaneId, tabId, kind),
            ...focusOn(targetPaneId),
          }));
          return settle(state, { groups: pruned(groups, targetPaneId), activeGroupId: targetGroup.id, activeTabId: activeTabId(state) });
        }

        const newPaneId = makePaneId();
        const newLeaf = withLeafKind({ type: 'leaf', id: newPaneId, tabIds: [tabId], activeTabId: tabId }, kind);
        const direction = zone === 'left' || zone === 'right' ? 'horizontal' : 'vertical';
        const insertFirst = zone === 'left' || zone === 'top';

        groups = updateGroup(groups, targetGroup.id, (g) =>
          withoutZoom({
            ...g,
            tree: equalizedAfterSplit(splitAt(g.tree, targetPaneId, newLeaf, direction, insertFirst), newPaneId),
            ...focusOn(newPaneId),
          })
        );
        return settle(state, { groups: pruned(groups, newPaneId), activeGroupId: targetGroup.id, activeTabId: activeTabId(state) });
      });
    },

    /**
     * Drop a terminal tab on a TAB STRIP: put it at slot `index` of pane
     * `targetPaneId` — its own strip (a reorder) or another pane's, in this
     * group or another one (a move that lands where it was let go).
     *
     * `index` is a slot among the target strip's tabs AS THEY ARE BEFORE THE
     * MOVE, the dragged tab included when it is already there: slot i is "just
     * before the tab now at position i", slot `tabIds.length` is "after the
     * last". In a strip [a, b, c], `a` dropped at slot 2 gives [b, a, c], and
     * slots 0 and 1 both leave it where it is. Across panes the dragged tab is
     * not in the target strip, so the slot is simply where it goes. A slot
     * outside the strip is clamped into it (see `moveToSlot`).
     *
     * The tab then shows in that pane, the pane takes focus and its group comes
     * on screen — what a click on the chip does. A drop that would leave all of
     * that as it already is changes no state at all: no new `groups` array, so
     * nothing re-renders and nothing is saved.
     *
     * A drop on the strip used to be `dropTabOnPane(…, 'center')`, which always
     * appends: along its own strip a tab could not move at all, and onto
     * another one it went to the end wherever it was let go.
     *
     * An unknown tab or pane, a pane outside `targetGroupId`, or an index that
     * is not a number: ignored.
     */
    moveTabInStrip: (tabId, targetPaneId, index, targetGroupId = null) =>
      set((state) => {
        const kind = kindOfTab(state, tabId);
        if (!kind) return state;
        const targetGroup = resolveGroup(state, targetGroupId, targetPaneId);
        const targetPane = targetGroup && collectLeaves(targetGroup.tree).find((l) => l.id === targetPaneId);
        if (!targetPane) return state;
        // A strip holds one kind (sibling B): the other kind's tab changes nothing.
        if (leafKind(targetPane) !== kind) return state;
        const editor = kind === EDITOR_KIND;
        const tabIds = moveToSlot(targetPane.tabIds, tabId, index);
        if (!tabIds) return state;

        const fromThisStrip = targetPane.tabIds.includes(tabId);
        if (
          fromThisStrip &&
          sameOrder(tabIds, targetPane.tabIds) &&
          targetPane.activeTabId === tabId &&
          activePaneOf(targetGroup) === targetPaneId &&
          state.activeGroupId === targetGroup.id &&
          (editor || state.activeTabId === tabId)
        ) {
          return state;
        }

        let groups = state.groups;
        const sourceGroup = fromThisStrip ? null : groupOfTab(state, tabId);
        if (sourceGroup) {
          groups = updateGroup(groups, sourceGroup.id, (g) => ({
            ...g,
            tree: removeTabFromTree(g.tree, tabId),
          }));
        }
        groups = updateGroup(groups, targetGroup.id, (g) => ({
          ...g,
          tree: replaceNode(g.tree, targetPaneId, (n) => ({ ...n, tabIds, activeTabId: tabId })),
          ...(editor ? editorFocus(targetPaneId) : terminalFocus(targetPaneId)),
        }));
        if (editor && sourceGroup) {
          // A file's strip move prunes only the leaf it left, if that emptied
          // it — as the editor area's strip always did.
          const vacated = leafHoldingTab(sourceGroup.tree, tabId)?.id;
          groups = groups.map((g) => {
            if (g.id !== sourceGroup.id) return g;
            const left = collectLeaves(g.tree).find((l) => l.id === vacated);
            if (!left || left.tabIds.length > 0 || waitingEditorLeaves.has(left.id)) return g;
            return { ...g, tree: removePane(g.tree, vacated) };
          });
        }
        // `settle` prunes the pane the tab left if that emptied it, exactly as
        // a drop on a pane's body does.
        return settle(state, { groups, activeGroupId: targetGroup.id, activeTabId: editor ? state.activeTabId : tabId });
      }),
  };
}
