/**
 * Copy Diagnostics, the page ring fails closed (T-20261207-212239-a374,
 * failure-1 section 2): every console.error and console.warn of src/, with
 * what the page ring keeps of it (DCS-*).
 *
 * Why a scan: the ring keeps a console call's first argument (scrubbed) and
 * the names and codes of the errors after it, nothing else
 * (src/lib/diagnostics.js, "Fail closed"). That is safe only while no
 * first argument carries what the scrubber cannot see — a bare file or
 * folder name, a title, a command line, a backend's reason. Each site is
 * listed below with its class:
 *   - 'fixed': the first argument is a plain literal;
 *   - 'scrubbed': a template or an expression that holds only the app's own
 *     values (labels, constants, numbers, names of commands and events) or
 *     what the scrubber writes as a placeholder — the reason says which;
 *   - 'withheld': a constant named with `withholdConsoleDetails`, so the
 *     ring keeps that fixed message alone.
 * A site added, or a first argument changed, fails DCS-01 until someone
 * classifies it here; an entry no longer found fails it too, so the list
 * stays the truth. The scrollback modules hand a `warn` of their own to
 * console.warn (`(...args) => console.warn(...args)`): their warn() calls
 * are listed the same way.
 *
 * A site is keyed by file, method and the first argument's source text
 * (spaces collapsed), with how many times it occurs — not by line, so an
 * edit elsewhere in a file changes nothing here.
 *
 * Retry 2, run 10 (failure-2 R6): a console reached through another name —
 * `console?.warn(…)`, `const c = console`, `const { warn } = console`,
 * `(console).warn(…)` — is a site of its own ('console (an alias)'), which
 * fails DCS-01 and DCS-03 until it is classified in SITES; none exists in
 * src/ today.
 *
 * Run 11 (failure-3 N1): the ring keeps a console line's first argument
 * only when it starts with one of NexTerm's own heads (CONSOLE_HEADS in
 * src/lib/diagnostics.js), or is exactly xterm's parser error
 * (CONSOLE_LIBRARY_LINES); any other line is fixed words. DCS-05 pins the
 * heads both ways: every site's head (its `[Tag] `, or the whole literal
 * when it has none; a withheld site's from its constant) is listed, and
 * every listed head is some site's. DCS-06 pins xterm's line against the
 * bundled xterm, so a changed xterm fails here instead of being trusted.
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, test, assert } from '../e2e/harness/testFramework.js';
import { CONSOLE_HEADS, CONSOLE_LIBRARY_ENTRY, CONSOLE_LIBRARY_LINES } from '../../src/lib/diagnostics.js';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
/** The modules whose own `warn` forwards to console.warn. */
const FORWARDERS = new Set(['src/lib/scrollbackSaver.js', 'src/lib/scrollbackRestore.js', 'src/lib/scrollbackWatch.js']);

/** The source text of the argument starting at `at`, up to its top-level comma or the call's closing bracket. */
function firstArgument(src, at) {
  let i = at;
  let depth = 0;
  let out = '';
  while (i < src.length) {
    const c = src[i];
    if (c === "'" || c === '"') {
      let j = i + 1;
      while (j < src.length && src[j] !== c) j += src[j] === '\\' ? 2 : 1;
      out += src.slice(i, j + 1);
      i = j + 1;
      continue;
    }
    if (c === '`') {
      let j = i + 1;
      let inner = 0;
      while (j < src.length) {
        if (src[j] === '\\') {
          j += 2;
          continue;
        }
        if (src[j] === '$' && src[j + 1] === '{') {
          inner += 1;
          j += 2;
          continue;
        }
        if (src[j] === '}' && inner > 0) inner -= 1;
        else if (src[j] === '`' && inner === 0) break;
        j += 1;
      }
      out += src.slice(i, j + 1);
      i = j + 1;
      continue;
    }
    if ('([{'.includes(c)) depth += 1;
    if (')]}'.includes(c)) {
      if (depth === 0) break;
      depth -= 1;
    }
    if (c === ',' && depth === 0) break;
    out += c;
    i += 1;
  }
  return out.replace(/\s+/g, ' ').trim();
}

/**
 * Every console.warn / console.error of `text` (a call, or the method named
 * without a call: a reference that could log anything), every `console[`,
 * and in a forwarder its own warn() calls. Comment lines are skipped.
 */
function consoleSitesOf(file, text) {
  const found = [];
  const lines = text.split('\n');
  const re = /console\s*\.\s*(warn|error)\b|console\s*\[|\bwarn\s*\(/g;
  let m;
  while ((m = re.exec(text))) {
    const lineNo = text.slice(0, m.index).split('\n').length;
    const line = lines[lineNo - 1];
    const before = line.slice(0, m.index - text.lastIndexOf('\n', m.index - 1) - 1);
    if (/^\s*(\*|\/\/|\/\*)/.test(line) || before.includes('//')) continue;
    if (m[0].startsWith('warn')) {
      if (!FORWARDERS.has(file) || text[m.index - 1] === '.') continue;
      found.push({ file, line: lineNo, method: 'warn()', first: firstArgument(text, m.index + m[0].length) });
      continue;
    }
    if (m[0].includes('[')) {
      found.push({ file, line: lineNo, method: 'console[]', first: '' });
      continue;
    }
    let j = m.index + m[0].length;
    while (/\s/.test(text[j])) j += 1;
    if (text[j] !== '(') {
      found.push({ file, line: lineNo, method: `console.${m[1]} (a reference)`, first: '' });
      continue;
    }
    found.push({ file, line: lineNo, method: `console.${m[1]}`, first: firstArgument(text, j + 1) });
  }
  // A console reached through another name (R6): reported as a site that must be classified.
  const alias = /console\s*\?\.|=\s*console\b(?!\s*\.)|\}\s*=\s*console\b|\(\s*console\s*\)/g;
  const seen = new Set();
  while ((m = alias.exec(text))) {
    const lineNo = text.slice(0, m.index).split('\n').length;
    const line = lines[lineNo - 1];
    const before = line.slice(0, m.index - text.lastIndexOf('\n', m.index - 1) - 1);
    if (/^\s*(\*|\/\/|\/\*)/.test(line) || before.includes('//')) continue;
    const at = m.index + m[0].lastIndexOf('console');
    if (seen.has(at)) continue;
    seen.add(at);
    found.push({ file, line: lineNo, method: 'console (an alias)', first: '', at });
  }
  return found.sort((a, b) => a.line - b.line).map(({ at, ...site }) => site);
}

function scanSrc() {
  const all = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir).sort()) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) walk(path);
      else if (/\.(js|jsx|mjs)$/.test(name)) {
        const file = relative(ROOT, path).split('\\').join('/');
        all.push(...consoleSitesOf(file, readFileSync(path, 'utf8')));
      }
    }
  };
  walk(join(ROOT, 'src'));
  return all;
}

const keyOf = (file, method, first) => JSON.stringify([file, method, first]);

/** [file, method, first argument's source, how many times, class, why (for a class other than 'fixed')]. */
const SITES = [
  ["src/components/command/CommandPalette.jsx", "console.warn", "'[CommandPalette] No file list from the backend; listing the Explorer\\'s tree instead:'", 1, 'fixed'],
  ["src/components/command/CommandPalette.jsx", "console.error", "'Error executing palette item:'", 1, 'fixed'],
  ["src/components/editor/EditorPrompts.jsx", "console.error", "'[EditorPrompts] Save before closing failed; nothing was closed:'", 1, 'fixed'],
  ["src/components/editor/EditorPrompts.jsx", "console.error", "'[EditorPrompts] Closing without saving failed:'", 1, 'fixed'],
  ["src/components/editor/EditorPrompts.jsx", "console.error", "'[EditorPrompts] Overwrite failed:'", 1, 'fixed'],
  ["src/components/editor/EditorPrompts.jsx", "console.error", "'[EditorPrompts] Reload from disk failed:'", 1, 'fixed'],
  ["src/components/terminal/TerminalView.jsx", "console.warn", "'[Terminal] could not send a kitty keyboard key:'", 1, 'fixed'],
  ["src/components/terminal/TerminalView.jsx", "console.warn", "'[Terminal] could not send a modified Enter:'", 1, 'fixed'],
  ["src/components/terminal/terminalRegistry.js", "console.warn", "'[Terminal] WebGL renderer unavailable, using the DOM renderer:'", 1, 'fixed'],
  ["src/components/terminal/terminalRegistry.js", "console.warn", "'[Terminal] could not answer cmd\\'s question:'", 1, 'fixed'],
  ["src/components/terminal/terminalRegistry.js", "console.warn", "'[Terminal] could not act on the terminal after its output:'", 1, 'fixed'],
  ["src/components/terminal/terminalRegistry.js", "console.warn", "'[Terminal] could not take the bell:'", 1, 'fixed'],
  ["src/components/terminal/terminalRegistry.js", "console.warn", "'[Terminal] could not listen for prompts:'", 1, 'fixed'],
  ["src/components/terminal/terminalRegistry.js", "console.warn", "'[Terminal] could not reset the kitty keyboard flags:'", 2, 'fixed'],
  ["src/components/terminal/terminalRegistry.js", "console.warn", "'[Terminal] could not listen for prompts to reset the kitty keyboard flags:'", 1, 'fixed'],
  ["src/components/terminal/terminalRegistry.js", "console.warn", "'[Terminal] could not listen for commands to copy their output:'", 1, 'fixed'],
  ["src/components/terminal/terminalRegistry.js", "console.warn", "'[Terminal] could not note a sent message:'", 1, 'fixed'],
  ["src/components/terminal/terminalRegistry.js", "console.warn", "'[Terminal] the output barrier\\'s callback failed:'", 1, 'fixed'],
  ["src/hooks/useAttention.js", "console.warn", "'[Attention] could not set the taskbar progress:'", 1, 'fixed'],
  ["src/hooks/useAttention.js", "console.warn", "'[Attention] could not mark the active terminal read:'", 1, 'fixed'],
  ["src/hooks/useAttention.js", "console.warn", "'[Attention] could not follow the pointer:'", 1, 'fixed'],
  ["src/hooks/useResourceSampler.js", "console.warn", "'[resources] could not measure the terminals:'", 1, 'fixed'],
  ["src/hooks/useUnsavedGuard.js", "console.warn", "'[unsaved] could not save the scrollback:'", 2, 'fixed'],
  ["src/hooks/useUnsavedGuard.js", "console.error", "`[unsaved] ${what}:`", 2, 'scrubbed', "what is one of fire()'s literal labels"],
  ["src/hooks/useUnsavedGuard.js", "console.error", "'[unsaved] could not check for unsaved changes; leaving anyway:'", 1, 'fixed'],
  ["src/hooks/useUnsavedGuard.js", "console.warn", "'[unsaved] could not tell the backend about unsaved changes:'", 1, 'fixed'],
  ["src/hooks/useUnsavedGuard.js", "console.warn", "'[unsaved] could not tell the backend about unsaved scrollback:'", 1, 'fixed'],
  ["src/hooks/useUnsavedGuard.js", "console.warn", "'[unsaved] could not stop listening:'", 2, 'fixed'],
  ["src/hooks/useUnsavedGuard.js", "console.error", "'[unsaved] cannot answer a close request:'", 1, 'fixed'],
  ["src/hooks/useUnsavedGuard.js", "console.error", "'[unsaved] cannot answer a quit request:'", 1, 'fixed'],
  // In-app updates (B7): src/stores/updateStore.js.
  ["src/stores/updateStore.js", "console.warn", "'[updates] could not read the update status:'", 1, 'fixed'],
  ["src/stores/updateStore.js", "console.warn", "'[updates] no opener to show the download page with:'", 1, 'fixed'],
  ["src/stores/updateStore.js", "console.warn", "'[updates] could not follow the download progress:'", 1, 'fixed'],
  ["src/stores/updateStore.js", "console.warn", "'[updates] the update was not installed:'", 1, 'fixed'],
  ["src/stores/updateStore.js", "console.warn", "'[updates] could not check for unsaved changes before the restart:'", 1, 'fixed'],
  ["src/lib/agentMessageMarks.js", "console.warn", "'[Terminal] could not draw a message mark:'", 1, 'fixed'],
  ["src/lib/agentMessageMarks.js", "console.warn", "'[Terminal] could not look for sent messages:'", 1, 'fixed'],
  ["src/lib/controlBridge.js", "console.error", "'[control] cannot answer control requests:'", 1, 'fixed'],
  ["src/lib/controlBridge.js", "console.warn", "'[control] could not stop listening:'", 1, 'fixed'],
  ["src/lib/controlDispatcher.js", "console.warn", "'[control] could not mark the terminal as controlled:'", 1, 'fixed'],
  ["src/lib/controlDispatcher.js", "console.warn", "'[control] could not close a split made too late:'", 1, 'fixed'],
  ["src/lib/controlDispatcher.js", "console.warn", "'[control] could not type the new split\\'s command:'", 1, 'fixed'],
  ["src/lib/controlDispatcher.js", "console.warn", "'[control] could not ask for attention:'", 1, 'fixed'],
  ["src/lib/controlDispatcher.js", "console.warn", "'[control] a request failed:'", 1, 'fixed'],
  ["src/lib/controlDispatcher.js", "console.warn", "'[control] could not log a request:'", 1, 'fixed'],
  ["src/lib/controlDispatcher.js", "console.warn", "'[control] could not answer a request:'", 1, 'fixed'],
  ["src/lib/controlDispatcher.js", "console.warn", "'[control] nexterm-cli cannot reach this window:'", 1, 'fixed'],
  ["src/lib/controlDispatcher.js", "console.warn", "'[control] could not tell the backend the control settings:'", 1, 'fixed'],
  ["src/lib/focusReport.js", "console.warn", "'[Terminal] could not report focus out:'", 1, 'fixed'],
  ["src/lib/ipc.js", "console.warn", "`[IPC Mock] The agent session history would not fit in ${MOCK_AGENT_HISTORY_MAX_READ_BYTES} bytes: ${low - unprotected.length} pinned, renamed or grouped entries, the least recently used, were dropped from it`", 1, 'scrubbed', "the IPC mock only (no Tauri); two numbers"],
  ["src/lib/ipc.js", "console.warn", "`[IPC Mock] The agent session history could not be read (${why}); it was moved aside to ${name}, and a new one was started`", 1, 'scrubbed', "the IPC mock only (no Tauri); the mock's own refusal and file name"],
  ["src/lib/ipc.js", "console.warn", "`[IPC Mock] ${why}`", 1, 'scrubbed', "the IPC mock only (no Tauri); a constant and a version number"],
  ["src/lib/ipc.js", "console.error", "`[IPC Mock] Error in event listener for ${event}:`", 1, 'scrubbed', "the IPC mock only (no Tauri); an event name of the app's"],
  ["src/lib/ipc.js", "console.warn", "`[IPC Mock] The saved scrollback of ${tabId} is not restored: it is larger than ${MOCK_SCROLLBACK_MAX_FILE_BYTES} bytes`", 1, 'scrubbed', "the IPC mock only (no Tauri); a mock tab id and a number"],
  ["src/lib/ipc.js", "console.error", "`[IPC] Tauri core module failed to load; serving '${command}' from the browser mock:`", 1, 'scrubbed', "a command name of the app's, quoted: <text>"],
  ["src/lib/ipc.js", "console.error", "`[IPC] Tauri event module failed to load; subscribing '${event}' on the browser mock:`", 1, 'scrubbed', "an event name of the app's, quoted: <text>"],
  ["src/lib/keepAwake.js", "console.warn", "'[keep-awake] could not let the computer sleep again:'", 1, 'fixed'],
  ["src/lib/keepAwake.js", "console.warn", "'[keep-awake] could not keep the computer awake:'", 1, 'fixed'],
  ["src/lib/kittyKeyboard.js", "console.warn", "'[Terminal] could not encode a key for the kitty keyboard protocol:'", 2, 'fixed'],
  ["src/lib/kittyKeyboard.js", "console.warn", "'[Terminal] could not read the kitty keyboard setting:'", 1, 'fixed'],
  ["src/lib/kittyKeyboard.js", "console.warn", "'[Terminal] could not read the kitty keyboard flags:'", 1, 'fixed'],
  ["src/lib/kittyKeyboard.js", "console.warn", "`[Terminal] could not handle ${what}:`", 1, 'scrubbed', "what is a literal sequence name ('OSC 9', 'XTMODKEYS', ...)"],
  ["src/lib/kittyKeyboard.js", "console.warn", "'[Terminal] could not follow a reset:'", 1, 'fixed'],
  ["src/lib/kittyKeyboard.js", "console.warn", "'[Terminal] could not follow the screen switch:'", 1, 'fixed'],
  ["src/lib/lastCommandOutput.js", "console.warn", "'[Terminal] could not track a command:'", 1, 'fixed'],
  ["src/lib/lastCommandOutput.js", "console.warn", "'[Terminal] could not stop listening for commands:'", 1, 'fixed'],
  ["src/lib/modifyOtherKeys.js", "console.warn", "`[Terminal] could not handle ${what}:`", 1, 'scrubbed', "what is a literal sequence name ('OSC 9', 'XTMODKEYS', ...)"],
  ["src/lib/modifyOtherKeys.js", "console.warn", "'[Terminal] could not follow the screen switch:'", 1, 'fixed'],
  ["src/lib/modifyOtherKeys.js", "console.warn", "'[Terminal] could not encode a modified Enter:'", 1, 'fixed'],
  ["src/lib/mouseReporting.js", "console.warn", "`[Terminal] mouse reporting's ${label} failed; ignoring it so the terminal keeps working:`", 1, 'scrubbed', "label is a literal handler name, or a listener's position and function name"],
  ["src/lib/mouseReporting.js", "console.warn", "`[Terminal] could not switch mouse tracking from ${current} to ${target}: this xterm has no mouse service to set`", 1, 'scrubbed', "xterm's mouse-tracking mode names"],
  ["src/lib/nativeMenu.js", "console.warn", "'[menu] could not update the native shortcuts:'", 1, 'fixed'],
  ["src/lib/openExternal.js", "console.warn", "'[openExternal] refused a URL that is not http(s):'", 1, 'fixed'],
  ["src/lib/openExternal.js", "console.warn", "'[openExternal] the backend refused to open'", 1, 'fixed'],
  ["src/lib/osc52.js", "console.warn", "'[Terminal] could not handle OSC 52:'", 1, 'fixed'],
  ["src/lib/osc52.js", "console.warn", "'[Terminal] could not set the clipboard (OSC 52):'", 1, 'fixed'],
  ["src/lib/outputContext.js", "console.warn", "'[Terminal] could not mark where the directory changed:'", 1, 'fixed'],
  ["src/lib/outputPacing.js", "console.warn", "'[Terminal] could not write held output into its terminal:'", 1, 'fixed'],
  ["src/lib/pasteFiles.js", "console.warn", "'[Terminal] could not tell how to paste copied files; pasting as before:'", 1, 'fixed'],
  ["src/lib/pasteFiles.js", "console.warn", "'[Terminal] could not say that copied files were left out:'", 1, 'fixed'],
  ["src/lib/pasteWarning.js", "console.warn", "'[Terminal] the multi-line paste check failed; pasting as usual:'", 1, 'fixed'],
  ["src/lib/pasteWarning.js", "console.warn", "'[Terminal] could not read the files on the clipboard; pasting its text:'", 1, 'fixed'],
  ["src/lib/pasteWarning.js", "console.warn", "'[Terminal] a paste of copied files failed; nothing was pasted:'", 1, 'fixed'],
  ["src/lib/pasteWarning.js", "console.warn", "'[Terminal] could not ask whether the terminal takes a paste:'", 1, 'fixed'],
  ["src/lib/pasteWarning.js", "console.warn", "'[Terminal] the multi-line paste question failed; nothing was pasted:'", 1, 'fixed'],
  ["src/lib/pasteWarning.js", "console.warn", "'[Terminal] could not take back the multi-line paste question:'", 1, 'fixed'],
  ["src/lib/perf/perfMode.js", "console.error", "'[perf] the run failed:'", 1, 'fixed'],
  ["src/lib/programNotifications.js", "console.warn", "`[Terminal] could not handle ${what}:`", 1, 'scrubbed', "what is a literal sequence name ('OSC 9', 'XTMODKEYS', ...)"],
  ["src/lib/programNotifications.js", "console.warn", "'[Terminal] could not pass on a notification:'", 1, 'fixed'],
  ["src/lib/promptMarks.js", "console.warn", "'[Terminal] could not draw a prompt mark:'", 1, 'fixed'],
  ["src/lib/promptMarks.js", "console.warn", "'[Terminal] could not mark a prompt:'", 1, 'fixed'],
  ["src/lib/ptyOutputBus.js", "console.warn", "'[Terminal] could not write output into its terminal:'", 1, 'fixed'],
  ["src/lib/ptyOutputBus.js", "console.warn", "'[Terminal] could not write kept output into its terminal:'", 1, 'fixed'],
  ["src/lib/ptyOutputBus.js", "console.warn", "'[Terminal] could not listen for shell output:'", 1, 'fixed'],
  ["src/lib/readOnly.js", "console.warn", "'[Terminal] could not read whether the terminal is read-only; treating it as read-only:'", 1, 'fixed'],
  ["src/lib/readOnly.js", "console.warn", "'[Terminal] could not follow user input; read-only is unavailable here:'", 1, 'fixed'],
  ["src/lib/readOnly.js", "console.warn", "'[Terminal] the read-only gate failed on a chunk:'", 1, 'fixed'],
  ["src/lib/readOnly.js", "console.warn", "'[Terminal] could not install the read-only gate:'", 1, 'fixed'],
  ["src/lib/scrollbackRestore.js", "console.warn", "...args", 1, 'scrubbed', "forwards the module's own warn() calls, each classified here as warn()"],
  ["src/lib/scrollbackRestore.js", "warn()", "'[scrollback] could not restore the scrollback of a terminal:'", 1, 'fixed'],
  ["src/lib/scrollbackSaver.js", "console.warn", "...args", 1, 'scrubbed', "forwards the module's own warn() calls, each classified here as warn()"],
  ["src/lib/scrollbackSaver.js", "warn()", "'[scrollback] could not report unsaved scrollback:'", 1, 'fixed'],
  ["src/lib/scrollbackSaver.js", "warn()", "'[scrollback] not saving or restoring any scrollback in this window for the rest of the session:'", 1, 'fixed'],
  ["src/lib/scrollbackSaver.js", "warn()", "`[scrollback] ${failuresInARow} saves failed in a row; not saving scrollback, trying once a minute:`", 1, 'scrubbed', "a count; the backend's reason is a further argument"],
  ["src/lib/scrollbackSaver.js", "warn()", "'[scrollback] a scrollback request failed:'", 1, 'fixed'],
  ["src/lib/scrollbackSaver.js", "warn()", "'[scrollback] could not read the scrollback of a terminal:'", 1, 'fixed'],
  ["src/lib/scrollbackSaver.js", "warn()", "'[scrollback] could not save before leaving:'", 1, 'fixed'],
  ["src/lib/scrollbackSession.js", "console.warn", "'[scrollback] a listener for unsaved scrollback failed:'", 1, 'fixed'],
  ["src/lib/scrollbackWatch.js", "console.warn", "...args", 1, 'scrubbed', "forwards the module's own warn() calls, each classified here as warn()"],
  ["src/lib/scrollbackWatch.js", "warn()", "'[Terminal] could not note a change to save:'", 1, 'fixed'],
  ["src/lib/terminalClipboard.js", "console.warn", "'[Terminal] could not copy the selection:'", 2, 'fixed'],
  ["src/lib/terminalCompat.js", "console.warn", "'[Terminal] wheel over the scrollback failed:'", 1, 'fixed'],
  ["src/lib/terminalCompat.js", "console.warn", "'[Terminal] could not answer XTVERSION:'", 1, 'fixed'],
  ["src/lib/terminalCompat.js", "console.warn", "'[Terminal] grapheme widths unavailable, measuring with xterm defaults:'", 1, 'fixed'],
  ["src/lib/terminalFileDrop.js", "console.warn", "'[drop] could not follow file drags:'", 1, 'fixed'],
  ["src/lib/terminalProgress.js", "console.warn", "'[Progress] could not deliver an update:'", 1, 'fixed'],
  ["src/lib/terminalProgress.js", "console.warn", "'[Terminal] could not pass on a progress report:'", 1, 'fixed'],
  ["src/lib/terminalProgress.js", "console.warn", "'[Terminal] could not handle OSC 9;4:'", 1, 'fixed'],
  ["src/lib/terminalRightClick.js", "console.warn", "'[Terminal] a right-click could not paste the clipboard:'", 1, 'fixed'],
  ["src/lib/terminalRightClick.js", "console.warn", "`[Terminal] the right-click binding's ${label} handler failed; ignoring it:`", 1, 'scrubbed', "label is a literal handler name"],
  ["src/lib/webglLifecycle.js", "console.warn", "'[Terminal] disposing the WebGL renderer failed:'", 1, 'fixed'],
  ["src/stores/agentHistoryStore.js", "console.warn", "`[AgentHistory] ${what}:`", 1, 'scrubbed', "what is a literal label of the store's; the backend's reason is a further argument"],
  ["src/stores/agentHistoryStore.js", "console.error", "'[AgentHistory] a lifecycle listener failed:'", 1, 'fixed'],
  ["src/stores/branchStore.js", "console.warn", "`[Branch] could not look up a branch (${why}):`", 1, 'scrubbed', "why is 'no answer in time' or 'refused'"],
  ["src/stores/editorStore.js", "console.error", "'[EditorStore] Failed to save a file:'", 1, 'fixed'],
  ["src/stores/editorStore.js", "console.error", "'[EditorStore] Could not read a file again for its preview:'", 2, 'fixed'],
  ["src/stores/editorStore.js", "console.error", "'[EditorStore] A preview read failed:'", 1, 'fixed'],
  ["src/stores/editorStore.js", "console.error", "'[EditorStore] A preview check failed:'", 1, 'fixed'],
  ["src/stores/editorStore.js", "console.warn", "'[EditorStore] Not reopened from the last session:'", 1, 'fixed'],
  ["src/stores/editorStore.js", "console.error", "'[EditorStore] Could not restore the editor tabs of a folder:'", 1, 'fixed'],
  ["src/stores/editorStore.js", "console.error", "'[EditorStore] Failed to open an image:'", 1, 'fixed'],
  ["src/stores/editorStore.js", "console.error", "'[EditorStore] Failed to open a file:'", 1, 'fixed'],
  ["src/stores/editorStore.js", "console.error", "'[EditorStore] Failed to resolve workspace root:'", 1, 'fixed'],
  ["src/stores/editorStore.js", "console.error", "'[EditorStore] Failed to read a folder:'", 1, 'fixed'],
  ["src/stores/editorStore.js", "console.error", "'[EditorStore] Failed to read directory:'", 1, 'fixed'],
  ["src/stores/editorStore.js", "console.error", "'[EditorStore] Could not open a folder:'", 1, 'fixed'],
  ["src/stores/editorStore.js", "console.error", "'[EditorStore] Failed to change workspace root:'", 1, 'fixed'],
  ["src/stores/editorStore.js", "console.error", "'[EditorStore] Failed to preview a file:'", 1, 'fixed'],
  ["src/stores/editorStore.js", "console.error", "'[EditorStore] Failed to create a file:'", 1, 'fixed'],
  ["src/stores/editorStore.js", "console.error", "'[EditorStore] Failed to create a folder:'", 1, 'fixed'],
  ["src/stores/editorStore.js", "console.error", "'[EditorStore] Failed to delete:'", 1, 'fixed'],
  ["src/stores/editorStore.js", "console.error", "'[EditorStore] Failed to rename:'", 1, 'fixed'],
  ["src/stores/editorStore.js", "console.error", "'[EditorStore] Failed to paste:'", 1, 'fixed'],
  ["src/stores/gitStore.js", "console.warn", "'[git] could not read status:'", 1, 'fixed'],
  ["src/stores/projectCommandsStore.js", "console.warn", "NOT_SHOWN", 1, 'withheld', "the notice quotes the backend's reason and the folder's commands"],
  ["src/stores/settingsStore.js", "console.error", "'[settings] could not set OSC 7501 program status:'", 1, 'fixed'],
  ["src/stores/systemStore.js", "console.warn", "'[system] could not list shells:'", 1, 'fixed'],
  ["src/stores/systemStore.js", "console.warn", "'[SystemStore] system_get_info unavailable; using browser defaults:'", 1, 'fixed'],
  ["src/stores/terminalStore.js", "console.warn", "'[TerminalStore] a command-end listener failed:'", 1, 'fixed'],
  ["src/stores/terminalStore.js", "console.warn", "'[TerminalStore] a title-shown listener failed:'", 1, 'fixed'],
  ["src/stores/terminalStore.js", "console.warn", "'[TerminalStore] a conversation-replaced listener failed:'", 1, 'fixed'],
  ["src/stores/terminalStore.js", "console.warn", "'[TerminalStore] a program-signal listener failed:'", 1, 'fixed'],
  ["src/stores/terminalStore.js", "console.warn", "'[TerminalStore] could not look up the opencode conversation:'", 1, 'fixed'],
  ["src/stores/terminalStore.js", "console.warn", "'[TerminalStore] could not note an agent launch:'", 1, 'fixed'],
  ["src/stores/terminalStore.js", "console.warn", "'[TerminalStore] could not focus the terminal:'", 1, 'fixed'],
  ["src/stores/terminalStore.js", "console.warn", "START_DIR_REFUSED", 1, 'withheld', "AC15: the folder is a further argument"],
  ["src/stores/terminalStore.js", "console.error", "'[TerminalStore] Failed to create terminal tab:'", 1, 'fixed'],
  ["src/stores/terminalStore.js", "console.warn", "`[TerminalStore] ${READ_ONLY_RESUME_NOTICE}`", 1, 'scrubbed', "a constant of src/lib/readOnly.js"],
  ["src/stores/terminalStore.js", "console.warn", "'[TerminalStore] could not show a desktop notification:'", 1, 'fixed'],
  ["src/stores/terminalStore.js", "console.warn", "'[TerminalStore] could not type a startup command:'", 1, 'fixed'],
  ["src/stores/terminalStore.js", "console.warn", "'[TerminalStore] pty_kill failed:'", 2, 'fixed'],
  ["src/stores/terminalStore.js", "console.error", "RESTORE_SKIPPED", 1, 'withheld', "AC15: the saved title is a further argument"],
  ["src/stores/terminalStore.js", "console.warn", "'[TerminalStore] the editor bridge failed on a restored layout:'", 1, 'fixed'],
  ["src/stores/terminalStore.js", "console.warn", "'[TerminalStore] Could not reap previous terminal sessions:'", 1, 'fixed'],
  ["src/stores/terminalStore.js", "console.error", "'[TerminalStore] Failed to restore saved terminal layout — falling back to a single terminal:'", 1, 'fixed'],
  ["src/stores/terminalStore.js", "console.warn", "FIRST_DIR_REFUSED", 1, 'withheld', "AC15: the folder is a further argument"],
  ["src/stores/terminalStore.js", "console.error", "'[TerminalStore] Failed to initialize terminal session:'", 1, 'fixed'],
  ["src/stores/terminalStore.js", "console.error", "'[TerminalStore] Unknown agent:'", 1, 'fixed'],
  ["src/stores/terminalStore.js", "console.warn", "`[TerminalStore] ${note}`", 3, 'scrubbed', "built from the agent's product name (agentLabel) and readOnlyAgentNotice"],
  ["src/stores/terminalStore.js", "console.warn", "`[TerminalStore] ${why}`", 1, 'scrubbed', "a literal of the closure"],
  ["src/stores/terminalStore.js", "console.warn", "`[TerminalStore] ${NEVER_SAVED_NOTE}`", 1, 'scrubbed', "a constant of the module"],
  ["src/stores/terminalStore.js", "console.warn", "RESUME_NOTE_NOT_SHOWN", 1, 'withheld', "AC15: the note names the folder and the conversation"],
  ["src/stores/terminalStore.js", "console.warn", "`[TerminalStore] ${FORK_HIDDEN_NOTE}`", 1, 'scrubbed', "a constant of the module"],
  ["src/stores/terminalStore.js", "console.warn", "`[TerminalStore] ${FORK_BUSY_NOTE}`", 1, 'scrubbed', "a constant of the module"],
  ["src/stores/terminalStore.js", "console.warn", "`[TerminalStore] ${FORK_NEVER_SAVED_NOTE}`", 1, 'scrubbed', "a constant of the module"],
  ["src/stores/terminalStore.js", "console.warn", "PROJECT_COMMAND_NOT_SHOWN", 1, 'withheld', "AC15: the note quotes the user's command line"],
  ["src/stores/terminalStore.js", "console.error", "'[TerminalStore] Raw write failed:'", 2, 'fixed'],
  ["src/stores/terminalStore.js", "console.error", "'[TerminalStore] Could not start a new shell:'", 1, 'fixed'],
  ["src/stores/terminalStore.js", "console.error", "'[TerminalStore] Resize failed:'", 1, 'fixed'],
];

const PLAIN_LITERAL = /^(?:'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"|`[^`$]*`)$/;

describe('Copy Diagnostics: every console site of src/ is classified (fail closed)', () => {
  test('DCS-01: every console.warn / console.error of src/ (and the forwarders\' warn()) is listed with its count, and no listed site is gone', () => {
    const found = scanSrc();
    const counts = new Map();
    const where = new Map();
    for (const s of found) {
      const key = keyOf(s.file, s.method, s.first);
      counts.set(key, (counts.get(key) ?? 0) + 1);
      where.set(key, [...(where.get(key) ?? []), `${s.file}:${s.line}`]);
    }
    const listed = new Map(SITES.map(([file, method, first, n]) => [keyOf(file, method, first), n]));
    assert.equal(listed.size, SITES.length, 'a site listed twice');
    const unknown = [...counts.keys()].filter((k) => !listed.has(k)).map((k) => `${where.get(k).join(', ')}: ${k}`);
    assert.deepEqual(unknown, [], 'console sites no one classified: add each to SITES with its class (and change it if its first argument carries the user\'s text)');
    const wrongCount = [...listed].filter(([k, n]) => counts.has(k) && counts.get(k) !== n).map(([k, n]) => `${k}: listed ${n}, found ${counts.get(k)}`);
    assert.deepEqual(wrongCount, [], 'counts changed');
    const gone = [...listed.keys()].filter((k) => !counts.has(k));
    assert.deepEqual(gone, [], 'listed sites no longer found');
    assert.ok(found.length >= 180, `the scan found ${found.length} sites: it cannot have missed whole files`);
  });

  test("DCS-02: a 'fixed' site's first argument is a plain literal; a 'scrubbed' one is not and says why; a 'withheld' one is a constant made with withholdConsoleDetails in its file", () => {
    const texts = new Map();
    const source = (file) => texts.get(file) ?? texts.set(file, readFileSync(join(ROOT, file), 'utf8')).get(file);
    const wrong = [];
    for (const [file, method, first, , cls, why] of SITES) {
      const at = `${file} ${method} ${first}`;
      if (!['fixed', 'scrubbed', 'withheld'].includes(cls)) wrong.push(`${at}: class ${cls}`);
      if (cls === 'fixed' && !PLAIN_LITERAL.test(first)) wrong.push(`${at}: 'fixed', yet not a plain literal`);
      if (cls !== 'fixed' && PLAIN_LITERAL.test(first)) wrong.push(`${at}: a plain literal is 'fixed'`);
      if (cls !== 'fixed' && !(typeof why === 'string' && why.length > 8)) wrong.push(`${at}: no reason given`);
      if (cls === 'withheld') {
        const made = new RegExp(`\\bconst ${first} = withholdConsoleDetails\\(\\s*'[^'\\\\]*'\\s*\\)`);
        if (!/^[A-Z][A-Z0-9_]*$/.test(first) || !made.test(source(file))) wrong.push(`${at}: not a fixed message named with withholdConsoleDetails in its file`);
      }
    }
    assert.deepEqual(wrong, []);
  });

  test('DCS-03: no console method is reached any other way — no console[...], no console.warn or console.error passed around uncalled, no console under another name unless classified', () => {
    const classified = new Set(SITES.map(([file, method, first]) => keyOf(file, method, first)));
    const odd = scanSrc().filter((s) => !['console.warn', 'console.error', 'warn()'].includes(s.method) && !(s.method === 'console (an alias)' && classified.has(keyOf(s.file, s.method, s.first))));
    assert.deepEqual(odd.map((s) => `${s.file}:${s.line} ${s.method}`), []);
  });

  test('DCS-04: the scan itself sees a new site, a changed first argument, a reference and console[...]', () => {
    const sample = [
      "console.warn('[x] fixed:', err);",
      'console.error(`[x] opened ${path}:`, err);',
      '// console.warn(`[x] a comment ${path}`);',
      'const log = console.warn;',
      "console['error']('x');",
      "console.warn(\n  '[x] over lines:',\n  err\n);",
      'console?.warn(`[x] ${path}`);',
      'const c = console;',
      'const { warn } = console;',
      '(console).error(`[x] ${path}`);',
      '// const d = console;',
    ].join('\n');
    const sites = consoleSitesOf('src/x.js', sample);
    assert.deepEqual(
      sites.map((s) => [s.method, s.first]),
      [
        ['console.warn', "'[x] fixed:'"],
        ['console.error', '`[x] opened ${path}:`'],
        ['console.warn (a reference)', ''],
        ['console[]', ''],
        ['console.warn', "'[x] over lines:'"],
        ['console (an alias)', ''],
        ['console (an alias)', ''],
        ['console (an alias)', ''],
        ['console (an alias)', ''],
      ]
    );
    assert.deepEqual(sites.slice(5).map((s) => s.line), [10, 11, 12, 13], 'each alias on its own line, the comment skipped');
    const listed = new Set(SITES.map(([file, method, first]) => keyOf(file, method, first)));
    assert.ok(!listed.has(keyOf('src/x.js', 'console.error', '`[x] opened ${path}:`')), 'a site of a file not in src/ is not listed');
    const forwarded = consoleSitesOf('src/lib/scrollbackSaver.js', "warn(`[scrollback] ${tabId} failed:`, err);\nthis.warn('not ours');");
    assert.deepEqual(forwarded.map((s) => [s.method, s.first]), [['warn()', '`[scrollback] ${tabId} failed:`']], "a forwarder's own warn() is scanned; a method named warn is not");
  });

  test("DCS-05: every site's head is in CONSOLE_HEADS and every head there is some site's (failure-3 N1: a head missing drops the app's own line, a stale one lets a library's through)", () => {
    const texts = new Map();
    const source = (file) => texts.get(file) ?? texts.set(file, readFileSync(join(ROOT, file), 'utf8')).get(file);
    const heads = new Map();
    const wrong = [];
    for (const [file, method, first, , cls] of SITES) {
      const at = `${file} ${method} ${first}`;
      const start = fixedStart(first, cls === 'withheld' ? source(file) : '');
      if (start === FORWARDS) continue;
      const head = headOf(start);
      if (!head) {
        wrong.push(`${at}: no fixed words before what it fills in`);
        continue;
      }
      heads.set(head, [...(heads.get(head) ?? []), at]);
      if (!CONSOLE_HEADS.includes(head)) wrong.push(`${at}: its head ${JSON.stringify(head)} is not in CONSOLE_HEADS, so the ring would keep it as a library's line`);
      if (!CONSOLE_HEADS.some((h) => start.startsWith(h))) wrong.push(`${at}: starts with no head of CONSOLE_HEADS`);
    }
    assert.deepEqual(wrong, []);
    const stale = CONSOLE_HEADS.filter((h) => !heads.has(h));
    assert.deepEqual(stale, [], 'heads no console site of src/ starts with: a library line starting so would be kept');
    assert.equal(new Set(CONSOLE_HEADS).size, CONSOLE_HEADS.length, 'a head listed twice');
    assert.ok(Object.isFrozen(CONSOLE_HEADS), 'the list cannot be added to at run time');
    assert.ok(heads.size >= 20, `${heads.size} heads: the scan cannot have missed whole files`);
    // The scan's own helpers on the shapes it meets.
    assert.equal(fixedStart("'[x] it\\'s fixed:'", ''), "[x] it's fixed:");
    assert.equal(fixedStart('`[x] ${what}:`', ''), '[x] ');
    assert.equal(fixedStart('`${what} [x]`', ''), '');
    assert.equal(fixedStart('NAME', "const NAME = withholdConsoleDetails('[y] withheld:');"), '[y] withheld:');
    assert.equal(fixedStart('...args', ''), FORWARDS);
    assert.deepEqual(['[x] a', 'Error executing palette item:', '[', ''].map(headOf), ['[x] ', 'Error executing palette item:', '[', '']);
  });

  test("DCS-06: xterm's parser error, the one library line kept by its words, is pinned against the bundled xterm; no kept line or fixed entry starts like the app's", () => {
    assert.deepEqual([...CONSOLE_LIBRARY_LINES].sort(), LIBRARY_LINES.map(([line]) => line).sort(), 'CONSOLE_LIBRARY_LINES and this table list the same lines');
    assert.ok(Object.isFrozen(CONSOLE_LIBRARY_LINES));
    for (const [line, file, evidence] of LIBRARY_LINES) {
      const bundle = readFileSync(join(ROOT, file), 'utf8');
      for (const piece of evidence) assert.ok(bundle.includes(piece), `${file} no longer holds ${piece}: ${JSON.stringify(line)} is stale`);
      assert.ok(!CONSOLE_HEADS.some((h) => line.startsWith(h)), `${line} starts like the app's own`);
    }
    for (const words of Object.values(CONSOLE_LIBRARY_ENTRY)) assert.ok(!CONSOLE_HEADS.some((h) => words.startsWith(h)), words);
  });
});

/** What `fixedStart` gives for a forwarder's `...args`: its own warn() calls are the sites. */
const FORWARDS = Symbol('forwards');

/**
 * The fixed words a site's first argument starts with, as the ring sees them:
 * a literal's text; a template's up to the first `${`; a withheld constant's
 * literal (from `text`, its file); FORWARDS for `...args`.
 */
function fixedStart(first, text) {
  if (first === '...args') return FORWARDS;
  const unescape = (body) => body.replace(/\\(.)/g, '$1');
  if (/^'.*'$|^".*"$/.test(first)) return unescape(first.slice(1, -1));
  if (first.startsWith('`')) return unescape(first.slice(1).split('${')[0].replace(/`$/, ''));
  const made = new RegExp(`\\bconst ${first} = withholdConsoleDetails\\(\\s*'((?:[^'\\\\]|\\\\.)*)'\\s*\\)`).exec(text);
  return made ? unescape(made[1]) : '';
}

/** A site's head: its leading `[Tag] `, or the whole of its fixed words when it has none. */
function headOf(start) {
  const tag = /^\[[^\]\n]{1,40}\] /.exec(start);
  return tag ? tag[0] : start;
}

/** [line, the bundle it comes from, what in that bundle makes it so]. */
const LIBRARY_LINES = [
  // xterm 6.0's LogService: console.error('xterm.js: ' + 'Parsing error: ', state) — the state a further argument.
  ['xterm.js: Parsing error: ', 'node_modules/@xterm/xterm/lib/xterm.mjs', ['"xterm.js: "', '_logService.error("Parsing error: ",']],
];
