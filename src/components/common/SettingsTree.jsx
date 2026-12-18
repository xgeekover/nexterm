import React, { useRef, useState } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { cn } from '../../lib/utils.js';
import { SETTINGS_TREE, treeKeyAction, treeTabStop, visibleTreeNodes } from './settingsTree.js';

/**
 * The Settings window's tree: its 5 categories and, under each one that is
 * expanded, its pages (settingsTree.js). Choosing a page shows it on the
 * right; a category only opens and closes.
 *
 * Drawn flat, one row per node with its `aria-level`, as the Explorer's tree
 * is (FileExplorer.jsx, TreeRow.jsx): "the next node" is simply the next row.
 * One Tab stop (roving tabindex): while the tree has focus, the node the keys
 * moved to; otherwise the current page, or its category while that is
 * closed (`treeTabStop`). What each key does is `treeKeyAction`; selection
 * follows focus, so arrowing onto a page shows it, and focus stays in the
 * tree.
 *
 * `expanded` is the set of open category ids and `onToggle(id, open?)` opens
 * or closes one (the window keeps them, so a search does not close them).
 */
export function SettingsTree({ pageId, expanded, onOpenPage, onToggle }) {
  // The node the keys move from while focus is in the tree; null once focus
  // has left it, so Tab comes back to the current page.
  const [focusId, setFocusId] = useState(null);
  const nodeRefs = useRef(new Map());

  const rows = visibleTreeNodes(SETTINGS_TREE, expanded);
  const drawn = new Set(rows.map((row) => row.id));
  const tabStop = focusId && drawn.has(focusId) ? focusId : treeTabStop(SETTINGS_TREE, expanded, pageId);

  const focusNode = (id) => {
    setFocusId(id);
    nodeRefs.current.get(id)?.focus();
  };

  const onKeyDown = (e) => {
    if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    const action = treeKeyAction(SETTINGS_TREE, expanded, tabStop, e.key);
    if (!action) return;
    e.preventDefault();
    if (action.page) onOpenPage(action.page);
    if (action.focus) focusNode(action.focus);
    if (action.expand) onToggle(action.expand, true);
    if (action.collapse) onToggle(action.collapse, false);
    if (action.toggle) onToggle(action.toggle);
  };

  const ref = (id) => (node) => {
    if (node) nodeRefs.current.set(id, node);
    else nodeRefs.current.delete(id);
  };

  return (
    <div
      role="tree"
      aria-label="Settings pages"
      onKeyDown={onKeyDown}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setFocusId(null);
      }}
      className="flex-1 min-h-0 overflow-y-auto py-1"
    >
      {SETTINGS_TREE.map((category, categoryIndex) => {
        const open = rows.some((row) => row.id === category.id && row.expanded);
        return (
          <React.Fragment key={category.id}>
            <div
              ref={ref(category.id)}
              role="treeitem"
              aria-level={1}
              aria-expanded={open}
              aria-setsize={SETTINGS_TREE.length}
              aria-posinset={categoryIndex + 1}
              tabIndex={tabStop === category.id ? 0 : -1}
              data-settings-node={category.id}
              onFocus={() => setFocusId(category.id)}
              onClick={() => onToggle(category.id)}
              className="flex items-center gap-1 h-[24px] px-2 text-ui-sm font-semibold text-vsc-fg cursor-pointer select-none hover:bg-vsc-item-hover"
            >
              {open ? (
                <ChevronDown size={14} className="flex-shrink-0 text-vsc-muted" />
              ) : (
                <ChevronRight size={14} className="flex-shrink-0 text-vsc-muted" />
              )}
              <span className="truncate">{category.title}</span>
            </div>
            {open &&
              category.pages.map((page, pageIndex) => {
                const selected = page.id === pageId;
                return (
                  <div
                    key={page.id}
                    ref={ref(page.id)}
                    role="treeitem"
                    aria-level={2}
                    aria-selected={selected}
                    aria-setsize={category.pages.length}
                    aria-posinset={pageIndex + 1}
                    tabIndex={tabStop === page.id ? 0 : -1}
                    data-settings-node={page.id}
                    onFocus={() => setFocusId(page.id)}
                    onClick={() => onOpenPage(page.id)}
                    className={cn(
                      'flex items-center h-[24px] pl-[26px] pr-2 text-ui-sm cursor-pointer select-none',
                      selected
                        ? 'bg-vsc-item-active text-vsc-fg font-medium'
                        : 'text-vsc-muted hover:text-vsc-fg hover:bg-vsc-item-hover'
                    )}
                  >
                    <span className="truncate">{page.title}</span>
                  </div>
                );
              })}
          </React.Fragment>
        );
      })}
    </div>
  );
}

export default SettingsTree;
