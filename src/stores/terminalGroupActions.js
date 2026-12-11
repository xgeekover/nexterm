/**
 * The terminal store's group, navigation and saved group/workspace actions,
 * moved out of terminalStore.js unchanged (T-20261211-174713-c8f9, plan task
 * P4). They come as two factories because the store's state keys keep their
 * order, and `renameRequest`..`takeRenameRequest` sit between the two runs
 * of actions:
 *
 *   - `createGroupActions`: reading the layout, focus, and the groups
 *     themselves (`getActiveGroup`..`swapActivePane`);
 *   - `createSavedGroupActions`: the tab moves of the Terminals panel's
 *     context menus, then the saved groups and workspaces
 *     (`closeOthersInGroup`..`loadSavedGroup`).
 *
 * The store spreads each one where its actions were, so
 * `Object.keys(useTerminalStore.getState())` keeps its order. The actions
 * are the store's, byte for byte and at the same indent: they get `set` and
 * `get` as parameters, and the store's closures they call (`spawnTab`,
 * `snapshotGroup`, `materializeGroup`, `runStartupCommands`,
 * `rememberClosed`, `killTabIfOrphaned`) from `ctx`, under the same names.
 * `nextDefaultGroupName` moved here with them: nothing else calls it.
 *
 * terminalStore.js stays the facade. Every file outside src/stores/terminal*.js
 * reaches these actions through `useTerminalStore`, never through this
 * module. This module reads the layout model from terminalLayout.js and the
 * saved-entry keys from terminalPersistence.js, and never imports
 * terminalStore.js. tests/adversarial/terminal_store_surface.test.js pins
 * the key order (TSS-02) and both import rules (TSS-03, TSS-04).
 *
 * What stays in terminalStore.js: `renameRequest`..`takeRenameRequest`
 * (`requestTabRename` assigns the store's `renameRequests` counter), the
 * closures passed in `ctx`, and every other action. The one layout `let`
 * these actions use, `editorBridge`, is only read here, through the live
 * binding terminalLayout.js exports; `setEditorBridge` alone assigns it.
 *
 * "This file" in the comments moved here (the persist subscription "at the
 * bottom of this file") still means terminalStore.js, where they were written.
 */
import { saveState } from '../lib/persistence.js';
import { startupCommandOf, withStartupCommands } from '../lib/startupCommands.js';
import { EDITOR_KIND, equalizeAll, leafKind, swapChoices } from '../components/terminal/splitLayout.js';
import {
  activePaneOf, addTabToPane, collectLeaves, collectSplits, editorBridge, editorFocus,
  editorIdsHeld, editorsMovedInto, emptyPane, groupOfTab, isEditorLeaf, kindOfTab, leafHoldingTab,
  makeGroup, moveToSlot, normalizeSizes, removeTabFromTree, replaceNode, resolveGroup, sameOrder,
  settle, swapBlockedReason, terminalFocus, updateGroup, waitingEditorLeaves, withLeafKind,
  withoutZoom, zoomedPaneOf,
} from './terminalLayout.js';
import { SAVED_GROUPS_KEY, SAVED_WORKSPACES_KEY } from './terminalPersistence.js';

/**
 * The default name for group `groupId` when its name is cleared: a "Group N"
 * no OTHER group is called, the way `nextDefaultTitle` numbers terminals.
 *
 * It used to be `Group ${position + 1}`, which reads its number off where the
 * group sits now — and groups move. Drag "Group 3" to the front, clear the
 * name of the group now second, and there were two "Group 2"s.
 *
 * A group already called "Group N" keeps N when nothing else uses it, so
 * clearing a default name leaves it as it was; otherwise it gets the lowest
 * number nobody uses.
 *
 * A group being made has no id yet (`null`), so every group there is counts
 * and it gets the lowest free number. New groups were numbered by how many
 * groups there were, which reused a number the moment one in the middle
 * closed: with Group 1, 2 and 3, close Group 2, make a new one, and there
 * were two "Group 3"s.
 */
function nextDefaultGroupName(groups, groupId) {
  const numberIn = (name) => {
    const match = /^Group (\d+)$/.exec(name || '');
    return match ? Number(match[1]) : null;
  };

  const taken = new Set();
  let own = null;
  for (const group of groups || []) {
    const n = numberIn(group?.name);
    if (group?.id === groupId) own = n;
    else if (n !== null) taken.add(n);
  }

  if (own !== null && !taken.has(own)) return `Group ${own}`;
  let n = 1;
  while (taken.has(n)) n += 1;
  return `Group ${n}`;
}

export function createGroupActions(set, get, ctx) {
  const { spawnTab, rememberClosed, killTabIfOrphaned } = ctx;
  return {
    // ---- Reading the layout -------------------------------------------
    getActiveGroup: () => {
      const { groups, activeGroupId } = get();
      return groups.find((g) => g.id === activeGroupId) || groups[0] || null;
    },

    /** The active pane of the active group — what keyboard shortcuts act on. */
    getActivePaneId: () => get().getActiveGroup()?.activePaneId ?? null,

    // ---- Focus ---------------------------------------------------------
    /**
     * Mark a pane as the active one (called on click/focus of a pane). The
     * pane's own visible tab becomes the active tab, and if the pane belongs
     * to another group that group is brought on screen. A pane hidden by a
     * zoom can only be reached from outside the terminal area (the TERMINALS
     * panel); going to it unzooms its group, as selecting a pane does in tmux
     * — see `settle`.
     */
    setActivePane: (paneId, groupId = null) =>
      set((state) => {
        const group = resolveGroup(state, groupId, paneId);
        if (!group) return {};
        const pane = collectLeaves(group.tree).find((l) => l.id === paneId);
        if (!pane) return {};
        // An editor leaf is the group's editor pane, never its terminal one
        // (FB2), and becomes THE active pane (FC1).
        if (isEditorLeaf(pane)) {
          if (activePaneOf(group) === paneId && state.activeGroupId === group.id) return state;
          return settle(state, {
            groups: updateGroup(state, group.id, (g) => ({ ...g, ...editorFocus(paneId) })),
            activeGroupId: group.id,
          });
        }
        return settle(state, {
          groups: updateGroup(state, group.id, (g) => ({ ...g, ...terminalFocus(paneId) })),
          activeGroupId: group.id,
          activeTabId: pane.activeTabId ?? state.activeTabId,
        });
      }),

    /** Rename the session you are working in. */
    renameWorkspace: (name) => {
      const trimmed = (name || '').trim();
      if (trimmed) set({ workspaceName: trimmed });
    },

    /**
     * Bring a group on screen. Its arrangement is exactly as it was last left;
     * the active tab moves with it (an inactive group's terminals keep
     * running, so this is purely a view/focus change).
     */
    setActiveGroup: (groupId) =>
      set((state) => {
        const group = state.groups.find((g) => g.id === groupId);
        if (!group) return {};
        const leaves = collectLeaves(group.tree).filter((l) => !isEditorLeaf(l));
        const pane = leaves.find((l) => l.id === group.activePaneId) || leaves[0];
        const nextTabId = pane?.activeTabId ?? pane?.tabIds?.[0] ?? null;
        const tab = state.tabs.find((t) => t.id === nextTabId);
        return settle(state, {
          activeGroupId: groupId,
          activeTabId: nextTabId,
          cwd: tab?.cwd ?? state.cwd,
        });
      }),

    /**
     * Move pane focus by `delta` (±1) through the ACTIVE group's panes in DOM
     * order, wrapping around at the ends. Other groups are off screen, so they
     * are never part of the cycle.
     *
     * In a zoomed group the cycle still runs over every pane, hidden ones
     * included, and landing on another pane unzooms the group (`settle`):
     * tmux's next-pane does the same, and it is the only way the keyboard
     * could ever reach a hidden pane.
     */
    focusNextPane: (delta = 1) =>
      set((state) => {
        const group = state.groups.find((g) => g.id === state.activeGroupId);
        if (!group) return {};
        // Panes of both kinds, as one tree draws them (FC1), from the one
        // active pane; landing on an editor leaf makes it THE active pane.
        const leaves = collectLeaves(group.tree);
        if (leaves.length === 0) return {};
        const currentIdx = leaves.findIndex((l) => l.id === activePaneOf(group));
        const fromIdx = currentIdx === -1 ? 0 : currentIdx;
        const next = leaves[(fromIdx + delta + leaves.length) % leaves.length];
        if (isEditorLeaf(next)) {
          return settle(state, { groups: updateGroup(state, group.id, (g) => ({ ...g, ...editorFocus(next.id) })) });
        }
        return settle(state, {
          groups: updateGroup(state, group.id, (g) => ({ ...g, ...terminalFocus(next.id) })),
          activeTabId: next.activeTabId ?? state.activeTabId,
        });
      }),

    /**
     * Zoom a pane — make it fill its group's whole area, hiding the others —
     * or, when the group is already zoomed, unzoom it. tmux's `Prefix z`,
     * iTerm2's "Maximize Active Pane".
     *
     * `paneId` defaults to THE active pane of the active group (`activePaneOf`), which is what
     * the keyboard, the menu and the palette act on; a pane's own button
     * passes its id. Zooming makes that pane the active one, of whichever
     * kind (FC1), and brings its group on screen. A group of one pane has
     * nothing to hide, and is left as it is.
     *
     * The hidden panes are not closed or moved: the tree does not change at
     * all, so unzooming gives back the very layout that was zoomed, sizes
     * included. Their terminals stay alive in the registry — TerminalSplit-
     * Container simply does not mount them (see `treeOnScreen`) — and every
     * group keeps its own zoom across group switches. What ends a zoom besides
     * this toggle is listed at `settle`.
     *
     * Returns whether the group is zoomed afterwards.
     */
    togglePaneZoom: (paneId = null, groupId = null) => {
      const target = resolveGroup(get(), groupId, paneId);
      if (!target) return false;
      set((state) => {
        const group = state.groups.find((g) => g.id === target.id);
        if (!group) return {};
        if (zoomedPaneOf(group)) {
          // Nothing structural changes, so there is nothing for `settle` to
          // repair: the same tree, shown whole again.
          return { groups: updateGroup(state, group.id, withoutZoom) };
        }
        const leaves = collectLeaves(group.tree);
        const pane = leaves.find((l) => l.id === (paneId ?? activePaneOf(group)));
        if (!pane) return {};
        // Every pane counts, of either kind, as `settle` counts them (FC8):
        // one tree draws both, so zooming one hides all the others. B
        // counted the pane's own kind only (review K-04), when each kind had
        // a view of its own.
        if (leaves.length < 2) return {};
        // The zoomed pane is THE active pane, of whichever kind it is.
        const focus = isEditorLeaf(pane) ? editorFocus(pane.id) : terminalFocus(pane.id);
        return settle(state, {
          groups: updateGroup(state, group.id, (g) => ({ ...g, ...focus, zoomedPaneId: pane.id })),
          activeGroupId: group.id,
          activeTabId: isEditorLeaf(pane) ? state.activeTabId : pane.activeTabId ?? state.activeTabId,
        });
      });
      return Boolean(zoomedPaneOf(get().groups.find((g) => g.id === target.id)));
    },

    // ---- Groups --------------------------------------------------------
    /**
     * Create a new group with one terminal in it and switch to it.
     * Returns the new group (or null if the PTY could not be spawned).
     *
     * Without a `cwd` the terminal starts where the setting says, as New
     * Terminal and Split do. It used to be handed the store's `cwd` — the
     * active terminal's directory — as though that had been asked for, and an
     * asked-for directory beats the setting, so New Group never saw it.
     * Starting beside the active terminal is what the `active` setting is for.
     */
    createGroup: async ({ name = null, cwd = null } = {}) => {
      const tab = await spawnTab(null, cwd);
      if (!tab) return null;
      const group = makeGroup({
        name: (typeof name === 'string' && name.trim()) || nextDefaultGroupName(get().groups, null),
        tabIds: [tab.id],
      });
      set((state) =>
        settle(state, {
          groups: [...state.groups, group],
          activeGroupId: group.id,
          activeTabId: tab.id,
        })
      );
      return group;
    },

    /**
     * Close a whole group: every terminal it owns (and no other group shows)
     * is killed. The last group is emptied rather than removed.
     */
    closeGroup: async (groupId) => {
      const asked = get().groups.find((g) => g.id === groupId);
      if (!asked) return false;
      // Files shown in the group are closed with it — through editorStore, so
      // its unsaved prompt (kind 'group', every dirty file of the group) can
      // stop the whole close: Cancel changes nothing, no PTY is killed (FB7).
      const filesAsked = collectLeaves(asked.tree).filter(isEditorLeaf).flatMap((l) => l.tabIds);
      if (filesAsked.length > 0 && typeof editorBridge.confirmClose === 'function') {
        const go = await editorBridge.confirmClose('group', filesAsked, { groupId, name: asked.name });
        if (!go) return false;
      }
      const group = get().groups.find((g) => g.id === groupId);
      if (!group) return false;
      const leaves = collectLeaves(group.tree);
      const owned = leaves.filter((l) => !isEditorLeaf(l)).flatMap((l) => l.tabIds);
      const files = leaves.filter(isEditorLeaf).flatMap((l) => l.tabIds);
      for (const leaf of leaves) waitingEditorLeaves.delete(leaf.id);
      // Its terminals can be reopened (A5-4): taken now, while they still
      // stand in the group; their shells die below, once they have left it.
      rememberClosed(owned);

      set((state) => {
        const idx = state.groups.findIndex((g) => g.id === groupId);
        if (idx === -1) return {};
        if (state.groups.length === 1) {
          return settle(state, {
            groups: updateGroup(state, groupId, (g) => ({ ...g, tree: emptyPane() })),
          });
        }
        const groups = state.groups.filter((g) => g.id !== groupId);
        const activeGroupId =
          state.activeGroupId === groupId
            ? groups[Math.min(idx, groups.length - 1)].id
            : state.activeGroupId;
        return settle(state, { groups, activeGroupId });
      });

      const held = editorIdsHeld(get().groups);
      const closedFiles = files.filter((id) => !held.has(id));
      if (closedFiles.length > 0) editorBridge.closeTabs(closedFiles);
      for (const tabId of owned) await killTabIfOrphaned(tabId);
      return true;
    },

    /**
     * Name (or rename) a group — reachable from a right-click on the group
     * switcher. A blank name resets it to a default "Group N" that no other
     * group is called (see `nextDefaultGroupName`).
     */
    renameGroup: (groupId, name) =>
      set((state) => {
        const idx = state.groups.findIndex((g) => g.id === groupId);
        if (idx === -1) return {};
        const trimmed = typeof name === 'string' ? name.trim() : '';
        return {
          groups: updateGroup(state, groupId, (g) => ({
            ...g,
            name: trimmed || nextDefaultGroupName(state.groups, groupId),
          })),
        };
      }),

    /**
     * Drop a group's chip along the switcher: put group `groupId` at slot
     * `index` of `groups` — the order the switcher shows, and the order that
     * is saved and comes back on relaunch.
     *
     * `index` is a slot counted the way `moveTabInStrip` counts one: among the
     * groups AS THEY ARE BEFORE THE MOVE, the dragged one included, so slot i
     * is "just before the group now at position i" and slot `groups.length`
     * is "after the last" (see `moveToSlot`).
     *
     * Only the order changes. Reordering is not switching: the group on
     * screen stays on screen wherever it now sits, so tidying the row never
     * swaps the whole terminal area out from under the user, and every group
     * keeps its panes, its focus and its name. A drop that leaves the order as
     * it is changes no state at all. An unknown group, or an index that is not
     * a number, is ignored.
     */
    reorderGroup: (groupId, index) =>
      set((state) => {
        const ids = state.groups.map((g) => g.id);
        if (!ids.includes(groupId)) return state;
        const order = moveToSlot(ids, groupId, index);
        if (!order || sameOrder(order, ids)) return state;
        // Not through `settle`: a new order cannot break anything it repairs —
        // no tree, pane or focus changes — so the very same group objects are
        // handed back, resequenced. The array is new, which is what schedules
        // the save (see the persist subscription at the bottom of this file).
        const byId = new Map(state.groups.map((g) => [g.id, g]));
        return { groups: order.map((id) => byId.get(id)) };
      }),

    /**
     * Persist the pane sizes of one split (percentages, one per child) so a
     * group's proportions survive being switched away from and relaunched.
     *
     * NOTE for the renderer: this is only the store half. `react-resizable-
     * panels` keeps layout in component state, and under the two-level model
     * EVERY group switch unmounts a tree, so the panel group must read these
     * back on mount (an `id` per Panel plus `defaultSize` from `sizes`, or an
     * `autoSaveId`) and call `setPaneSizes` on layout change. Without that
     * half, sizes are stored faithfully and still reset on screen.
     */
    setPaneSizes: (groupId, splitId, sizes) => {
      if (!Array.isArray(sizes) || sizes.length < 2) return;
      set((state) => {
        const group = resolveGroup(state, groupId, null);
        if (!group) return {};
        const target = collectSplits(group.tree).find((s) => s.id === splitId);
        if (!target || target.children.length !== sizes.length) return {};
        const next = normalizeSizes(sizes, sizes.length);
        if (
          Array.isArray(target.sizes) &&
          target.sizes.length === next.length &&
          target.sizes.every((v, i) => v === next[i])
        ) {
          return {};
        }
        return {
          groups: updateGroup(state, group.id, (g) => ({
            ...g,
            tree: replaceNode(g.tree, splitId, (n) => ({ ...n, sizes: next })),
          })),
        };
      });
    },

    /**
     * Equalize Splits (spec P2): every split of a group — the one on screen
     * unless `groupId` says otherwise — at equal shares, nested splits
     * included, counted in panes so that three panes side by side come out
     * a third each however the splits nest (see `equalizeAll` in
     * splitLayout.js). The same sizes a drag would leave, so they are saved
     * and restored like any other; `ResizableSplit` puts the live panels to
     * them. A zoomed group is equalized too — out of sight, ready for when
     * the zoom ends. Returns whether anything changed; when nothing did,
     * nothing is written.
     */
    equalizeSplits: (groupId = null) => {
      let changed = false;
      set((state) => {
        const group = resolveGroup(state, groupId, null);
        if (!group) return {};
        const tree = equalizeAll(group.tree);
        if (tree === group.tree) return {};
        changed = true;
        return { groups: updateGroup(state, group.id, (g) => ({ ...g, tree })) };
      });
      return changed;
    },

    /**
     * Swap Pane With… (spec P3): pane `paneId` and pane `otherPaneId` of one
     * group trade contents — every terminal each holds, and which one each
     * shows. The panes themselves stay where they are, with their ids and
     * their sizes, so the layout keeps its shape; only the terminals move,
     * and the terminal being typed into keeps the keyboard: the active pane
     * follows it to its new place.
     *
     * Nothing is remounted for it: a terminal's xterm lives in the registry,
     * and a pane showing another terminal just attaches that one's element
     * (TerminalView), so the programs, their scrollback and their screens are
     * the same objects after the swap. Each is refitted to its new pane's
     * size, as after any move.
     *
     * Refused — returning false, writing nothing — for the same pane twice, a
     * pane that is not in the group, and a zoomed group (`swapBlockedReason`).
     */
    swapPanes: (paneId, otherPaneId, groupId = null) => {
      let swapped = false;
      set((state) => {
        if (!paneId || !otherPaneId || paneId === otherPaneId) return {};
        const group = resolveGroup(state, groupId, paneId);
        if (!group || swapBlockedReason(group)) return {};
        const leaves = collectLeaves(group.tree);
        const a = leaves.find((l) => l.id === paneId);
        const b = leaves.find((l) => l.id === otherPaneId);
        if (!a || !b) return {};
        // The contents carry their kind (sibling B): a pane that takes a file
        // becomes an editor leaf, one that takes terminals a terminal leaf.
        const contentsOf = (leaf) => ({ tabIds: [...leaf.tabIds], activeTabId: leaf.activeTabId, kind: leafKind(leaf) });
        const filled = (n, { kind, ...contents }) => withLeafKind({ ...n, ...contents }, kind);
        let tree = replaceNode(group.tree, a.id, (n) => filled(n, contentsOf(b)));
        tree = replaceNode(tree, b.id, (n) => filled(n, contentsOf(a)));
        const followed = { [a.id]: b.id, [b.id]: a.id };
        const activePaneId = followed[group.activePaneId] ?? group.activePaneId;
        const editorPaneId = followed[group.editorPaneId] ?? group.editorPaneId;
        swapped = true;
        return settle(state, {
          groups: updateGroup(state, group.id, (g) => ({ ...g, tree, activePaneId, ...(editorPaneId ? { editorPaneId } : {}) })),
        });
      });
      return swapped;
    },

    /**
     * What "Swap Pane With…" offers from the active pane of a group (the one
     * on screen by default): `panes`, the other panes by the terminal each
     * shows and where it is (`swapChoices`), and `note`, why there are none
     * to offer (`swapBlockedReason`) — a zoomed group offers none. `files`:
     * the editor's tabs, which name the editor panes (this store does not
     * hold them).
     */
    swapTargets: (groupId = null, files = []) => {
      const state = get();
      const group = resolveGroup(state, groupId, null);
      // From THE active pane, of either kind, to every other pane of the
      // group, placed and counted as the one tree draws them (FC11). An
      // editor pane is named by the file it shows, so the files are looked
      // up beside the terminals.
      const from = activePaneOf(group);
      const note = swapBlockedReason(group);
      if (note) return { panes: [], note, fromPaneId: from };
      return {
        // A file tab is named by its file name, as its chip is.
        panes: swapChoices(
          group.tree,
          [...state.tabs, ...(Array.isArray(files) ? files : []).map((f) => ({ id: f.id, title: f.fileName ?? f.title }))],
          from
        ),
        note: null,
        fromPaneId: from,
      };
    },

    /** `swapPanes` from the active pane of the group on screen — what the palette's pick does. */
    swapActivePane: (otherPaneId) => {
      const group = get().getActiveGroup();
      if (!group) return false;
      // From THE active pane, of either kind (FC11): its contents keep the
      // keyboard's place, as `swapPanes` has the active pane follow them.
      return get().swapPanes(activePaneOf(group), otherPaneId, group.id);
    },
  };
}

export function createSavedGroupActions(set, get, ctx) {
  const { spawnTab, snapshotGroup, materializeGroup, runStartupCommands, killTabIfOrphaned } = ctx;
  return {
    // ---- Tab management used by the Terminals panel's context menus ----
    /** Close every other terminal in the pane that holds `tabId`. */
    closeOthersInGroup: async (tabId) => {
      const group = groupOfTab(get(), tabId);
      const pane = group && leafHoldingTab(group.tree, tabId);
      if (!pane) return;
      for (const id of pane.tabIds.filter((x) => x !== tabId)) {
        await get().closeTab(id);
      }
    },

    /** Close the terminals that sit after `tabId` in its pane. */
    closeTabsToTheRight: async (tabId) => {
      const group = groupOfTab(get(), tabId);
      const pane = group && leafHoldingTab(group.tree, tabId);
      if (!pane) return;
      const idx = pane.tabIds.indexOf(tabId);
      if (idx === -1) return;
      for (const id of pane.tabIds.slice(idx + 1)) {
        await get().closeTab(id);
      }
    },

    /**
     * Split a terminal out of its pane into a new pane beside it, inside the
     * same group. (This is what `moveTabToNewGroup` used to do, despite its
     * name.) Returns the new pane's id, or null when the tab is already alone.
     */
    moveTabToNewPane: (tabId, direction = 'horizontal') => {
      const state = get();
      const group = groupOfTab(state, tabId);
      const source = group && leafHoldingTab(group.tree, tabId);
      // A pane's only tab already "is" its own pane.
      if (!source || source.tabIds.length <= 1) return null;
      get().dropTabOnPane(tabId, source.id, direction === 'vertical' ? 'bottom' : 'right', group.id);
      // The pane the tab is in now, of whichever kind (FC11): reading
      // `activePaneId` gave the terminal pane for a file moved out of its
      // editor pane.
      const after = get().groups.find((g) => g.id === group.id);
      const moved = after ? leafHoldingTab(after.tree, tabId) : null;
      return moved && moved.id !== source.id ? moved.id : null;
    },

    /**
     * Move a terminal into a brand-new group of its own and switch to it.
     * Returns the new group's id, or null when the tab already is a group's
     * only terminal (moving it would just rename that group).
     */
    moveTabToNewGroup: (tabId, { name = null } = {}) => {
      const state = get();
      if (!state.tabs.some((t) => t.id === tabId)) return null;
      const source = groupOfTab(state, tabId);
      if (source) {
        const leaves = collectLeaves(source.tree);
        if (leaves.length === 1 && leaves[0].tabIds.length === 1) return null;
      }
      const group = makeGroup({
        name: (typeof name === 'string' && name.trim()) || nextDefaultGroupName(state.groups, null),
        tabIds: [tabId],
      });
      set((s) => {
        const groups = source
          ? [...updateGroup(s, source.id, (g) => ({ ...g, tree: removeTabFromTree(g.tree, tabId) })), group]
          : [...s.groups, group];
        return settle(s, { groups, activeGroupId: group.id, activeTabId: tabId });
      });
      return group.id;
    },

    /**
     * Move a terminal into another group — onto `targetPaneId` when given,
     * otherwise that group's active pane — and switch to it. The tab is
     * removed from its old group in the same update, so it is never listed in
     * two panes at once.
     */
    moveTabToGroup: (tabId, targetGroupId, targetPaneId = null) => {
      // A file goes to the group's editor leaf `targetPaneId`, else its
      // editor pane, else a new editor leaf above its terminals (FB6).
      if (kindOfTab(get(), tabId) === EDITOR_KIND) {
        if (get().groups.some((g) => g.id === targetGroupId)) {
          get().placeEditorTab(tabId, { groupId: targetGroupId, paneId: targetPaneId });
        }
        return;
      }
      get().moveTerminalToGroup(tabId, targetGroupId, targetPaneId);
    },

    /** `moveTabToGroup` for a terminal. */
    moveTerminalToGroup: (tabId, targetGroupId, targetPaneId = null) =>
      set((state) => {
        if (!state.tabs.some((t) => t.id === tabId)) return {};
        const target = state.groups.find((g) => g.id === targetGroupId);
        if (!target) return {};
        const source = groupOfTab(state, tabId);

        const paneId =
          targetPaneId && collectLeaves(target.tree).some((l) => l.id === targetPaneId && !isEditorLeaf(l))
            ? targetPaneId
            : target.activePaneId;

        let groups = state.groups;
        if (source) {
          groups = updateGroup(groups, source.id, (g) => ({
            ...g,
            tree: removeTabFromTree(g.tree, tabId),
          }));
        }
        groups = updateGroup(groups, target.id, (g) => ({
          ...g,
          tree: addTabToPane(g.tree, paneId, tabId),
          ...terminalFocus(paneId),
        }));

        return settle(state, { groups, activeGroupId: target.id, activeTabId: tabId });
      }),

    // ---- Saved groups -------------------------------------------------
    /**
     * Snapshot a whole group — its terminals (titles + their live cwd) AND its
     * pane layout — under a name. A snapshot cannot hold live tab ids, so each
     * terminal gets a stable slot id and the saved tree references those.
     */
    saveGroup: (groupId, name) => {
      const state = get();
      const group = state.groups.find((g) => g.id === groupId) || state.getActiveGroup();
      if (!group) return null;

      const snapshot = snapshotGroup(state, group);
      if (!snapshot) return null;

      const entry = {
        ...snapshot,
        id: `saved-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        // The caller's name wins over the group's own — snapshotGroup carries
        // `name` too, so the spread has to come first.
        name: (name || '').trim() || group.name || 'Saved group',
        savedAt: Date.now(),
      };

      const savedGroups = [...state.savedGroups, entry];
      set({ savedGroups });
      saveState(SAVED_GROUPS_KEY, savedGroups);
      return entry;
    },

    renameSavedGroup: (savedId, name) => {
      const next = get().savedGroups.map((g) =>
        g.id === savedId ? { ...g, name: (name || '').trim() || g.name } : g
      );
      set({ savedGroups: next });
      saveState(SAVED_GROUPS_KEY, next);
    },

    deleteSavedGroup: (savedId) => {
      const next = get().savedGroups.filter((g) => g.id !== savedId);
      set({ savedGroups: next });
      saveState(SAVED_GROUPS_KEY, next);
    },

    /**
     * Set the startup commands of a saved group's terminals — "Edit Startup
     * Commands…". `commands` maps a slot id to its command; a slot it leaves
     * out keeps what it had, and '' makes it just a shell again.
     *
     * All or nothing, and written through like a rename: if any command is
     * more than one line, nothing changes and `{ ok: false, errors }` says
     * which, by slot id, for the dialog to show beside each field. Otherwise
     * `{ ok: true, entry }`. See src/lib/startupCommands.js for what a command
     * may be.
     */
    setStartupCommands: (savedId, commands = {}) => {
      const entry = get().savedGroups.find((g) => g.id === savedId);
      if (!entry) return { ok: false, errors: {} };
      const result = withStartupCommands(entry, commands);
      if (!result.ok) return result;
      const next = get().savedGroups.map((g) => (g.id === savedId ? result.snapshot : g));
      set({ savedGroups: next });
      saveState(SAVED_GROUPS_KEY, next);
      return { ok: true, entry: result.snapshot };
    },

    /**
     * Snapshot EVERY group at once — each one's layout and each terminal's
     * current directory — under a single name. Saving groups one at a time
     * loses which arrangement they were part of; this keeps the whole desk.
     */
    saveWorkspace: (name) => {
      const state = get();
      const groups = state.groups
        .map((g) => snapshotGroup(state, g))
        .filter(Boolean);
      if (groups.length === 0) return null;

      const activeIndex = Math.max(
        0,
        state.groups.findIndex((g) => g.id === state.activeGroupId)
      );
      const entry = {
        id: `ws-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        name: (name || '').trim() || state.workspaceName || `Workspace ${state.savedWorkspaces.length + 1}`,
        savedAt: Date.now(),
        groups,
        activeIndex: Math.min(activeIndex, groups.length - 1),
      };

      const savedWorkspaces = [...state.savedWorkspaces, entry];
      set({ savedWorkspaces });
      saveState(SAVED_WORKSPACES_KEY, savedWorkspaces);
      return entry;
    },

    renameSavedWorkspace: (savedId, name) => {
      const trimmed = (name || '').trim();
      const next = get().savedWorkspaces.map((w) =>
        w.id === savedId ? { ...w, name: trimmed || w.name } : w
      );
      set({ savedWorkspaces: next });
      saveState(SAVED_WORKSPACES_KEY, next);
    },

    deleteSavedWorkspace: (savedId) => {
      const next = get().savedWorkspaces.filter((w) => w.id !== savedId);
      set({ savedWorkspaces: next });
      saveState(SAVED_WORKSPACES_KEY, next);
    },

    /**
     * `setStartupCommands` for a saved workspace: the same per-terminal
     * commands, one map per group — `commandsByGroup[i]` is slot id → command
     * for `entry.groups[i]`, as slot ids only name a terminal within its own
     * group. All or nothing across every group; `errors` comes back the same
     * shape, one object per group.
     */
    setWorkspaceStartupCommands: (savedId, commandsByGroup = []) => {
      const entry = get().savedWorkspaces.find((w) => w.id === savedId);
      if (!entry) return { ok: false, errors: [] };
      const results = entry.groups.map((group, i) => withStartupCommands(group, commandsByGroup?.[i] ?? {}));
      if (results.some((r) => !r.ok)) {
        return { ok: false, errors: results.map((r) => (r.ok ? {} : r.errors)) };
      }
      const updated = { ...entry, groups: results.map((r) => r.snapshot) };
      const next = get().savedWorkspaces.map((w) => (w.id === savedId ? updated : w));
      set({ savedWorkspaces: next });
      saveState(SAVED_WORKSPACES_KEY, next);
      return { ok: true, entry: updated };
    },

    /**
     * Bring a whole workspace back.
     *
     * `replace` puts the session back the way it was — every saved group, and
     * the ones currently open are closed and their shells reaped. `append`
     * adds the saved groups alongside what is already there.
     *
     * Everything is spawned BEFORE anything is closed, so a failure partway
     * through leaves the user with what they already had rather than nothing.
     *
     * A workspace is a template of the whole desk: every terminal that has a
     * startup command types it once its shell is ready, in either mode (see
     * `typeStartupCommand`).
     */
    loadWorkspace: async (savedId, { mode = 'replace' } = {}) => {
      const entry = get().savedWorkspaces.find((w) => w.id === savedId);
      if (!entry || !Array.isArray(entry.groups) || entry.groups.length === 0) return null;

      const made = [];
      for (const snapshot of entry.groups) {
        const result = await materializeGroup(snapshot, `Group ${made.length + 1}`);
        if (result) made.push(result);
      }
      if (made.length === 0) return null;

      // Terminals of the replaced groups are killed; their files move into
      // the new active group (FB6), so nothing unsaved is lost and no prompt
      // is needed.
      const doomed =
        mode === 'replace'
          ? get().groups.flatMap((g) => collectLeaves(g.tree).filter((l) => !isEditorLeaf(l)).flatMap((l) => l.tabIds))
          : [];

      const newGroups = made.map((m) => m.group);
      const active = newGroups[Math.min(entry.activeIndex ?? 0, newGroups.length - 1)];

      set((state) => ({
        ...settle(state, {
          groups: mode === 'replace' ? editorsMovedInto(state, newGroups, active.id) : [...state.groups, ...newGroups],
          activeGroupId: active.id,
          activeTabId: collectLeaves(active.tree)[0]?.activeTabId ?? null,
        }),
        // Replacing the session means you are now IN that workspace. Beside
        // `settle`, not through it: it hands back the layout and nothing else,
        // so a name in its patch was dropped and the session kept its old one.
        ...(mode === 'replace' && entry.name ? { workspaceName: entry.name } : {}),
      }));

      runStartupCommands(made.flatMap((m) => m.startups));
      for (const tabId of doomed) await killTabIfOrphaned(tabId);
      return active.id;
    },

    /**
     * Re-open a saved group. `mode: 'new-group'` (default) rebuilds it as a
     * brand-new group, layout and all; `'replace'` drops its terminals into
     * the active group's active pane. Each terminal respawns at its saved cwd,
     * falling back to the workspace root when that directory is gone.
     *
     * Either way, a terminal whose slot has a startup command types it as soon
     * as its shell is ready — a saved group with commands is a layout
     * template. One without is just shells, as it always was.
     *
     * Returns the id of the group the terminals landed in, as soon as they are
     * on screen: the commands follow on their own (`runStartupCommands`).
     */
    loadSavedGroup: async (savedId, { mode = 'new-group' } = {}) => {
      const entry = get().savedGroups.find((g) => g.id === savedId);
      if (!entry || !Array.isArray(entry.tabs) || entry.tabs.length === 0) return null;

      // Merge into the group on screen: one shell per saved slot, dropped into
      // the active pane. The saved LAYOUT is deliberately ignored here — the
      // user asked for these terminals inside the arrangement they are looking
      // at, not for that arrangement to be replaced.
      if (mode === 'replace') {
        const spawned = [];
        const startups = [];
        for (const saved of entry.tabs) {
          const command = startupCommandOf(saved);
          // As in `materializeGroup`: a slot with a command is typed into (P1).
          const tab = await spawnTab(saved.title, saved.cwd, null, { autoTyped: Boolean(command) });
          if (!tab) continue;
          spawned.push(tab);
          if (command) startups.push({ tabId: tab.id, command });
        }
        if (spawned.length === 0) return null;

        const groupId = get().activeGroupId;
        set((state) => {
          const group = state.groups.find((g) => g.id === groupId);
          if (!group) return {};
          const paneId = group.activePaneId;
          let tree = group.tree;
          for (const t of spawned) tree = addTabToPane(tree, paneId, t.id);
          return settle(state, {
            groups: updateGroup(state, groupId, (g) => ({ ...g, tree, ...terminalFocus(paneId) })),
            activeGroupId: groupId,
            activeTabId: spawned[0].id,
          });
        });
        runStartupCommands(startups);
        return groupId;
      }

      const made = await materializeGroup(entry);
      if (!made) return null;

      set((state) =>
        settle(state, {
          groups: [...state.groups, made.group],
          activeGroupId: made.group.id,
          activeTabId: made.spawned[0].id,
        })
      );
      runStartupCommands(made.startups);
      return made.group.id;
    },
  };
}
