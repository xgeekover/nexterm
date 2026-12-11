import { useEffect } from 'react';
import { hasMod, isWindows } from '../lib/platform.js';
import { bellListOpen, dispatchKeydown, dispatchKeydownCapture } from '../lib/keybindings.js';
import { useShortcuts } from './useShortcuts.js';
import { windowControls } from '../lib/menuActions.js';
import { dialogOnScreen, menuOnScreen } from '../lib/workspaceFocus.js';
import { useSettingsStore } from '../stores/settingsStore.js';
import { useEditorStore } from '../stores/editorStore.js';
import { useTerminalStore } from '../stores/terminalStore.js';
import { useProjectCommandsStore } from '../stores/projectCommandsStore.js';
import { useToastStore } from '../stores/toastStore.js';
import { modalHeld } from '../lib/modalLock.js';
import { jumpToPrompt, terminalClaimsMarkKeys } from '../components/terminal/terminalRegistry.js';
import { editorPaneOfElement, workbenchContext } from '../lib/workbenchCommands.js';
import { heldModifiersOf, switcherOwnsKey } from '../stores/tabSwitcherStore.js';

/**
 * Wire the keyboard to the resolved keybindings.
 *
 * The chords live in src/lib/keybindings.js as data and the user's overrides
 * in settings, so the menu's advertised shortcut and the code that answers it
 * can be compared by a test instead of by eye — four menu entries once showed
 * a shortcut nothing listened for. All this hook does is decide what "the app
 * modifier" means on this platform, resolve the bindings, hand the stores
 * over, and let the table match.
 */
export function useKeybindings() {
  const setCommandPaletteOpen = useSettingsStore((s) => s.setCommandPaletteOpen);
  const isCommandPaletteOpen = useSettingsStore((s) => s.isCommandPaletteOpen);
  const setSettingsModalOpen = useSettingsStore((s) => s.setSettingsModalOpen);
  const toggleSidebar = useSettingsStore((s) => s.toggleSidebar);
  const togglePanel = useSettingsStore((s) => s.togglePanel);
  const toggleSecondarySidebar = useSettingsStore((s) => s.toggleSecondarySidebar);
  const showView = useSettingsStore((s) => s.showView);
  const zoomFont = useSettingsStore((s) => s.zoomFont);
  const resetZoom = useSettingsStore((s) => s.resetZoom);
  const saveFile = useEditorStore((s) => s.saveFile);
  const activeEditorTabId = useEditorStore((s) => s.activeTabId);
  const pickRoot = useEditorStore((s) => s.pickRoot);

  // Terminal actions live in the TERMINAL worker's store — select them
  // individually so a not-yet-implemented action is simply `undefined`
  // rather than throwing.
  const splitActivePane = useTerminalStore((s) => s.splitActivePane);
  const closeActivePane = useTerminalStore((s) => s.closeActivePane);
  const focusNextPane = useTerminalStore((s) => s.focusNextPane);
  const togglePaneZoom = useTerminalStore((s) => s.togglePaneZoom);
  const equalizeSplits = useTerminalStore((s) => s.equalizeSplits);
  const createTerminalTab = useTerminalStore((s) => s.createTab);
  const clearTerminal = useTerminalStore((s) => s.clearTerminal);
  const openFind = useTerminalStore((s) => s.openFind);
  const goToLatestUnread = useTerminalStore((s) => s.goToLatestUnread);
  const markAllNotificationsRead = useTerminalStore((s) => s.markAllNotificationsRead);

  // Defaults plus whatever the user changed. Re-resolved only when the
  // overrides change, not on every keypress — and resolved in ONE place, so
  // the keys that run and the keys the menus print cannot come apart.
  const { bindings } = useShortcuts();

  useEffect(() => {
    // The app modifier is ⌘ on macOS and Ctrl elsewhere — never both.
    // Treating Ctrl as a modifier on macOS stole ^K/^B/^A from every text
    // field in the app; treating only ⌘ as one on Windows meant half these
    // shortcuts never fired at all.
    const contextFor = (e) => ({
      bindings,
      isMod: hasMod(e),
      isInMonacoEditor: Boolean(e.target?.closest?.('.monaco-editor')),
      isInTerminal: Boolean(e.target?.closest?.('.xterm')),
      // Reloading is a development tool. In a packaged build it silently
      // destroys every running shell — see the `reload-guard` binding.
      blockReload: !import.meta.env.DEV,
      isWindows,
      // A dialog that keeps the app still: no chord of the app's answers
      // (`findBinding`), the reload guards aside.
      modalOpen: () => modalHeld(),
      // Asked only by a command whose chord was pressed (`enabled`).
      isDialogOpen: () => dialogOnScreen(),
      isMenuOpen: () => menuOnScreen(),
      // Asked by Escape only: the bell's list closes on it, so it takes no
      // error toast down while the list is open (keybindings.js, beside the
      // 'escape' command).
      isBellListOpen: () => bellListOpen(),
      // Whether a handler before this one took the key — the palette's own
      // field takes Escape — so Escape takes down an error toast only when
      // nothing else had a use for it (the 'escape' command).
      defaultPrevented: Boolean(e.defaultPrevented),
      // Read when Escape is pressed, not subscribed to.
      dismissNewestErrorToast: () => useToastStore.getState().dismissNewestError(),
      isCommandPaletteOpen,
      activeEditorTabId,
      setCommandPaletteOpen,
      setSettingsModalOpen,
      toggleSidebar,
      togglePanel,
      toggleSecondarySidebar,
      showView,
      saveFile,
      pickRoot,
      splitActivePane,
      closeActivePane,
      focusNextPane,
      togglePaneZoom,
      equalizeSplits,
      createTerminalTab,
      clearTerminal,
      openFind,
      goToLatestUnread,
      markAllNotificationsRead,
      zoomFont,
      resetZoom,
      closeWindow: windowControls.close,
      // Read when the chord is pressed, not subscribed to: neither changes.
      openProjectCommandsFile: () => useProjectCommandsStore.getState().openCommandsFile(),
      // The prompt commands act on the terminal typed in, read when pressed.
      terminalClaimsMarkKeys: () => terminalClaimsMarkKeys(useTerminalStore.getState().activeTabId),
      jumpToPrompt: (direction) => jumpToPrompt(useTerminalStore.getState().activeTabId, direction),
      stopTrustingProjectCommands: () => useProjectCommandsStore.getState().distrustCurrent(),
      // Save, Close Pane, Split, Find, Focus Next/Previous Pane, Toggle Pane
      // Zoom and Equalize Splits act on THE active pane, of either kind —
      // the editor's when the key was pressed inside Monaco, that of the pane
      // holding it — decided in one place with the menus
      // (workbenchCommands.js, editor placement C2). So do the tab commands
      // (`goToTab`: Next/Previous Tab, Go to Tab N, Go to Last Tab), which
      // do nothing in an editor pane. Reopen Closed Terminal
      // (`reopenClosedTerminal`) comes from there too, with the keyboard, and
      // so does the Ctrl+Tab switcher (`switchRecentTab`), which is handed
      // the modifiers this press holds: letting go of them picks a terminal.
      heldModifiers: heldModifiersOf(e),
      ...workbenchContext({
        isInMonacoEditor: Boolean(e.target?.closest?.('.monaco-editor')),
        editorPaneId: editorPaneOfElement(e.target),
      }),
    });

    // Bubble phase, as before: xterm has already swallowed anything it turns
    // into a control byte by the time an event gets here, which is what leaves
    // ^C and ^D to the shell.
    const handleKeyDown = (e) => {
      if (switcherOwnsKey(e)) return;
      dispatchKeydown(e, contextFor(e));
    };

    // Capture phase: runs BEFORE xterm's own textarea handler, so the handful
    // of bindings marked `overTerminal` can be claimed over a focused terminal
    // at all. Ctrl+B is the reason — the side bar toggle the menu advertises
    // did nothing whenever a terminal was focused, because xterm turned it
    // into ^B first. Everything not marked falls through here untouched and
    // still reaches the shell. Outside a terminal, only a reload chord is
    // refused here, before a field that stops its keys from bubbling can
    // keep it from the guards (`dispatchKeydownCapture`).
    //
    // While the Ctrl+Tab switcher is open, its own keys (Escape, Enter, Up,
    // Down) are its alone: its listener takes them (tabSwitcherStore.js), and
    // no binding of the table runs as well.
    const handleKeyDownCapture = (e) => {
      if (switcherOwnsKey(e)) return;
      dispatchKeydownCapture(e, contextFor(e));
    };

    window.addEventListener('keydown', handleKeyDownCapture, true);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDownCapture, true);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [
    bindings,
    isCommandPaletteOpen,
    activeEditorTabId,
    saveFile,
    pickRoot,
    setCommandPaletteOpen,
    setSettingsModalOpen,
    toggleSidebar,
    togglePanel,
    toggleSecondarySidebar,
    showView,
    splitActivePane,
    closeActivePane,
    focusNextPane,
    togglePaneZoom,
    equalizeSplits,
    createTerminalTab,
    clearTerminal,
    openFind,
    goToLatestUnread,
    markAllNotificationsRead,
    zoomFont,
    resetZoom,
  ]);
}

export default useKeybindings;
