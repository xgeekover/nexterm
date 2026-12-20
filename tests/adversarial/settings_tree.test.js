/**
 * The Settings window's tree and search (T-20261213-122228-9c68):
 * src/components/common/settingsTree.js — the 5 categories and 15 pages every
 * row of `buildItems` sits on, the ranked result list a search shows, and the
 * keys of that list and of the tree — plus the store's place in the window
 * (settingsPage, settingsSearchQuery, settingsHighlight), Escape clearing the
 * search, the focus trap's filter, `matchingCommands` moved into
 * keybindings.js, and the theme preview let go when its page is left.
 *
 * settingsTree.js is plain JS and imported as it is. `buildItems` and
 * `settingsWindowKey` live in SettingsWindow.jsx, which Node cannot import, so
 * that file is bundled with esbuild and imported from a data: URL, as
 * settings_window.test.js does: only .jsx files are bundled, every other
 * import is the real module.
 */
import { build, transformSync } from 'esbuild';
import { createElement as h } from 'react';
import { renderToString } from 'react-dom/server';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { describe, test, assert } from '../e2e/harness/testFramework.js';
import { fuzzyMatch } from '../../src/lib/utils.js';
import { displayChord } from '../../src/lib/chords.js';
import {
  DEFAULT_RESOLVED,
  configurableCommands,
  keysFor,
  matchingCommands,
  resolveKeybindings,
} from '../../src/lib/keybindings.js';
import {
  DEFAULT_SETTINGS_PAGE,
  FOCUSABLE_SELECTOR,
  KEYBOARD_SHORTCUTS_PAGE,
  RESULT_LIMIT,
  SETTINGS_PAGES,
  SETTINGS_SEARCH,
  SETTINGS_TREE,
  TIER,
  contextLabel,
  firstPageId,
  focusableIn,
  isPageId,
  isTabStop,
  listboxKey,
  pageItems,
  pageOf,
  rankSettingsResults,
  treeKeyAction,
  treeTabStop,
  visibleTreeNodes,
} from '../../src/components/common/settingsTree.js';
import { SETTINGS_DEFAULTS, useSettingsStore } from '../../src/stores/settingsStore.js';

const SRC_DIR = fileURLToPath(new URL('../../src/', import.meta.url));
const read = (rel) => readFileSync(new URL(`../../${rel}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');

const loading = new Map();
/** A component file of src/components/common, bundled as described above. */
function loadComponent(file) {
  if (loading.has(file)) return loading.get(file);
  const bundled = build({
    stdin: {
      contents: `export * from './components/common/${file}';`,
      resolveDir: SRC_DIR,
      sourcefile: 'settings-tree-under-test.js',
      loader: 'js',
    },
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'neutral',
    jsx: 'automatic',
    logLevel: 'silent',
    plugins: [
      {
        name: 'real-modules',
        setup(b) {
          b.onResolve({ filter: /.*/ }, (args) => {
            if (args.path.endsWith('.jsx')) return undefined;
            if (args.path.startsWith('.')) {
              return { path: pathToFileURL(path.resolve(args.resolveDir, args.path)).href, external: true };
            }
            return { path: import.meta.resolve(args.path), external: true };
          });
        },
      },
    ],
  }).then(({ outputFiles }) =>
    import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].text).toString('base64')}`)
  );
  loading.set(file, bundled);
  return bundled;
}
const loadSettingsWindow = () => loadComponent('SettingsWindow.jsx');

async function exported(name) {
  const ui = await loadSettingsWindow();
  assert.ok(ui[name] !== undefined, `SettingsWindow.jsx does not export ${name}, so none of this is under test`);
  return ui[name];
}

/** Every row of the window on one platform, as the window builds them. */
async function rowsOn(mac) {
  const buildItems = await exported('buildItems');
  return buildItems('', [], '', null, { mac });
}

/**
 * The taxonomy the human decided (Q1, 2026-12-13), as the plan writes it:
 * plan.architecture.taxonomy. Category id, title, then each page's id, title
 * and rows in order.
 */
const TAXONOMY = [
  ['terminal', 'Terminal', [
    ['terminal.appearance', 'Appearance', ['terminalFontFamily', 'terminalFontSize', 'terminalLineHeight', 'terminalCursorStyle', 'terminalCursorBlink', 'terminalTheme', 'terminalBoldBrightColors']],
    ['terminal.shell', 'Shell & Splits', ['terminalDefaultShell', 'terminalDefaultCwd', 'terminalDefaultCwdPath', 'terminalSplitCwd', 'terminalEqualizeOnSplit', 'terminalHideSingleTabStrip']],
    ['terminal.scrollback', 'Scrollback', ['terminalScrollback', 'terminalRestoreScrollback', 'terminalClearSavedScrollback', 'terminalStickyHeader', 'terminalPromptMarks']],
    ['terminal.input', 'Keyboard & Mouse', ['terminalSuggestions', 'terminalRightClick', 'terminalMouseReporting', 'terminalMacEditingKeys', 'terminalOptionAsMeta', 'terminalKittyKeyboard', 'terminalAutoReplyBatchJob']],
    ['terminal.clipboard', 'Clipboard', ['terminalCopyOnSelect', 'terminalCopyContextLines', 'terminalMultiLinePasteWarning', 'terminalPasteFilesAsPaths', 'terminalOsc52Write']],
    ['terminal.sideBar', 'Side Bar', ['terminalsPanelFolder', 'terminalsPanelBranch', 'terminalsPanelAgent', 'terminalsPanelLastNote', 'terminalsPanelSortAttention', 'terminalShowResources']],
  ]],
  ['agents', 'Agents & Notifications', [
    ['agents.notifications', 'Notifications', ['terminalNotifyAfterSeconds', 'terminalAgentDoneAfterSeconds', 'terminalProgramNotifications', 'terminalProgramStatus', 'terminalBellAttention', 'terminalAttentionFlashFocused', 'terminalProgress']],
    ['agents.agents', 'Agents', ['terminalClaudeNormalScreen', 'terminalKeepAwakeWhileAgentsWork']],
  ]],
  ['automation', 'Automation', [
    ['automation.userCommands', 'User Commands', ['terminalUserCommands']],
    ['automation.control', 'Control', ['terminalControl', 'terminalControlTypeAndRead', 'terminalControlOtherTerminals']],
  ]],
  ['editor', 'Editor', [
    ['editor.textEditor', 'Text Editor', ['editorFontSize', 'editorTabSize', 'editorWordWrap', 'editorMinimap', 'editorRestoreTabs']],
    ['editor.files', 'Files', ['filesEnableTrash', 'externalEditorCommand']],
  ]],
  ['workbench', 'Workbench', [
    ['workbench.keyboardShortcuts', 'Keyboard Shortcuts', []],
    ['workbench.accessibility', 'Accessibility', ['reducedMotion']],
    // B7 (HUMAN DECISION Q4, 2026-12-19): Workbench ▸ Updates, the 15th page.
    ['workbench.updates', 'Updates', ['updateMode']],
  ]],
];

const MAC_ONLY = ['terminalMacEditingKeys', 'terminalOptionAsMeta'];

describe('Settings tree: every row on exactly one page', () => {
  test('ST-01: 5 categories and 15 pages as decided, 2 levels deep, ids unique; every row of buildItems on exactly one page on both platforms, no page empty', async () => {
    const shape = SETTINGS_TREE.map((c) => [c.id, c.title, c.pages.map((p) => [p.id, p.title, [...p.items]])]);
    assert.deepEqual(shape, TAXONOMY, 'the tree is not the decided taxonomy');
    assert.equal(SETTINGS_TREE.length, 5);
    assert.equal(SETTINGS_PAGES.length, 15);

    // Depth 2: categories hold pages, pages hold row ids and nothing deeper.
    for (const category of SETTINGS_TREE) {
      assert.equal('items' in category, false, `${category.id}: a category holds pages, not rows`);
      for (const page of category.pages) {
        assert.equal('pages' in page, false, `${page.id}: a page holds no pages`);
        assert.ok(Array.isArray(page.items) && page.items.every((id) => typeof id === 'string'), `${page.id}: rows are ids`);
      }
    }
    assert.equal(SETTINGS_TREE.find((c) => c.id === 'workbench').pages[0].component, 'keybindings', 'Keyboard Shortcuts draws KeybindingSettings');

    const categoryIds = SETTINGS_TREE.map((c) => c.id);
    const pageIds = SETTINGS_PAGES.map((p) => p.id);
    const placed = SETTINGS_PAGES.flatMap((p) => p.items);
    for (const [what, ids] of [['category', categoryIds], ['page', pageIds], ['row', placed]]) {
      assert.equal(new Set(ids).size, ids.length, `a ${what} id is used twice`);
    }
    assert.equal(categoryIds.some((id) => pageIds.includes(id)), false, 'a category and a page share an id');

    const macRows = await rowsOn(true);
    const otherRows = await rowsOn(false);
    assert.equal(macRows.length, 58, 'buildItems on macOS');
    assert.equal(otherRows.length, 56, 'buildItems off macOS');
    assert.deepEqual(
      macRows.map((r) => r.id).filter((id) => !otherRows.some((r) => r.id === id)).sort(),
      [...MAC_ONLY].sort()
    );
    const macIds = new Set(macRows.map((r) => r.id));
    for (const id of placed) assert.ok(macIds.has(id), `the tree places ${id}, which buildItems does not have`);

    for (const [platform, rows] of [['macOS', macRows], ['Windows/Linux', otherRows]]) {
      for (const row of rows) {
        const pages = SETTINGS_PAGES.filter((p) => p.items.includes(row.id));
        assert.equal(pages.length, 1, `${platform}: ${row.id} is on ${pages.length} pages`);
        assert.equal(pageOf(row.id), pages[0].id);
      }
      const ids = new Set(rows.map((r) => r.id));
      for (const page of SETTINGS_PAGES) {
        if (page.component === 'keybindings') continue;
        assert.ok(page.items.some((id) => ids.has(id)), `${platform}: ${page.id} has no row`);
        assert.ok(pageItems(page.id, rows, {}).length > 0, `${platform}: ${page.id} draws nothing with default values`);
      }
    }
  });
});

/** The rows the window's search keeps today (SettingsWindow.jsx at e89d964, :1291-1296). */
function todaysMatches(query, items, values) {
  const q = query.trim();
  return items.filter(
    (item) =>
      item.visibleWhen?.(values) !== false
      && (fuzzyMatch(q, item.title) || fuzzyMatch(q, item.description) || fuzzyMatch(q, item.settingKey))
  );
}

const PAGE_INDEX = new Map(SETTINGS_PAGES.map((p, i) => [p.id, i]));
const COMMAND_ROW = new Map(configurableCommands().map((c, i) => [c.id, i]));

/** The tier a result should have, worked out here rather than read from the module. */
function expectedTier(result, query, item) {
  const q = query.trim().toLowerCase();
  const title = result.title.toLowerCase();
  if (title === q) return 0;
  if (title.startsWith(q)) return 1;
  if (title.includes(q)) return 2;
  if (result.kind === 'shortcut') return 3;
  const other = [item.description, item.settingKey].some((text) => typeof text === 'string' && text.toLowerCase().includes(q));
  return other ? 3 : 4;
}

const PARITY_QUERIES = ['', 'a', 'font', 'osc 7501', 'programStatus', 'scrollback', 'ctrl', 'paste', 'zzzz'];

describe('Settings search: ranked results, the same matches as before', () => {
  test('ST-02a: tiers — title exact, title prefix, title substring, description or settingKey, subsequence only — ahead of tree order, ignoring case and outer spaces', () => {
    // Real row ids (they decide the page), made-up words. Tree order is the
    // reverse of the tier order here, and the input order is neither.
    const items = [
      { id: 'terminalLineHeight', title: 'Spacing in zone', description: 'none', settingKey: 'x.y' },
      { id: 'editorTabSize', title: 'Tab', description: 'Spaces', settingKey: 'editor.tab' },
      { id: 'terminalFontFamily', title: 'Family', description: 'Its size in points', settingKey: 'a.b' },
      { id: 'reducedMotion', title: 'SIZE', description: '', settingKey: 'c.d' },
      { id: 'terminalFontSize', title: 'Font Size', description: '', settingKey: 'e.f' },
      { id: 'editorFontSize', title: 'Size of the editor font', description: '', settingKey: 'g.h' },
    ];
    const { results } = rankSettingsResults('  Size ', items, {});
    const settings = results.filter((r) => r.kind === 'setting');
    assert.deepEqual(
      settings.map((r) => [r.id, r.tier]),
      [
        ['reducedMotion', TIER.TITLE_EXACT],
        ['editorFontSize', TIER.TITLE_PREFIX],
        ['terminalFontSize', TIER.TITLE_SUBSTRING],
        ['terminalFontFamily', TIER.OTHER_SUBSTRING],
        ['terminalLineHeight', TIER.SUBSEQUENCE],
      ],
      'editorTabSize matches nothing and the rest rank by tier'
    );
    assert.deepEqual(Object.values(TIER), [0, 1, 2, 3, 4]);
    assert.deepEqual(settings[0], {
      kind: 'setting',
      id: 'reducedMotion',
      title: 'SIZE',
      pageId: 'workbench.accessibility',
      context: 'Workbench ▸ Accessibility',
      tier: 0,
    });
  });

  test('ST-02b: equal tiers go by tree order — page, then row — not by the order buildItems lists them; shortcuts sit on Keyboard Shortcuts', async () => {
    const word = { title: 'Axe', description: '', settingKey: '' };
    const items = ['reducedMotion', 'editorTabSize', 'editorFontSize', 'terminalShowResources', 'terminalOsc52Write', 'terminalFontSize', 'terminalFontFamily']
      .map((id) => ({ id, ...word }));
    const { results } = rankSettingsResults('x', items, {}, { isMac: false });
    const shortcuts = matchingCommands('x', DEFAULT_RESOLVED, { isMac: false }).map((c) => c.id);
    const tierTwoShortcuts = results.filter((r) => r.kind === 'shortcut' && r.tier === TIER.TITLE_SUBSTRING).map((r) => r.id);
    assert.ok(tierTwoShortcuts.length >= 2, 'the fixture needs shortcuts with an x in their title (Next Tab, ...)');
    assert.deepEqual(
      results.filter((r) => r.tier === TIER.TITLE_SUBSTRING).map((r) => r.id),
      [
        'terminalFontFamily', // Terminal ▸ Appearance, row 0
        'terminalFontSize', // Terminal ▸ Appearance, row 1
        'terminalOsc52Write', // Terminal ▸ Clipboard
        'terminalShowResources', // Terminal ▸ Side Bar
        'editorFontSize', // Editor ▸ Text Editor, row 0
        'editorTabSize', // Editor ▸ Text Editor, row 1
        ...tierTwoShortcuts, // Workbench ▸ Keyboard Shortcuts
        'reducedMotion', // Workbench ▸ Accessibility
      ]
    );
    assert.deepEqual(tierTwoShortcuts, shortcuts.filter((id) => tierTwoShortcuts.includes(id)), 'shortcuts in configurableCommands order');
    for (const r of results.filter((x) => x.kind === 'shortcut')) {
      assert.equal(r.pageId, KEYBOARD_SHORTCUTS_PAGE);
      assert.equal(r.context, 'Workbench ▸ Keyboard Shortcuts');
    }

    // On the real rows: three titles start with "font", and the terminal's
    // come first because Terminal ▸ Appearance is the first page.
    const real = rankSettingsResults('font', await rowsOn(true), {}).results;
    assert.deepEqual(real.slice(0, 3).map((r) => [r.id, r.tier]), [
      ['terminalFontFamily', TIER.TITLE_PREFIX],
      ['terminalFontSize', TIER.TITLE_PREFIX],
      ['editorFontSize', TIER.TITLE_PREFIX],
    ]);
  });

  test('ST-02c: a shortcut ranks by its title, and by its id or chord after every title match', () => {
    const tiers = (query, isMac = false) =>
      Object.fromEntries(
        rankSettingsResults(query, [], {}, { isMac }).results.filter((r) => r.kind === 'shortcut').map((r) => [r.id, r.tier])
      );
    assert.equal(tiers('settings').preferences, TIER.TITLE_EXACT, 'Settings, the command');
    const zoom = tiers('zoom');
    assert.equal(zoom['zoom-in'], TIER.TITLE_PREFIX);
    assert.equal(zoom['zoom-out'], TIER.TITLE_PREFIX);
    assert.equal(zoom['toggle-pane-zoom'], TIER.TITLE_SUBSTRING);
    assert.equal(zoom['zoom-reset'], TIER.TITLE_SUBSTRING, 'Reset Zoom');
    assert.equal(tiers('preferences').preferences, TIER.OTHER_SUBSTRING, 'its id');
    assert.equal(tiers('ctrl+l')['clear-terminal'], TIER.OTHER_SUBSTRING, 'its chord, Ctrl+L off macOS');
    assert.equal(tiers('ctrl+l', true)['clear-terminal'], undefined, 'on macOS it is ⌘L');
  });

  test('ST-02d: the rows and commands found are exactly those the old search found, for every query, platform and start directory', async () => {
    const rebound = resolveKeybindings({ 'clear-terminal': 'ctrl+shift+k', 'zoom-in': null }).bindings;
    for (const mac of [true, false]) {
      const items = await rowsOn(mac);
      for (const values of [{}, { terminalDefaultCwd: 'custom' }]) {
        for (const bindings of [DEFAULT_RESOLVED, rebound]) {
          for (const query of PARITY_QUERIES) {
            const where = `query ${JSON.stringify(query)}, mac ${mac}, cwd ${values.terminalDefaultCwd ?? 'default'}`;
            const { results, total, hiddenCount } = rankSettingsResults(query, items, values, { bindings, isMac: mac, limit: Infinity });
            assert.equal(hiddenCount, 0, where);
            assert.equal(total, results.length, where);
            assert.deepEqual(
              results.filter((r) => r.kind === 'setting').map((r) => r.id).sort(),
              todaysMatches(query, items, values).map((i) => i.id).sort(),
              `${where}: rows`
            );
            assert.deepEqual(
              results.filter((r) => r.kind === 'shortcut').map((r) => r.id).sort(),
              matchingCommands(query, bindings, { isMac: mac }).map((c) => c.id).sort(),
              `${where}: commands`
            );

            // And in order: tier, then page, then row.
            const byId = new Map(items.map((i) => [i.id, i]));
            const sortKey = (r) => [
              expectedTier(r, query, byId.get(r.id)),
              PAGE_INDEX.get(r.pageId),
              r.kind === 'shortcut' ? COMMAND_ROW.get(r.id) : SETTINGS_PAGES[PAGE_INDEX.get(r.pageId)].items.indexOf(r.id),
            ];
            const sorted = [...results].sort((a, b) => {
              const [x, y] = [sortKey(a), sortKey(b)];
              return x[0] - y[0] || x[1] - y[1] || x[2] - y[2];
            });
            assert.deepEqual(results.map((r) => `${r.kind}:${r.id}`), sorted.map((r) => `${r.kind}:${r.id}`), `${where}: order`);
            for (const r of results) {
              assert.equal(r.tier, expectedTier(r, query, byId.get(r.id)), `${where}: tier of ${r.id}`);
              assert.equal(r.context, contextLabel(r.pageId), `${where}: context of ${r.id}`);
              if (r.kind === 'setting') assert.equal(r.pageId, pageOf(r.id));
            }
          }
        }
      }
    }
    // The fixtures are not vacuous.
    const mac = await rowsOn(true);
    assert.ok(rankSettingsResults('osc 7501', mac, {}).results.some((r) => r.id === 'terminalProgramStatus'), 'osc 7501 finds Program Status');
    assert.ok(rankSettingsResults('ctrl', mac, {}, { isMac: false }).results.some((r) => r.kind === 'shortcut'), 'ctrl finds shortcuts off macOS');
    assert.equal(rankSettingsResults('zzzz', mac, {}).total, 0);
  });

  test('ST-02e: Custom Directory only with a custom start directory, the macOS-only rows only on macOS', async () => {
    const mac = await rowsOn(true);
    const other = await rowsOn(false);
    const ids = (items, query, values) => rankSettingsResults(query, items, values, { limit: Infinity }).results.map((r) => r.id);
    assert.equal(ids(mac, 'custom directory', {}).includes('terminalDefaultCwdPath'), false);
    assert.equal(ids(mac, 'custom directory', { terminalDefaultCwd: 'custom' }).includes('terminalDefaultCwdPath'), true);
    assert.equal(ids(mac, '', {}).includes('terminalDefaultCwdPath'), false, 'not even for a blank query');
    for (const id of MAC_ONLY) {
      assert.equal(ids(mac, '', {}).includes(id), true, `${id} on macOS`);
      assert.equal(ids(other, '', {}).includes(id), false, `${id} off macOS`);
    }
    assert.equal(ids(mac, 'option as meta', {}).includes('terminalOptionAsMeta'), true);
    assert.equal(ids(other, 'option as meta', {}).includes('terminalOptionAsMeta'), false);
  });

  test('ST-02f: at most 50 results, the best 50, and the rest counted', async () => {
    const items = await rowsOn(true);
    const all = rankSettingsResults('', items, {}, { isMac: true, limit: Infinity });
    assert.ok(all.total > RESULT_LIMIT, `a blank query needs more than ${RESULT_LIMIT} matches here, found ${all.total}`);
    const capped = rankSettingsResults('', items, {}, { isMac: true });
    assert.equal(RESULT_LIMIT, 50);
    assert.equal(capped.results.length, 50);
    assert.equal(capped.total, all.total);
    assert.equal(capped.hiddenCount, all.total - 50);
    assert.deepEqual(capped.results, all.results.slice(0, 50), 'the first 50 of the full ranking');

    const few = rankSettingsResults('scrollback', items, {}, { isMac: true });
    assert.ok(few.total > 0 && few.total <= 50);
    assert.equal(few.hiddenCount, 0);
    assert.equal(few.results.length, few.total);
    assert.deepEqual(rankSettingsResults('zzzz', items, {}), { results: [], total: 0, hiddenCount: 0 });
  });
});

describe('Settings tree: pages, labels and the rows a page draws', () => {
  test('ST-03: isPageId, pageOf, firstPageId, contextLabel and pageItems', async () => {
    for (const page of SETTINGS_PAGES) assert.equal(isPageId(page.id), true, page.id);
    for (const id of ['terminal', 'workbench', 'nope', '', null, undefined, 42, 'terminalFontSize']) {
      assert.equal(isPageId(id), false, String(id));
    }
    assert.equal(pageOf('terminalDefaultCwdPath'), 'terminal.shell');
    assert.equal(pageOf('reducedMotion'), 'workbench.accessibility');
    assert.equal(pageOf('nope'), null);
    assert.equal(DEFAULT_SETTINGS_PAGE, 'terminal.appearance');
    assert.equal(firstPageId(), 'terminal.appearance');
    assert.equal(firstPageId('workbench'), KEYBOARD_SHORTCUTS_PAGE);
    assert.equal(firstPageId('agents'), 'agents.notifications');
    assert.equal(firstPageId('nope'), null);
    assert.equal(contextLabel('terminal.shell'), 'Terminal ▸ Shell & Splits');
    assert.equal(contextLabel('agents.notifications'), 'Agents & Notifications ▸ Notifications');
    assert.equal(contextLabel(KEYBOARD_SHORTCUTS_PAGE), 'Workbench ▸ Keyboard Shortcuts');
    assert.equal(contextLabel('nope'), '');

    const mac = await rowsOn(true);
    const other = await rowsOn(false);
    const ids = (pageId, items, values) => pageItems(pageId, items, values).map((i) => i.id);
    assert.deepEqual(ids('terminal.shell', mac, {}), ['terminalDefaultShell', 'terminalDefaultCwd', 'terminalSplitCwd', 'terminalEqualizeOnSplit', 'terminalHideSingleTabStrip']);
    assert.deepEqual(
      ids('terminal.shell', mac, { terminalDefaultCwd: 'custom' }).slice(0, 3),
      ['terminalDefaultShell', 'terminalDefaultCwd', 'terminalDefaultCwdPath'],
      'Custom Directory right under Default Directory'
    );
    assert.deepEqual(ids('terminal.input', other, {}), ['terminalSuggestions', 'terminalRightClick', 'terminalMouseReporting', 'terminalKittyKeyboard', 'terminalAutoReplyBatchJob']);
    assert.equal(ids('terminal.input', mac, {}).length, 7);
    assert.deepEqual(ids(KEYBOARD_SHORTCUTS_PAGE, mac, {}), []);
    assert.deepEqual(ids('nope', mac, {}), []);

    assert.throws(() => SETTINGS_TREE[0].pages.push({ id: 'x' }), TypeError, 'the tree is frozen');
    assert.throws(() => { SETTINGS_TREE[0].pages[0].items[0] = 'x'; }, TypeError);
  });
});

/** KeybindingSettings.jsx's filter at e89d964 (:244-254), word for word. */
function oldCommandFilter(query, bindings, isMac) {
  const q = query.trim().toLowerCase();
  const all = configurableCommands();
  if (!q) return all;
  return all.filter(
    (c) =>
      c.title.toLowerCase().includes(q) ||
      c.id.includes(q) ||
      keysFor(c.id, bindings, { isMac }).some((k) => displayChord(k, { isMac }).toLowerCase().includes(q))
  );
}

describe('Keyboard Shortcuts: the commands a search finds, now in keybindings.js', () => {
  test('ST-04: matchingCommands finds what the section found before, and the section uses it', () => {
    const rebound = resolveKeybindings({ 'clear-terminal': 'ctrl+shift+k', 'zoom-in': null }).bindings;
    for (const isMac of [true, false]) {
      for (const bindings of [DEFAULT_RESOLVED, rebound]) {
        for (const query of [...PARITY_QUERIES, 'ctrl+l', 'CTRL+SHIFT+K', '⌘', 'go to tab 1', 'zoom-in', '  Zoom  ']) {
          assert.deepEqual(
            matchingCommands(query, bindings, { isMac }),
            oldCommandFilter(query, bindings, isMac),
            `query ${JSON.stringify(query)}, mac ${isMac}`
          );
        }
      }
    }
    assert.deepEqual(matchingCommands('go to tab 1', DEFAULT_RESOLVED, { isMac: false }).map((c) => c.id), ['go-to-tab-1']);
    assert.ok(matchingCommands('ctrl+l', DEFAULT_RESOLVED, { isMac: false }).some((c) => c.id === 'clear-terminal'));
    assert.equal(matchingCommands('ctrl+l', DEFAULT_RESOLVED, { isMac: true }).some((c) => c.id === 'clear-terminal'), false);
    assert.equal(matchingCommands('ctrl+shift+k', rebound, { isMac: false })[0]?.id, 'clear-terminal', 'the user\'s chord, not the default');
    assert.equal(matchingCommands('').length, configurableCommands().length);

    const section = read('src/components/common/KeybindingSettings.jsx');
    assert.match(section, /import \{[^}]*\bmatchingCommands\b[^}]*\} from '\.\.\/\.\.\/lib\/keybindings\.js';/);
    assert.match(section, /const commands = useMemo\(\(\) => matchingCommands\(query, bindings, \{ isMac \}\), \[query, bindings, isMac\]\);/);
    assert.equal(/c\.id\.includes\(q\)/.test(section), false, 'a second copy of the filter is left in the section');
  });
});

const key = (k, fields = {}) => ({ key: k, shiftKey: false, ctrlKey: false, altKey: false, metaKey: false, repeat: false, isComposing: false, ...fields });

describe('Settings search: the keys of the result list', () => {
  test('ST-05: Up and Down wrap, Enter picks the selected one; held Enter, IME composition and an empty list do nothing', () => {
    assert.deepEqual(listboxKey(0, 3, key('ArrowDown')), { selected: 1 });
    assert.deepEqual(listboxKey(2, 3, key('ArrowDown')), { selected: 0 }, 'Down on the last goes to the first');
    assert.deepEqual(listboxKey(0, 3, key('ArrowUp')), { selected: 2 }, 'Up on the first goes to the last');
    assert.deepEqual(listboxKey(2, 3, key('ArrowUp')), { selected: 1 });
    assert.deepEqual(listboxKey(0, 1, key('ArrowDown')), { selected: 0 });
    assert.deepEqual(listboxKey(0, 1, key('ArrowUp')), { selected: 0 });
    assert.deepEqual(listboxKey(0, 3, key('ArrowDown', { repeat: true })), { selected: 1 }, 'a held arrow keeps moving');

    const results = rankSettingsResults('zoom', [], {}).results;
    const enter = listboxKey(1, results.length, key('Enter'));
    assert.deepEqual(enter, { pick: 1 });
    assert.equal(results[enter.pick].id, results[1].id, 'Enter picks the selected result');

    assert.equal(listboxKey(0, 3, key('Enter', { repeat: true })), null, 'a held Enter');
    assert.equal(listboxKey(0, 3, key('Enter', { isComposing: true })), null, 'Enter confirming an IME word');
    assert.equal(listboxKey(0, 3, key('Enter', { keyCode: 229 })), null, 'the IME\'s keyCode, for a browser without isComposing');
    assert.equal(listboxKey(0, 3, key('ArrowDown', { isComposing: true })), null, 'arrows pick IME candidates');
    for (const k of ['ArrowDown', 'ArrowUp', 'Enter']) {
      assert.equal(listboxKey(0, 0, key(k)), null, `${k} with no results`);
      assert.equal(listboxKey(-1, 0, key(k)), null);
    }
    for (const k of ['Home', 'End', 'Escape', 'Tab', 'a', ' ', 'ArrowLeft', 'ArrowRight']) {
      assert.equal(listboxKey(0, 3, key(k)), null, `${k} stays the field's`);
    }
    for (const mod of ['shiftKey', 'ctrlKey', 'altKey', 'metaKey']) {
      assert.equal(listboxKey(0, 3, key('ArrowUp', { [mod]: true })), null, `${mod}+Up stays the field's`);
      assert.equal(listboxKey(0, 3, key('Enter', { [mod]: true })), null, `${mod}+Enter`);
    }
    // Nothing selected (yet): Down starts at the first, Up at the last, Enter does nothing.
    assert.deepEqual(listboxKey(-1, 3, key('ArrowDown')), { selected: 0 });
    assert.deepEqual(listboxKey(-1, 3, key('ArrowUp')), { selected: 2 });
    assert.deepEqual(listboxKey(7, 3, key('ArrowDown')), { selected: 0 });
    assert.equal(listboxKey(-1, 3, key('Enter')), null);
    assert.equal(listboxKey(0, 3, null), null);
  });
});

const ALL_OPEN = new Set(SETTINGS_TREE.map((c) => c.id));
const withClosed = (...ids) => new Set([...ALL_OPEN].filter((id) => !ids.includes(id)));

describe('Settings tree: the keys of the tree', () => {
  test('ST-06: Up, Down, Left, Right, Home, End, Enter and Space on categories and pages, with a category collapsed', () => {
    const act = (expanded, focused, k) => treeKeyAction(SETTINGS_TREE, expanded, focused, k);

    assert.equal(visibleTreeNodes(SETTINGS_TREE, ALL_OPEN).length, 20);
    assert.equal(visibleTreeNodes(SETTINGS_TREE, new Set()).length, 5);
    assert.deepEqual(
      visibleTreeNodes(SETTINGS_TREE, ['automation']).map((n) => [n.id, n.level]),
      [['terminal', 1], ['agents', 1], ['automation', 1], ['automation.userCommands', 2], ['automation.control', 2], ['editor', 1], ['workbench', 1]],
      'an array works as the open set too'
    );

    // Down and Up: the next and previous node drawn; a page opens as it gets focus.
    assert.deepEqual(act(ALL_OPEN, 'terminal', 'ArrowDown'), { focus: 'terminal.appearance', page: 'terminal.appearance' });
    assert.deepEqual(act(ALL_OPEN, 'terminal.appearance', 'ArrowDown'), { focus: 'terminal.shell', page: 'terminal.shell' });
    assert.deepEqual(act(ALL_OPEN, 'terminal.sideBar', 'ArrowDown'), { focus: 'agents' }, 'a category gets focus, the page stays');
    assert.deepEqual(act(ALL_OPEN, 'agents', 'ArrowUp'), { focus: 'terminal.sideBar', page: 'terminal.sideBar' });
    assert.deepEqual(act(ALL_OPEN, 'terminal', 'ArrowUp'), { focus: 'terminal' }, 'stops at the top');
    // B7: Updates is the last page now, after Accessibility.
    assert.deepEqual(act(ALL_OPEN, 'workbench.accessibility', 'ArrowDown'), { focus: 'workbench.updates', page: 'workbench.updates' });
    assert.deepEqual(act(ALL_OPEN, 'workbench.updates', 'ArrowDown'), { focus: 'workbench.updates', page: 'workbench.updates' }, 'stops at the bottom');

    // A collapsed category: its pages are skipped.
    const agentsClosed = withClosed('agents');
    assert.deepEqual(act(agentsClosed, 'terminal.sideBar', 'ArrowDown'), { focus: 'agents' });
    assert.deepEqual(act(agentsClosed, 'agents', 'ArrowDown'), { focus: 'automation' });
    assert.deepEqual(act(agentsClosed, 'automation', 'ArrowUp'), { focus: 'agents' });
    assert.deepEqual(act(agentsClosed, 'agents.agents', 'ArrowDown'), { focus: 'automation' }, 'a hidden page acts from its category');

    // Home and End: the first and last node drawn.
    assert.deepEqual(act(ALL_OPEN, 'editor.files', 'Home'), { focus: 'terminal' });
    assert.deepEqual(act(ALL_OPEN, 'terminal', 'End'), { focus: 'workbench.updates', page: 'workbench.updates' });
    assert.deepEqual(act(withClosed('workbench'), 'terminal', 'End'), { focus: 'workbench' });

    // Right: expand a collapsed category, step into an open one; nothing on a page.
    assert.deepEqual(act(agentsClosed, 'agents', 'ArrowRight'), { expand: 'agents' });
    assert.deepEqual(act(ALL_OPEN, 'agents', 'ArrowRight'), { focus: 'agents.notifications', page: 'agents.notifications' });
    assert.equal(act(ALL_OPEN, 'agents.agents', 'ArrowRight'), null);

    // Left: a page goes to its category (the page stays open); an open category collapses; a closed one stays.
    assert.deepEqual(act(ALL_OPEN, 'agents.agents', 'ArrowLeft'), { focus: 'agents' });
    assert.deepEqual(act(ALL_OPEN, 'agents', 'ArrowLeft'), { collapse: 'agents' });
    assert.equal(act(agentsClosed, 'agents', 'ArrowLeft'), null);

    // Enter and Space: open a page, toggle a category (never changing the page).
    for (const k of ['Enter', ' ']) {
      assert.deepEqual(act(ALL_OPEN, 'editor.files', k), { page: 'editor.files' });
      assert.deepEqual(act(ALL_OPEN, 'editor', k), { toggle: 'editor' });
      assert.deepEqual(act(agentsClosed, 'agents', k), { toggle: 'agents' });
    }

    for (const k of ['Tab', 'a', 'Escape', 'PageDown']) assert.equal(act(ALL_OPEN, 'terminal', k), null, k);

    // One Tab stop: the current page, or its category while that is collapsed.
    assert.equal(treeTabStop(SETTINGS_TREE, ALL_OPEN, 'editor.files'), 'editor.files');
    assert.equal(treeTabStop(SETTINGS_TREE, withClosed('editor'), 'editor.files'), 'editor');
    assert.equal(treeTabStop(SETTINGS_TREE, ALL_OPEN, DEFAULT_SETTINGS_PAGE), 'terminal.appearance');
  });
});

/**
 * An element as far as `closest` goes, as in settings_window.test.js, with a
 * `value`. Only `[name]` selectors are understood.
 */
function element(attributes = new Map(), parent = null, value = undefined) {
  return {
    attributes,
    parent,
    value,
    closest(selector) {
      const match = /^\[([a-zA-Z-]+)\]$/.exec(selector);
      if (!match) throw new Error(`the test element knows [attribute] selectors only, not ${selector}`);
      for (let node = this; node; node = node.parent) if (node.attributes.has(match[1])) return node;
      return null;
    },
  };
}

describe('Settings search: Escape clears it first', () => {
  test('ST-07: Escape in the search field with text clears it; empty, or anywhere else, it closes the window', async () => {
    const settingsWindowKey = await exported('settingsWindowKey');
    const dialog = element(new Map([['role', 'dialog']]));
    const marked = new Map([[SETTINGS_SEARCH, '']]);
    assert.equal(SETTINGS_SEARCH, 'data-settings-search');

    const field = (value) => element(marked, dialog, value);
    assert.equal(settingsWindowKey({ ...key('Escape'), target: field('font') }), 'clearSearch');
    assert.equal(settingsWindowKey({ ...key('Escape'), target: field(' ') }), 'clearSearch', 'spaces typed are text to clear');
    assert.equal(settingsWindowKey({ ...key('Escape'), target: field('') }), 'close', 'an empty field closes');
    assert.equal(settingsWindowKey({ ...key('Escape'), target: field(undefined) }), 'close');

    // The mark on a wrapper around the input does as well.
    const wrapper = element(marked, dialog);
    assert.equal(settingsWindowKey({ ...key('Escape'), target: element(new Map([['type', 'text']]), wrapper, 'osc') }), 'clearSearch');
    assert.equal(settingsWindowKey({ ...key('Escape'), target: element(new Map([['type', 'text']]), wrapper, '') }), 'close');

    // Text in a field that is not the search: Escape closes, as before.
    assert.equal(settingsWindowKey({ ...key('Escape'), target: element(new Map([['type', 'text']]), dialog, '5000') }), 'close');
    assert.equal(settingsWindowKey({ ...key('Escape'), target: element() }), 'close');

    // A held Escape does neither; Tab still goes round; other keys are not the window's.
    assert.equal(settingsWindowKey({ ...key('Escape', { repeat: true }), target: field('font') }), null);
    assert.equal(settingsWindowKey({ ...key('Tab'), target: field('font') }), 'trap');
    for (const k of ['a', 'Enter', 'ArrowDown']) assert.equal(settingsWindowKey({ ...key(k), target: field('font') }), null, k);
  });
});

/** An element as the focus trap sees one. */
function node({ tabindex = null, disabled = false, laidOut = true, name = '' } = {}) {
  return {
    name,
    disabled,
    offsetParent: laidOut ? {} : null,
    getAttribute: (attr) => (attr === 'tabindex' ? tabindex : null),
  };
}

describe('Settings window: the focus trap counts only what Tab can reach', () => {
  test('ST-08: elements with tabindex -1, disabled or not laid out are left out', () => {
    assert.equal(isTabStop(node()), true, 'a button');
    assert.equal(isTabStop(node({ tabindex: '0' })), true, 'a tree item with the roving Tab stop');
    assert.equal(isTabStop(node({ tabindex: '-1' })), false, 'an option, or a tree item without the Tab stop');
    assert.equal(isTabStop(node({ tabindex: '-2' })), false);
    assert.equal(isTabStop(node({ disabled: true })), false, 'a disabled Reset');
    assert.equal(isTabStop(node({ laidOut: false })), false, 'hidden by display: none');
    assert.equal(isTabStop(null), false);

    const kept = [node({ name: 'reset all' }), node({ name: 'search' }), node({ name: 'page', tabindex: '0' }), node({ name: 'last' })];
    const dropped = [node({ name: 'option', tabindex: '-1' }), node({ name: 'other page', tabindex: '-1' }), node({ name: 'reset', disabled: true }), node({ name: 'hidden', laidOut: false })];
    const inDomOrder = [kept[0], dropped[0], kept[1], dropped[1], dropped[2], kept[2], dropped[3], kept[3]];
    let asked = null;
    const root = { querySelectorAll: (selector) => { asked = selector; return inDomOrder; } };
    assert.deepEqual(focusableIn(root).map((n) => n.name), ['reset all', 'search', 'page', 'last']);
    assert.equal(asked, FOCUSABLE_SELECTOR);
    for (const kind of ['button', 'input', 'select', 'textarea', '[tabindex]']) {
      assert.ok(FOCUSABLE_SELECTOR.split(',').map((s) => s.trim()).includes(kind), `the trap still looks at ${kind}`);
    }
    assert.deepEqual(focusableIn(null), []);
  });
});

describe('Settings window: where it is, kept for the session and never saved', () => {
  const PLACE = ['settingsPage', 'settingsSearchQuery', 'settingsHighlight'];

  /** Run `fn` with a storage of its own and a freshly started store. */
  async function withFreshStore(fn) {
    const backing = new Map();
    const borrowed = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      writable: true,
      value: {
        getItem: (k) => (backing.has(k) ? backing.get(k) : null),
        setItem: (k, v) => backing.set(k, String(v)),
        removeItem: (k) => backing.delete(k),
        clear: () => backing.clear(),
      },
    });
    try {
      const launch = async () => (await import(`../../src/stores/settingsStore.js?settings-tree=${Math.random()}`)).useSettingsStore;
      await fn({ launch, saved: () => JSON.parse(backing.get('nexterm.settings') ?? 'null')?.data ?? null });
    } finally {
      if (borrowed) Object.defineProperty(globalThis, 'localStorage', borrowed);
      else delete globalThis.localStorage;
    }
  }

  test('ST-09a: not settings — outside SETTINGS_DEFAULTS, never saved, untouched by Reset All; Terminal ▸ Appearance first', async () => {
    for (const k of PLACE) {
      assert.equal(Object.prototype.hasOwnProperty.call(SETTINGS_DEFAULTS, k), false, `${k} is a setting`);
      assert.equal(Object.prototype.hasOwnProperty.call(useSettingsStore.getState().settingsDefaults, k), false);
    }
    await withFreshStore(async ({ launch, saved }) => {
      const first = await launch();
      assert.equal(first.getState().settingsPage, 'terminal.appearance', 'the first page of an app session');
      assert.equal(first.getState().settingsSearchQuery, '');
      assert.equal(first.getState().settingsHighlight, null);

      first.getState().setSettingsPage('editor.files');
      first.getState().setSettingsSearchQuery('tab');
      first.getState().openSettingsResult({ kind: 'setting', id: 'editorTabSize', pageId: 'editor.textEditor' });
      first.getState().setSettingsSearchQuery('still typing');
      first.getState().setSetting('editorTabSize', 7); // a save
      const payload = saved();
      assert.deepEqual(payload, { editorTabSize: 7 }, 'only the setting is saved');
      for (const k of PLACE) assert.equal(k in payload, false, `${k} saved`);

      first.getState().resetSettings();
      assert.equal(first.getState().editorTabSize, SETTINGS_DEFAULTS.editorTabSize, 'Reset All ran');
      assert.equal(first.getState().settingsPage, 'editor.textEditor', 'Reset All keeps the page');
      assert.equal(first.getState().settingsSearchQuery, 'still typing', 'and the query');
      assert.deepEqual(first.getState().settingsHighlight, { kind: 'setting', id: 'editorTabSize' }, 'and the mark');
      for (const k of PLACE) assert.equal(k in (saved() ?? {}), false, `${k} saved by Reset All`);

      const second = await launch();
      assert.equal(second.getState().settingsPage, 'terminal.appearance', 'a restart starts on the first page again');
    });
  });

  test('ST-09b: setSettingsPage ignores what is not a page; openSettingsResult opens the page, clears the field and marks the row', async () => {
    const S = useSettingsStore;
    const before = PLACE.map((k) => S.getState()[k]);
    try {
      S.setState({ settingsPage: DEFAULT_SETTINGS_PAGE, settingsSearchQuery: '', settingsHighlight: null });
      for (const wrong of ['nope', 'terminal', 'terminalFontSize', '', null, undefined, 7]) {
        S.getState().setSettingsPage(wrong);
        assert.equal(S.getState().settingsPage, DEFAULT_SETTINGS_PAGE, `${String(wrong)} is not a page`);
      }
      S.getState().setSettingsPage('automation.control');
      assert.equal(S.getState().settingsPage, 'automation.control');

      S.getState().setSettingsSearchQuery('zoom');
      assert.equal(S.getState().settingsSearchQuery, 'zoom');
      const shortcut = rankSettingsResults('zoom in', [], {}).results.find((r) => r.id === 'zoom-in');
      S.getState().openSettingsResult(shortcut);
      assert.equal(S.getState().settingsPage, KEYBOARD_SHORTCUTS_PAGE);
      assert.equal(S.getState().settingsSearchQuery, '');
      assert.deepEqual(S.getState().settingsHighlight, { kind: 'shortcut', id: 'zoom-in' });

      const row = rankSettingsResults('custom directory', await rowsOn(true), { terminalDefaultCwd: 'custom' }).results[0];
      S.getState().setSettingsSearchQuery('custom directory');
      S.getState().openSettingsResult(row);
      assert.deepEqual(
        PLACE.map((k) => S.getState()[k]),
        ['terminal.shell', '', { kind: 'setting', id: 'terminalDefaultCwdPath' }]
      );

      // Nothing to open: nothing changes.
      for (const wrong of [null, undefined, {}, { kind: 'setting', id: 'x', pageId: 'nope' }, { kind: 'other', id: 'x', pageId: 'editor.files' }]) {
        S.getState().setSettingsSearchQuery('q');
        S.getState().openSettingsResult(wrong);
        assert.deepEqual(
          PLACE.map((k) => S.getState()[k]),
          ['terminal.shell', 'q', { kind: 'setting', id: 'terminalDefaultCwdPath' }],
          JSON.stringify(wrong)
        );
      }
      S.getState().setSettingsSearchQuery(undefined);
      assert.equal(S.getState().settingsSearchQuery, '');

      // The mark goes once seen — only the mark the timer was set for.
      const older = S.getState().settingsHighlight;
      S.getState().openSettingsResult(shortcut);
      S.getState().clearSettingsHighlight(older);
      assert.deepEqual(S.getState().settingsHighlight, { kind: 'shortcut', id: 'zoom-in' }, 'an old timer leaves the new mark');
      S.getState().clearSettingsHighlight(S.getState().settingsHighlight);
      assert.equal(S.getState().settingsHighlight, null);
      S.getState().openSettingsResult(shortcut);
      S.getState().clearSettingsHighlight();
      assert.equal(S.getState().settingsHighlight, null);
    } finally {
      S.setState(Object.fromEntries(PLACE.map((k, i) => [k, before[i]])));
    }
  });

  test('ST-09c: opening the window clears the search and keeps the page', () => {
    const win = read('src/components/common/SettingsWindow.jsx');
    // The effect that runs each time the window opens: the one that also
    // takes back Reset All's and Clear Saved Scrollback's questions.
    const effects = win.split(/\n {2}useEffect\(/).slice(1).map((body) => body.slice(0, body.indexOf('\n  }, [')));
    const onOpen = effects.filter((body) => /setResetQuestion\(null\);\s*setClearAsked\(false\);/.test(body));
    assert.equal(onOpen.length, 1, 'the open effect is not one effect');
    assert.match(onOpen[0], /if \(!isOpen\) return;/);
    // The query is the store's (settingsSearchQuery), and so is clearing it.
    assert.match(onOpen[0], /\bsetSettingsSearchQuery\(''\);/, 'the open effect does not clear the search in the store');
    assert.equal(/settingsPage|setSettingsPage/.test(onOpen[0]), false, 'the open effect resets the page');
    assert.match(win, /const query = useSettingsStore\(\(s\) => s\.settingsSearchQuery\);/, 'the window does not read the query from the store');
    assert.equal(/\bsetQuery\b|\[query, setQuery\]/.test(win), false, 'a query of the window\'s own is left');
  });
});

/** README.md and every page of docs/guide, the documents that tell a user where a setting is. */
function userDocs() {
  const pages = readdirSync(new URL('../../docs/guide/', import.meta.url)).filter((f) => f.endsWith('.md')).sort();
  return ['README.md', ...pages.map((f) => `docs/guide/${f}`)];
}

/**
 * Every 'Settings ▸' in `text`, line breaks and runs of spaces made one
 * space. One preceded by 'System ' or 'Windows ' is the operating system's
 * own settings (macOS System Settings ▸ Notifications), not NexTerm's, and
 * is returned apart. Each path is the text from 'Settings ▸' on, long enough
 * for any category, page and row title.
 */
function settingsPathsIn(text) {
  const ours = [];
  const system = [];
  for (const m of text.matchAll(/Settings\s+▸/g)) {
    const line = text.slice(0, m.index).split('\n').length;
    const path = text.slice(m.index, m.index + 400).replace(/\s+/g, ' ');
    (/(?:System|Windows)\s+$/.test(text.slice(Math.max(0, m.index - 12), m.index)) ? system : ours).push({ line, path });
  }
  return { ours, system };
}

/**
 * Where `path` ('Settings ▸ Category ▸ Page', optionally ' ▸ *Row title*')
 * leads in the window, or why it leads nowhere. `rows` is `buildItems` on
 * macOS, which has every row. The category and the page are matched by their
 * titles in SETTINGS_TREE, the page as a whole word; the row by its title on
 * that page, or by a command's title on Keyboard Shortcuts.
 */
function resolveSettingsPath(path, rows) {
  const lead = 'Settings ▸ ';
  if (!path.startsWith(lead)) return { why: 'not a Settings path' };
  const rest = path.slice(lead.length);
  const category = SETTINGS_TREE.find((c) => rest.startsWith(`${c.title} ▸ `));
  if (!category) return { why: 'no category of the tree after Settings ▸' };
  const inCategory = rest.slice(category.title.length + 3);
  const page = category.pages
    .filter((p) => inCategory.startsWith(p.title) && !/^[\p{L}\p{N}]/u.test(inCategory.slice(p.title.length)))
    .sort((a, b) => b.title.length - a.title.length)[0];
  if (!page) return { why: `no page of ${category.title} after ${category.title} ▸` };
  const after = inCategory.slice(page.title.length);
  if (!/^\s*▸/.test(after)) return { category: category.id, page: page.id, row: null };
  const row = /^ ▸ \*([^*]+)\*/.exec(after);
  if (!row) return { why: `${category.title} ▸ ${page.title} is followed by ▸ but not by ▸ *Row title*` };
  const title = row[1];
  const onPage =
    page.component === 'keybindings'
      ? configurableCommands().filter((c) => c.title === title).map((c) => c.id)
      : rows.filter((r) => page.items.includes(r.id) && r.title === title).map((r) => r.id);
  if (onPage.length !== 1) return { why: `${category.title} ▸ ${page.title} has no row *${title}*` };
  return { category: category.id, page: page.id, row: onPage[0] };
}

describe('Settings tree: the documents name every setting by its place in the tree', () => {
  test('ST-10: every NexTerm Settings path in README.md and docs/guide is Settings ▸ Category ▸ Page, optionally ▸ *Row*, and leads to that page and row; the OS paths are left out', async () => {
    const rows = await rowsOn(true);

    // The checker itself, on lines written here.
    const lead = (text) => resolveSettingsPath(settingsPathsIn(text).ours[0].path, rows);
    assert.deepEqual(lead('Settings ▸ Terminal ▸ Appearance ▸ *Color Theme* shows'), { category: 'terminal', page: 'terminal.appearance', row: 'terminalTheme' });
    assert.deepEqual(lead('the threshold is Settings ▸\nAgents & Notifications ▸ Notifications ▸ *Notify\n  After*, and 0'), { category: 'agents', page: 'agents.notifications', row: 'terminalNotifyAfterSeconds' });
    assert.deepEqual(lead('in Settings ▸ Workbench ▸ Keyboard Shortcuts.'), { category: 'workbench', page: 'workbench.keyboardShortcuts', row: null });
    assert.deepEqual(lead('Settings ▸ Workbench ▸ Keyboard Shortcuts ▸ *Split Pane Right*'), { category: 'workbench', page: 'workbench.keyboardShortcuts', row: 'split-right' });
    assert.deepEqual(lead('Settings ▸ Editor ▸ Text Editor ▸ *Font Size* sets'), { category: 'editor', page: 'editor.textEditor', row: 'editorFontSize' });
    assert.deepEqual(lead('Settings ▸ Terminal ▸ Keyboard & Mouse ▸ *Answer cmd\'s "Terminate batch job (Y/N)?" with Y* turns'), { category: 'terminal', page: 'terminal.input', row: 'terminalAutoReplyBatchJob' });
    for (const wrong of [
      'Settings ▸ Keyboard Shortcuts.', // the section names of before
      'Settings ▸ Terminal ▸ *Copy on Select*',
      'Settings ▸ Terminal turns it off.',
      'Settings ▸ Terminal ▸ Scrollbacks', // not the whole page title
      'Settings ▸ Terminal ▸ Clipboard ▸ Copy on Select', // a row not in *…*
      'Settings ▸ Editor ▸ Files ▸ *Color Theme*', // a row of another page
      'Settings ▸ Workbench ▸ Accessibility ▸ *Split Pane Right*', // a command off Keyboard Shortcuts
      'Settings ▸ Workbench ▸ Keyboard Shortcuts ▸ *Split Everything*',
    ]) {
      assert.ok(lead(wrong).why, `the checker let through: ${wrong}`);
    }
    const sample = settingsPathsIn('In System Settings ▸ Notifications, or Windows\nSettings ▸ System ▸ Notifications; ours is Settings ▸ Terminal ▸ Clipboard.');
    assert.equal(sample.system.length, 2, 'the two OS paths are not set apart');
    assert.equal(sample.ours.length, 1);

    // The documents.
    const unresolved = [];
    let checked = 0;
    let system = 0;
    for (const file of userDocs()) {
      const found = settingsPathsIn(read(file));
      system += found.system.length;
      for (const { line, path } of found.ours) {
        checked += 1;
        const where = resolveSettingsPath(path, rows);
        if (where.why) unresolved.push(`${file}:${line}: ${where.why} — ${path.slice(0, 90)}`);
      }
    }
    assert.deepEqual(unresolved, [], `${unresolved.length} of ${checked} Settings paths lead nowhere`);
    // 60 when this was written, 3 of the OS's own: a reader that finds none is not checking anything.
    assert.ok(checked >= 50, `only ${checked} Settings paths found in ${userDocs().length} documents`);
    assert.ok(system >= 1, 'no System Settings or Windows Settings path found to leave out');
  });
});

describe('Settings tree: the theme preview ends with its page', () => {
  test('ST-11: ThemeGallery puts the chosen theme back when it unmounts, and only the Color Theme row on Terminal ▸ Appearance draws it', async () => {
    const gallery = read('src/components/common/ThemeGallery.jsx');
    // The unmount cleanup: an effect that runs once (its only dependency is
    // the store's stable action) and whose cleanup lets the preview go.
    assert.match(
      gallery,
      /useEffect\(\(\) => \{[^{}]*return \(\) => \{[^{}]*previewTerminalTheme\(null\);[^{}]*\};\s*\}, \[previewTerminalTheme\]\);/,
      'ThemeGallery no longer lets the preview go when it unmounts'
    );

    const win = read('src/components/common/SettingsWindow.jsx');
    assert.equal((win.match(/<ThemeGallery\b/g) ?? []).length, 1, 'ThemeGallery is drawn from one place');
    assert.match(win, /\{item\.control === 'themeGallery' && <ThemeGallery \/>\}/, 'and that place is the row whose control is the gallery');
    for (const mac of [true, false]) {
      const rows = (await rowsOn(mac)).filter((r) => r.control === 'themeGallery');
      assert.deepEqual(rows.map((r) => r.id), ['terminalTheme'], `mac ${mac}: one gallery row`);
    }
    assert.equal(pageOf('terminalTheme'), 'terminal.appearance');
    assert.deepEqual(
      SETTINGS_PAGES.filter((p) => p.items.includes('terminalTheme')).map((p) => p.id),
      ['terminal.appearance'],
      'leaving Terminal ▸ Appearance leaves the only page with the gallery'
    );
  });
});

// ---- The window as drawn (run 2): the search, the tree, the page, the mark ----

/** Text as a reader sees it in `html`: tags gone, React's escapes undone. */
const textOf = (html) =>
  html
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&#x27;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>');

/** Every opening tag of `html` as `{ tag, at, attrs }`, its attributes in a Map. */
function tagsOf(html) {
  return [...html.matchAll(/<([a-zA-Z][\w-]*)\b([^>]*)>/g)].map(([, tag, attrs], i, all) => ({
    tag,
    at: all[i].index,
    attrs: new Map([...attrs.matchAll(/\s([\w:-]+)(?:="([^"]*)")?/g)].map(([, n, v]) => [n, v ?? ''])),
  }));
}
const withRole = (html, role) => tagsOf(html).filter((t) => t.attrs.get('role') === role);

/** The search as the window draws it for `query`, the results ranked as the window ranks them. */
async function drawnSearch(query, { mac = true, values = SETTINGS_DEFAULTS } = {}) {
  const { SettingsSearch } = await loadComponent('SettingsSearch.jsx');
  const items = await rowsOn(mac);
  const found = query.trim() ? rankSettingsResults(query, items, values, { isMac: mac }) : null;
  const html = renderToString(
    h(SettingsSearch, { fieldClassName: 'frame', query, onQueryChange() {}, found, onPick() {} })
  );
  return { html, found };
}

describe('Settings search: the field and the result list as drawn', () => {
  test('ST-12: an ARIA combobox over a ranked listbox — first option selected, each with its Category ▸ Page, the count, "No settings match" and "N more · keep typing"', async () => {
    // Something found: the field controls the list and points at its first option.
    const { html, found } = await drawnSearch('font');
    assert.ok(found.results.length > 1, 'setup: "font" finds more than one');
    const [field] = withRole(html, 'combobox');
    assert.ok(field, 'no combobox');
    assert.equal(field.tag, 'input');
    assert.equal(field.attrs.get(SETTINGS_SEARCH), '', 'the field is not marked as the search, so Escape cannot clear it');
    assert.equal(field.attrs.get('aria-expanded'), 'true');
    assert.equal(field.attrs.get('placeholder'), 'Search settings');
    const [list] = withRole(html, 'listbox');
    assert.ok(list, 'no listbox');
    assert.ok(list.attrs.get('id') && field.attrs.get('aria-controls') === list.attrs.get('id'), 'the field does not control the list');
    const options = withRole(html, 'option');
    assert.equal(options.length, found.results.length, 'one option per result');
    assert.equal(field.attrs.get('aria-activedescendant'), options[0].attrs.get('id'), 'the field does not point at the first option');
    assert.equal(new Set(options.map((o) => o.attrs.get('id'))).size, options.length, 'option ids are not unique');
    assert.deepEqual(options.map((o) => o.attrs.get('aria-selected')), options.map((_, i) => String(i === 0)), 'only the first is selected');
    assert.ok(options.every((o) => o.attrs.get('tabindex') === '-1'), 'an option is a Tab stop');
    options.forEach((option, i) => {
      const result = found.results[i];
      assert.equal(option.attrs.get('data-settings-result'), `${result.kind}:${result.id}`, `option ${i} is not result ${i}`);
      const text = textOf(html.slice(option.at, options[i + 1]?.at ?? html.length));
      assert.ok(text.includes(result.title), `option ${i} does not show its title`);
      assert.ok(text.includes(contextLabel(result.pageId)), `option ${i} does not show ${contextLabel(result.pageId)}`);
    });
    assert.equal(textOf(html.slice(withRole(html, 'status')[0]?.at ?? 0)).startsWith(`${found.total} results`), true, 'the status line does not give the count');
    assert.equal(html.includes('font-mono text-ui-sm text-vsc-muted'), false, "an option wears a setting key's class");
    // The matched part is drawn stronger.
    assert.match(html, /<strong\b[^>]*>Font<\/strong>/);

    // A shortcut command is found, on Keyboard Shortcuts.
    const zoom = await drawnSearch('zoom in');
    const shortcut = withRole(zoom.html, 'option').find((o) => o.attrs.get('data-settings-result') === 'shortcut:zoom-in');
    assert.ok(shortcut, 'Zoom In is not offered');
    assert.ok(textOf(zoom.html.slice(shortcut.at)).includes('Workbench ▸ Keyboard Shortcuts'));

    // Nothing found: said so, and nothing to expand or point at.
    const none = await drawnSearch('zzzz');
    const [noneField] = withRole(none.html, 'combobox');
    assert.equal(noneField.attrs.get('aria-expanded'), 'false');
    assert.equal(noneField.attrs.has('aria-activedescendant'), false);
    assert.equal(withRole(none.html, 'listbox').length, 0);
    assert.equal(textOf(none.html.slice(withRole(none.html, 'status')[0]?.at ?? 0)).trim(), 'No settings match');

    // More than 50: the best 50, and the rest counted.
    const many = await drawnSearch('a');
    assert.ok(many.found.total > RESULT_LIMIT, 'setup: "a" finds more than 50');
    assert.equal(withRole(many.html, 'option').length, RESULT_LIMIT);
    assert.ok(textOf(many.html).includes(`${many.found.total - RESULT_LIMIT} more · keep typing`), 'the rest are not counted');
    assert.equal((await drawnSearch('font')).html.includes('keep typing'), false, 'counted with nothing left out');

    // Nothing typed (or only spaces): the field alone — the window shows the tree.
    for (const blank of ['', '   ']) {
      const empty = await drawnSearch(blank);
      assert.equal(withRole(empty.html, 'combobox')[0].attrs.get('aria-expanded'), 'false', JSON.stringify(blank));
      assert.equal(withRole(empty.html, 'listbox').length + withRole(empty.html, 'status').length, 0, JSON.stringify(blank));
    }

    // What is drawn stronger: the query where the title holds it, else the letters found one by one, else nothing.
    const { matchedParts, foundLabel } = await loadComponent('SettingsSearch.jsx');
    const strong = (title, q) => matchedParts(title, q).filter((p) => p.match).map((p) => p.text);
    assert.deepEqual(matchedParts('Font Size', ' FONT '), [{ text: 'Font', match: true }, { text: ' Size', match: false }]);
    assert.deepEqual(strong('Read Agent Status from the Program (OSC 7501)', 'osc 7501'), ['OSC 7501']);
    assert.deepEqual(strong('Tab Size', 'tsz'), ['T', 'S', 'z']);
    assert.deepEqual(matchedParts('Minimap', 'enabled'), [{ text: 'Minimap', match: false }], 'found by its key, not its title');
    assert.deepEqual(matchedParts('Minimap', ''), [{ text: 'Minimap', match: false }]);
    assert.equal(matchedParts('Tab Size', 'tsz').map((p) => p.text).join(''), 'Tab Size', 'the parts are not the whole title');
    assert.deepEqual([foundLabel(0), foundLabel(1), foundLabel(7)], ['No settings match', '1 result', '7 results']);
  });
});

describe('Settings tree: the tree as drawn', () => {
  test('ST-13: role=tree, 5 categories and 15 pages in order, one Tab stop, the current page alone selected; a closed category hides its pages and takes the Tab stop', async () => {
    const { SettingsTree } = await loadComponent('SettingsTree.jsx');
    const draw = (pageId, expanded) => renderToString(h(SettingsTree, { pageId, expanded, onOpenPage() {}, onToggle() {} }));

    for (const page of SETTINGS_PAGES) {
      const html = draw(page.id, ALL_OPEN);
      assert.equal(withRole(html, 'tree').length, 1, page.id);
      const items = withRole(html, 'treeitem');
      const level = (n) => items.filter((t) => t.attrs.get('aria-level') === String(n));
      assert.deepEqual(level(1).map((t) => t.attrs.get('data-settings-node')), TAXONOMY.map(([id]) => id), `${page.id}: the categories`);
      assert.deepEqual(level(2).map((t) => t.attrs.get('data-settings-node')), TAXONOMY.flatMap(([, , pages]) => pages.map(([id]) => id)), `${page.id}: the pages`);
      assert.ok(level(1).every((t) => t.attrs.get('aria-expanded') === 'true' && !t.attrs.has('aria-selected')), `${page.id}: a category is selectable or closed`);
      assert.deepEqual(items.filter((t) => t.attrs.get('tabindex') === '0').map((t) => t.attrs.get('data-settings-node')), [page.id], `${page.id}: the Tab stop`);
      assert.deepEqual(items.filter((t) => t.attrs.get('aria-selected') === 'true').map((t) => t.attrs.get('data-settings-node')), [page.id], `${page.id}: the selection`);
      assert.ok(items.every((t) => ['0', '-1'].includes(t.attrs.get('tabindex'))), `${page.id}: a node with no tabindex`);
      assert.ok(textOf(html).includes(`${page.categoryTitle}`) && textOf(html).includes(page.title), `${page.id}: its titles`);
    }

    // Editor closed, on one of its pages: its pages are not drawn and the category holds the Tab stop.
    const html = draw('editor.files', withClosed('editor'));
    const items = withRole(html, 'treeitem');
    const editor = items.find((t) => t.attrs.get('data-settings-node') === 'editor');
    assert.equal(editor.attrs.get('aria-expanded'), 'false');
    assert.equal(items.filter((t) => t.attrs.get('aria-level') === '2').length, 13);
    assert.equal(items.some((t) => /^editor\./.test(t.attrs.get('data-settings-node'))), false, 'a closed category draws its pages');
    assert.deepEqual(items.filter((t) => t.attrs.get('tabindex') === '0').map((t) => t.attrs.get('data-settings-node')), ['editor']);
    assert.equal(items.some((t) => t.attrs.get('aria-selected') === 'true'), false, 'a page out of sight is drawn selected');
  });
});

describe('Settings window: the layout wired', () => {
  test('ST-14: the field drives the store, Escape clears it, the trap uses the filter, one page drawn at a time, no scroll-spy, sections or Control heading', async () => {
    const win = read('src/components/common/SettingsWindow.jsx');
    const search = read('src/components/common/SettingsSearch.jsx');
    // The mark and the clearing come together: the field is the search, and Escape on it clears the store's query.
    assert.match(search, /<input\b[^>]*?\{\.\.\.\{ \[SETTINGS_SEARCH\]: '' \}\}[^>]*?role="combobox"/, 'the combobox field is not marked as the search');
    assert.match(
      win,
      /if \(action === 'clearSearch'\) \{\s*e\.preventDefault\(\);\s*setSettingsSearchQuery\(''\);\s*return;\s*\}/,
      "the window's listener does not clear the search on 'clearSearch'"
    );
    assert.match(win, /\}, \[isOpen, setOpen, setSettingsSearchQuery\]\);/);
    // The focus trap counts what Tab can reach, through the exported filter, and has no list of its own.
    assert.match(win, /if \(action === 'trap'\) \{\s*const focusable = focusableIn\(dialogRef\.current\);/);
    assert.equal(/getFocusable|querySelectorAll\(/.test(win), false, 'a focusable list of the window\'s own is left');
    // The left column: the search over the tree, the tree only with nothing typed; the field reads and writes the store.
    assert.match(win, /const searching = query\.trim\(\) !== '';/);
    assert.match(win, /<SettingsSearch\s+inputRef=\{searchRef\}\s+fieldClassName=\{searchFieldClass\}\s+query=\{query\}\s+onQueryChange=\{setSettingsSearchQuery\}\s+found=\{found\}\s+onPick=\{openSettingsResult\}\s*\/>/);
    assert.match(win, /rankSettingsResults\(query, ITEMS, values, \{ bindings, isMac \}\)/);
    assert.match(win, /\{!searching && \(\s*<SettingsTree\s+pageId=\{settingsPage\}/, 'the tree is drawn while searching');
    assert.match(win, /className="w-\[240px\] flex-shrink-0 /, 'the left column is not 240px');
    // The right side: the page's title and its rows alone, Keyboard Shortcuts drawn by KeybindingSettings, unfiltered.
    assert.match(win, /\{contextLabel\(settingsPage\)\}/);
    assert.match(win, /const pageRows = pageItems\(settingsPage, ITEMS, values\);/);
    assert.match(win, /\{settingsPage === KEYBOARD_SHORTCUTS_PAGE \? \(\s*<KeybindingSettings target=\{[^}]*\}[^>]*\/>\s*\) : \(\s*pageRows\.map\(/);
    assert.equal((win.match(/<KeybindingSettings\b/g) ?? []).length, 1);
    assert.equal(/<KeybindingSettings[^>]*\bquery=/.test(win), false, 'the shortcuts page is filtered by the search');
    // A page switch starts at the top.
    assert.match(win, /useEffect\(\(\) => \{\s*if \(pageRef\.current\) pageRef\.current\.scrollTop = 0;\s*\}, \[settingsPage\]\);/);
    // Gone: the scroll-spy, the five sections and the Control heading.
    for (const [gone, why] of [
      [/IntersectionObserver/, 'the scroll-spy'],
      [/\bSECTIONS\b/, 'the section list'],
      [/subsection/, 'the Control heading'],
      [/data-section=/, 'the section blocks'],
      [/setActiveSection|activeSection/, 'the scroll-spy state'],
    ]) {
      assert.equal(gone.test(win), false, `${why} is still in SettingsWindow.jsx`);
    }
    for (const mac of [true, false]) {
      const rows = await rowsOn(mac);
      assert.deepEqual(rows.filter((r) => 'subsection' in r).map((r) => r.id), [], `mac ${mac}: a row keeps its subsection`);
      // Each row keeps its old section (other suites read it).
      assert.deepEqual([...new Set(rows.map((r) => r.section))].sort(), ['editor', 'files', 'terminal', 'workbench'], `mac ${mac}: the sections`);
    }
  });
});

describe('Settings window: the row a result opened is marked', () => {
  test('ST-15: data-setting-row and data-keybinding-row after the class; only the target marked; scrolled to, unmarked after 2000 ms, and no fade under either reduced-motion switch', async () => {
    const win = read('src/components/common/SettingsWindow.jsx');
    // A setting row: the class first (the render suite finds rows by '<div class="py-3 px-1'), then its id and the mark.
    assert.match(
      win,
      /<div\s+className=\{cn\('py-3 px-1 [^']*', target && 'settings-target'\)\}\s+data-setting-row=\{item\.id\}\s+data-settings-target=\{target \? '' : undefined\}\s*>/
    );
    assert.match(win, /target=\{highlight\?\.kind === 'setting' && highlight\.id === item\.id\}/);
    assert.match(win, /<KeybindingSettings target=\{highlight\?\.kind === 'shortcut' \? highlight\.id : null\} \/>/);

    // A shortcut row, drawn: only the target marked, and every row still starting with its class.
    const { KeybindingSettings } = await loadComponent('KeybindingSettings.jsx');
    const platform = { isMac: false, isWindows: true };
    const rowsIn = (html) => tagsOf(html).filter((t) => t.attrs.has('data-keybinding-row'));
    const marked = renderToString(h(KeybindingSettings, { platform, target: 'zoom-in' }));
    const rows = rowsIn(marked);
    assert.equal(rows.length, configurableCommands().length, 'a command without a row');
    assert.ok(rows.every((r) => marked.startsWith('<div class="py-1.5 border-b', r.at)), 'a row no longer starts with its class (SW-15 finds rows by it)');
    const targets = tagsOf(marked).filter((t) => t.attrs.has('data-settings-target'));
    assert.deepEqual(targets.map((t) => t.attrs.get('data-keybinding-row')), ['zoom-in']);
    assert.ok(targets[0].attrs.get('class').split(' ').includes('settings-target'), 'the target has no highlight class');
    assert.equal(rows.filter((r) => r.attrs.get('class').split(' ').includes('settings-target')).length, 1);
    for (const target of [null, 'no-such-command']) {
      const plain = renderToString(h(KeybindingSettings, { platform, target }));
      assert.equal(/data-settings-target|settings-target/.test(plain), false, `marked with target ${target}`);
    }

    // The effect: scrolled into view, the mark taken off after 2000 ms — that mark only — and off when the window closes.
    assert.equal(await exported('SETTINGS_HIGHLIGHT_MS'), 2000);
    assert.match(win, /pageRef\.current\?\.querySelector\('\[data-settings-target\]'\)\?\.scrollIntoView\?\.\(\{ block: 'center' \}\);/);
    assert.match(win, /const timer = setTimeout\(\(\) => clearSettingsHighlight\(highlight\), SETTINGS_HIGHLIGHT_MS\);\s*return \(\) => clearTimeout\(timer\);\s*\}, \[isOpen, highlight, clearSettingsHighlight\]\);/);
    assert.match(win, /if \(!isOpen\) \{\s*clearSettingsHighlight\(highlight\);\s*return undefined;\s*\}/);
    assert.equal(/behavior: 'smooth'/.test(win), false, 'a smooth scroll moves under Reduce Motion');

    // The look: a colour, faded in 150 ms at most; no fade at all under either reduced-motion switch.
    const css = read('src/styles/index.css');
    assert.match(css, /\n\.settings-target \{\s*background-color: var\(--vsc-[a-z-]+\);\s*\}/);
    const fade = /\n\[data-setting-row\],\n\[data-keybinding-row\] \{\s*transition: background-color (\d+)ms [a-z-]+;\s*\}/.exec(css);
    assert.ok(fade && Number(fade[1]) <= 150, 'the mark does not fade as a colour of 150 ms or less');
    const os = [...css.matchAll(/@media \(prefers-reduced-motion: reduce\) \{([\s\S]*?)\n\}\n/g)].map((m) => m[1]).join('\n');
    assert.match(os, /\[data-setting-row\],\s*\[data-keybinding-row\] \{\s*transition-property: none !important;\s*\}/, 'the OS switch leaves the fade');
    assert.match(css, /\n:root\.reduce-motion \[data-setting-row\],\n:root\.reduce-motion \[data-keybinding-row\] \{\s*transition-property: none !important;\s*\}/, 'the Reduce Motion setting leaves the fade');
  });
});

describe('Settings tree: what needs a person is written down', () => {
  test('ST-16: H37 beside H28 and V88 after V87 list the tree by mouse and keyboard, the result list, Reduce Motion, Escape, the screen reader and the page kept, each not performed yet', () => {
    const guide = read('docs/guide/settings-and-themes.md');
    const h28 = guide.indexOf('- **H28** —');
    const at = guide.indexOf('- **H37** —');
    assert.ok(h28 >= 0 && at > h28, 'H37 is not after H28 in docs/guide/settings-and-themes.md');
    const end = guide.indexOf('\n\n', at);
    const h37 = guide.slice(at, end < 0 ? undefined : end).replace(/\s+/g, ' ');

    const verification = read('WINDOWS_VERIFICATION.md');
    const v87 = verification.indexOf('\n### V87 — ');
    const v = verification.indexOf('\n### V88 — ');
    assert.ok(v87 >= 0 && v > v87, 'V88 is not after V87 in WINDOWS_VERIFICATION.md');
    const next = verification.slice(v + 1).search(/\n#{2,3} /);
    const v88 = verification.slice(v, next < 0 ? undefined : v + 1 + next).replace(/\s+/g, ' ');
    assert.match(v88, /^ ### V88 — [^\n]*docs\/guide\/settings-and-themes\.md[^\n]*H37\)/, 'V88 does not point at H37');
    for (let step = 1; step <= 8; step += 1) assert.ok(v88.includes(`**V88-${step} (`), `V88 has no step V88-${step}`);

    for (const [name, text] of [['H37', h37], ['V88', v88]]) {
      for (const [what, pattern] of [
        ['the tree with the mouse', /click each category: it closes and opens again, and the page (?:on the right )?stays/i],
        ['the tree with the keyboard', /Home and End|Home, End/],
        ['Up and Down wrapping', /Down on the last result selects the first,? (?:and )?Up on the first the last/],
        ['Enter and a click opening the page', /Enter opens the selected result's page[\s\S]*a click on another result does the same/],
        ['the mark of about 2 seconds', /marks (?:its|the) row for about 2 seconds/],
        ['Reduce Motion marking without the fade', /Reduce Motion[\s\S]*marked and unmarked at once, with no fade/],
        ['Escape clearing, then closing', /press Escape: the field is empty[\s\S]*Escape again[\s\S]*closes/],
        ['the screen reader on the combobox and its options', /read as a combo box named \*Search settings\*[\s\S]*Up and Down read each result's title and (?:its )?\*Category ▸ Page\*/],
        ['the page kept on reopening', /close the window and open it again: \*?Editor ▸ Files\*?[\s\S]*Terminal ▸ Appearance/],
        ['not performed', /\*\*Not performed yet\.\*\*/],
      ]) {
        assert.match(text, pattern, `${name} does not list ${what}`);
      }
    }
  });
});

/** Every file under `dir` (a path from the repository root) whose name ends in one of `endings`, sorted. */
function filesUnder(dir, endings) {
  const found = [];
  const walk = (rel) => {
    for (const entry of readdirSync(new URL(`../../${rel}/`, import.meta.url), { withFileTypes: true })) {
      const at = `${rel}/${entry.name}`;
      if (entry.isDirectory()) walk(at);
      else if (endings.some((ending) => entry.name.endsWith(ending))) found.push(at);
    }
  };
  walk(dir);
  return found.sort();
}

/**
 * The code of a .js or .jsx file as esbuild reads it, without a single
 * comment and with every string, template and JSX text spelled out: '▸'
 * and &#9656; are a ▸ here. What is left that can hold 'Settings ▸' is what
 * the app can show. Whitespace is minified because a plain transform keeps
 * some comments (one in an object literal, as settingsStore.js has); legal
 * comments are dropped too. Names and strings are left as written.
 */
function jsWithoutComments(source, file) {
  return transformSync(source, {
    loader: file.endsWith('.jsx') ? 'jsx' : 'js',
    charset: 'utf8',
    legalComments: 'none',
    minifyWhitespace: true,
    sourcefile: file,
  }).code;
}

const RUST_ESCAPE = { n: '\n', r: '\r', t: '\t', '\\': '\\', '0': '\0', "'": "'", '"': '"' };

/**
 * The string literals of Rust source, each `{ line, value }` with its escapes
 * decoded (\u{25b8} is a ▸; a backslash at a line's end drops the break and
 * the next line's indent): "…", b"…" and c"…", and raw r"…", r#"…"#. Never a
 * comment (line comments, doc comments, and block comments, which nest), a
 * char literal such as '"' or a lifetime such as 'a.
 */
function rustStrings(source) {
  const strings = [];
  const ident = /[\p{L}\p{N}_]/u;
  const charLiteral = /'(?:\\u\{[0-9a-fA-F_]+\}|\\x[0-9a-fA-F]{2}|\\.|[^\\'\n])'/uy;
  let i = 0;
  let line = 1;
  const quoted = () => {
    // At the opening ": read to the closing one, decoding as Rust does.
    const start = line;
    let value = '';
    i += 1;
    while (i < source.length && source[i] !== '"') {
      const c = source[i];
      if (c === '\n') line += 1;
      if (c !== '\\') {
        value += c;
        i += 1;
        continue;
      }
      const next = source[i + 1];
      if (next === '\n') {
        i += 1;
        while (/\s/.test(source[i] ?? '')) {
          if (source[i] === '\n') line += 1;
          i += 1;
        }
      } else if (next === 'u') {
        const close = source.indexOf('}', i);
        value += String.fromCodePoint(parseInt(source.slice(i + 3, close).replace(/_/g, ''), 16));
        i = close + 1;
      } else if (next === 'x') {
        value += String.fromCharCode(parseInt(source.slice(i + 2, i + 4), 16));
        i += 4;
      } else {
        value += RUST_ESCAPE[next] ?? next;
        i += 2;
      }
    }
    i += 1;
    strings.push({ line: start, value });
  };
  while (i < source.length) {
    const c = source[i];
    if (c === '\n') {
      line += 1;
      i += 1;
    } else if (c === '/' && source[i + 1] === '/') {
      while (i < source.length && source[i] !== '\n') i += 1;
    } else if (c === '/' && source[i + 1] === '*') {
      let depth = 0;
      do {
        if (source[i] === '/' && source[i + 1] === '*') {
          depth += 1;
          i += 2;
        } else if (source[i] === '*' && source[i + 1] === '/') {
          depth -= 1;
          i += 2;
        } else {
          if (source[i] === '\n') line += 1;
          i += 1;
        }
      } while (depth > 0 && i < source.length);
    } else if (c === '"') {
      quoted();
    } else if (c === "'") {
      charLiteral.lastIndex = i;
      i += charLiteral.test(source) ? charLiteral.lastIndex - i : 1;
    } else if (ident.test(c)) {
      const start = i;
      while (i < source.length && ident.test(source[i])) i += 1;
      const word = source.slice(start, i);
      const raw = /^(#*)"/.exec(source.slice(i, i + 64));
      if ((word === 'r' || word === 'br' || word === 'cr') && raw) {
        const close = `"${raw[1]}`;
        const from = i + raw[0].length;
        const end = source.indexOf(close, from);
        const value = source.slice(from, end < 0 ? undefined : end);
        strings.push({ line, value });
        line += value.split('\n').length - 1;
        i = end < 0 ? source.length : end + close.length;
      } else if ((word === 'b' || word === 'c') && source[i] === '"') {
        quoted();
      }
    } else {
      i += 1;
    }
  }
  return strings;
}

/**
 * Every NexTerm Settings path in `text` (a file's code or one string's
 * value), each with where it leads: `{ line, path, where }`.
 */
function messagePaths(text, line, rows) {
  return settingsPathsIn(text).ours.map(({ path }) => ({ line, path, where: resolveSettingsPath(path, rows) }));
}

describe('Settings tree: the app names every setting by its place in the tree', () => {
  test('ST-17: every NexTerm Settings path in a string of src/ or of the Rust sources leads to a page of the tree (comments left out, escapes read)', async () => {
    const rows = await rowsOn(true);

    // The readers themselves, on code written here.
    const js = jsWithoutComments(
      [
        "// 'Settings ▸ Terminal ▸ Control' in a comment",
        '/* Settings ▸ Terminal ▸ Clipboard */ /*! Settings ▸ Terminal ▸ Appearance */',
        'export const d = { /** Settings ▸ Terminal ▸ Control (in an object) */ x: [/* Settings ▸ Terminal */ 1] };',
        "export const a = f(/* Settings ▸ Terminal ▸ Shell */ 'off (Settings \\u25b8 Automation \\u25b8 Control)');",
        'export const b = `or yours in Settings ▸ Automation ▸ User Commands.`;',
        'export const c = <p title="Settings &#9656; Editor ▸ Files">see Settings ▸ Terminal ▸ Scrollback</p>;',
      ].join('\n'),
      'sample.jsx'
    );
    const jsPaths = messagePaths(js, null, rows);
    assert.deepEqual(
      jsPaths.map((p) => p.where.page ?? p.where.why),
      ['automation.control', 'automation.userCommands', 'editor.files', 'terminal.scrollback'],
      `the .js reader found ${JSON.stringify(jsPaths.map((p) => p.path.slice(0, 40)))}`
    );
    const rust = rustStrings(
      [
        '// "Settings ▸ Terminal ▸ Control" in a comment',
        '/* outer /* "Settings ▸ Terminal ▸ Clipboard" */ still a comment */',
        '/// "Settings ▸ Terminal ▸ Appearance" in a doc comment',
        "fn f<'a>(x: &'a str) -> char { let q = '\"'; let e = '\\''; let u = '\\u{25b8}';",
        '    let s = "off (Settings \\u{25b8} Automation \\u{25b8} Control)";',
        '    let r = r#"raw "Settings ▸ Editor ▸ Files" here"#;',
        '    let w = "Settings ▸ \\',
        '             Terminal ▸ Scrollback"; r#type; q }',
      ].join('\n')
    );
    assert.deepEqual(
      rust,
      [
        { line: 5, value: 'off (Settings ▸ Automation ▸ Control)' },
        { line: 6, value: 'raw "Settings ▸ Editor ▸ Files" here' },
        { line: 7, value: 'Settings ▸ Terminal ▸ Scrollback' },
      ],
      'the Rust reader'
    );
    assert.ok(messagePaths('is off (Settings ▸ Terminal ▸ Control)', 1, rows)[0].where.why, 'an old path resolved');
    assert.ok(messagePaths('is off (Settings ▸ Terminal)', 1, rows)[0].where.why, 'an old category-only path resolved');

    // The app.
    const found = [];
    for (const file of filesUnder('src', ['.js', '.jsx'])) {
      for (const p of messagePaths(jsWithoutComments(read(file), file), null, rows)) found.push({ file, ...p });
    }
    for (const file of [...filesUnder('src-tauri/src', ['.rs']), ...filesUnder('src-tauri/cli/src', ['.rs'])]) {
      for (const { line, value } of rustStrings(read(file))) {
        for (const p of messagePaths(value, line, rows)) found.push({ file, ...p });
      }
    }
    const at = (p) => `${p.file}${p.line ? `:${p.line}` : ''}`;
    const unresolved = found.filter((p) => p.where.why).map((p) => `${at(p)}: ${p.where.why} — ${p.path.slice(0, 90)}`);
    assert.deepEqual(unresolved, [], `${unresolved.length} of ${found.length} Settings paths in the app lead nowhere`);

    // 14 when this was written (10 in the strings of src/, 4 in Rust strings): a reader that finds none is not checking anything.
    const inRust = found.filter((p) => p.file.endsWith('.rs')).length;
    assert.ok(found.length - inRust >= 10, `only ${found.length - inRust} Settings paths found in the strings of src/`);
    assert.ok(inRust >= 4, `only ${inRust} Settings paths found in the Rust strings`);
    const readIn = (file) => found.filter((p) => p.file === file && p.where.page === 'automation.control').length;
    assert.ok(readIn('src-tauri/cli/src/transport/mod.rs') >= 1, 'nexterm-cli\'s NOT_RUNNING was not read');
    // The control server's refusals spell the arrow \u{25b8}, and so do the mock's copies (\u25b8): read through the escapes.
    assert.equal(readIn('src-tauri/src/control/server.rs'), 2, 'the control server\'s two refusals were not read as Automation ▸ Control');
    assert.equal(readIn('src/lib/ipc.js'), 2, 'the mock backend\'s two refusals were not read as Automation ▸ Control');
  });
});

describe('Settings tree: Workbench ▸ Updates (B7)', () => {
  test("ST-18: 'update', 'updates', 'auto-update' and the settingKey find the Updates row first, on its page, on both platforms", async () => {
    for (const mac of [true, false]) {
      const rows = await rowsOn(mac);
      for (const query of ['update', 'Update', '  UPDATE ', 'updates', 'auto-update', 'update.mode']) {
        const { results } = rankSettingsResults(query, rows, SETTINGS_DEFAULTS, { isMac: mac });
        assert.ok(results.length > 0, `${query}: nothing found`);
        assert.deepEqual(
          [results[0].kind, results[0].id, results[0].pageId, results[0].context],
          ['setting', 'updateMode', 'workbench.updates', 'Workbench ▸ Updates'],
          `${mac ? 'macOS' : 'Windows/Linux'}, ${JSON.stringify(query)}: first is ${results[0].id}`
        );
      }
      // 'update' is a title prefix: no other row or command ranks with it.
      const { results } = rankSettingsResults('update', rows, SETTINGS_DEFAULTS, { isMac: mac });
      assert.equal(results[0].tier, TIER.TITLE_PREFIX);
      assert.equal(results.filter((r) => r.tier <= TIER.TITLE_PREFIX).length, 1, 'another title starts with "update"');
    }
  });

  test('ST-19: the Updates row — a select of Off, Check and Install, a description per mode, and the line about this build read from update_status; the window asks for it and hands the row its value', async () => {
    const { UPDATE_MODE_OPTIONS, UPDATE_MODES } = await import('../../src/lib/updateMode.js');
    const { mockBridge, updateStatus } = await import('../../src/lib/ipc.js');
    const buildItems = await exported('buildItems');
    const rowFor = (updates) => buildItems('', [], '', null, { mac: false, updates }).find((r) => r.id === 'updateMode');

    const row = rowFor(null);
    assert.ok(row, 'no Updates row');
    assert.equal(buildItems('', [], '').filter((r) => r.key === 'updateMode').length, 1, 'one row for the setting');
    assert.deepEqual(
      [row.section, row.key, row.settingKey, row.title, row.control],
      ['workbench', 'updateMode', 'update.mode', 'Updates', 'select']
    );
    assert.deepEqual(row.options, [
      { value: 'off', label: 'Off' },
      { value: 'check', label: 'Check' },
      { value: 'install', label: 'Install' },
    ]);
    assert.deepEqual(row.options.map((o) => o.value), [...UPDATE_MODES]);
    assert.ok(row.options.every((o, i) => o !== UPDATE_MODE_OPTIONS[i]), 'the row hands out its own option objects');
    assert.ok(row.options.some((o) => o.value === SETTINGS_DEFAULTS.updateMode), 'the default is one of the options');
    assert.deepEqual(pageItems('workbench.updates', [row], SETTINGS_DEFAULTS).map((r) => r.id), ['updateMode']);

    // A description per mode, and Q2's restart rule, in the row's words.
    const words = row.description;
    for (const said of [
      /auto-update/,
      /Off: nothing is asked at startup or later; Check for Updates… still checks when you ask\./,
      /Check: once 30 seconds after NexTerm starts and once a day while it runs;/,
      /nothing is downloaded until you choose it\./,
      /Install: the same checks, and a newer version is downloaded in the background; you are then told to restart to finish updating\./,
      /restarts only after Restart Now — never on its own, and not when you quit\./,
    ]) {
      assert.match(words, said);
    }

    // The line about this build: none while unknown or for a copy NexTerm
    // updates itself; said when it never checks or is updated by hand.
    const configured = (kind, target) => ({ kind, in_app: ['app', 'nsis', 'msi', 'appimage'].includes(kind), configured: true, target, state: 'idle' });
    assert.equal(rowFor(null).description, words, 'unknown: no line');
    for (const kind of ['app', 'nsis', 'msi', 'appimage']) {
      assert.equal(rowFor(configured(kind, `x-${kind}`)).description, words, `${kind}: updated in the app, no line`);
    }
    const notConfigured = rowFor({ kind: 'app', in_app: true, configured: false, target: 'darwin-aarch64-app', state: 'idle' }).description;
    assert.match(notConfigured, /This build was made without an update key, so it never checks for updates and Check for Updates… says so; the choice is kept for a build that has one\.$/);
    assert.match(rowFor(configured('app', null)).description, /NexTerm publishes no updates for this system, so this copy never checks for them\.$/);
    for (const [kind, start] of [
      ['deb', 'This copy was installed from the .deb package'],
      ['rpm', 'This copy was installed from the .rpm package'],
      ['portable', 'This copy is the portable zip'],
      ['unknown', 'This copy is not one NexTerm installed (a build from source, for example)'],
    ]) {
      const line = rowFor(configured(kind, 'linux-x86_64')).description.slice(words.length);
      assert.equal(line, ` ${start}, which NexTerm does not update itself: a newer version is told with its download page, and Install works as Check.`, kind);
    }

    // Through the run-2 wrapper: the shipped build (the mock's default) is not configured.
    mockBridge.resetUpdates();
    const shipped = await updateStatus();
    assert.equal(shipped.configured, false, 'the mock starts as the shipped build');
    assert.match(rowFor(shipped).description, /without an update key/);
    mockBridge.updateFacts = { kind: 'portable', configured: true };
    try {
      assert.match(rowFor(await updateStatus()).description, /This copy is the portable zip, which NexTerm does not update itself/);
    } finally {
      mockBridge.resetUpdates();
    }

    // The window asks update_status when it opens, hands the answer to the rows, and the row its value.
    const src = read('src/components/common/SettingsWindow.jsx');
    assert.match(src, /updateStatus\(\)\.then\(\s*\(answer\) => \{\s*if \(!cancelled && answer && typeof answer === 'object'\) setUpdates\(answer\);/);
    assert.match(src, /buildItems\(monoPlaceholder, detectedShells, homeDir, keepAwake, \{ updates \}\),\s*\[monoPlaceholder, detectedShells, homeDir, keepAwake, updates\]/);
    assert.match(src, /const updateMode = useSettingsStore\(\(s\) => s\.updateMode\);/);
    assert.match(src, /const values = \{[^}]*\n    updateMode,\n/);
  });
});
