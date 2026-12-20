/**
 * Copy Diagnostics' report (T-20261207-212239-a374): the facts that explain a
 * bug seen in real use, as plain text a user pastes into a report.
 *
 * Why a report at all: a release Windows build has no console, and the
 * webview's console is closed unless someone opens the inspector, so the
 * problems both rings keep (src-tauri/src/diagnostics.rs, src/lib/
 * diagnostics.js) reached nobody. A bug report also needs what the problems
 * alone do not say: the app and OS versions, the webview, how many terminals
 * and what draws them, and which settings were changed.
 *
 * Two steps, so the second can be checked with no app around it:
 *   - `collectDiagnosticFacts()` reads the stores (terminals, groups, the
 *     settings, the system), the IME trace's state, the page ring, the
 *     navigator and each terminal's renderer (terminalRegistry.js's
 *     `rendererSummary`), and notes the backend snapshot's mask material for
 *     the page ring (`noteMaskMaterial`);
 *   - `buildDiagnosticsReport(facts)` is pure: the same facts give the same
 *     text. It is the only thing that turns facts into text.
 *
 * What never reaches the report, by construction rather than by masking: a
 * terminal's text, title, folder, session id or tab id (a terminal is T1,
 * T2, … in store order, with its shell's kind and file name only), typed
 * input, the clipboard, environment values (the mask material is used to
 * mask and is never printed) and file contents. The builder reads only the
 * fields it names from each fact, so a fact that carries more (a summary
 * with a title in it) adds nothing.
 *
 * Settings: only those that differ from SETTINGS_DEFAULTS, and every key is
 * classified once — DIAG_SETTINGS_LISTED shows the value (booleans, numbers,
 * the enums, built-in theme ids, the font family cut and masked),
 * DIAG_SETTINGS_WITHHELD shows only that it changed, or a count (commands,
 * paths, the editor command, imported themes, key bindings, the default
 * shell's path). A key in neither list is withheld: a setting added later
 * stays out of the report until someone decides it may be shown. A listed
 * value that is not of its kind (a hand-edited enum, say) is withheld too.
 *
 * What each entry keeps is said in the report's first lines
 * (`DIAGNOSTICS_REPORT_INTRO`), and must stay true for every kind of entry:
 * the backend's ring holds fixed summaries and panic locations with a
 * static text or none (run 9, src-tauri/src/diagnostics.rs; its stderr
 * lines stay as they were and never reach the ring); the page's ring keeps
 * an error's name, code and place, never its message (run 10), the first
 * words of NexTerm's own console lines, a library's console line as fixed
 * words (run 11, failure-3 N1), an error toast's fixed words. So no entry
 * holds the user's folder or a terminal's working directory, and the
 * "Never included" line can say so for every kind of entry.
 *
 * Scrubbing: every problem's message and stack line, the backend's
 * included, goes through `scrubDiagnosticText` (src/lib/diagnostics.js)
 * first, so a quoted span, a URL, a path, an e-mail or an IP address in it
 * reads `<text>`, `<url>`, `<path>`, `<email>` or `<ip>` — for the
 * backend's entries and the stacks, defence in depth. Every cut leaves out
 * the word it lands in (`dropCutWord`), the backend ring's own 1 KiB cut
 * included, which keeps that word.
 *
 * Masking: the whole text, once built, goes through `maskDiagnosticText`
 * with everything the page and the backend know (homes, user names, host),
 * as early ring entries were masked before that was known. A backend
 * message the ring cut is masked with its cut end in mind first, so a token
 * cut short is still hidden.
 *
 * Bound: at most DIAGNOSTICS_REPORT_MAX_BYTES of UTF-8 (64 KiB, half of what
 * clipboard_write_text takes). Over it, the oldest problems of whichever
 * ring holds more are left out, and the text says how many.
 *
 * The copy (`copyDiagnosticsAndConfirm`, run by the palette's Copy
 * Diagnostics and by the error boundary's button): the backend's snapshot is
 * awaited first, so the text exists only after the click's turn is over.
 * macOS WebKit may refuse `navigator.clipboard.writeText` by then (release
 * check H9, src/lib/copyFeedback.js), so the report goes through the native
 * `clipboard_write_text` (arboard), which no click has to be running for. A
 * snapshot that fails, or does not answer within
 * DIAGNOSTICS_SNAPSHOT_WAIT_MS, leaves a page-only report that says the
 * backend part is unavailable, and why in fixed words only (failure-3 N3:
 * 'the backend refused the request', 'the backend did not answer within
 * 5 s'), never what a refusal said. The result is a toast in the copyFeedback.js
 * style: the confirmation counts the problems listed; an error starts
 * "Not copied: " and says why in fixed words only — never the report, nor
 * anything a refusal quotes.
 */
import {
  PAGE_MESSAGE_MAX_BYTES,
  PAGE_STACK_MAX_LINES,
  dropCutWord,
  knownMaskMaterial,
  maskDiagnosticText,
  noteMaskMaterial,
  pageDiagnostics,
  scrubDiagnosticText,
} from './diagnostics.js';
import { diagnosticsSnapshot, writeClipboardText } from './ipc.js';
import { notCopiedBecause } from './copyFeedback.js';
import { useToastStore } from '../stores/toastStore.js';
import { utf8Length } from './scrollbackSnapshot.js';
import { SHELL_KINDS, shellKindFor } from './dropPaths.js';
import { shellPathOf } from './terminalFileDrop.js';
import { COMMANDS } from './keybindings.js';
import { CUSTOM_THEME_PREFIX, TERMINAL_THEME_IDS } from './terminalThemes.js';
import { imeTraceEnabled, imeTraceEntries } from './imeTrace.js';
import { SETTINGS_DEFAULTS, useSettingsStore } from '../stores/settingsStore.js';
import { useSystemStore } from '../stores/systemStore.js';
import { useTerminalStore } from '../stores/terminalStore.js';

/** The report's first words: what a reader (and a test) knows it by. */
export const DIAGNOSTICS_REPORT_HEADER = 'NexTerm diagnostics report';
/**
 * The report's first lines after the header's own words: what is masked,
 * what each kind of entry keeps, and what is never included — true for
 * every kind of entry (failure-2 section 5; docs/guide/copy-diagnostics.md, Reporting a problem).
 */
export const DIAGNOSTICS_REPORT_INTRO = Object.freeze([
  'Masked: home folders (~), user names (<user>), the host name (<host>), tokens and passwords ([hidden]).',
  'Kept of each problem: a backend problem, a fixed summary of what went wrong; a backend panic, where it happened and its fixed text from the source, or "(formatted message withheld)"; a page error, an unhandled rejection or an error that stopped the window drawing, the error\'s name, code and place, never its message (a text rejection only its length); a console warning or error of NexTerm\'s own, its first words, which NexTerm wrote, and a library\'s as the fixed words "console warning (or error) from a library (text withheld)" (xterm\'s parser error by its own fixed words), each with the name and code of an error logged with it; an error toast, fixed words, never its text.',
  'As a second guard, whatever looks like a path (absolute, ./, ../, ~), a link, an e-mail or IP address or quoted text in what is kept is written <path>, <url>, <email>, <ip> or <text>, and a word a cut lands in is left out.',
  'Never included: terminal text, typed input, the clipboard, environment values, file contents, your folders (a terminal\'s working directory included), tab titles, command lines, error messages and the text of a library\'s console line. Nothing was sent anywhere.',
]);
/** The most the report holds, in UTF-8 bytes. */
export const DIAGNOSTICS_REPORT_MAX_BYTES = 64 * 1024;
/** The most terminals listed one by one; the rest are counted. */
export const DIAGNOSTICS_TERMINALS_LISTED = 100;
/** What a withheld setting shows. */
export const SETTING_WITHHELD = 'changed (value withheld)';

const ELLIPSIS = '…';
const LEVELS = new Set(['error', 'warn', 'info']);
const hasOwn = (object, key) => Object.prototype.hasOwnProperty.call(object, key);

// ---- Small text helpers --------------------------------------------------------

/** `text` cut to at most `max` UTF-8 bytes on a character boundary, the word the cut lands in left out, with an ellipsis when cut. */
function cutUtf8(text, max) {
  if (utf8Length(text) <= max) return text;
  const room = max - utf8Length(ELLIPSIS);
  let used = 0;
  let end = 0;
  for (const ch of text) {
    const size = utf8Length(ch);
    if (used + size > room) break;
    used += size;
    end += ch.length;
  }
  return `${dropCutWord(text.slice(0, end), text[end])}${ELLIPSIS}`;
}

/** A short fact as one line: any value as text, line breaks as spaces, at most `max` characters. */
function oneLine(value, max = 200) {
  if (value === null || value === undefined) return null;
  const text = String(value).replace(/[\r\n]+/g, ' ').trim();
  if (!text) return null;
  return text.length > max ? `${text.slice(0, max)}${ELLIPSIS}` : text;
}

const count = (n) => (Number.isFinite(n) && n > 0 ? Math.trunc(n) : 0);
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const yesNo = (flag) => (flag ? 'yes' : 'no');

function isoTime(ms) {
  if (!Number.isFinite(ms)) return 'unknown time';
  try {
    return new Date(ms).toISOString();
  } catch (_) {
    return 'unknown time';
  }
}

function duration(ms) {
  if (!Number.isFinite(ms) || ms < 0) return 'unknown';
  const s = Math.floor(ms / 1000);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rest = s % 60;
  if (h > 0) return `${h}h ${String(m).padStart(2, '0')}m ${String(rest).padStart(2, '0')}s`;
  if (m > 0) return `${m}m ${String(rest).padStart(2, '0')}s`;
  return `${rest}s`;
}

/** A shell's file name, or null when it holds anything a file name of a shell would not. */
function shellNameOf(shellPath) {
  if (typeof shellPath !== 'string') return null;
  const spec = shellPath.trim().replace(/^"(.*)"$/s, '$1').trim();
  const name = spec.split(/[\\/]/).filter(Boolean).pop() ?? '';
  return /^[A-Za-z0-9._+-]{1,40}$/.test(name) ? name : null;
}

// ---- Settings: what may be shown -------------------------------------------------

const asBoolean = (v) => (typeof v === 'boolean' ? String(v) : null);
const asNumber = (v) => (typeof v === 'number' && Number.isFinite(v) ? String(v) : null);
const oneOf = (...values) => (v) => (values.includes(v) ? v : null);

function themeId(v) {
  if (typeof v !== 'string') return null;
  if (TERMINAL_THEME_IDS.includes(v)) return v;
  // An imported theme's id is made from its name (src/lib/themeImport.js): the name stays out.
  return v.startsWith(CUSTOM_THEME_PREFIX) ? 'an imported theme (its name withheld)' : null;
}

function fontFamily(v) {
  if (typeof v !== 'string') return null;
  return JSON.stringify(v.length > 100 ? `${v.slice(0, 100)}${ELLIPSIS}` : v);
}

/** Every setting whose value is shown, with how. Anything not of its kind is withheld. */
const LISTED = Object.freeze({
  terminalFontFamily: fontFamily,
  terminalFontSize: asNumber,
  terminalLineHeight: asNumber,
  terminalCursorStyle: oneOf('bar', 'block', 'underline'),
  terminalCursorBlink: asBoolean,
  terminalScrollback: asNumber,
  terminalRestoreScrollback: asBoolean,
  terminalCopyContextLines: asNumber,
  terminalTheme: themeId,
  terminalSuggestions: asBoolean,
  terminalStickyHeader: asBoolean,
  terminalPromptMarks: asBoolean,
  terminalClaudeNormalScreen: asBoolean,
  terminalCopyOnSelect: asBoolean,
  terminalMouseReporting: asBoolean,
  terminalMacEditingKeys: asBoolean,
  terminalOptionAsMeta: asBoolean,
  terminalBoldBrightColors: asBoolean,
  terminalKittyKeyboard: asBoolean,
  terminalOsc52Write: asBoolean,
  terminalRightClick: oneOf('default', 'copyPaste'),
  terminalMultiLinePasteWarning: oneOf('auto', 'always', 'never'),
  terminalPasteFilesAsPaths: asBoolean,
  terminalAutoReplyBatchJob: asBoolean,
  terminalDefaultCwd: oneOf('workspace', 'home', 'active', 'custom'),
  terminalSplitCwd: oneOf('inherited', 'default'),
  terminalHideSingleTabStrip: asBoolean,
  terminalEqualizeOnSplit: asBoolean,
  terminalNotifyAfterSeconds: asNumber,
  terminalAgentDoneAfterSeconds: asNumber,
  terminalProgramStatus: asBoolean,
  terminalProgramNotifications: asBoolean,
  terminalAttentionFlashFocused: asBoolean,
  terminalBellAttention: asBoolean,
  terminalProgress: asBoolean,
  terminalKeepAwakeWhileAgentsWork: asBoolean,
  terminalControl: asBoolean,
  terminalControlTypeAndRead: asBoolean,
  terminalControlOtherTerminals: asBoolean,
  terminalsPanelFolder: asBoolean,
  terminalsPanelBranch: asBoolean,
  terminalsPanelAgent: asBoolean,
  terminalsPanelLastNote: asBoolean,
  terminalsPanelSortAttention: asBoolean,
  terminalShowResources: asBoolean,
  editorFontSize: asNumber,
  editorTabSize: asNumber,
  editorWordWrap: asBoolean,
  editorMinimap: asBoolean,
  editorRestoreTabs: asBoolean,
  filesEnableTrash: asBoolean,
  reducedMotion: asBoolean,
  updateMode: oneOf('off', 'check', 'install'),
});

function lineCount(v) {
  if (typeof v !== 'string') return null;
  return `${SETTING_WITHHELD}; ${plural(v.split(/\r\n|\r|\n/).length, 'line')}`;
}

function shellKindAndName(v, { platform }) {
  if (typeof v !== 'string') return null;
  const name = shellNameOf(v);
  return `changed (path withheld): ${shellKindFor(v, platform)} shell, ${name ?? 'its name withheld'}`;
}

function themeCount(v) {
  if (!Array.isArray(v)) return null;
  return `${plural(v.length, 'imported theme')} (withheld)`;
}

/** How many commands are rebound, and which: only ids the app defines, never a chord. */
function keybindingOverrides(v) {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const ids = Object.keys(v);
  const known = ids.filter((id) => hasOwn(COMMANDS, id)).sort();
  const unknown = ids.length - known.length;
  const listed = known.slice(0, 40).join(', ');
  const more = known.length > 40 ? `, ${known.length - 40} more` : '';
  const strange = unknown > 0 ? `; ${plural(unknown, 'id that is not a command', 'ids that are not commands')}` : '';
  return `${plural(ids.length, 'command')} rebound, chords withheld${listed ? `: ${listed}${more}` : ''}${strange}`;
}

const withheld = () => null;

/** Every setting whose value is withheld, with what is said instead. */
const WITHHELD = Object.freeze({
  terminalCustomThemes: themeCount,
  terminalUserCommands: lineCount,
  terminalDefaultShell: shellKindAndName,
  terminalDefaultCwdPath: withheld,
  externalEditorCommand: withheld,
  keybindings: keybindingOverrides,
});

/** The settings whose value the report shows. */
export const DIAG_SETTINGS_LISTED = Object.freeze(Object.keys(LISTED));
/** The settings the report says changed, and no more (or a count). */
export const DIAG_SETTINGS_WITHHELD = Object.freeze(Object.keys(WITHHELD));

/** What a withheld value shows: that it changed, with a count for a list or a map. */
function withheldValue(value) {
  if (Array.isArray(value)) return `${SETTING_WITHHELD}; ${plural(value.length, 'item')}`;
  if (value && typeof value === 'object') return `${SETTING_WITHHELD}; ${plural(Object.keys(value).length, 'entry', 'entries')}`;
  return SETTING_WITHHELD;
}

/** Whether two setting values are the same: settingsStore.js's rule (primitives by Object.is, the rest by content). */
function sameSetting(a, b) {
  if (Object.is(a, b)) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((key) => hasOwn(b, key) && sameSetting(a[key], b[key]));
}

/**
 * What the report says of one changed setting. A key in neither list is
 * withheld; so is a listed value its formatter does not recognise.
 */
export function describeSetting(key, value, { platform = null } = {}) {
  const format = hasOwn(LISTED, key) ? LISTED[key] : hasOwn(WITHHELD, key) ? WITHHELD[key] : null;
  let shown = null;
  if (format) {
    try {
      shown = format(value, { platform });
    } catch (_) {
      shown = null;
    }
  }
  return shown ?? withheldValue(value);
}

/**
 * The settings that differ from `defaults`, as `[{ key, shown }]` in the
 * defaults' order (any other key after them): every key of either object,
 * functions aside. `platform` names the default shell's kind.
 */
export function diagnosticSettingsDiff(settings, { defaults = SETTINGS_DEFAULTS, platform = null } = {}) {
  const values = settings && typeof settings === 'object' ? settings : {};
  const keys = [...new Set([...Object.keys(defaults ?? {}), ...Object.keys(values)])];
  const out = [];
  for (const key of keys) {
    const value = hasOwn(values, key) ? values[key] : defaults?.[key];
    if (typeof value === 'function') continue;
    if (sameSetting(value, defaults?.[key])) continue;
    out.push({ key, shown: describeSetting(key, value, { platform }) });
  }
  return out;
}

// ---- What the navigator says ----------------------------------------------------

/** The webview's engine and version as the user agent gives them, or null. */
export function webviewFromUserAgent(userAgent) {
  if (typeof userAgent !== 'string' || !userAgent) return null;
  let m = /\bEdg\/([\d.]+)/.exec(userAgent);
  if (m) return `WebView2 (Edge ${m[1]})`;
  m = /\bChrom(?:e|ium)\/([\d.]+)/.exec(userAgent);
  if (m) return `Chromium ${m[1]}`;
  m = /\bAppleWebKit\/([\d.]+)/.exec(userAgent);
  if (m) return `WebKit ${m[1]}`;
  m = /\bFirefox\/([\d.]+)/.exec(userAgent);
  return m ? `Gecko (Firefox ${m[1]})` : null;
}

const languageOf = (v) => (typeof v === 'string' && /^[A-Za-z]{2,8}(?:-[A-Za-z0-9]{1,8}){0,4}$/.test(v) ? v : 'unknown');
const ratioOf = (v) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? String(Math.round(v * 100) / 100) : 'unknown');

// ---- The report -------------------------------------------------------------------

const strings = (v) => (Array.isArray(v) ? v : [v]).filter((s) => typeof s === 'string' && s.trim());
const lastSegment = (home) => home.split(/[\\/]+/).filter(Boolean).pop() ?? '';

/** Everything known to mask with: the page's (`facts.mask`, else what it noted) and the backend snapshot's. */
function maskMaterialOf(facts) {
  const page = facts.mask && typeof facts.mask === 'object' ? facts.mask : knownMaskMaterial();
  const backend = facts.snapshot?.mask && typeof facts.snapshot.mask === 'object' ? facts.snapshot.mask : {};
  const homes = [...strings(page.home_dirs ?? []), ...strings(backend.home_dirs ?? [])];
  const users = [...strings(page.user_names ?? []), ...strings(backend.user_names ?? [])];
  for (const home of homes) {
    const name = lastSegment(home);
    if (name && !/^[A-Za-z]:$/.test(name)) users.push(name);
  }
  const hosts = [page.host_names, page.host_name, backend.host_names, backend.host_name].flatMap((v) => strings(v ?? []));
  return { home_dirs: [...new Set(homes)], user_names: [...new Set(users)], host_names: [...new Set(hosts)] };
}

/** A ring's entries (objects only, oldest first by seq where every one has one) and its dropped count. */
function ringOf(source) {
  const entries = Array.isArray(source?.entries) ? source.entries.filter((e) => e && typeof e === 'object') : [];
  if (entries.every((e) => Number.isFinite(e.seq))) entries.sort((a, b) => a.seq - b.seq);
  return { entries, dropped: count(source?.dropped) };
}

/** How much of a message is read before it is scrubbed: four times the ring's cap, as the page ring reads. */
const READ_SPAN = PAGE_MESSAGE_MAX_BYTES * 4;

/**
 * A message as kept: scrubbed (`scrubDiagnosticText`: quoted text, URLs,
 * paths and addresses written as placeholders — the backend's ring keeps
 * fixed summaries since run 9, so for its entries this is defence in depth;
 * the page's were scrubbed as they were kept, and scrubbing again changes
 * nothing), then cut to the ring's cap. `ringCut`: an ellipsis at its end
 * is the backend ring's own cut, which keeps the word it lands in, so that
 * word is left out here (`dropCutWord`; the page ring leaves it out itself).
 * One cut short is masked with its cut end in mind.
 */
function messageOf(raw, material, { ringCut = false } = {}) {
  let text = String(raw ?? '');
  const cutBefore = ringCut && text.endsWith(ELLIPSIS);
  if (cutBefore) text = text.slice(0, -ELLIPSIS.length);
  const long = text.length > READ_SPAN;
  text = scrubDiagnosticText(long ? text.slice(0, READ_SPAN) : text);
  if (cutBefore || long) text = dropCutWord(text);
  const whole = cutUtf8(text, PAGE_MESSAGE_MAX_BYTES);
  if (!(cutBefore || long || whole !== text)) return whole;
  const body = whole !== text ? whole.slice(0, -ELLIPSIS.length) : whole;
  return `${maskDiagnosticText(body, material, { cut: true })}${ELLIPSIS}`;
}

/** One problem, as lines: time, level, area, the message, repeats; a stack indented below, each line scrubbed (R8, defence in depth). */
function entryText(entry, material, { ringCut = false } = {}) {
  const level = LEVELS.has(entry.level) ? entry.level : 'error';
  const area = oneLine(entry.area, 40) ?? 'unknown';
  const repeat = count(entry.repeat) > 1 ? ` (repeated ${count(entry.repeat)} times, the last at ${isoTime(entry.time_ms)})` : '';
  const [first, ...rest] = messageOf(entry.message, material, { ringCut }).split(/\r\n|\r|\n/);
  const lines = [`${isoTime(entry.time_ms)} ${level} [${area}] ${first}${repeat}`, ...rest.map((line) => `    ${line}`)];
  if (typeof entry.stack === 'string' && entry.stack) {
    const stack = cutUtf8(entry.stack.slice(0, READ_SPAN), PAGE_MESSAGE_MAX_BYTES).split(/\r\n|\r|\n/).slice(0, PAGE_STACK_MAX_LINES);
    for (const line of stack) lines.push(`    | ${scrubDiagnosticText(line.trim())}`);
  }
  return lines.join('\n');
}

function terminalLine(terminal, i) {
  const kind = SHELL_KINDS.includes(terminal?.shellKind) ? terminal.shellKind : 'unknown';
  const name = typeof terminal?.shellName === 'string' && /^[A-Za-z0-9._+-]{1,40}$/.test(terminal.shellName) ? terminal.shellName : null;
  const agent = terminal?.agent === 'claude' || terminal?.agent === 'opencode' ? terminal.agent : 'none';
  const r = terminal?.renderer && typeof terminal.renderer === 'object' ? terminal.renderer : null;
  const drawing = r
    ? [
        `renderer ${r.renderer === 'webgl' ? 'webgl' : 'dom'}`,
        `WebGL context lost ${yesNo(r.lost === true)}`,
        `released while hidden ${yesNo(r.released === true)}`,
        `on screen ${yesNo(r.attached === true)}`,
        `GPU failures ${count(r.failures)}`,
      ].join(', ')
    : 'renderer unknown';
  return `T${i + 1}: ${kind} shell${name ? ` (${name})` : ''}, ${drawing}, agent ${agent}`;
}

/**
 * Why the backend's facts are missing, for "Backend facts: unavailable": one
 * of the copy's fixed reasons (SNAPSHOT_REFUSED, SNAPSHOT_EMPTY,
 * snapshotLate), any other text as SNAPSHOT_REASON_WITHHELD, none as none.
 */
function snapshotWhy(reason) {
  const why = oneLine(reason);
  if (!why) return '';
  return ` (${why === SNAPSHOT_REFUSED || why === SNAPSHOT_EMPTY || SNAPSHOT_LATE.test(why) ? why : SNAPSHOT_REASON_WITHHELD})`;
}

/** Everything but the two rings' entries: the same whatever is left out to fit. */
function factsText(facts) {
  const snapshot = facts.snapshot && typeof facts.snapshot === 'object' ? facts.snapshot : null;
  const os = snapshot?.os && typeof snapshot.os === 'object' ? snapshot.os : {};
  const nav = facts.navigator && typeof facts.navigator === 'object' ? facts.navigator : {};
  const lines = [
    `${DIAGNOSTICS_REPORT_HEADER}. ${DIAGNOSTICS_REPORT_INTRO[0]}`,
    ...DIAGNOSTICS_REPORT_INTRO.slice(1),
    `Created: ${isoTime(facts.createdAtMs)}`,
    '',
    '== App ==',
    `Version: ${oneLine(snapshot?.app_version ?? facts.appVersion) ?? 'unknown'}`,
    `Build: ${snapshot?.debug_build === true ? 'debug' : snapshot?.debug_build === false ? 'release' : 'unknown'}`,
    `Page uptime: ${duration(facts.uptimeMs)}`,
    `Backend facts: ${snapshot ? 'answered' : `unavailable${snapshotWhy(facts.snapshotError)}`}`,
    '',
    '== System ==',
  ];
  if (snapshot) {
    lines.push(`OS: ${oneLine(os.name) ?? 'unknown'} ${oneLine(os.version) ?? 'unknown'}${oneLine(os.build) ? ` (build ${oneLine(os.build)})` : ''}`);
  } else {
    lines.push(`OS: ${oneLine(facts.platform) ?? 'unknown'} (name and version unknown: no backend facts)`);
  }
  lines.push(`Arch: ${oneLine(os.arch ?? facts.arch) ?? 'unknown'}`);
  if (oneLine(os.kernel)) lines.push(`Kernel: ${oneLine(os.kernel)}`);
  const engine = webviewFromUserAgent(nav.userAgent);
  const version = oneLine(snapshot?.webview, 80);
  lines.push(`Webview: ${engine ?? 'engine unknown'}${version ? `, version ${version}` : ''}`);
  lines.push(`Page language: ${languageOf(nav.language)}`);
  lines.push(`Device pixel ratio: ${ratioOf(nav.devicePixelRatio)}`);

  const terminals = Array.isArray(facts.terminals) ? facts.terminals : [];
  lines.push('', '== Terminals ==', `Terminals: ${terminals.length}, groups: ${count(facts.groups)}`);
  terminals.slice(0, DIAGNOSTICS_TERMINALS_LISTED).forEach((t, i) => lines.push(terminalLine(t, i)));
  if (terminals.length > DIAGNOSTICS_TERMINALS_LISTED) lines.push(`${terminals.length - DIAGNOSTICS_TERMINALS_LISTED} more not listed`);

  // Classified here, from the raw values: no caller can hand in a shown value.
  const settings = diagnosticSettingsDiff(facts.settings, { platform: facts.platform ?? null });
  lines.push('', `== Settings that differ from the defaults: ${settings.length} ==`);
  if (settings.length === 0) lines.push('(none)');
  for (const { key, shown } of settings) {
    const name = /^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(key) ? key : 'a setting whose name is withheld';
    lines.push(`${name}: ${oneLine(shown, 2000) ?? SETTING_WITHHELD}`);
  }

  const ime = facts.ime && typeof facts.ime === 'object' ? facts.ime : {};
  lines.push('', '== IME trace ==', `${ime.enabled === true ? 'on' : 'off'}, ${plural(count(ime.entries), 'entry', 'entries')} (never included)`);
  return lines.join('\n');
}

function ringSection(title, ring, leftOut, texts) {
  const shown = ring.entries.length - leftOut;
  const lines = [
    '',
    `== ${title}, oldest first: ${shown} listed, ${ring.dropped} dropped earlier by the ring, ${leftOut} left out of this report to fit ${DIAGNOSTICS_REPORT_MAX_BYTES / 1024} KiB ==`,
  ];
  if (shown === 0) lines.push('(none)');
  lines.push(...texts.slice(leftOut));
  return lines.join('\n');
}

/**
 * The report, as plain text: masked, at most DIAGNOSTICS_REPORT_MAX_BYTES of
 * UTF-8. Pure: `facts` is what `collectDiagnosticFacts` gives —
 * `{ createdAtMs, uptimeMs, snapshot, snapshotError, page, mask, platform,
 * appVersion, arch, terminals, groups, settings, ime, navigator }`, any of
 * them missing; `settings` holds the raw values, classified here — and
 * nothing else is read (`mask` missing: what the page has noted).
 */
export function buildDiagnosticsReport(facts = {}) {
  return diagnosticsReportOf(facts).text;
}

/**
 * `buildDiagnosticsReport`'s text, and `problems`: how many problems of the
 * two rings it lists (those left out to fit not counted), for the copy's
 * confirmation.
 */
export function diagnosticsReportOf(facts = {}) {
  const given = facts && typeof facts === 'object' ? facts : {};
  const material = maskMaterialOf(given);
  const head = factsText(given);
  // The backend ring cuts without leaving out the word it lands in; the page ring leaves it out itself.
  const rings = [
    { title: 'Backend problems', ring: ringOf(given.snapshot), ringCut: true },
    { title: 'Page problems', ring: ringOf(given.page), ringCut: false },
  ];
  for (const r of rings) {
    r.texts = r.ring.entries.map((e) => entryText(e, material, { ringCut: r.ringCut }));
    r.sizes = r.texts.map((t) => utf8Length(t) + 1);
    r.left = r.sizes.reduce((a, b) => a + b, 0);
    r.leftOut = 0;
  }
  const compose = () => maskDiagnosticText([head, ...rings.map((r) => ringSection(r.title, r.ring, r.leftOut, r.texts))].join('\n'), material);
  const listed = () => rings.reduce((n, r) => n + r.texts.length - r.leftOut, 0);

  for (;;) {
    const text = compose();
    const over = utf8Length(text) - DIAGNOSTICS_REPORT_MAX_BYTES;
    if (over <= 0) return { text, problems: listed() };
    // Leave out the oldest of whichever ring has more left, until enough is
    // freed (a little more, for the counts that grow): masking changes sizes
    // a little, so the next pass checks again.
    let freed = 0;
    while (freed < over + 64) {
      const r = rings[0].left >= rings[1].left ? rings[0] : rings[1];
      if (r.leftOut >= r.texts.length) break;
      freed += r.sizes[r.leftOut];
      r.left -= r.sizes[r.leftOut];
      r.leftOut += 1;
    }
    if (freed === 0) {
      // Nothing left to leave out: the facts alone are too long. Cut.
      const note = `\n${ELLIPSIS} (cut to ${DIAGNOSTICS_REPORT_MAX_BYTES / 1024} KiB)`;
      return { text: cutUtf8(text, DIAGNOSTICS_REPORT_MAX_BYTES - utf8Length(note)) + note, problems: 0 };
    }
  }
}

// ---- Collecting the facts -----------------------------------------------------------

/**
 * Each terminal's renderer, from the registry — imported only when asked and
 * only with a page around it, as terminalStore.js imports it: the registry
 * loads xterm, which cannot load in Node. Null when it cannot be read.
 */
async function loadRendererSummary() {
  if (typeof document === 'undefined') return null;
  try {
    const { rendererSummary } = await import('../components/terminal/terminalRegistry.js');
    return typeof rendererSummary === 'function' ? rendererSummary() : null;
  } catch (_) {
    return null;
  }
}

function rendererOf(summary) {
  if (!summary || typeof summary !== 'object') return null;
  return {
    renderer: summary.renderer === 'webgl' ? 'webgl' : 'dom',
    lost: summary.lost === true,
    released: summary.released === true,
    attached: summary.attached === true,
    failures: count(summary.failures),
  };
}

const pageUptime = () => (typeof performance !== 'undefined' && typeof performance.now === 'function' ? performance.now() : null);

/**
 * The facts `buildDiagnosticsReport` takes, read now. `snapshot` is
 * diagnostics_snapshot's answer (its mask material is noted for the page
 * ring from here on), or null with `snapshotError` saying why. Every other
 * source can be handed in, for the suites; by default the stores, the page
 * ring, the IME trace's state, the navigator and the registry's
 * `rendererSummary` (a Map by tab id; null when there is none). `settings`
 * in the facts is the raw values of SETTINGS_DEFAULTS's keys: the builder
 * classifies them. A terminal is reduced here to its shell's kind and file
 * name, its renderer's state and its agent's kind — no id, title or folder.
 */
export async function collectDiagnosticFacts({
  snapshot = null,
  snapshotError = null,
  renderers,
  terminal = useTerminalStore.getState(),
  settings = useSettingsStore.getState(),
  system = useSystemStore.getState(),
  page = pageDiagnostics(),
  nav = globalThis.navigator,
  win = globalThis.window,
  now = Date.now(),
  uptimeMs = pageUptime(),
} = {}) {
  if (snapshot?.mask) noteMaskMaterial(snapshot.mask);
  const summaries = renderers === undefined ? await loadRendererSummary() : renderers;
  const platform = system?.os ?? null;
  const tabs = Array.isArray(terminal?.tabs) ? terminal.tabs : [];
  const terminals = tabs.map((tab) => {
    const shellPath = shellPathOf(tab, { defaultShell: settings?.terminalDefaultShell ?? null, systemShell: system?.defaultShell ?? null });
    const kind = tab?.agent?.kind;
    return {
      shellKind: shellKindFor(shellPath, platform),
      shellName: shellNameOf(shellPath),
      renderer: rendererOf(typeof summaries?.get === 'function' ? summaries.get(tab?.id) : null),
      agent: kind === 'claude' || kind === 'opencode' ? kind : 'none',
    };
  });
  const values = {};
  for (const key of Object.keys(SETTINGS_DEFAULTS)) if (settings && hasOwn(settings, key)) values[key] = settings[key];
  return {
    createdAtMs: now,
    uptimeMs,
    snapshot: snapshot && typeof snapshot === 'object' ? snapshot : null,
    snapshotError: snapshotError ?? null,
    page,
    mask: knownMaskMaterial(),
    platform,
    appVersion: system?.appVersion ?? null,
    arch: system?.arch ?? null,
    terminals,
    groups: Array.isArray(terminal?.groups) ? terminal.groups.length : 0,
    settings: values,
    ime: { enabled: imeTraceEnabled(), entries: imeTraceEntries().length },
    navigator: {
      userAgent: nav?.userAgent ?? null,
      language: nav?.language ?? null,
      devicePixelRatio: win?.devicePixelRatio ?? null,
    },
  };
}

// ---- The copy ------------------------------------------------------------------------

/** How long the copy waits for the backend's snapshot before it copies the page's part alone. */
export const DIAGNOSTICS_SNAPSHOT_WAIT_MS = 5000;

/** The error when the report could not be put together (nothing of why: the why could be the report's). */
export const DIAGNOSTICS_NOT_BUILT = 'Not copied: the report could not be built';

/**
 * The confirmation for a report listing `n` problems:
 * 'Diagnostics copied (3 problems, masked) — paste it into your report',
 * "1 problem" singular.
 */
export function diagnosticsCopiedText(n) {
  const problems = count(n);
  return `Diagnostics copied (${plural(problems, 'problem')}, masked) — paste it into your report`;
}

/**
 * The beginnings of clipboard_write_text's refusals (src-tauri/src/commands/
 * clipboard.rs): what an error toast may say of a refusal. Only these fixed
 * words are shown — what follows them (the OS's words) is not, and a reason
 * that starts any other way reads as "the clipboard refused it" — so the
 * toast can never quote the report, whatever a refusal carries.
 */
const CLIPBOARD_REFUSALS = Object.freeze([
  'nothing to put on the clipboard',
  'too much to put on the clipboard',
  'could not open the clipboard',
  'could not write the clipboard',
]);

/**
 * Why the backend's facts are missing, as "Backend facts: unavailable (…)"
 * says it — fixed words only (failure-3 N3): a refusal's own text, Tauri's
 * or a command's, can quote a folder, so it is never kept, and the builder
 * prints no other reason (SNAPSHOT_REASON_WITHHELD in its place).
 */
export const SNAPSHOT_REFUSED = 'the backend refused the request';
/** The snapshot's answer was not one. */
export const SNAPSHOT_EMPTY = 'no snapshot in the answer';
/** A reason handed to the builder that is none of these. */
export const SNAPSHOT_REASON_WITHHELD = 'reason withheld';
/** No answer within `ms`: 'the backend did not answer within 5 s' (or '30 ms'). */
export function snapshotLate(ms) {
  const n = Math.max(0, Math.round(Number(ms) || 0));
  return `the backend did not answer within ${n >= 1000 ? `${Math.round(n / 1000)} s` : `${n} ms`}`;
}
const SNAPSHOT_LATE = /^the backend did not answer within \d+ (?:s|ms)$/;
/** What the wait rejects with, so a refusal is never taken for it. */
const LATE = Symbol('the backend did not answer in time');

/** A rejection's words: Tauri rejects with the command's string, a page with an Error. */
function rejectionText(err) {
  if (typeof err === 'string') return err;
  try {
    return typeof err?.message === 'string' ? err.message : '';
  } catch (_) {
    return '';
  }
}

/** Why the clipboard refused, in clipboard.rs's fixed words only (CLIPBOARD_REFUSALS). */
function clipboardRefusal(err) {
  const head = rejectionText(err).split(':')[0].trim();
  return CLIPBOARD_REFUSALS.includes(head) ? head : 'the clipboard refused it';
}

/** `promise`, or a rejection with LATE once `ms` have gone by first. */
function withinTime(promise, ms) {
  let timer = null;
  const late = new Promise((_, reject) => {
    timer = setTimeout(() => reject(LATE), ms);
  });
  return Promise.race([promise, late]).finally(() => clearTimeout(timer));
}

/**
 * Copy Diagnostics: await the backend's snapshot (`diagnosticsSnapshot`; on
 * a failure or no answer within `waitMs`, a page-only report that says the
 * backend part is unavailable and why), collect the facts, build the report
 * (masked and bounded), put it on the clipboard through the native write
 * (`writeClipboardText`, see the header), then confirm in a toast —
 * diagnosticsCopiedText — or say in an error toast why not
 * (DIAGNOSTICS_NOT_BUILT, or "Not copied: " and clipboard.rs's fixed words).
 * Every step can be handed in, for the suites. Resolves with `{ ok,
 * problems, message }`, `message` the toast's words, for a caller that shows
 * the result where it was asked for (the error boundary, whose page has no
 * toast host); never rejects.
 */
export async function copyDiagnosticsAndConfirm({
  snapshot = diagnosticsSnapshot,
  collect = collectDiagnosticFacts,
  write = writeClipboardText,
  toasts = useToastStore,
  waitMs = DIAGNOSTICS_SNAPSHOT_WAIT_MS,
} = {}) {
  const say = (kind, text) => {
    try {
      toasts.getState().show({ kind, text });
    } catch (_) {
      // The result is still handed back.
    }
    return text;
  };

  let answer = null;
  let snapshotError = null;
  try {
    answer = await withinTime(Promise.resolve().then(() => snapshot()), waitMs);
    if (!answer || typeof answer !== 'object') {
      answer = null;
      snapshotError = SNAPSHOT_EMPTY;
    }
  } catch (err) {
    // Fixed words only: what the refusal says is never kept (failure-3 N3).
    snapshotError = err === LATE ? snapshotLate(waitMs) : SNAPSHOT_REFUSED;
  }

  let report;
  try {
    report = diagnosticsReportOf(await collect({ snapshot: answer, snapshotError }));
  } catch (_) {
    return { ok: false, problems: 0, message: say('error', DIAGNOSTICS_NOT_BUILT) };
  }

  try {
    await write(report.text);
  } catch (err) {
    return { ok: false, problems: report.problems, message: say('error', notCopiedBecause(clipboardRefusal(err))) };
  }
  return { ok: true, problems: report.problems, message: say('confirm', diagnosticsCopiedText(report.problems)) };
}
