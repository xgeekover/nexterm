import React, { useEffect, useMemo, useRef, useState, useId } from 'react';
import { X, RotateCcw } from 'lucide-react';
import { useSettingsStore, FONT_SIZE_RANGE } from '../../stores/settingsStore.js';
import { useSystemStore } from '../../stores/systemStore.js';
import { cn } from '../../lib/utils.js';
import { ThemeGallery } from './ThemeGallery.jsx';
import { THEME_PREVIEWING, pendingThemeUndo, resetAllQuestion } from './themeGalleryModel.js';
import { ConfirmDialog } from './ConfirmDialog.jsx';

/**
 * What Reset All does. Imported themes are a setting, so Reset All deletes
 * them — for good, and with them any the gallery's Undo could still bring
 * back. With some to lose it asks first (`askReset(question)`); with none it
 * resets at once, as it always has.
 */
export function resetAll(askReset) {
  const question = resetAllQuestion(useSettingsStore.getState(), pendingThemeUndo());
  if (question) askReset(question);
  else useSettingsStore.getState().resetSettings();
}
import { isMac, isWindows } from '../../lib/platform.js';
import { clearSavedScrollback } from '../../lib/scrollbackSession.js';
import { expandHome } from '../../lib/paths.js';
import { isNetworkPath } from '../../lib/terminalLinks.js';
import { NETWORK_START_DIR } from '../../lib/terminalCwd.js';
import { invoke, updateStatus } from '../../lib/ipc.js';
import { UPDATE_MODE_OPTIONS, updateModeDescription } from '../../lib/updateMode.js';
import { keepAwakeDescription, keepAwakeSupport } from '../../lib/keepAwake.js';
import { userCommandsCheck } from '../../stores/projectCommandsStore.js';
import { COMMANDS_FILE } from '../../lib/projectCommands.js';

/**
 * VS Code's Settings editor reads the live `--font-mono` token so the text
 * input's placeholder always shows what "leave this blank" actually means,
 * instead of a hard-coded guess that could drift from src/styles/index.css.
 */
function readInheritedMonoStack() {
  if (typeof document === 'undefined') return 'monospace';
  const cs = getComputedStyle(document.documentElement);
  return cs.getPropertyValue('--font-mono').trim() || 'monospace';
}

import { KeybindingSettings, CHORD_RECORDER } from './KeybindingSettings.jsx';
import { SettingsSearch } from './SettingsSearch.jsx';
import { SettingsTree } from './SettingsTree.jsx';
import {
  KEYBOARD_SHORTCUTS_PAGE,
  SETTINGS_SEARCH,
  SETTINGS_TREE,
  contextLabel,
  focusableIn,
  pageItems,
  rankSettingsResults,
} from './settingsTree.js';
import { resolveKeybindings } from '../../lib/keybindings.js';

/** How long a row a search result opened stays marked. */
export const SETTINGS_HIGHLIGHT_MS = 2000;

/**
 * What a key does to the Settings window as a whole, decided by the listener
 * that sees every key before anything inside the window does:
 *
 *   'close'        Escape
 *   'clearSearch'  Escape in the search field with something typed in it:
 *                  the text goes, the window stays
 *   'trap'         Tab: kept going round inside the window
 *   null           not the window's to handle
 *
 * Escape on the field recording a shortcut belongs to that field: it ends the
 * recording, and the window stays. This listener runs in the capture phase,
 * ahead of the field's own, so it used to take that Escape and close the
 * whole window. The same for an Escape inside the theme gallery while it is
 * previewing a theme: it takes the preview back (ThemeGallery.jsx), and a
 * second Escape closes the window. A second press, not a held one: an Escape
 * held to end a preview closed the window with its repeats — and so would an
 * Escape held to clear the search.
 */
export function settingsWindowKey(e) {
  if (e.key === 'Escape') {
    if (e.repeat) return null;
    const theirs = e.target?.closest?.(`[${CHORD_RECORDER}]`) || e.target?.closest?.(`[${THEME_PREVIEWING}]`);
    if (theirs) return null;
    const search = e.target?.closest?.(`[${SETTINGS_SEARCH}]`);
    const typed = search ? (e.target.value ?? search.value ?? '') : '';
    return typeof typed === 'string' && typed !== '' ? 'clearSearch' : 'close';
  }
  if (e.key === 'Tab') return 'trap';
  return null;
}

/**
 * Leave the field being typed in, if it is in `dialog`, so that it takes what
 * was typed — a field does on leaving it (`TextLikeControl`), and closing the
 * window is leaving it. Escape and a click beside the window closed it with
 * the focus still in the field: the field never left, and a scrollback or a
 * font size typed and not yet left was dropped without a word. Only ✕, by
 * taking the focus first, kept it.
 */
export function leaveEditedField(dialog, doc) {
  const active = doc?.activeElement;
  if (!dialog || !active || active === doc.body || !dialog.contains(active)) return false;
  active.blur?.();
  return true;
}

/**
 * Where focus goes once the Settings window has closed: back to `opener`,
 * what had it when the window opened — the terminal or the editor, as a rule
 * — if it is still on the page and nothing else has taken focus since.
 * Otherwise null, and focus is left where it is.
 *
 * Left alone, focus fell to the page with the window's controls: the terminal
 * behind got no keys until it was clicked, and off macOS a Ctrl+W meant for
 * the shell reached the window's own Close Pane instead.
 */
export function focusAfterClose(opener, doc) {
  if (!opener || !doc || opener === doc.body || opener === doc.documentElement) return null;
  if (!doc.contains(opener)) return null;
  if (doc.activeElement && doc.activeElement !== doc.body) return null;
  return typeof opener.focus === 'function' ? opener : null;
}

/**
 * Where the scrollback files are, as this platform writes the folder: the
 * backend keeps them in Tauri's `app_local_data_dir` — the local, never the
 * roaming, app data folder — for the identifier `com.nexterm.ide`
 * (src-tauri/tauri.conf.json), in `scrollback`. Said in the setting's words
 * so nobody has to wonder where their output went.
 */
export function scrollbackFolder({ mac = isMac, windows = isWindows } = {}) {
  if (windows) return '%LOCALAPPDATA%\\com.nexterm.ide\\scrollback';
  if (mac) return '~/Library/Application Support/com.nexterm.ide/scrollback';
  return '~/.local/share/com.nexterm.ide/scrollback';
}

/** What Clear Saved Scrollback asks before it deletes anything. */
export const CLEAR_SCROLLBACK_QUESTION = {
  title: 'Clear Saved Scrollback?',
  message:
    'The output saved for every terminal is deleted from this computer, and none of it comes back at the next start. What the terminals show now stays on screen; while Restore Scrollback is on, it is saved again as they print more.',
  confirmLabel: 'Clear',
};

/**
 * Every row the Settings window can render. Exported for its tests. Which
 * page of the window draws a row, and where on it, is settingsTree.js's
 * (`SETTINGS_TREE`); each row's `section` is the old grouping, kept for the
 * suites that read it. `keepAwake` is the backend's keep-awake support answer
 * (`{ supported, method }`), or null while it is not known. `mac` adds the
 * rows that exist on macOS only (⌘ editing keys, Option as Meta); it is the
 * platform the window runs on unless a test says otherwise. `updates` is
 * `update_status`'s answer, or null while it is not known: the Updates row
 * says when this build never checks or is a copy NexTerm does not update
 * itself.
 */
export function buildItems(monoPlaceholder, detectedShells, homeDir, keepAwake = null, { mac = isMac, updates = null } = {}) {
  return [
    // ---- Text Editor ----
    {
      id: 'editorFontSize',
      section: 'editor',
      key: 'editorFontSize',
      settingKey: 'editor.fontSize',
      title: 'Font Size',
      description: 'Controls the font size in pixels for the editor.',
      control: 'number',
      min: FONT_SIZE_RANGE.min,
      max: FONT_SIZE_RANGE.max,
      step: 1,
    },
    {
      id: 'editorTabSize',
      section: 'editor',
      key: 'editorTabSize',
      settingKey: 'editor.tabSize',
      title: 'Tab Size',
      description: 'The number of spaces a tab is equal to when indenting.',
      control: 'number',
      min: 1,
      max: 8,
      step: 1,
    },
    {
      id: 'editorWordWrap',
      section: 'editor',
      key: 'editorWordWrap',
      settingKey: 'editor.wordWrap',
      title: 'Word Wrap',
      description: 'Wraps lines that exceed the width of the editor instead of scrolling horizontally.',
      control: 'checkbox',
    },
    {
      id: 'editorMinimap',
      section: 'editor',
      key: 'editorMinimap',
      settingKey: 'editor.minimap.enabled',
      title: 'Minimap',
      description: 'Controls whether the minimap is shown on the right edge of the editor.',
      control: 'checkbox',
    },
    {
      id: 'editorRestoreTabs',
      section: 'editor',
      key: 'editorRestoreTabs',
      settingKey: 'workbench.editor.restoreOpenEditors',
      title: 'Restore Open Editors',
      description:
        'Reopens the files that were open in a folder, in the same editor groups, when the folder is opened again or NexTerm restarts. Unsaved changes are not kept: a reopened file shows what is on disk. Disabled: nothing is reopened, and the files remembered so far are forgotten.',
      control: 'checkbox',
    },
    // ---- Files ----
    {
      id: 'filesEnableTrash',
      section: 'files',
      key: 'filesEnableTrash',
      settingKey: 'files.enableTrash',
      title: 'Enable Trash',
      description: isWindows
        ? 'Delete in the Explorer moves files and folders to the Recycle Bin, where they can be restored. On a drive that has none — a network drive, a USB stick — you are asked again before anything is deleted permanently. Disabled: Delete removes them permanently, after one question.'
        : 'Delete in the Explorer moves files and folders to the Trash, where they can be restored. Where there is none — some network and USB drives — you are asked again before anything is deleted permanently. Disabled: Delete removes them permanently, after one question.',
      control: 'checkbox',
    },
    {
      id: 'externalEditorCommand',
      section: 'files',
      key: 'externalEditorCommand',
      settingKey: 'files.externalEditorCommand',
      title: 'External Editor',
      description:
        'A program and its arguments, for example code or subl -w; run without a shell, with the path added as the last argument. Adds Open in External Editor to the Explorer menu for files, folders and the open folder. A shell, an app that opens files in their default app (open, xdg-open, start, explorer) or a wrapper that runs its arguments (env, xargs, wsl) is refused. That guards against a mistake and is not a sandbox: whatever else you set runs with the path, and interpreters such as python or node are not refused. Empty: no such item, and nothing is opened with the default app.',
      control: 'text',
      // Blank means none, not a default editor: the placeholder says so.
      placeholder: 'Not set',
    },
    // ---- Terminal ----
    {
      id: 'terminalFontFamily',
      section: 'terminal',
      key: 'terminalFontFamily',
      settingKey: 'terminal.integrated.fontFamily',
      title: 'Font Family',
      description: 'Controls the font family of the terminal. Leave blank to follow the editor font.',
      control: 'text',
      placeholder: monoPlaceholder,
    },
    {
      id: 'terminalFontSize',
      section: 'terminal',
      key: 'terminalFontSize',
      settingKey: 'terminal.integrated.fontSize',
      title: 'Font Size',
      description: 'Controls the font size in pixels of the terminal.',
      control: 'number',
      min: FONT_SIZE_RANGE.min,
      max: FONT_SIZE_RANGE.max,
      step: 1,
    },
    {
      id: 'terminalLineHeight',
      section: 'terminal',
      key: 'terminalLineHeight',
      settingKey: 'terminal.integrated.lineHeight',
      title: 'Line Height',
      description: 'Controls the line height of the terminal, as a multiple of the font size.',
      control: 'number',
      min: 1,
      max: 2,
      step: 0.1,
    },
    {
      id: 'terminalCursorStyle',
      section: 'terminal',
      key: 'terminalCursorStyle',
      settingKey: 'terminal.integrated.cursorStyle',
      title: 'Cursor Style',
      description: 'Controls the style of the terminal cursor.',
      control: 'select',
      options: [
        { value: 'bar', label: 'Bar' },
        { value: 'block', label: 'Block' },
        { value: 'underline', label: 'Underline' },
      ],
    },
    {
      id: 'terminalCursorBlink',
      section: 'terminal',
      key: 'terminalCursorBlink',
      settingKey: 'terminal.integrated.cursorBlinking',
      title: 'Cursor Blinking',
      description: 'Controls whether the terminal cursor blinks.',
      control: 'checkbox',
    },
    {
      id: 'terminalStickyHeader',
      section: 'terminal',
      key: 'terminalStickyHeader',
      settingKey: 'terminal.integrated.stickyCommandHeader',
      title: 'Sticky Command Header',
      description:
        'While the terminal is scrolled back, show a bar naming the command whose output is on screen. It covers the top row, which is occasionally the one you scrolled up to read.',
      control: 'checkbox',
    },
    {
      id: 'terminalPromptMarks',
      section: 'terminal',
      key: 'terminalPromptMarks',
      settingKey: 'terminal.integrated.promptMarksOnScrollbar',
      title: 'Prompt Marks on Scrollbar',
      description:
        'Mark every shell prompt, and every message you sent to Claude Code, on the terminal\'s scrollbar; click a mark to scroll that row to the top. Shell prompts need a shell that reports them (cmd, PowerShell, zsh, bash); messages need Claude Code on the normal screen. Ctrl+Shift+Up and Down (Cmd on macOS) go to the previous and next mark of either kind either way.',
      control: 'checkbox',
    },
    {
      id: 'terminalClaudeNormalScreen',
      section: 'terminal',
      key: 'terminalClaudeNormalScreen',
      settingKey: 'terminal.integrated.claudeCodeNormalScreen',
      title: 'Claude Code on the Normal Screen',
      description:
        'Start terminals with CLAUDE_CODE_DISABLE_ALTERNATE_SCREEN=1, unless it is set already, so Claude Code draws on the normal screen: its conversation scrolls with the scrollbar and every message you send gets a mark. Off, Claude Code uses its fullscreen renderer (less flicker, its own mouse scrolling), with no scrollback and no marks. Applies to terminals started or restarted afterwards.',
      control: 'checkbox',
    },
    {
      id: 'terminalScrollback',
      section: 'terminal',
      key: 'terminalScrollback',
      settingKey: 'terminal.integrated.scrollback',
      title: 'Scrollback',
      description: 'Controls the maximum number of lines the terminal keeps in its scrollback buffer.',
      control: 'number',
      min: 100,
      max: 100000,
      step: 100,
    },
    // ---- Scrollback across a restart (stage 6, spec D9) ----
    {
      id: 'terminalRestoreScrollback',
      section: 'terminal',
      key: 'terminalRestoreScrollback',
      settingKey: 'terminal.integrated.restoreScrollback',
      title: 'Restore Scrollback',
      description: `When NexTerm starts again with the same terminals, each shows what it printed last time above its new prompt, under a dim "Previous output" line. Only the text and its colours come back — nothing is run again, and a full-screen program's screen is not kept. Saved a second after a terminal changes — at most every five seconds while it keeps printing, and at once when it is cleared — up to the Scrollback setting's lines, in ${scrollbackFolder()} on this computer only. Strings that look like secrets — API keys, tokens, passwords after NAME= — are replaced with [hidden] before anything is written. Disabled: nothing is saved or restored, and the saved files are deleted.`,
      control: 'checkbox',
    },
    {
      id: 'terminalClearSavedScrollback',
      section: 'terminal',
      title: 'Clear Saved Scrollback',
      description:
        'Deletes the output saved for every terminal, after asking. The terminals keep what they show now.',
      // A button, not a setting: nothing is stored, so nothing to reset.
      control: 'action',
      actionLabel: 'Clear Saved Scrollback…',
      action: 'clearSavedScrollback',
    },
    // ---- Copy Context (bundle 1, A3) ----
    {
      id: 'terminalCopyContextLines',
      section: 'terminal',
      key: 'terminalCopyContextLines',
      settingKey: 'terminal.integrated.copyContextLines',
      title: 'Copy Context Lines',
      description:
        "How many of a terminal's last lines Copy Last N Lines (Secrets Masked) puts on the clipboard, from the tab's menu, the TERMINALS list or the Command Palette. Plain text, wrapped lines joined; strings that look like secrets (API keys, tokens, passwords after NAME=) are replaced with [hidden], as read-screen does. Nothing is written to a file.",
      control: 'number',
      min: 1,
      max: 10000,
      step: 1,
    },
    {
      id: 'terminalTheme',
      section: 'terminal',
      key: 'terminalTheme',
      settingKey: 'terminal.integrated.theme',
      title: 'Color Theme',
      description:
        'The colors of every terminal. Point at a theme, or move to it with the arrow keys, to try it on every terminal; click it or press Enter to keep it. Escape, or leaving the themes without choosing one, goes back to the one you had. Import adds a dark theme from a file — NexTerm is dark throughout, so light themes are refused.',
      // Drawn by ThemeGallery.jsx, which reads and writes the theme settings
      // itself: previewing must not go through `onChange`, which saves.
      control: 'themeGallery',
    },
    // ---- Bold in bright colours (bundle 7, F3), on every platform ----
    {
      id: 'terminalBoldBrightColors',
      section: 'terminal',
      key: 'terminalBoldBrightColors',
      settingKey: 'terminal.integrated.drawBoldTextInBrightColors',
      title: 'Draw Bold Text in Bright Colors',
      description:
        'Bold text in one of the eight basic colors is drawn in that color\'s bright version — bold red as bright red — as most terminals do. Disabled: bold text keeps its own color and is told apart by weight alone, for programs that use bold red and bright red for different things. Applies to every open terminal at once.',
      control: 'checkbox',
    },
    {
      id: 'terminalDefaultShell',
      section: 'terminal',
      key: 'terminalDefaultShell',
      settingKey: 'terminal.integrated.defaultShell',
      title: 'Default Shell',
      description:
        'Which shell new terminals open. "Default" is the system one — the command prompt on Windows, $SHELL elsewhere. A path may be typed in place of a name.',
      control: 'select',
      // Built from what the backend FOUND on this machine, not from a fixed
      // list per platform. The old one promised "PowerShell 7" on every
      // Windows box whether or not pwsh was installed, and never mentioned
      // Git Bash or WSL — the two a developer on Windows most often wants.
      // An empty list still leaves "Default", which the backend resolves at
      // spawn time.
      options: [
        { value: 'default', label: isWindows ? 'Default (Command Prompt)' : 'Default ($SHELL)' },
        ...detectedShells.map((profile) => ({ value: profile.spec, label: profile.label })),
      ],
    },
    {
      id: 'terminalDefaultCwd',
      section: 'terminal',
      key: 'terminalDefaultCwd',
      settingKey: 'terminal.integrated.cwd',
      title: 'Default Directory',
      description:
        'Where a new terminal starts when nothing else has asked for a directory. A terminal restored with a session still opens where it was saved — this only decides the ones that have no answer of their own.',
      control: 'select',
      // Keywords rather than a path, so "workspace" and "home" follow the
      // machine instead of being frozen the day they were picked.
      options: [
        { value: 'workspace', label: 'Workspace root' },
        { value: 'home', label: 'Home directory' },
        { value: 'active', label: 'Same as the active terminal' },
        { value: 'custom', label: 'Custom path…' },
      ],
    },
    {
      id: 'terminalSplitCwd',
      section: 'terminal',
      key: 'terminalSplitCwd',
      settingKey: 'terminal.integrated.splitCwd',
      title: 'Split Directory',
      description:
        'Where a terminal made by splitting a pane starts. "The terminal being split" opens it in that terminal\'s current folder, with the same shell; "Same as a new terminal" follows Default Shell and Default Directory.',
      control: 'select',
      options: [
        { value: 'inherited', label: 'The terminal being split' },
        { value: 'default', label: 'Same as a new terminal' },
      ],
    },
    // ---- Split layout (stage 3, spec P1 and P2) ----
    {
      id: 'terminalEqualizeOnSplit',
      section: 'terminal',
      key: 'terminalEqualizeOnSplit',
      settingKey: 'terminal.integrated.equalizeOnSplit',
      title: 'Equal Splits',
      description:
        'A new split gives every pane in its row, or its column, the same share — three panes side by side get a third each. Disabled: the pane being split is halved and the others keep the sizes you gave them. "Equalize Splits" in the command palette evens out the whole group once, whichever this is.',
      control: 'checkbox',
    },
    {
      id: 'terminalHideSingleTabStrip',
      section: 'terminal',
      key: 'terminalHideSingleTabStrip',
      settingKey: 'terminal.integrated.hideSingleTabStrip',
      title: 'Hide the Tab Strip of a Single Terminal',
      description:
        'A pane holding one terminal shows a thin handle instead of its tab strip, and the terminal gets the rest of the height. Click the handle (or press Enter on it) to bring the strip up over the top of the terminal; it goes again on Escape, a click elsewhere, or when the pointer leaves it. It also comes up while a tab is being dragged and while its menu or a rename is open — never just because the pointer passes by, and never resizing the terminal. The handle shows the terminal\'s unread count, progress and password lock as small marks, with their words in its tooltip. A second terminal in the pane brings the strip back for good; a zoomed pane always shows it. Rename Terminal and Close Terminal are in the command palette too.',
      control: 'checkbox',
    },
    {
      id: 'terminalDefaultCwdPath',
      section: 'terminal',
      key: 'terminalDefaultCwdPath',
      settingKey: 'terminal.integrated.cwdPath',
      title: 'Custom Directory',
      description: 'The directory "Custom path…" means. `~` is your home directory.',
      control: 'text',
      placeholder: '~/work',
      // Only worth showing when it is the one being used; an input that does
      // nothing is worse than no input.
      visibleWhen: (v) => v.terminalDefaultCwd === 'custom',
      // Checked against the real filesystem — a path that is not there would
      // otherwise fall back silently and read as "the setting did not save".
      validate: async (value) => {
        const wanted = String(value ?? '').trim();
        if (!wanted) return 'Type a directory, or choose another option above.';
        const path = expandHome(wanted, homeDir);
        if (isNetworkPath(path)) return NETWORK_START_DIR;
        try {
          const ok = await invoke('fs_dir_exists', { path });
          return ok ? null : 'No directory there. New terminals will fall back to the workspace root, or your home directory if no folder is open.';
        } catch {
          return null; // cannot check right now; do not cry wolf
        }
      },
    },
    {
      id: 'terminalNotifyAfterSeconds',
      section: 'terminal',
      key: 'terminalNotifyAfterSeconds',
      settingKey: 'terminal.integrated.notifyAfterSeconds',
      title: 'Notify After',
      description:
        'Tell me when a command finishes in a terminal I am not looking at, once it has run at least this many seconds. 0 turns it off.',
      control: 'number',
      min: 0,
      max: 600,
      step: 5,
    },
    {
      id: 'terminalAgentDoneAfterSeconds',
      section: 'terminal',
      key: 'terminalAgentDoneAfterSeconds',
      settingKey: 'terminal.integrated.agentDoneAfterSeconds',
      title: 'Notify When an Agent Is Done',
      description:
        'Tell me when Claude Code in a terminal I am not looking at stops working and waits for me, once it has worked at least this many seconds. While Claude Code reports its own status (Read Agent Status from the Program), it also tells me the moment Claude Code is blocked — it needs my approval, an answer or a sign-in — however long it has worked. 0 turns both off. Needs no Claude Code setting.',
      control: 'number',
      min: 0,
      max: 600,
      step: 5,
    },
    {
      id: 'terminalProgramNotifications',
      section: 'terminal',
      key: 'terminalProgramNotifications',
      settingKey: 'terminal.integrated.programNotifications',
      title: 'Notifications from Programs',
      description:
        'Shows what a program in a terminal asks to tell you — OpenCode when a session is done or needs your permission, Claude Code when it is waiting for you — in the status bar, and as a desktop notification while NexTerm is in the background. The program has to be set up to send them; the README says how.',
      control: 'checkbox',
    },
    // ---- OSC 7501, the Program Status channel (bundle 6, B1) ----
    // src-tauri/src/pty/program_status.rs answers; src/lib/programStatus.js reads.
    {
      id: 'terminalProgramStatus',
      section: 'terminal',
      key: 'terminalProgramStatus',
      settingKey: 'terminal.integrated.programStatus',
      title: 'Read Agent Status from the Program (OSC 7501)',
      description:
        'Claude Code 2.1.295 and later ask, as they start, whether the terminal reads their status reports (OSC 7501). On, NexTerm answers, and Claude Code then reports itself when it is working, when it is blocked — it needs your approval, an answer or a sign-in — and when its turn is done. While it does, it no longer puts its status mark (◐ ✳) in the window title. A Claude Code that does not ask is read from its title, as before. Any program that asks gets the answer, so a Claude Code on another machine over ssh drops its title mark too. Off, NexTerm does not answer and goes back to reading the title.',
      control: 'checkbox',
    },
    {
      id: 'terminalBellAttention',
      section: 'terminal',
      key: 'terminalBellAttention',
      settingKey: 'terminal.integrated.bellAttention',
      title: 'Terminal Bell',
      description:
        'When a program rings the bell in a terminal you are not looking at, that terminal asks for your attention: its pane gets a ring, its tab a count, and the status bar\'s bell an entry. Repeated rings add up in one entry. Never shown as a desktop notification. Off, the bell is ignored.',
      control: 'checkbox',
    },
    {
      id: 'terminalAttentionFlashFocused',
      section: 'terminal',
      key: 'terminalAttentionFlashFocused',
      settingKey: 'terminal.integrated.attentionFlashFocused',
      title: 'Flash the Terminal You Are In',
      description:
        'A notification or a bell from the terminal you are typing into never adds an entry, since you are already looking at it. On, its pane\'s ring flashes once instead, so you notice it happened.',
      control: 'checkbox',
    },
    {
      id: 'terminalProgress',
      section: 'terminal',
      key: 'terminalProgress',
      settingKey: 'terminal.integrated.progress',
      title: 'Progress Bars',
      description:
        'Shows the progress a program reports with OSC 9;4, the sequence Windows Terminal understands, as a thin bar under its tab and its group, and on Windows on the taskbar button too. Off, every bar is taken down at once.',
      control: 'checkbox',
    },
    // ---- Keep-awake (bundle 1, A4): src/lib/keepAwake.js ----
    {
      id: 'terminalKeepAwakeWhileAgentsWork',
      section: 'terminal',
      key: 'terminalKeepAwakeWhileAgentsWork',
      settingKey: 'terminal.integrated.keepAwakeWhileAgentsWork',
      title: 'Keep the Computer Awake While an Agent Works',
      description: keepAwakeDescription(keepAwake),
      control: 'checkbox',
    },
    // ---- The TERMINALS side bar's rows (stage 2) ----
    // With any of Branch, Agent and Status, or Last Notification on, every
    // terminal row is two lines of one height; with all three off, one line.
    {
      id: 'terminalsPanelFolder',
      section: 'terminal',
      key: 'terminalsPanelFolder',
      settingKey: 'terminal.sidebar.showFolder',
      title: 'Show Folder',
      description:
        'In the TERMINALS side bar, shows the folder each terminal is in at the right of its row, cut from the front when it does not fit.',
      control: 'checkbox',
    },
    {
      id: 'terminalsPanelBranch',
      section: 'terminal',
      key: 'terminalsPanelBranch',
      settingKey: 'terminal.sidebar.showGitBranch',
      title: 'Show Git Branch',
      description:
        "In the TERMINALS side bar, shows the Git branch of each terminal's folder under its title. It is read from the folder's .git when the terminal changes folder, when a command ends in it, and when the workspace's Git status refreshes — never on a timer, and nothing the repository configures is ever run to find it. A terminal in WSL or in a network folder shows no branch. Off, nothing is looked up.",
      control: 'checkbox',
    },
    {
      id: 'terminalsPanelAgent',
      section: 'terminal',
      key: 'terminalsPanelAgent',
      settingKey: 'terminal.sidebar.showAgentStatus',
      title: 'Show Agent and Status',
      description:
        "In the TERMINALS side bar, shows under each terminal's title the agent running in it — Claude Code or OpenCode — and what it is doing: waiting for you, failed, running, a program's progress, or exited.",
      control: 'checkbox',
    },
    {
      id: 'terminalsPanelLastNote',
      section: 'terminal',
      key: 'terminalsPanelLastNote',
      settingKey: 'terminal.sidebar.showLastNotification',
      title: 'Show Last Notification',
      description:
        "In the TERMINALS side bar, shows under each terminal's title the last thing it told you — a program's message, a bell, a finished command — dimmed once you have read it. Point at it for the whole text and how long ago it came.",
      control: 'checkbox',
    },
    {
      id: 'terminalsPanelSortAttention',
      section: 'terminal',
      key: 'terminalsPanelSortAttention',
      settingKey: 'terminal.sidebar.sortByAttention',
      title: 'Sort by Attention',
      description:
        'Lists the groups in the TERMINALS side bar, and the terminals in each pane, most urgent first: waiting for you, then failed, then running, then idle, then exited, keeping your order among equals. Only the side bar changes — tabs and group chips keep your order, and turning this off shows it again; menu items that act on your order, such as Close Terminals to the Right, are unavailable while it is on. While you aim, the list holds still: while the pointer is over a terminal or group row, from a press until its click and a double-click after, while a menu from the list is open, and while a row is being renamed. Moving off the rows, or leaving the window, lets it catch up; until it has, a dot on the sort button says a newer order is waiting.',
      control: 'checkbox',
    },
    // ---- Show CPU and Memory (bundle 4, B8): src/lib/resourceUsage.js ----
    {
      id: 'terminalShowResources',
      section: 'terminal',
      key: 'terminalShowResources',
      settingKey: 'terminal.integrated.showCpuAndMemory',
      title: 'Show CPU and Memory',
      description:
        "Shows how much CPU and memory each terminal's programs use — its shell and everything started from it — in the TERMINALS side bar and in a tab's hover card. 100% is one core. Measured every 5 seconds, and once more 1 second after the first measurement, only while the window is not minimised and the TERMINALS panel or a hover card is showing. A WSL terminal cannot be measured. Off, nothing is measured.",
      control: 'checkbox',
    },
    {
      id: 'terminalSuggestions',
      section: 'terminal',
      key: 'terminalSuggestions',
      settingKey: 'terminal.integrated.suggestions',
      title: 'Command Suggestions',
      description: 'Controls whether inline command suggestions and the completion popup are shown as you type in the terminal.',
      control: 'checkbox',
    },
    {
      id: 'terminalCopyOnSelect',
      section: 'terminal',
      key: 'terminalCopyOnSelect',
      settingKey: 'terminal.integrated.copyOnSelection',
      title: 'Copy on Select',
      description:
        'Copies text to the clipboard as soon as you select it with the mouse — a drag, a double-click for a word, a triple-click for a line.',
      control: 'checkbox',
    },
    {
      id: 'terminalRightClick',
      section: 'terminal',
      key: 'terminalRightClick',
      settingKey: 'terminal.integrated.rightClickBehavior',
      title: 'Right Click',
      description:
        'Copy or Paste: a right-click copies the selection and clears it, or pastes when nothing is selected, as in Windows Terminal — inside Claude Code, OpenCode and vim too, which never see the click. Shift+right-click passes the click on to the program instead (on macOS; elsewhere it does nothing). Default: the right-click is left to the terminal and the program. Copy or Paste is the default on Windows.',
      control: 'select',
      options: [
        { value: 'copyPaste', label: 'Copy or Paste' },
        { value: 'default', label: 'Default' },
      ],
    },
    {
      id: 'terminalMultiLinePasteWarning',
      section: 'terminal',
      key: 'terminalMultiLinePasteWarning',
      settingKey: 'terminal.integrated.enableMultiLinePasteWarning',
      title: 'Multi-Line Paste Warning',
      description:
        'Ask before pasting two or more lines, offering Paste, Paste as One Line and Cancel. Auto: only when the program has not asked for bracketed paste, so each line would run as a command the moment it is pasted — cmd never asks for it; zsh, OpenCode and Claude Code do. A line with its own line break at the end is one line, and lines of only spaces are not counted. A paste with an escape sequence in it is asked about even where bracketed paste is on.',
      control: 'select',
      options: [
        { value: 'auto', label: 'Auto' },
        { value: 'always', label: 'Always' },
        { value: 'never', label: 'Never' },
      ],
    },
    // ---- Paste copied files as paths (bundle 7, F7), on every platform ----
    {
      id: 'terminalPasteFilesAsPaths',
      section: 'terminal',
      key: 'terminalPasteFilesAsPaths',
      settingKey: 'terminal.integrated.pasteFilesAsPaths',
      title: 'Paste Copied Files as Paths',
      description:
        'Files copied in Finder or Explorer paste as their paths, quoted for the terminal\'s shell exactly as when you drop them on it — with a right-click paste, Ctrl+V or ⌘V. The files go in instead of the clipboard\'s text, as one line, with no Multi-Line Paste Warning. A path the shell cannot take is left out, and the terminal says so. Disabled: a paste is text, as before.',
      control: 'checkbox',
    },
    {
      id: 'terminalAutoReplyBatchJob',
      section: 'terminal',
      key: 'terminalAutoReplyBatchJob',
      settingKey: 'terminal.integrated.autoReplies',
      title: 'Answer cmd\'s "Terminate batch job (Y/N)?" with Y',
      description:
        'After you press Ctrl+C in a Command Prompt (cmd) terminal, cmd asks this when the program it stopped was started from a batch file — OpenCode, through npm\'s opencode.cmd, every time — and a second Ctrl+C while it asks can end cmd itself. Answered once, and only cmd\'s own question on a new line — the ^C cmd echoes beside it, or its words in English or Korean — within 3 seconds of the Ctrl+C (longer while the program is still closing) and before anything else is typed.',
      control: 'checkbox',
    },
    {
      id: 'terminalMouseReporting',
      section: 'terminal',
      key: 'terminalMouseReporting',
      settingKey: 'terminal.integrated.fullScreenMouseReporting',
      title: 'Mouse Reporting in Full-Screen Apps',
      description:
        'Lets a full-screen program such as vim, htop or tmux use the mouse. A program in the scrollback, like Claude Code, never gets it, so a drag there always selects text. Inside a full-screen program, hold Shift while dragging to select (on macOS ⌥ works too).',
      control: 'checkbox',
    },
    // ---- macOS keyboard (bundle 2, A6 and A7): rows that exist on macOS only ----
    ...(mac
      ? [
          {
            id: 'terminalMacEditingKeys',
            section: 'terminal',
            key: 'terminalMacEditingKeys',
            settingKey: 'terminal.integrated.macEditingKeys',
            title: 'macOS Text-Editing Keys',
            description:
              '⌘← and ⌘→ go to the start and the end of the line, ⌘Backspace deletes to its start and ⌘Delete (Fn+Backspace) to its end — sent as Ctrl+A, Ctrl+E, Ctrl+U and Ctrl+K, which shells and most line editors read that way. Only on the normal screen: in a full-screen program such as vim, htop or less the keys are its own, as before, and so they are once a program turns modifyOtherKeys or the kitty keyboard protocol on. While a password prompt is up only ⌘Backspace works, clearing what was typed; the other three would type a character into the password. Disabled: the keys are the terminal\'s, as before.',
            control: 'checkbox',
          },
          {
            id: 'terminalOptionAsMeta',
            section: 'terminal',
            key: 'terminalOptionAsMeta',
            settingKey: 'terminal.integrated.macOptionIsMeta',
            title: 'Use Option as Meta',
            description:
              '⌥ and a key send Esc and that key, as Meta does: ⌥B and ⌥F move a word in zsh and bash, and Emacs gets its Meta key. The trade: while this is on, ⌥ no longer types ⌥-characters — ™, €, and on many non-US keyboard layouts @ [ ] { } | ~ — and no longer starts dead keys such as ⌥E for é. Both ⌥ keys act alike. ⌥-drag still selects text, ⌥Enter still sends Esc Enter, and ⌥← / ⌥→ still move a word, either way. Applies to every open terminal at once.',
            control: 'checkbox',
          },
        ]
      : []),
    // ---- The kitty keyboard protocol (bundle 4, A1), on every platform ----
    {
      id: 'terminalKittyKeyboard',
      section: 'terminal',
      key: 'terminalKittyKeyboard',
      settingKey: 'terminal.integrated.kittyKeyboardProtocol',
      title: 'Kitty Keyboard Protocol',
      description:
        'Lets a program that asks for the kitty keyboard protocol tell keys apart that otherwise send the same bytes: Shift+Enter, Ctrl+Enter and Alt+Enter from Enter, Esc from the start of an escape sequence, Ctrl and Alt chords from control characters. Claude Code and OpenCode ask whether the terminal has it as they start; which keys they then read this way is up to them. Only the protocol\'s first level (disambiguate) is implemented, and NexTerm tells the program so. Plain Enter, Tab and Backspace are sent as before, and so is every key while a password prompt is up, while an input method such as Korean is composing, and to a program that did not ask. The keys go back to normal when a program leaves its full-screen view, at the next shell prompt (where the shell marks its prompts), when a new shell starts in the terminal, and on reset. Disabled: NexTerm does not answer the question, and keys are sent as before.',
      control: 'checkbox',
    },
    // ---- OSC 52 (bundle 2, A8): a program putting text on the clipboard ----
    {
      id: 'terminalOsc52Write',
      section: 'terminal',
      key: 'terminalOsc52Write',
      settingKey: 'terminal.integrated.osc52Write',
      title: 'Let Programs Set the Clipboard (OSC 52)',
      description:
        'Lets a program in a terminal — tmux, vim, Neovim, a shell over ssh — copy text to your clipboard with OSC 52. Off by default, because anything that can print to a terminal could then set the clipboard, a file shown with cat or a server over ssh included, and your next paste would run what it put there. Writes only: a program never reads the clipboard and never clears it, more than 128 KiB is refused whole, and output kept from before a terminal was shown is ignored. While this is off, the first copy a terminal tries prints one notice saying so. Nothing a program copies is logged.',
      control: 'checkbox',
    },
    {
      id: 'terminalUserCommands',
      section: 'terminal',
      key: 'terminalUserCommands',
      settingKey: 'terminal.userCommands',
      title: 'User Commands',
      description: `Your own commands, for every folder, in the format of a folder's ${COMMANDS_FILE}: { "version": 1, "commands": [ { "name": …, "command": …, "description": …, "placeholders": { … } } ] }. A {{name}} in a command is a blank you fill in when you run it, its value quoted for the shell of the terminal it goes to. They are listed in the command palette (Run Project Command…) with the hint User, and each shows its exact line before anything is typed. Checked as you type; kept when you leave the field.`,
      control: 'textarea',
      placeholder: '{ "version": 1, "commands": [ { "name": "Deploy", "command": "npm run deploy -- {{stage}}" } ] }',
      check: userCommandsCheck,
    },
    // ---- Control (stage 7, spec D5): what programs in terminals may ask of
    // NexTerm through nexterm-cli. A page of their own, Automation ▸ Control
    // (settingsTree.js), as one thing the three of them decide.
    {
      id: 'terminalControl',
      section: 'terminal',
      key: 'terminalControl',
      settingKey: 'terminal.control.enabled',
      title: 'Let Programs in Terminals Control NexTerm',
      description:
        'Lets a program running in a terminal — an agent\'s hook, a script — use nexterm-cli to show a notification, set a status line for its terminal in the TERMINALS side bar, show a progress bar, give its terminal a title (nexterm-cli set-title — shown on its tab until the shell exits, unless you renamed the tab: a name you gave it always stays), list the terminals of this window, open a split beside its own terminal and point you to a terminal — its pane flashes and its tab is marked, and while NexTerm is in the background the Dock or taskbar asks for you too; it never switches terminals for you or raises the window. Only programs in terminals NexTerm started can reach it, as you: each shell gets a token of its own, the address is a socket or pipe only your user account can open, and nothing listens on the network. Every call is in the palette\'s Show Control Log. Off, nothing answers, and every terminal\'s token stops working.',
      control: 'checkbox',
    },
    {
      id: 'terminalControlTypeAndRead',
      section: 'terminal',
      key: 'terminalControlTypeAndRead',
      settingKey: 'terminal.control.typeAndRead',
      title: 'Let Programs Type Into and Read Terminals',
      description:
        'Also lets them type text and keys into a terminal (nexterm-cli send), read what is on its screen (nexterm-cli read-screen) and have a command typed into a split they open — their own terminal, and the splits they opened. Never into a password prompt or into something running as another user (sudo, su), and secrets on the screen are read as [hidden]. Typing into a terminal, or reading another one, flashes its pane and marks its tab for 10 seconds. Only from terminals NexTerm started, as you; needs the setting above.',
      control: 'checkbox',
    },
    {
      id: 'terminalControlOtherTerminals',
      section: 'terminal',
      key: 'terminalControlOtherTerminals',
      settingKey: 'terminal.control.otherTerminals',
      title: 'Let Programs Control Other Terminals',
      description:
        'Lets a program in one terminal do all of the above to every other terminal of this window, not only its own and the splits it opened — and read a screen unmasked, secrets included. Whatever any terminal runs can then drive all of them. Each such call still flashes the pane, marks its tab and is logged. Only from terminals NexTerm started, as you.',
      control: 'checkbox',
    },
    // ---- Workbench ----
    {
      id: 'reducedMotion',
      section: 'workbench',
      key: 'reducedMotion',
      settingKey: 'workbench.reduceMotion',
      title: 'Reduce Motion',
      description: 'Reduces the motion used for animations and transitions across the UI.',
      control: 'checkbox',
    },
    // ---- Updates (B7): src/lib/updateMode.js ----
    {
      id: 'updateMode',
      section: 'workbench',
      key: 'updateMode',
      settingKey: 'update.mode',
      title: 'Updates',
      // What each mode does, then the line about this build: kept usable
      // when this build never checks, so the choice is there for one that does.
      description: updateModeDescription(updates),
      control: 'select',
      options: UPDATE_MODE_OPTIONS.map(({ value, label }) => ({ value, label })),
    },
  ];
}

const inputClass =
  'ui-field h-[26px] text-vsc-fg placeholder:text-vsc-placeholder text-ui px-2';

// The search field's frame (SettingsSearch.jsx draws the field inside it),
// with the window's other field looks.
const searchFieldClass = 'ui-field flex items-center gap-2 h-[26px] px-2';

/**
 * What a number field commits when focus leaves it: the number typed, held
 * to the field's range — or, when nothing readable was typed, the saved
 * value, which commits nothing.
 *
 * A blank field is not 0. `Number('')` is, and it used to be clamped to the
 * minimum and saved: clear Scrollback to type a new value, click anywhere,
 * and it was 100 — applied live, so every open terminal dropped all but its
 * last 100 lines, for good. Font sizes went to 8 the same way, and Notify
 * After to 0, which turns it off. A type="number" input also reports '' for
 * text it cannot read, so that arrives here as a blank too.
 */
export function numberToCommit(text, { min, max }, saved) {
  const typed = String(text ?? '').trim();
  const n = typed === '' ? NaN : Number(typed);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : saved;
}

/** Number/text controls commit on blur or Enter so mid-typing digits never
 * get clobbered by a live re-clamp — but there is still no Save button
 * anywhere in the window; every field takes effect the moment you leave it. */
function TextLikeControl({ item, value, onCommit }) {
  const [text, setText] = useState(String(value ?? ''));

  useEffect(() => {
    setText(String(value ?? ''));
  }, [value]);

  const commit = () => {
    if (item.control === 'number') {
      const next = numberToCommit(text, item, value);
      setText(String(next ?? ''));
      if (next !== value) onCommit(next);
    } else {
      onCommit(text);
    }
  };

  return (
    <input
      type={item.control === 'number' ? 'number' : 'text'}
      min={item.control === 'number' ? item.min : undefined}
      max={item.control === 'number' ? item.max : undefined}
      step={item.control === 'number' ? item.step : undefined}
      value={text}
      placeholder={item.placeholder}
      onChange={(e) => setText(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          commit();
          e.currentTarget.blur();
        }
      }}
      className={cn(inputClass, 'w-[220px] font-mono')}
    />
  );
}

const textareaClass =
  'ui-field w-full h-[180px] text-vsc-fg placeholder:text-vsc-placeholder text-ui font-mono px-2 py-1 resize-y';

/**
 * A multi-line field (User Commands): kept as typed, committed when focus
 * leaves it — as a text field is (`TextLikeControl`) — and checked as it is
 * typed (`item.check`), what the check says drawn under it. Enter is a new
 * line here, not a commit. Spelling is not checked: it is code.
 */
function TextAreaControl({ item, value, onCommit }) {
  const [text, setText] = useState(String(value ?? ''));
  const checkId = useId();

  useEffect(() => {
    setText(String(value ?? ''));
  }, [value]);

  const check = useMemo(() => item.check?.(text) ?? null, [item, text]);

  return (
    <div>
      <textarea
        value={text}
        placeholder={item.placeholder}
        spellCheck={false}
        autoCapitalize="off"
        autoCorrect="off"
        autoComplete="off"
        aria-describedby={check ? checkId : undefined}
        aria-invalid={check?.tone === 'error' ? 'true' : undefined}
        onChange={(e) => setText(e.target.value)}
        onBlur={() => {
          if (text !== value) onCommit(text);
        }}
        className={textareaClass}
      />
      {check ? (
        <div
          id={checkId}
          data-setting-check={item.id}
          className={cn(
            'mt-1 text-ui-sm break-words',
            check.tone === 'error' ? 'text-vsc-error' : check.tone === 'ok' ? 'text-vsc-fg' : 'text-vsc-muted'
          )}
        >
          {check.lines.map((line, i) => (
            <p key={i} className="m-0">
              {line}
            </p>
          ))}
        </div>
      ) : null}
    </div>
  );
}

/**
 * One setting. `target`: the Settings search opened this row, so it is
 * marked for a moment (`data-settings-target`; the class's look and its
 * reduced-motion rules are in src/styles/index.css). The class comes first:
 * the suites find a row by how its markup starts.
 */
function SettingRow({ item, value, isDefault, onChange, onReset, onAction, note, target }) {
  return (
    <div
      className={cn('py-3 px-1 border-b border-vsc-border last:border-b-0 group', target && 'settings-target')}
      data-setting-row={item.id}
      data-settings-target={target ? '' : undefined}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="text-ui text-vsc-fg font-medium">{item.title}</div>
          {item.settingKey && <div className="font-mono text-ui-sm text-vsc-muted">{item.settingKey}</div>}
        </div>
        {!isDefault && (
          <button
            type="button"
            onClick={onReset}
            title="Reset Setting"
            className="flex-shrink-0 flex items-center gap-1 px-1.5 py-0.5 rounded-sm text-ui-sm text-vsc-muted hover:text-vsc-fg hover:bg-vsc-item-hover opacity-0 group-hover:opacity-100 focus-visible:opacity-100 transition-opacity"
          >
            <RotateCcw size={14} />
            <span>Reset</span>
          </button>
        )}
      </div>

      <p className="mt-1 text-ui-sm text-vsc-muted">{item.description}</p>

      <div className="mt-2">
        {item.control === 'checkbox' && (
          <label className="inline-flex items-center gap-2 text-ui text-vsc-fg cursor-pointer">
            <input
              type="checkbox"
              checked={!!value}
              onChange={(e) => onChange(e.target.checked)}
              className="h-[16px] w-[16px] accent-vsc-accent"
            />
            <span>{value ? 'Enabled' : 'Disabled'}</span>
          </label>
        )}

        {item.control === 'select' && (
          <select
            value={value}
            onChange={(e) => onChange(e.target.value)}
            className={cn(inputClass, 'w-[220px]')}
          >
            {item.options.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        )}

        {(item.control === 'number' || item.control === 'text') && (
          <TextLikeControl item={item} value={value} onCommit={onChange} />
        )}

        {item.control === 'textarea' && <TextAreaControl item={item} value={value} onCommit={onChange} />}

        {item.control === 'themeGallery' && <ThemeGallery />}

        {/* Something done rather than a value kept — Clear Saved Scrollback.
            It only asks; what it does waits for the answer. */}
        {item.control === 'action' && (
          <button
            type="button"
            data-setting-action={item.action}
            onClick={() => onAction?.(item)}
            className="h-[26px] px-3 rounded-control text-ui bg-vsc-button-secondary border border-vsc-input-border text-vsc-fg hover:bg-vsc-item-hover transition-colors"
          >
            {item.actionLabel}
          </button>
        )}

        {/* What the backend said about this value — a path that is not there,
            typically. Said here rather than left to be discovered when a
            terminal quietly opens somewhere else. */}
        {note && <p className="mt-1.5 text-ui-sm text-vsc-error">{note}</p>}
      </div>
    </div>
  );
}

export function SettingsWindow() {
  const isOpen = useSettingsStore((s) => s.isSettingsModalOpen);
  const setOpen = useSettingsStore((s) => s.setSettingsModalOpen);
  const setSetting = useSettingsStore((s) => s.setSetting);
  const resetSettings = useSettingsStore((s) => s.resetSettings);
  const settingsDefaults = useSettingsStore((s) => s.settingsDefaults);

  const terminalFontFamily = useSettingsStore((s) => s.terminalFontFamily);
  const terminalFontSize = useSettingsStore((s) => s.terminalFontSize);
  const terminalLineHeight = useSettingsStore((s) => s.terminalLineHeight);
  const terminalCursorStyle = useSettingsStore((s) => s.terminalCursorStyle);
  const terminalCursorBlink = useSettingsStore((s) => s.terminalCursorBlink);
  const terminalScrollback = useSettingsStore((s) => s.terminalScrollback);
  const terminalRestoreScrollback = useSettingsStore((s) => s.terminalRestoreScrollback);
  const terminalCopyContextLines = useSettingsStore((s) => s.terminalCopyContextLines);
  const terminalTheme = useSettingsStore((s) => s.terminalTheme);
  const terminalSuggestions = useSettingsStore((s) => s.terminalSuggestions);
  const terminalStickyHeader = useSettingsStore((s) => s.terminalStickyHeader);
  const terminalPromptMarks = useSettingsStore((s) => s.terminalPromptMarks);
  const terminalClaudeNormalScreen = useSettingsStore((s) => s.terminalClaudeNormalScreen);
  const terminalCopyOnSelect = useSettingsStore((s) => s.terminalCopyOnSelect);
  const terminalMouseReporting = useSettingsStore((s) => s.terminalMouseReporting);
  const terminalMacEditingKeys = useSettingsStore((s) => s.terminalMacEditingKeys);
  const terminalOptionAsMeta = useSettingsStore((s) => s.terminalOptionAsMeta);
  const terminalBoldBrightColors = useSettingsStore((s) => s.terminalBoldBrightColors);
  const terminalOsc52Write = useSettingsStore((s) => s.terminalOsc52Write);
  const terminalKittyKeyboard = useSettingsStore((s) => s.terminalKittyKeyboard);
  const terminalRightClick = useSettingsStore((s) => s.terminalRightClick);
  const terminalMultiLinePasteWarning = useSettingsStore((s) => s.terminalMultiLinePasteWarning);
  const terminalPasteFilesAsPaths = useSettingsStore((s) => s.terminalPasteFilesAsPaths);
  const terminalAutoReplyBatchJob = useSettingsStore((s) => s.terminalAutoReplyBatchJob);
  const terminalUserCommands = useSettingsStore((s) => s.terminalUserCommands);
  const terminalDefaultShell = useSettingsStore((s) => s.terminalDefaultShell);
  const terminalNotifyAfterSeconds = useSettingsStore((s) => s.terminalNotifyAfterSeconds);
  const terminalAgentDoneAfterSeconds = useSettingsStore((s) => s.terminalAgentDoneAfterSeconds);
  const terminalProgramNotifications = useSettingsStore((s) => s.terminalProgramNotifications);
  const terminalProgramStatus = useSettingsStore((s) => s.terminalProgramStatus);
  const terminalBellAttention = useSettingsStore((s) => s.terminalBellAttention);
  const terminalAttentionFlashFocused = useSettingsStore((s) => s.terminalAttentionFlashFocused);
  const terminalProgress = useSettingsStore((s) => s.terminalProgress);
  const terminalKeepAwakeWhileAgentsWork = useSettingsStore((s) => s.terminalKeepAwakeWhileAgentsWork);
  const terminalControl = useSettingsStore((s) => s.terminalControl);
  const terminalControlTypeAndRead = useSettingsStore((s) => s.terminalControlTypeAndRead);
  const terminalControlOtherTerminals = useSettingsStore((s) => s.terminalControlOtherTerminals);
  const terminalsPanelFolder = useSettingsStore((s) => s.terminalsPanelFolder);
  const terminalsPanelBranch = useSettingsStore((s) => s.terminalsPanelBranch);
  const terminalsPanelAgent = useSettingsStore((s) => s.terminalsPanelAgent);
  const terminalsPanelLastNote = useSettingsStore((s) => s.terminalsPanelLastNote);
  const terminalsPanelSortAttention = useSettingsStore((s) => s.terminalsPanelSortAttention);
  const terminalShowResources = useSettingsStore((s) => s.terminalShowResources);
  const terminalDefaultCwd = useSettingsStore((s) => s.terminalDefaultCwd);
  const terminalDefaultCwdPath = useSettingsStore((s) => s.terminalDefaultCwdPath);
  const terminalSplitCwd = useSettingsStore((s) => s.terminalSplitCwd);
  const terminalEqualizeOnSplit = useSettingsStore((s) => s.terminalEqualizeOnSplit);
  const terminalHideSingleTabStrip = useSettingsStore((s) => s.terminalHideSingleTabStrip);
  const editorFontSize = useSettingsStore((s) => s.editorFontSize);
  const editorTabSize = useSettingsStore((s) => s.editorTabSize);
  const editorWordWrap = useSettingsStore((s) => s.editorWordWrap);
  const editorMinimap = useSettingsStore((s) => s.editorMinimap);
  const editorRestoreTabs = useSettingsStore((s) => s.editorRestoreTabs);
  const filesEnableTrash = useSettingsStore((s) => s.filesEnableTrash);
  const externalEditorCommand = useSettingsStore((s) => s.externalEditorCommand);
  const reducedMotion = useSettingsStore((s) => s.reducedMotion);
  const updateMode = useSettingsStore((s) => s.updateMode);

  const values = {
    terminalFontFamily,
    terminalFontSize,
    terminalLineHeight,
    terminalCursorStyle,
    terminalCursorBlink,
    terminalScrollback,
    terminalRestoreScrollback,
    terminalCopyContextLines,
    terminalTheme,
    terminalSuggestions,
    terminalStickyHeader,
    terminalPromptMarks,
    terminalClaudeNormalScreen,
    terminalCopyOnSelect,
    terminalMouseReporting,
    terminalMacEditingKeys,
    terminalOptionAsMeta,
    terminalBoldBrightColors,
    terminalKittyKeyboard,
    terminalOsc52Write,
    terminalRightClick,
    terminalMultiLinePasteWarning,
    terminalPasteFilesAsPaths,
    terminalAutoReplyBatchJob,
    terminalUserCommands,
    terminalDefaultShell,
    terminalNotifyAfterSeconds,
    terminalAgentDoneAfterSeconds,
    terminalProgramNotifications,
    terminalProgramStatus,
    terminalBellAttention,
    terminalAttentionFlashFocused,
    terminalProgress,
    terminalKeepAwakeWhileAgentsWork,
    terminalControl,
    terminalControlTypeAndRead,
    terminalControlOtherTerminals,
    terminalsPanelFolder,
    terminalsPanelBranch,
    terminalsPanelAgent,
    terminalsPanelLastNote,
    terminalsPanelSortAttention,
    terminalShowResources,
    terminalDefaultCwd,
    terminalDefaultCwdPath,
    terminalSplitCwd,
    terminalEqualizeOnSplit,
    terminalHideSingleTabStrip,
    editorFontSize,
    editorTabSize,
    editorWordWrap,
    editorMinimap,
    editorRestoreTabs,
    filesEnableTrash,
    externalEditorCommand,
    reducedMotion,
    updateMode,
  };

  // Where the window is: the page it shows, what is typed in its search, and
  // the row a picked result marks (settingsStore.js). Kept in the store, not
  // here: the page outlives the window for the app session.
  const settingsPage = useSettingsStore((s) => s.settingsPage);
  const setSettingsPage = useSettingsStore((s) => s.setSettingsPage);
  const query = useSettingsStore((s) => s.settingsSearchQuery);
  const setSettingsSearchQuery = useSettingsStore((s) => s.setSettingsSearchQuery);
  const openSettingsResult = useSettingsStore((s) => s.openSettingsResult);
  const highlight = useSettingsStore((s) => s.settingsHighlight);
  const clearSettingsHighlight = useSettingsStore((s) => s.clearSettingsHighlight);
  const keybindingOverrides = useSettingsStore((s) => s.keybindings);

  // What Reset All is asking before it runs, or null (`resetAllQuestion`).
  const [resetQuestion, setResetQuestion] = useState(null);
  // Whether Clear Saved Scrollback is asking before it deletes anything.
  const [clearAsked, setClearAsked] = useState(false);
  // The tree's open categories: every one at first, and kept while a search
  // has the tree out of sight.
  const [expanded, setExpanded] = useState(() => new Set(SETTINGS_TREE.map((category) => category.id)));
  // Per-item validation messages, keyed by item id. Async because the only
  // honest answer to "is that a directory?" comes from the backend.
  const [notes, setNotes] = useState({});

  const dialogRef = useRef(null);
  const searchRef = useRef(null);
  const pageRef = useRef(null);
  const titleId = useId();
  const pageTitleId = useId();

  // Read again each time the window opens rather than once: `isOpen` is the
  // reason to look again, not something the reading uses.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const monoPlaceholder = useMemo(() => readInheritedMonoStack(), [isOpen]);
  const detectedShells = useSystemStore((s) => s.shells);
  const homeDir = useSystemStore((s) => s.homeDir);
  // Whether keep-awake works here, for its row: the app's one question
  // (`keepAwakeSupport`), read when the window first opens.
  const [keepAwake, setKeepAwake] = useState(null);
  useEffect(() => {
    if (!isOpen || keepAwake) return undefined;
    let cancelled = false;
    keepAwakeSupport().then((answer) => {
      if (!cancelled) setKeepAwake(answer);
    });
    return () => {
      cancelled = true;
    };
  }, [isOpen, keepAwake]);
  // What this build may do about updates, for the Updates row: `update_status`,
  // read when the window first opens. It never fails and asks nothing of the
  // network; if it cannot be read the row just goes without the line.
  const [updates, setUpdates] = useState(null);
  useEffect(() => {
    if (!isOpen || updates) return undefined;
    let cancelled = false;
    updateStatus().then(
      (answer) => {
        if (!cancelled && answer && typeof answer === 'object') setUpdates(answer);
      },
      () => {}
    );
    return () => {
      cancelled = true;
    };
  }, [isOpen, updates]);
  const ITEMS = useMemo(
    () => buildItems(monoPlaceholder, detectedShells, homeDir, keepAwake, { updates }),
    [monoPlaceholder, detectedShells, homeDir, keepAwake, updates]
  );
  // The shortcuts as bound now, for the commands a search finds.
  const bindings = useMemo(() => resolveKeybindings(keybindingOverrides).bindings, [keybindingOverrides]);

  const validatedSignature = ITEMS.filter((i) => i.validate)
    .map((i) => `${i.id}=${values[i.key]}`)
    .join('\u0000');

  // Check the values that can be wrong about the world. Async, so the result
  // arrives after the render that asked for it; `cancelled` keeps a stale
  // answer from overwriting a newer one when the value changes while a check
  // is still in flight.
  useEffect(() => {
    if (!isOpen) return undefined;
    let cancelled = false;
    const validated = ITEMS.filter((item) => item.validate);
    if (validated.length === 0) return undefined;
    Promise.all(
      validated.map(async (item) => [item.id, await item.validate(values[item.key])])
    ).then((pairs) => {
      if (!cancelled) setNotes(Object.fromEntries(pairs));
    });
    return () => {
      cancelled = true;
    };
    // `values` is rebuilt every render, so depend on the validated values
    // themselves — as one string, since a spread would change the dep array's
    // LENGTH between renders and React refuses to compare those.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, ITEMS, validatedSignature]);

  // Each time the window opens, the search starts empty and the questions
  // are asked afresh. The page is left as it was: the window opens where it
  // was left, for the app session.
  useEffect(() => {
    if (!isOpen) return;
    setSettingsSearchQuery('');
    setResetQuestion(null);
    setClearAsked(false);
    const raf = requestAnimationFrame(() => searchRef.current?.focus());
    return () => cancelAnimationFrame(raf);
  }, [isOpen, setSettingsSearchQuery]);

  // Note what has focus as the window opens — the search box takes it a frame
  // later — and give it back when the window closes, however it closes.
  useEffect(() => {
    if (!isOpen) return undefined;
    const opener = document.activeElement;
    return () => {
      focusAfterClose(opener, document)?.focus();
    };
  }, [isOpen]);

  // Escape to clear the search or close, and a focus trap that keeps Tab
  // cycling inside the window — among what Tab can reach (`focusableIn`): a
  // result option, a tree node off the Tab stop, a disabled or hidden control
  // is never taken for the first or the last stop.
  useEffect(() => {
    if (!isOpen) return undefined;

    const onKeyDown = (e) => {
      const action = settingsWindowKey(e);
      if (action === 'close') {
        e.preventDefault();
        leaveEditedField(dialogRef.current, document);
        setOpen(false);
        return;
      }
      // Escape in the search field with something typed: the text goes; the
      // window, and the focus in the field, stay.
      if (action === 'clearSearch') {
        e.preventDefault();
        setSettingsSearchQuery('');
        return;
      }
      if (action === 'trap') {
        const focusable = focusableIn(dialogRef.current);
        if (focusable.length === 0) return;
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };

    document.addEventListener('keydown', onKeyDown, true);
    return () => document.removeEventListener('keydown', onKeyDown, true);
  }, [isOpen, setOpen, setSettingsSearchQuery]);

  // A page switch starts the new page at its top.
  useEffect(() => {
    if (pageRef.current) pageRef.current.scrollTop = 0;
  }, [settingsPage]);

  // The row a picked result marks: scrolled into view, and unmarked after
  // SETTINGS_HIGHLIGHT_MS. Only that mark: a timer left from an earlier pick
  // cannot take a newer one off (`clearSettingsHighlight(highlight)`).
  // Closing the window takes it off as well. The scroll is never smooth, so
  // with Reduce Motion the row is simply there; index.css drops the mark's
  // fade under either reduced-motion switch.
  useEffect(() => {
    if (!highlight) return undefined;
    if (!isOpen) {
      clearSettingsHighlight(highlight);
      return undefined;
    }
    pageRef.current?.querySelector('[data-settings-target]')?.scrollIntoView?.({ block: 'center' });
    const timer = setTimeout(() => clearSettingsHighlight(highlight), SETTINGS_HIGHLIGHT_MS);
    return () => clearTimeout(timer);
  }, [isOpen, highlight, clearSettingsHighlight]);

  if (!isOpen) return null;

  // Something typed: the ranked results take the tree's place on the left.
  // The page on the right stays as it is, unfiltered.
  const searching = query.trim() !== '';
  const found = searching ? rankSettingsResults(query, ITEMS, values, { bindings, isMac }) : null;
  const pageRows = pageItems(settingsPage, ITEMS, values);

  const toggleCategory = (categoryId, open) =>
    setExpanded((current) => {
      const next = new Set(current);
      if (open ?? !next.has(categoryId)) next.add(categoryId);
      else next.delete(categoryId);
      return next;
    });

  const handleChange = (item, raw) => {
    setSetting(item.key, raw);
  };

  const handleReset = (item) => {
    setSetting(item.key, settingsDefaults[item.key]);
  };

  const handleAction = (item) => {
    if (item.action === 'clearSavedScrollback') setClearAsked(true);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/40"
      onMouseDown={(e) => {
        if (e.target !== e.currentTarget) return;
        // The window closes during this press and gives focus back; the
        // press's own default would then move focus to what was clicked —
        // nothing — and take it away again.
        e.preventDefault();
        leaveEditedField(dialogRef.current, document);
        setOpen(false);
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="flex flex-col w-[900px] min-w-[720px] max-w-[90vw] h-[640px] min-h-[520px] max-h-[85vh] bg-vsc-widget border border-vsc-widget-border shadow-widget rounded-popover overflow-hidden"
      >
        {/* Header: the title, Reset All and Close. The search is the left column's. */}
        <div className="flex-shrink-0 flex items-center gap-3 h-panel-header px-4 border-b border-vsc-border">
          <h2 id={titleId} className="text-ui font-semibold text-vsc-fg flex-shrink-0">
            Settings
          </h2>

          <div className="flex-1" />

          <button
            type="button"
            onClick={() => resetAll(setResetQuestion)}
            className="flex-shrink-0 h-[26px] px-2.5 rounded-control text-ui-sm text-vsc-muted hover:text-vsc-fg hover:bg-vsc-item-hover transition-colors"
          >
            Reset All
          </button>

          <button
            type="button"
            onClick={() => setOpen(false)}
            title="Close"
            className="flex-shrink-0 p-1 rounded-sm text-vsc-muted hover:text-vsc-fg hover:bg-vsc-item-hover transition-colors"
          >
            <X size={16} />
          </button>
        </div>

        {/* Body: on the left the search, over the tree or, while something is
            typed, the results; on the right the current page alone. */}
        <div className="flex flex-1 min-h-0">
          <div className="w-[240px] flex-shrink-0 flex flex-col min-h-0 border-r border-vsc-border">
            <SettingsSearch
              inputRef={searchRef}
              fieldClassName={searchFieldClass}
              query={query}
              onQueryChange={setSettingsSearchQuery}
              found={found}
              onPick={openSettingsResult}
            />
            {!searching && (
              <SettingsTree
                pageId={settingsPage}
                expanded={expanded}
                onOpenPage={setSettingsPage}
                onToggle={toggleCategory}
              />
            )}
          </div>

          <section aria-labelledby={pageTitleId} data-settings-page={settingsPage} className="flex-1 min-w-0 flex flex-col">
            <h3
              id={pageTitleId}
              className="flex-shrink-0 mx-4 pt-4 pb-2 border-b border-vsc-border text-ui font-semibold text-vsc-fg"
            >
              {contextLabel(settingsPage)}
            </h3>
            <div ref={pageRef} className="flex-1 overflow-y-auto px-4">
              {settingsPage === KEYBOARD_SHORTCUTS_PAGE ? (
                <KeybindingSettings target={highlight?.kind === 'shortcut' ? highlight.id : null} />
              ) : (
                pageRows.map((item) => {
                  const value = item.key ? values[item.key] : undefined;
                  // An action keeps no value, so there is nothing to reset.
                  const isDefault = item.key ? Object.is(value, settingsDefaults[item.key]) : true;
                  return (
                    <SettingRow
                      key={item.id}
                      note={notes[item.id]}
                      item={item}
                      value={value}
                      isDefault={isDefault}
                      onChange={(raw) => handleChange(item, raw)}
                      onReset={() => handleReset(item)}
                      onAction={handleAction}
                      target={highlight?.kind === 'setting' && highlight.id === item.id}
                    />
                  );
                })
              )}
            </div>
          </section>
        </div>
      </div>
      {/* Over the window, in the window's tree: its Escape and Tab are the
          dialog's (it listens on `window` in the capture phase, ahead of the
          window's own listener on `document`), and a press on its dim area
          is not a press on the window's. Cancel is focused: the answer that
          loses nothing. */}
      <ConfirmDialog
        open={Boolean(resetQuestion)}
        title={resetQuestion?.title}
        message={resetQuestion?.message}
        confirmLabel={resetQuestion?.confirmLabel}
        danger
        initialFocus="cancel"
        onConfirm={() => {
          setResetQuestion(null);
          resetSettings();
        }}
        onCancel={() => setResetQuestion(null)}
      />
      {/* The same guards as Reset All's: Cancel has the keyboard, and the
          click that opened it cannot land on Clear (`confirmClickCounts`). */}
      <ConfirmDialog
        open={clearAsked}
        title={CLEAR_SCROLLBACK_QUESTION.title}
        message={CLEAR_SCROLLBACK_QUESTION.message}
        confirmLabel={CLEAR_SCROLLBACK_QUESTION.confirmLabel}
        danger
        initialFocus="cancel"
        onConfirm={() => {
          setClearAsked(false);
          clearSavedScrollback();
        }}
        onCancel={() => setClearAsked(false)}
      />
    </div>
  );
}

export default SettingsWindow;
