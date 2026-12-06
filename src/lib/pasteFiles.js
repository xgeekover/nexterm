/**
 * Files copied in Finder or Explorer, pasted into a terminal as their paths —
 * Settings ▸ Terminal ▸ Paste Copied Files as Paths (bundle 7, F7), on unless
 * turned off.
 *
 * Why: a file copied in Finder or Explorer pasted nothing a shell could use.
 * Explorer puts no text beside the files. Finder puts their names alone, which
 * name no file from wherever the shell is, and WebKit empties the paste's text
 * altogether when the pasteboard holds file names (DataTransfer.cpp,
 * `shouldSuppressGetAndSetDataToAvoidExposingFilePaths`), so ⌘V pasted
 * nothing at all — or, to a program that asked for bracketed paste, the empty
 * paste OpenCode and Claude Code take as "attach the clipboard's image".
 * Dropping the same files on the pane has always written their paths.
 *
 * What a paste of files writes is exactly what a drop of them writes:
 * `formatDroppedPaths` (src/lib/dropPaths.js) for the tab's shell — its own
 * quoting, a WSL shell's /mnt/c, Finder's decomposed Hangul composed — joined
 * by single spaces, through xterm's own `paste`, so it is bracketed when the
 * program asked for that. It is never held by the multi-line question
 * (src/lib/pasteWarning.js): one line, however many files. Files win over the
 * clipboard's text. A path that cannot be written for the shell is left out,
 * and the terminal says how many were — never the path itself: a control
 * character in it is one reason it was left out. No paste marker can reach
 * the text: `formatDroppedPaths` leaves out any path with a control
 * character, ESC included.
 *
 * Two ways in, both reading the files from the backend (`clipboard_read`,
 * src-tauri/src/commands/clipboard.rs — no webview gives a page their paths):
 *
 *   - a right-click paste (src/lib/terminalRightClick.js) reads the backend
 *     anyway; files go first;
 *   - the browser's paste — ⌘V, Ctrl+V, Shift+Insert, the macOS Edit menu's
 *     Paste, which AppKit sends to the webview as `paste:` — is taken by
 *     src/lib/pasteWarning.js only when its `clipboardData.types` lists
 *     'Files' (`holdsFiles`). Then it is cancelled at once, the backend is
 *     asked, and with no files (or a failed read) the event's own text,
 *     captured before asking, goes the way it always went. WebKit lists
 *     'Files' for a paste whenever the pasteboard holds file names
 *     (`DataTransfer::types`; the Mac pasteboard counts them by
 *     NSFilenamesPboardType, which AppKit reports for Finder's file URLs —
 *     measured on a pasteboard of its own). Chromium, and so WebView2, lists
 *     it for Explorer's CF_HDROP — WINDOWS_VERIFICATION.md V79 checks that.
 *     A paste without 'Files' is never delayed by an IPC call.
 *
 * Off, a paste is exactly what it was before this file: text.
 *
 * Pure but for the terminal it is handed. tests/adversarial/paste_files.test.js.
 */
import { formatDroppedPaths } from './dropPaths.js';

/** The file paths in a `clipboard_read` answer's `files`: its non-empty strings, in order. */
export function clipboardFiles(files) {
  return Array.isArray(files) ? files.filter((path) => typeof path === 'string' && path !== '') : [];
}

/**
 * Whether a paste event's `clipboardData` says files are on the clipboard:
 * its `types` lists 'Files'. An array in today's engines, a DOMStringList
 * (`contains`) in older ones; anything else is no.
 */
export function holdsFiles(clipboardData) {
  const types = clipboardData?.types;
  if (!types) return false;
  try {
    if (typeof types.includes === 'function') return types.includes('Files');
    if (typeof types.contains === 'function') return Boolean(types.contains('Files'));
    return Array.from(types).includes('Files');
  } catch {
    return false;
  }
}

/** What the terminal says when `count` copied files could not be written for its shell. */
export function skippedFilesNotice(count) {
  return count === 1
    ? '1 copied file was left out of the paste: its path cannot be written for this shell'
    : `${count} copied files were left out of the paste: their paths cannot be written for this shell`;
}

/**
 * How a paste writes files now — `{ shellPath, platform, notice }` — or null
 * when the setting is off. `option` is what the registry hands both bindings:
 * `enabled()` (the setting, read at every paste, so a change applies to the
 * next one), `shell()` (`{ shellPath, platform }` of the tab) and
 * `notice(message)`. One that cannot be read is null: the paste goes as it
 * did before this setting existed.
 */
export function filePasteNow(option) {
  if (!option || typeof option.enabled !== 'function') return null;
  try {
    if (!option.enabled()) return null;
    const shell = typeof option.shell === 'function' ? option.shell() ?? {} : {};
    return {
      shellPath: shell.shellPath ?? null,
      platform: shell.platform ?? null,
      notice: typeof option.notice === 'function' ? option.notice : null,
    };
  } catch (err) {
    console.warn('[Terminal] could not tell how to paste copied files; pasting as before:', err);
    return null;
  }
}

/**
 * Paste `files` into `term` as a drop of them would: their paths written for
 * `shellPath` on `platform`, through xterm's `paste`. Returns 'files' when
 * something went in, 'nothing' when every path was left out — the clipboard's
 * text is not pasted instead: the user copied files. `notice` is told about
 * any path left out.
 */
export function pasteFilePaths(term, files, { shellPath = null, platform = null, notice = null } = {}) {
  const { text, skipped } = formatDroppedPaths(files, { shellPath, platform });
  if (skipped.length > 0 && typeof notice === 'function') {
    try {
      notice(skippedFilesNotice(skipped.length));
    } catch (err) {
      console.warn('[Terminal] could not say that copied files were left out:', err);
    }
  }
  if (!text) return 'nothing';
  term.paste(text);
  return 'files';
}

export default { clipboardFiles, holdsFiles, skippedFilesNotice, filePasteNow, pasteFilePaths };
