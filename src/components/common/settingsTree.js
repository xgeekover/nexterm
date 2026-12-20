/**
 * Where every setting lives in the Settings window, and the pure decisions
 * the window makes about that place: the tree of categories and pages, the
 * ranked result list a search shows instead of the tree, and what the arrow
 * keys do in each.
 *
 * Plain JS on purpose: no React, no .jsx, no store. The suites import it
 * straight from Node, and settingsStore.js reads it to know which page ids
 * exist.
 *
 * The rows themselves are still `buildItems` in SettingsWindow.jsx, each with
 * its old `section` field; this file only says which page shows which row, in
 * which order. Every row is on exactly one page (ST-01 checks that against
 * `buildItems` on both platforms), so a row added there without a place here
 * fails a suite instead of silently going missing from the window.
 */

import { fuzzyMatch } from '../../lib/utils.js';
import { DEFAULT_RESOLVED, configurableCommands, matchingCommands } from '../../lib/keybindings.js';

/**
 * Marks the Settings search field. Escape there with text in it clears the
 * text and leaves the window open (`settingsWindowKey`).
 */
export const SETTINGS_SEARCH = 'data-settings-search';

/** The page drawn by KeybindingSettings.jsx rather than from `buildItems`. */
export const KEYBOARD_SHORTCUTS_PAGE = 'workbench.keyboardShortcuts';

/** The page the window shows the first time it opens in an app session. */
export const DEFAULT_SETTINGS_PAGE = 'terminal.appearance';

/** The most results the list shows; the rest are counted ("N more · keep typing"). */
export const RESULT_LIMIT = 50;

/** What a match is worth, best first. Lower numbers rank higher. */
export const TIER = Object.freeze({
  TITLE_EXACT: 0,
  TITLE_PREFIX: 1,
  TITLE_SUBSTRING: 2,
  OTHER_SUBSTRING: 3,
  SUBSEQUENCE: 4,
});

/**
 * Categories, their pages, and each page's rows in the order it draws them.
 * A row a platform does not have (the two macOS-only ones) is simply not
 * drawn there; a row with `visibleWhen` (Custom Directory) is drawn only when
 * that says so. Both follow from `buildItems`, not from this list.
 */
export const SETTINGS_TREE = deepFreeze([
  {
    id: 'terminal',
    title: 'Terminal',
    pages: [
      {
        id: 'terminal.appearance',
        title: 'Appearance',
        items: [
          'terminalFontFamily',
          'terminalFontSize',
          'terminalLineHeight',
          'terminalCursorStyle',
          'terminalCursorBlink',
          'terminalTheme',
          'terminalBoldBrightColors',
        ],
      },
      {
        id: 'terminal.shell',
        title: 'Shell & Splits',
        items: [
          'terminalDefaultShell',
          'terminalDefaultCwd',
          'terminalDefaultCwdPath',
          'terminalSplitCwd',
          'terminalEqualizeOnSplit',
          'terminalHideSingleTabStrip',
        ],
      },
      {
        id: 'terminal.scrollback',
        title: 'Scrollback',
        items: [
          'terminalScrollback',
          'terminalRestoreScrollback',
          'terminalClearSavedScrollback',
          'terminalStickyHeader',
          'terminalPromptMarks',
        ],
      },
      {
        id: 'terminal.input',
        title: 'Keyboard & Mouse',
        items: [
          'terminalSuggestions',
          'terminalRightClick',
          'terminalMouseReporting',
          'terminalMacEditingKeys',
          'terminalOptionAsMeta',
          'terminalKittyKeyboard',
          'terminalAutoReplyBatchJob',
        ],
      },
      {
        id: 'terminal.clipboard',
        title: 'Clipboard',
        items: [
          'terminalCopyOnSelect',
          'terminalCopyContextLines',
          'terminalMultiLinePasteWarning',
          'terminalPasteFilesAsPaths',
          'terminalOsc52Write',
        ],
      },
      {
        id: 'terminal.sideBar',
        title: 'Side Bar',
        items: [
          'terminalsPanelFolder',
          'terminalsPanelBranch',
          'terminalsPanelAgent',
          'terminalsPanelLastNote',
          'terminalsPanelSortAttention',
          'terminalShowResources',
        ],
      },
    ],
  },
  {
    id: 'agents',
    title: 'Agents & Notifications',
    pages: [
      {
        id: 'agents.notifications',
        title: 'Notifications',
        items: [
          'terminalNotifyAfterSeconds',
          'terminalAgentDoneAfterSeconds',
          'terminalProgramNotifications',
          'terminalProgramStatus',
          'terminalBellAttention',
          'terminalAttentionFlashFocused',
          'terminalProgress',
        ],
      },
      {
        id: 'agents.agents',
        title: 'Agents',
        items: ['terminalClaudeNormalScreen', 'terminalKeepAwakeWhileAgentsWork'],
      },
    ],
  },
  {
    id: 'automation',
    title: 'Automation',
    pages: [
      { id: 'automation.userCommands', title: 'User Commands', items: ['terminalUserCommands'] },
      {
        id: 'automation.control',
        title: 'Control',
        items: ['terminalControl', 'terminalControlTypeAndRead', 'terminalControlOtherTerminals'],
      },
    ],
  },
  {
    id: 'editor',
    title: 'Editor',
    pages: [
      {
        id: 'editor.textEditor',
        title: 'Text Editor',
        items: ['editorFontSize', 'editorTabSize', 'editorWordWrap', 'editorMinimap', 'editorRestoreTabs'],
      },
      { id: 'editor.files', title: 'Files', items: ['filesEnableTrash', 'externalEditorCommand'] },
    ],
  },
  {
    id: 'workbench',
    title: 'Workbench',
    pages: [
      { id: KEYBOARD_SHORTCUTS_PAGE, title: 'Keyboard Shortcuts', component: 'keybindings', items: [] },
      { id: 'workbench.accessibility', title: 'Accessibility', items: ['reducedMotion'] },
      // B7 (HUMAN DECISION Q4): a page of its own, the 15th.
      { id: 'workbench.updates', title: 'Updates', items: ['updateMode'] },
    ],
  },
]);

function deepFreeze(value) {
  if (value && typeof value === 'object') {
    for (const inner of Object.values(value)) deepFreeze(inner);
    Object.freeze(value);
  }
  return value;
}

/**
 * Every page in tree order, each with its category: `{ ...page, index,
 * categoryId, categoryTitle }`. `index` is the page's place in the whole tree,
 * which is how the result list breaks ties.
 */
export const SETTINGS_PAGES = Object.freeze(
  SETTINGS_TREE.flatMap((category) =>
    category.pages.map((page) => ({ ...page, categoryId: category.id, categoryTitle: category.title }))
  ).map((page, index) => Object.freeze({ ...page, index }))
);

const PAGE_BY_ID = new Map(SETTINGS_PAGES.map((page) => [page.id, page]));

/** Item id -> { pageId, row }: its page and its place on that page. */
const PLACE_OF_ITEM = new Map(
  SETTINGS_PAGES.flatMap((page) => page.items.map((itemId, row) => [itemId, { pageId: page.id, row }]))
);

/** Whether `id` names a page of the tree. */
export function isPageId(id) {
  return typeof id === 'string' && PAGE_BY_ID.has(id);
}

/** The page a row of `buildItems` is on, by the row's id, or null. */
export function pageOf(itemId) {
  return PLACE_OF_ITEM.get(itemId)?.pageId ?? null;
}

/**
 * The first page of `categoryId`, or of the whole tree when no category is
 * given. Null for a category that does not exist.
 */
export function firstPageId(categoryId) {
  if (categoryId === undefined) return SETTINGS_PAGES[0].id;
  return SETTINGS_TREE.find((category) => category.id === categoryId)?.pages[0]?.id ?? null;
}

/** 'Category ▸ Page' for a page id, as the page title and a result's context line say it; '' if unknown. */
export function contextLabel(pageId) {
  const page = PAGE_BY_ID.get(pageId);
  return page ? `${page.categoryTitle} ▸ ${page.title}` : '';
}

/**
 * The rows `pageId` draws, in its order: the page's items that `items` has
 * (a macOS-only row is absent elsewhere) and that are visible for `values`
 * (Custom Directory only with a custom start directory). Empty for an unknown
 * page and for Keyboard Shortcuts, which draws its own.
 */
export function pageItems(pageId, items, values = {}) {
  const page = PAGE_BY_ID.get(pageId);
  if (!page) return [];
  const byId = new Map((items ?? []).map((item) => [item.id, item]));
  return page.items
    .map((itemId) => byId.get(itemId))
    .filter((item) => item && item.visibleWhen?.(values) !== false);
}

const lower = (text) => (typeof text === 'string' ? text.toLowerCase() : '');

/** How a title ranks against `q` (already trimmed and lower-cased), or null when it does not contain it. */
function titleTier(title, q) {
  const t = lower(title);
  if (t === q) return TIER.TITLE_EXACT;
  if (t.startsWith(q)) return TIER.TITLE_PREFIX;
  if (t.includes(q)) return TIER.TITLE_SUBSTRING;
  return null;
}

/**
 * The search's result list: every setting row and every shortcut command the
 * query matches, best first.
 *
 * WHICH rows match is the window's old predicate, unchanged: a row matches
 * when it is visible for `values` and `fuzzyMatch` finds the query in its
 * title, description or settingKey; a command matches through
 * `matchingCommands`. Only the ORDER is new (`TIER`): title exact, title
 * prefix, title substring, description or settingKey substring (a command's
 * id or chord), and last the subsequence-only matches `fuzzyMatch` also
 * accepts. Ties go by tree order: page, then row on the page; shortcuts sit
 * on Keyboard Shortcuts in `configurableCommands()` order.
 *
 * Returns `{ results, total, hiddenCount }`: at most `limit` results, each
 * `{ kind: 'setting' | 'shortcut', id, title, pageId, context, tier }`; the
 * number that matched; and how many of those are not in `results`.
 */
export function rankSettingsResults(
  query,
  items,
  values = {},
  { bindings = DEFAULT_RESOLVED, isMac, limit = RESULT_LIMIT } = {}
) {
  const trimmed = String(query ?? '').trim();
  const q = trimmed.toLowerCase();
  const ranked = [];

  for (const item of items ?? []) {
    if (item.visibleWhen?.(values) === false) continue;
    if (!(fuzzyMatch(trimmed, item.title) || fuzzyMatch(trimmed, item.description) || fuzzyMatch(trimmed, item.settingKey))) {
      continue;
    }
    const place = PLACE_OF_ITEM.get(item.id);
    const pageId = place?.pageId ?? null;
    const tier =
      titleTier(item.title, q)
      ?? (lower(item.description).includes(q) || lower(item.settingKey).includes(q) ? TIER.OTHER_SUBSTRING : TIER.SUBSEQUENCE);
    ranked.push({
      result: { kind: 'setting', id: item.id, title: item.title, pageId, context: contextLabel(pageId), tier },
      page: pageId ? PAGE_BY_ID.get(pageId).index : Infinity,
      row: place?.row ?? 0,
    });
  }

  const shortcutsPage = PAGE_BY_ID.get(KEYBOARD_SHORTCUTS_PAGE);
  const order = new Map(configurableCommands().map((command, row) => [command.id, row]));
  for (const command of matchingCommands(trimmed, bindings, { isMac })) {
    // Matched on its title, its id or a chord (`matchingCommands`); anything
    // but the title ranks with the other non-title matches.
    const tier = titleTier(command.title, q) ?? TIER.OTHER_SUBSTRING;
    ranked.push({
      result: {
        kind: 'shortcut',
        id: command.id,
        title: command.title,
        pageId: KEYBOARD_SHORTCUTS_PAGE,
        context: contextLabel(KEYBOARD_SHORTCUTS_PAGE),
        tier,
      },
      page: shortcutsPage.index,
      row: order.get(command.id) ?? 0,
    });
  }

  ranked.sort((a, b) => a.result.tier - b.result.tier || a.page - b.page || a.row - b.row);
  const results = ranked.slice(0, Math.max(0, limit)).map(({ result }) => result);
  return { results, total: ranked.length, hiddenCount: ranked.length - results.length };
}

/**
 * What a key in the search field does to the result list, given the selected
 * option (`selected`) and how many there are (`count`):
 *
 *   { selected: i }  ArrowDown / ArrowUp: select option i; both wrap, as the
 *                    command palette does
 *   { pick: i }      Enter: open option i (`openSettingsResult`)
 *   null             not the list's: the field keeps the key
 *
 * With no options, nothing is the list's. Enter held down (its repeats) and
 * any key while an input method is composing are left alone, so a Korean or
 * Japanese word confirmed with Enter does not also open a result. A key with
 * a modifier is the field's: Shift+Up still selects text.
 */
export function listboxKey(selected, count, event) {
  const n = Number.isInteger(count) && count > 0 ? count : 0;
  if (n === 0 || !event) return null;
  if (event.isComposing || event.keyCode === 229) return null;
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return null;
  const current = Number.isInteger(selected) && selected >= 0 && selected < n ? selected : -1;
  switch (event.key) {
    case 'ArrowDown':
      return { selected: (current + 1) % n };
    case 'ArrowUp':
      return { selected: current < 0 ? n - 1 : (current - 1 + n) % n };
    case 'Enter':
      if (event.repeat || current < 0) return null;
      return { pick: current };
    default:
      return null;
  }
}

function isExpanded(expanded, id) {
  if (expanded instanceof Set) return expanded.has(id);
  return Array.isArray(expanded) && expanded.includes(id);
}

/**
 * The tree's nodes as drawn, top to bottom: each category (level 1) and,
 * while it is expanded, its pages (level 2).
 */
export function visibleTreeNodes(nodes = SETTINGS_TREE, expanded = new Set()) {
  const rows = [];
  for (const category of nodes) {
    const open = isExpanded(expanded, category.id);
    rows.push({ id: category.id, kind: 'category', level: 1, expanded: open, categoryId: category.id });
    if (!open) continue;
    for (const page of category.pages) rows.push({ id: page.id, kind: 'page', level: 2, categoryId: category.id });
  }
  return rows;
}

/**
 * The tree's one Tab stop (roving tabindex): the current page, or its
 * category while that is collapsed.
 */
export function treeTabStop(nodes = SETTINGS_TREE, expanded = new Set(), pageId = DEFAULT_SETTINGS_PAGE) {
  const category = nodes.find((c) => c.pages.some((page) => page.id === pageId)) ?? nodes[0];
  if (!category) return null;
  if (!isExpanded(expanded, category.id)) return category.id;
  return category.pages.some((page) => page.id === pageId) ? pageId : category.pages[0]?.id ?? category.id;
}

/**
 * What a key does in the tree, with focus on `focusedId` (a category or a
 * page id) and `expanded` the categories open (a Set or an array):
 *
 *   { focus: id }            move focus to that node
 *   { focus: id, page: id }  ...a page: selection follows focus, so it opens
 *   { page: id }             Enter / Space on a page: open it
 *   { expand: id }           Right on a collapsed category
 *   { collapse: id }         Left on an expanded category
 *   { toggle: id }           Enter / Space on a category
 *   null                     not the tree's key, or nothing to do
 *
 * As the explorer's tree does (treeRows.js `navigate`): Up and Down go to the
 * previous and next node drawn, and stop at the ends; Right on an expanded
 * category steps to its first page; Left on a page goes to its category.
 */
export function treeKeyAction(nodes, expanded, focusedId, key) {
  const rows = visibleTreeNodes(nodes, expanded);
  if (rows.length === 0) return null;
  let index = rows.findIndex((row) => row.id === focusedId);
  if (index < 0) {
    // A page inside a collapsed category is not drawn: act from its category.
    const owner = nodes.find((c) => c.pages.some((page) => page.id === focusedId));
    index = owner ? rows.findIndex((row) => row.id === owner.id) : -1;
  }
  const row = rows[index];
  const moveTo = (target) => {
    const to = rows[target];
    return to.kind === 'page' ? { focus: to.id, page: to.id } : { focus: to.id };
  };

  switch (key) {
    case 'ArrowDown':
      return moveTo(index < 0 ? 0 : Math.min(index + 1, rows.length - 1));
    case 'ArrowUp':
      return moveTo(index < 0 ? 0 : Math.max(index - 1, 0));
    case 'Home':
      return moveTo(0);
    case 'End':
      return moveTo(rows.length - 1);
    case 'ArrowRight':
      if (!row || row.kind !== 'category') return null;
      if (!row.expanded) return { expand: row.id };
      return rows[index + 1]?.kind === 'page' ? moveTo(index + 1) : null;
    case 'ArrowLeft':
      if (!row) return null;
      if (row.kind === 'page') return { focus: row.categoryId };
      return row.expanded ? { collapse: row.id } : null;
    case 'Enter':
    case ' ':
      if (!row) return null;
      return row.kind === 'page' ? { page: row.id } : { toggle: row.id };
    default:
      return null;
  }
}

/** What the window's focus trap looks for before `isTabStop` filters it. */
export const FOCUSABLE_SELECTOR = 'button, input, select, textarea, [tabindex]';

/**
 * Whether Tab can land on `el`: not disabled, not taken out of the Tab order
 * (a negative tabindex, as the result list's options and a roving tree's
 * other nodes have), and laid out (`offsetParent` is null for an element that
 * is not, e.g. inside `display: none`).
 */
export function isTabStop(el) {
  if (!el || el.disabled) return false;
  const tabindex = el.getAttribute?.('tabindex');
  if (tabindex !== null && tabindex !== undefined && Number(tabindex) < 0) return false;
  return el.offsetParent !== null;
}

/** The elements of `root` Tab can land on, in DOM order (the focus trap's list). */
export function focusableIn(root) {
  if (!root?.querySelectorAll) return [];
  return Array.from(root.querySelectorAll(FOCUSABLE_SELECTOR)).filter(isTabStop);
}
