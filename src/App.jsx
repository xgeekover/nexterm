import React, { useEffect } from 'react';
import { TitleBar } from './components/layout/TitleBar.jsx';
import { Sidebar } from './components/layout/Sidebar.jsx';
import { StatusBar } from './components/layout/StatusBar.jsx';
import { PanelLayout } from './components/layout/PanelLayout.jsx';
import { CommandPalette } from './components/command/CommandPalette.jsx';
import { SettingsWindow } from './components/common/SettingsWindow.jsx';
import { ControlLogDialog } from './components/common/ControlLogDialog.jsx';
import { AboutDialog } from './components/common/AboutDialog.jsx';
import { UpdateRestartDialog } from './components/common/UpdateRestartDialog.jsx';
import { OpenFailureNotice } from './components/editor/OpenFailureNotice.jsx';
import { AgentHistoryNotice } from './components/terminal/AgentHistoryNotice.jsx';
import { ToastHost } from './components/common/ToastHost.jsx';
import { AgentHistoryClearDialog } from './components/terminal/AgentHistoryClearDialog.jsx';
import { PasteWarningDialog } from './components/terminal/PasteWarningDialog.jsx';
import { TabSwitcher } from './components/terminal/TabSwitcher.jsx';
import { ProjectCommandDialog } from './components/command/ProjectCommandDialog.jsx';
import { ProjectCommandsTrustDialog } from './components/command/ProjectCommandsTrustDialog.jsx';
import { useKeybindings } from './hooks/useKeybindings.js';
import { useMenuEvents } from './hooks/useMenuEvents.js';
import { prepareRestart, useUnsavedGuard } from './hooks/useUnsavedGuard.js';
import { useTerminalFileDrop } from './hooks/useTerminalFileDrop.js';
import { useAttention } from './hooks/useAttention.js';
import { useBranchLookups } from './hooks/useBranchLookups.js';
import { useTerminalStore } from './stores/terminalStore.js';
import { loadCommandHistory } from './lib/commandIndex.js';
import { useEditorStore } from './stores/editorStore.js';
import { useSettingsStore } from './stores/settingsStore.js';
import { useProjectCommandsStore } from './stores/projectCommandsStore.js';
import { mockBridge } from './lib/ipc.js';
import { startPerfMode } from './lib/perf/perfMode.js';
import { startControl } from './lib/controlBridge.js';
import { startKeepAwake } from './lib/keepAwake.js';
import { openExternal } from './lib/openExternal.js';
import { startUpdates, useUpdateStore } from './stores/updateStore.js';
import { useResourceSampler } from './hooks/useResourceSampler.js';
import { useControlLogStore } from './stores/controlLogStore.js';
import { useAgentHistoryStore } from './stores/agentHistoryStore.js';
import { ensureTabMruStarted } from './stores/tabSwitcherStore.js';
import { terminalLab } from './components/terminal/terminalRegistry.js';

// QA hook: expose stores + the browser mock so tests/scripts can seed state.
// Only in dev builds or when the page is opened with `?debug`. `lab` is the
// memory lab's (tests/perf/hidden-memory.js): GPU stats and a renderer release.
if (import.meta.env.DEV || new URLSearchParams(window.location.search).has('debug')) {
  window.__nexterm = { useTerminalStore, useEditorStore, useSettingsStore, useProjectCommandsStore, useControlLogStore, mockBridge, lab: terminalLab };
}

export default function App() {
  // Initialize global theme and keyboard shortcuts
  useKeybindings();
  useMenuEvents();
  // Closing the window or quitting asks about unsaved editor tabs first.
  useUnsavedGuard();
  // Files dropped from the OS on a terminal pane go in as their paths.
  useTerminalFileDrop();
  // The window coming back to the front marks the terminal on screen read,
  // and every terminal's progress goes to the taskbar. Once, here: mounted
  // twice, the taskbar would be told everything twice.
  useAttention();
  // The branch of each terminal's folder, for the TERMINALS side bar: looked
  // up when a folder changes, a command ends, or the workspace's git status
  // refreshes. Once, here: mounted twice, every folder would be asked twice.
  useBranchLookups();

  const initTerminal = useTerminalStore((s) => s.init);
  const initEditor = useEditorStore((s) => s.init);

  // What programs in terminals ask of NexTerm through nexterm-cli (stage 7):
  // answered here, and the backend kept told what Settings allows. Before
  // the terminals start (effects run in order): the backend wants the
  // settings ahead of the first shell, so that "off" holds from the first.
  useEffect(() => startControl(), []);

  // The agent session history (AGENT SESSIONS, Resume Agent Session...):
  // read, and the terminals' agents recorded into it from here on. Started
  // here rather than when the store is imported, so a test suite that loads
  // the store records nothing it did not ask for; stopped on unmount / HMR.
  useEffect(() => useAgentHistoryStore.getState().start(), []);

  // The terminals most recently used, for the Ctrl+Tab switcher: followed
  // from here on, in memory only (tabSwitcherStore.js). Once, before the
  // first terminal starts; the stop it returns is the effect's cleanup, so
  // an unmount or a hot reload does not leave the subscription behind.
  useEffect(() => ensureTabMruStarted(), []);

  useEffect(() => {
    // What earlier sessions ran. Read once, before anything can record over
    // it — the history palette is worth much more when it outlives the window.
    loadCommandHistory();
    // Proactively initialize all IDE subsystems
    initTerminal();
    initEditor();
    // Only when the app was started to be measured (NEXTERM_PERF): one
    // question to the backend otherwise. See src/lib/perf/perfMode.js.
    startPerfMode();
    // Detach event listeners on unmount / HMR so they never stack up;
    // the bootstrap state (PTY sessions, agents) is kept.
    return () => {
      useTerminalStore.getState().dispose?.();
      useEditorStore.getState().dispose?.();
    };
  }, [initTerminal, initEditor]);

  // The open folder's `.nexterm/commands.json`, read when the folder changes
  // and when something under `.nexterm` does, and the user's own commands
  // from Settings. Reading is all it does: nothing is ever run on its own.
  useEffect(() => useProjectCommandsStore.getState().start(), []);

  // Settings ▸ Terminal ▸ Keep the Computer Awake While an Agent Works (off
  // by default): the backend told only when a Claude Code terminal starts or
  // stops Working, and told "off" on unmount / HMR. See src/lib/keepAwake.js.
  useEffect(() => startKeepAwake({ store: useTerminalStore, settings: useSettingsStore }), []);

  // In-app updates (B7): the automatic checks of Settings ▸ Workbench ▸
  // Updates — 30 s after start, then every 24 h, never in Off — and the
  // download's progress, from one scheduler started here and stopped on
  // unmount / HMR (React's development double mount stops the first before
  // the second starts). The download page opens through openExternal. Nothing
  // here downloads in Check or Off, and nothing restarts on its own: only
  // the restart warning's Restart Now does, after `prepareRestart` (the
  // unsaved prompt, then the scrollback saved). See src/stores/updateStore.js.
  const updateMode = useSettingsStore((s) => s.updateMode);
  useEffect(() => startUpdates({ mode: useSettingsStore.getState().updateMode, open: openExternal, prepareRestart }), []);
  // Changed in Settings while NexTerm runs: followed at once.
  useEffect(() => useUpdateStore.getState().setMode(updateMode), [updateMode]);

  // Settings ▸ Terminal ▸ Show CPU and Memory (off by default): every 5 s,
  // only while the window can be seen and the TERMINALS panel or a hover card
  // is on screen. See src/hooks/useResourceSampler.js.
  useResourceSampler();

  return (
    <div className="flex flex-col h-screen w-screen overflow-hidden bg-vsc-editor text-vsc-fg font-ui">
      {/* Draggable TitleBar */}
      <TitleBar />

      {/* Main IDE Workspace Area */}
      <div className="flex flex-1 overflow-hidden relative">
        {/* Left Icon Navigation Rail */}
        <Sidebar />

        {/* Dynamic Panels (Terminal, Monaco Editor, Explorer, Mission Control, Chat) */}
        <main className="flex-1 flex overflow-hidden">
          <PanelLayout />
        </main>
      </div>

      {/* Persistent Bottom Status Bar */}
      <StatusBar />

      {/* Why a file that was asked for did not open */}
      <OpenFailureNotice />

      {/* What picking an AGENT SESSIONS entry did instead of opening a terminal */}
      <AgentHistoryNotice />

      {/* Short confirmations ("Path copied") and errors, beside the notices above */}
      <ToastHost />

      {/* Ctrl+Tab: the terminals most recently used, every group's */}
      <TabSwitcher />

      {/* Global ⌘K Command Palette */}
      <CommandPalette />

      {/* VS Code-style Settings window — opened from the activity bar / menu */}
      <SettingsWindow />

      {/* What programs in terminals asked of NexTerm — the palette's Show Control Log */}
      <ControlLogDialog />

      {/* About NexTerm: icon, version, update day — the status bar's version, the palette, the menus */}
      <AboutDialog />

      {/* Restart to Update NexTerm: what a restart stops, Later and Restart Now (B7) */}
      <UpdateRestartDialog />

      {/* "Paste N lines?" before a multi-line paste a program would run line by line */}
      <PasteWarningDialog />

      {/* "Clear Agent Session History?" — from the side bar's menu or the palette */}
      <AgentHistoryClearDialog />

      {/* A folder's commands, reviewed before they are trusted, and the exact
          line of one, shown before it is typed */}
      <ProjectCommandsTrustDialog />
      <ProjectCommandDialog />
    </div>
  );
}
