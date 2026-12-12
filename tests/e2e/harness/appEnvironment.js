/**
 * The e2e harness's view of the running app.
 *
 * This is a FAÇADE, not a re-implementation: every method below delegates to
 * the same store the UI calls, over the same browser IPC mock the app uses
 * when it runs outside Tauri. An earlier version of this file was a parallel
 * app of its own — deleting `src/stores/terminalStore.js` outright left the
 * whole suite green, because nothing here imported it. The names are kept so
 * the test files did not have to change; what they exercise did.
 *
 * Two shapes have to be bridged:
 *
 *  - The stores update immutably (`set(state => ...)` hands back new objects),
 *    while the tests hold a reference and read it after awaiting. So tabs are
 *    handed out as LIVE VIEWS that re-read the store by id on every property
 *    access — see `liveView`.
 *  - The stores are module singletons, but each test builds a fresh
 *    `AppEnvironment`. The constructor resets the stores and the mock
 *    backend, so cases stay independent.
 */

import { useTerminalStore } from '../../../src/stores/terminalStore.js';
import { useEditorStore, registerEditorBridge } from '../../../src/stores/editorStore.js';
import { useSettingsStore } from '../../../src/stores/settingsStore.js';
import { usePathDropStore } from '../../../src/stores/pathDropStore.js';
import { useToastStore } from '../../../src/stores/toastStore.js';
import { mockBridge } from '../../../src/lib/ipc.js';
import { attachOutput, resetPtyOutputBus } from '../../../src/lib/ptyOutputBus.js';
import { buildPaletteGroups } from '../../../src/lib/paletteItems.js';
import { copyDiagnosticsAndConfirm } from '../../../src/lib/diagnosticsReport.js';
import { DEFAULT_PROJECT_FILES } from '../../../src/lib/constants.js';
import { getLanguageFromPath } from '../../../src/lib/utils.js';

// --- Node has no localStorage; the stores guard for that, but persisting for
// real exercises the save/restore path the app actually runs. ---------------
if (typeof globalThis.localStorage === 'undefined' || globalThis.localStorage === null) {
  const backing = new Map();
  globalThis.localStorage = {
    getItem: (k) => (backing.has(k) ? backing.get(k) : null),
    setItem: (k, v) => backing.set(k, String(v)),
    removeItem: (k) => backing.delete(k),
    clear: () => backing.clear(),
    key: (i) => Array.from(backing.keys())[i] ?? null,
    get length() {
      return backing.size;
    },
  };
}

/**
 * A stand-in for one store-owned object (a terminal or editor tab) that
 * always reflects the store's CURRENT copy of it. `read()` re-resolves it by
 * id on each access, so `const tab = app.getActiveTerminalTab()` stays correct
 * after the store has replaced `tab` several times over.
 */
function liveView(read) {
  return new Proxy(
    {},
    {
      get: (_t, prop) => {
        const target = read();
        if (!target) return undefined;
        const value = target[prop];
        return typeof value === 'function' ? value.bind(target) : value;
      },
      has: (_t, prop) => {
        const target = read();
        return target ? prop in target : false;
      },
      ownKeys: () => {
        const target = read();
        return target ? Reflect.ownKeys(target) : [];
      },
      getOwnPropertyDescriptor: (_t, prop) => {
        const target = read();
        if (!target) return undefined;
        const desc = Reflect.getOwnPropertyDescriptor(target, prop);
        return desc ? { ...desc, configurable: true } : undefined;
      },
    }
  );
}

/**
 * Record every command that reaches the mock backend.
 *
 * The wrapper goes on the singleton itself, not on the harness's own handle,
 * because the calls worth asserting on are the ones the STORES make —
 * `closeTab`'s `pty_kill`, `saveFile`'s `fs_write_file`. `src/lib/ipc.js`
 * resolves `mockBridge.invoke` per call, so patching the instance sees them
 * all, and production code carries no test scaffolding.
 */
function installRecorder(bridge) {
  if (bridge.__ntRecorder) return;
  const original = bridge.invoke.bind(bridge);
  bridge.__ntCalls = [];
  bridge.invoke = (command, args = {}) => {
    bridge.__ntCalls.push({ command, args, at: Date.now() });
    return original(command, args);
  };
  bridge.__ntRecorder = true;
}

/** The mock backend, plus the call log and the fields tests reach into. */
class RecordingBridge {
  constructor(bridge) {
    this.bridge = bridge;
  }

  get calls() {
    return this.bridge.__ntCalls;
  }

  get files() {
    return this.bridge.files;
  }

  get directories() {
    return this.bridge.directories;
  }

  get ptySessions() {
    return this.bridge.ptySessions;
  }

  async invoke(command, args = {}) {
    return this.bridge.invoke(command, args);
  }

  listen(event, callback) {
    return this.bridge.listen(event, callback);
  }

  emit(event, payload) {
    return this.bridge.emit(event, payload);
  }

  /** Every `invoke` of `command` so far, oldest first. */
  getCalls(command) {
    return this.calls.filter((c) => c.command === command);
  }
}

/** Put the mock backend back to a just-launched state. */
function resetBridge(bridge) {
  installRecorder(bridge);
  bridge.__ntCalls.length = 0;
  bridge.sessionCounter = 1;
  bridge.ptySessions.clear();
  bridge.eventListeners.clear();
  bridge.files = new Map(Object.entries(DEFAULT_PROJECT_FILES));
  bridge.directories = new Set(['/workspace', '/workspace/src', '/workspace/tests']);
}

export class AppEnvironment {
  /** session id -> everything its terminal has been handed (see `terminalOutput`). */
  #screens = new Map();

  constructor() {
    // Drop the previous case's listeners and pending persist timer before the
    // backend forgets the sessions those listeners were about.
    try {
      useTerminalStore.getState().dispose();
      useEditorStore.getState().dispose();
    } catch (_) {
      // first construction — nothing attached yet
    }
    globalThis.localStorage.clear();
    resetBridge(mockBridge);

    useTerminalStore.setState({
      tabs: [],
      activeTabId: null,
      cwd: '/workspace',
      isInitialized: false,
      savedGroups: [],
      savedWorkspaces: [],
      workspaceName: 'Default',
    });
    useEditorStore.setState({
      tabs: [],
      activeTabId: null,
      fileTree: [],
      rootPath: '/workspace',
      expandedFolders: new Set(['/workspace']),
      pendingClose: null,
      pendingOverwrite: null,
    });
    // The editor's placement too (sibling B: it lives on the workbench): no
    // editor leaf, no `editorPaneId`, nothing waiting for a restore, and the
    // real editor bridge back in place of any a case installed. Left as they
    // were, the leaves held the last case's tab ids.
    registerEditorBridge();
    useTerminalStore.getState().clearEditorLeaves();
    useSettingsStore.setState({
      isCommandPaletteOpen: false,
      commandPaletteMode: 'all',
    });
    // No pane is highlighted for a drop of files a previous case left mid-drag.
    usePathDropStore.setState({ target: null });

    this.ipc = new RecordingBridge(mockBridge);

    // The app is dark-only — light mode was removed, so these are constants
    // and there is deliberately no setTheme/toggleTheme to call.
    this.theme = 'dark';
    this.monacoTheme = 'nexterm-dark';
  }

  get terminal() {
    return useTerminalStore.getState();
  }

  get editor() {
    return useEditorStore.getState();
  }

  async initialize() {
    // The output bus is a module singleton as well, and `resetBridge` took
    // its `pty-output` listener away with every other one: left alone it
    // stayed "started" and heard nothing from the second case on. Reset, it
    // is started again by the store's bootstrap, as it is when the app starts.
    await resetPtyOutputBus();
    await this.terminal.init();
    await this.editor.init();
  }

  destroy() {
    this.terminal.dispose();
    this.editor.dispose();
  }

  // --- TERMINAL ------------------------------------------------------------

  /** Live views of every terminal tab, in store order. */
  get terminalTabs() {
    return this.terminal.tabs.map((t) => this.#liveTab(t.id));
  }

  get activeTerminalTabId() {
    return this.terminal.activeTabId;
  }

  #liveTab(tabId) {
    return liveView(() => useTerminalStore.getState().tabs.find((t) => t.id === tabId) || null);
  }

  getActiveTerminalTab() {
    const tab = this.terminal.getActiveTab();
    return tab ? this.#liveTab(tab.id) : null;
  }

  async createTerminalTab(title = null) {
    const tab = await this.terminal.createTab(title);
    return tab ? this.#liveTab(tab.id) : null;
  }

  switchTerminalTab(tabId) {
    if (!this.terminal.tabs.some((t) => t.id === tabId)) {
      throw new Error(`Terminal tab not found: ${tabId}`);
    }
    this.terminal.switchTab(tabId);
  }

  async closeTerminalTab(tabId) {
    await this.terminal.closeTab(tabId);
  }

  #terminalTab(tabId) {
    const targetId = tabId || this.terminal.activeTabId;
    const tab = this.terminal.tabs.find((t) => t.id === targetId);
    if (!tab) throw new Error(`Terminal tab not found: ${targetId}`);
    return tab;
  }

  /**
   * Everything a terminal's shell has printed, as the terminal is handed it:
   * through the output bus (src/lib/ptyOutputBus.js), the way a TerminalView
   * gets it. The first read attaches, which hands over what the bus kept
   * while nothing showed the tab, as showing it for the first time does;
   * from then on the harness is that terminal's screen. Raw, escape
   * sequences and all — there is no terminal emulator here.
   */
  terminalOutput(tabId = null) {
    const { sessionId } = this.#terminalTab(tabId);
    let screen = this.#screens.get(sessionId);
    if (!screen) {
      screen = { text: '' };
      this.#screens.set(sessionId, screen);
      attachOutput(sessionId, (data) => {
        screen.text += data;
      });
    }
    return screen.text;
  }

  /**
   * Type a command at a terminal's prompt and press Enter, the way the user
   * does: through `writeRaw`, as every key goes. The mock shell runs a line
   * inside the write that sends it, so once that write is done its start
   * (OSC 133 "C"), its output and its end ("D") have all arrived.
   *
   * Returns what there is to see of it: `output`, what the shell printed for
   * it (see `terminalOutput`); `exitCode`, the verdict the tab now carries —
   * what the tab strip and the status bar read; and `sawRunning`, whether
   * the tab read as running while the command ran.
   */
  async runTerminalCommand(commandText, tabId = null) {
    const { id } = this.#terminalTab(tabId);
    const shownBefore = this.terminalOutput(id).length;
    let sawRunning = false;
    const stop = useTerminalStore.subscribe((state) => {
      if (state.tabs.find((t) => t.id === id)?.running) sawRunning = true;
    });
    try {
      await this.terminal.writeRaw(id, `${commandText}\r`);
    } finally {
      stop();
    }
    return {
      output: this.terminalOutput(id).slice(shownBefore),
      exitCode: this.terminal.tabs.find((t) => t.id === id)?.lastExitCode ?? null,
      sawRunning,
    };
  }

  // --- MONACO EDITOR -------------------------------------------------------

  get editorTabs() {
    return this.editor.tabs.map((t) => this.#liveEditorTab(t.id));
  }

  get activeEditorTabId() {
    return this.editor.activeTabId;
  }

  #liveEditorTab(tabId) {
    return liveView(() => useEditorStore.getState().tabs.find((t) => t.id === tabId) || null);
  }

  /**
   * `useEditorStore.openFile` swallows a read failure and returns null so the
   * UI does not crash on a file that vanished; the harness surfaces it so the
   * boundary cases can assert on the backend's own error.
   */
  async openFile(filePath) {
    const already = this.editor.tabs.some((t) => t.filePath === filePath);
    if (!already) {
      await this.ipc.invoke('fs_read_file', { path: filePath });
    }
    const tab = await this.editor.openFile(filePath);
    if (!tab) throw new Error(`File not found: ${filePath}`);
    return this.#liveEditorTab(tab.id);
  }

  editBuffer(tabId, newContent) {
    if (!this.editor.tabs.some((t) => t.id === tabId)) {
      throw new Error(`Editor tab not found: ${tabId}`);
    }
    this.editor.editBuffer(tabId, newContent);
  }

  async saveFile(tabId = null) {
    const targetId = tabId || this.editor.activeTabId;
    if (!this.editor.tabs.some((t) => t.id === targetId)) {
      throw new Error('No active editor tab to save');
    }
    await this.editor.saveFile(targetId);
  }

  closeEditorTab(tabId) {
    this.editor.closeTab(tabId);
  }

  getActiveEditorTab() {
    const tab = this.editor.getActiveTab();
    return tab ? this.#liveEditorTab(tab.id) : null;
  }

  /** The language Monaco is handed for a path — same rule the editor uses. */
  languageFor(filePath) {
    return getLanguageFromPath(filePath);
  }

  // --- EXPLORER ------------------------------------------------------------

  /** The nested tree, exactly as `fs_read_dir` returns it. */
  get explorerTree() {
    return this.editor.fileTree;
  }

  get expandedFolders() {
    return this.editor.expandedFolders;
  }

  async refreshExplorer() {
    await this.editor.refreshExplorer();
    return this.editor.fileTree;
  }

  toggleFolder(folderPath) {
    this.editor.toggleFolder(folderPath);
  }

  // --- COMMAND PALETTE (⌘K) ------------------------------------------------

  get paletteOpen() {
    return useSettingsStore.getState().isCommandPaletteOpen;
  }

  get paletteQuery() {
    return this._paletteQuery || '';
  }

  openCommandPalette(mode = 'all') {
    this._paletteQuery = '';
    useSettingsStore.getState().setCommandPaletteOpen(true, mode);
  }

  closeCommandPalette() {
    this._paletteQuery = '';
    useSettingsStore.getState().setCommandPaletteOpen(false);
  }

  /**
   * What the palette would show for `query`, flattened into the two groups the
   * tests name. Backed by `src/lib/paletteItems.js` — the same call the
   * component makes. Whether an error toast is up is read off the toast
   * store, as the component reads it, so Dismiss Error Toasts is listed only
   * then (follow-up item 2, TC-PAL-03).
   */
  searchPalette(query) {
    this._paletteQuery = query;
    const groups = buildPaletteGroups({
      fileTree: this.editor.fileTree,
      query,
      mode: useSettingsStore.getState().commandPaletteMode,
      errorToasts: useToastStore.getState().toasts.some((t) => t.kind === 'error'),
    });
    const itemsOf = (label) => groups.find((g) => g.label === label)?.items || [];
    return { files: itemsOf('files'), commands: itemsOf('commands') };
  }

  /** Run one palette row, mirroring `CommandPalette`'s dispatch. */
  async executePaletteItem(item) {
    this.closeCommandPalette();
    if (!item) return null;
    if (item.type === 'file') {
      return this.openFile(item.path);
    }
    switch (item.command) {
      case 'new_terminal': {
        const tab = await this.terminal.createTab();
        return tab ? this.#liveTab(tab.id) : null;
      }
      case 'clear_terminal':
        this.terminal.clearTerminal();
        return null;
      case 'toggle_pane_zoom':
        this.terminal.togglePaneZoom();
        return null;
      case 'go_to_unread_notification':
        return this.terminal.goToLatestUnread();
      case 'mark_notifications_read':
        this.terminal.markAllNotificationsRead();
        return null;
      case 'equalize_splits':
        this.terminal.equalizeSplits();
        return null;
      case 'rename_terminal':
        this.terminal.requestTabRename();
        return null;
      case 'close_terminal': {
        const tabId = this.terminal.activeTabId;
        if (tabId) await this.terminal.closeTab(tabId);
        return null;
      }
      case 'save_all':
        await this.editor.saveAll();
        return null;
      case 'copy_diagnostics':
        // The palette does not await it; awaited here, so a case reads the
        // clipboard and the toast once it is done. Resolves with its result.
        return copyDiagnosticsAndConfirm();
      default:
        return null;
    }
  }
}
