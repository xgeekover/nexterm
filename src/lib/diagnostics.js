/**
 * The page's half of Copy Diagnostics (T-20261207-212239-a374): the problems
 * the page met, kept in memory so that a bug seen in real use can be
 * reported, and the masker every diagnostics text goes through.
 *
 * Why a ring here at all: a release Windows build has no console
 * (`windows_subsystem`, src-tauri/src/main.rs), and on every platform the
 * webview's console is closed unless someone opens the inspector. The page's
 * console.error and console.warn calls, an uncaught error and a rejected
 * promise nobody waited for went nowhere a user could reach. The backend
 * keeps its own ring (src-tauri/src/diagnostics.rs); this is the page's.
 * Nothing here is written to disk or sent anywhere: the only way out is the
 * clipboard write the user starts (Copy Diagnostics).
 *
 * `installDiagnosticsCapture()`, called once from src/main.jsx before the
 * first render, starts the recording:
 *   - window 'error': `Uncaught <name> [<code>] at <script>:line:col` and the
 *     stack's frames — never the message (Queen, retry 2: an error's message
 *     is free text, and no scrubber can know where a folder name with spaces
 *     ends or where a secret cut short began). The name is the error's own
 *     when it looks like an identifier, the code only when it does too;
 *   - window 'unhandledrejection': the same for an error reason
 *     (`Unhandled rejection: RangeError at index-abc.js:10:5`, the place
 *     from its first frame); a text reason only its length,
 *     `Unhandled rejection (text, 24 chars)`; any other value its kind. The
 *     error boundary's entry (ErrorBoundary.jsx) is kept the same way
 *     (`keptThrownText`). Every stack the ring keeps, the boundary's
 *     component stack too, is kept as frames: a script's URL or path as its
 *     basename:line:col, the rest of each line scrubbed (`frameLine`);
 *   - console.error and console.warn: wrapped, the original always called
 *     first with the same arguments, so the console shows what it showed;
 *     the ring takes the FIRST argument only, and only when it starts with
 *     one of NexTerm's own fixed heads; a library's line is fixed words
 *     (see "Fail closed" below);
 *   - every toast shown with kind 'error' (src/stores/toastStore.js), seen
 *     through the store's own subscription, so no caller of `show` changes:
 *     as the fixed words TOAST_ENTRY, never its text (a toast quotes a tab's
 *     title, a file's name, a backend's reason), followed by the toast's
 *     `diagnostic` when its caller set one — a constant of the caller's,
 *     never built from the user's data;
 *   - the home folder and host name the page learns (src/stores/systemStore.js)
 *     are noted as mask material for what is recorded after.
 *
 * Fail closed. Every message the ring keeps first goes through
 * `scrubDiagnosticText`, which writes a quoted span ('…', "…", `…`, “…”,
 * ‘…’, «…», ‹…›, 「…」, 『…』, „…“) as SCRUB_TEXT, a URL (any scheme://…) as
 * SCRUB_URL, a path (/…, ~/…, ~name/…, ./…, ../…, C:\… or C:/…,
 * \\server\…, \\?\…, also right after `<`, `>` or `|`, and scp's
 * user@host:path) as SCRUB_PATH, an e-mail address as SCRUB_EMAIL and an
 * IPv4 or IPv6 address as SCRUB_IP — what the masker below cannot know. A
 * quote that opens at a word's edge and never closes runs to the end; an
 * apostrophe inside a word ("Bob's") neither opens nor closes one. Wherever
 * a text is cut short (the ring's 1 KiB, the 4 KiB read before scrubbing, a
 * toast's diagnostic, the report's cuts), the word the cut lands in is left
 * out (`dropCutWord`): the start of a secret no rule recognises, or of a
 * name, never stays behind. A console call adds its first argument only
 * when it is text that starts with one of NexTerm's own fixed heads
 * (CONSOLE_HEADS: `[Terminal] `, `[EditorStore] `, …), or is exactly
 * xterm's parser error ('xterm.js: Parsing error: ', the parser's state, a
 * further argument, dropped: CONSOLE_LIBRARY_LINES). Any other line — a
 * library's (Monaco, React) — is the fixed words CONSOLE_LIBRARY_ENTRY for
 * its level, `console warning from a library (text withheld)`, whatever it
 * says (failure-3 N1): a library's words can name a folder with a space in
 * it, or a bare relative path, which no scrubber can bound, so NF5's "never
 * cwd paths" cannot rest on what a dependency happens to log today. An
 * error, as the first argument or among the further ones, adds only its
 * name and code (`[TypeError]`, `[Error ENOENT]`), never its message nor its
 * stack; any other first argument adds only its kind (`[object]`). A console
 * site whose own words quote what the scrubber cannot see (a bare folder or
 * file name, a title, a command line, a backend's reason) passes that as a
 * further argument, or names its fixed message with
 * `withholdConsoleDetails`; tests/adversarial/diagnostics_console_sites.
 * test.js lists every console.error and console.warn of src/ with which of
 * those it is and its head, and fails on one it does not know, a head not
 * listed or a head no site uses. The report scrubs the backend's entries the same
 * way when it is built (src/lib/diagnosticsReport.js). A Windows home under
 * Users\ is one path up to its next separator, spaces in the user's name
 * included (`C:\Users\Bob Smith`). While the top-level error boundary takes
 * an error (`noteBoundaryCatching`, from getDerivedStateFromError to
 * componentDidCatch), React's own console line for it — the error itself in
 * a release build, 'The above error occurred in …' in development — is not
 * recorded: the boundary's entry says it once, with its component stack.
 * Nothing is recorded before it runs, and it runs only from main.jsx — never
 * from a module the Node suites import — so the suites' own console stubs
 * are left as they are. Installing twice wraps nothing twice; the function it
 * returns puts every original back (for the suites).
 *
 * Bounds, as the backend's: at most PAGE_RING_MAX_ENTRIES entries and
 * PAGE_RING_MAX_BYTES of message and stack text, oldest dropped first and
 * counted; a message cut to PAGE_MESSAGE_MAX_BYTES on a character boundary,
 * a stack to PAGE_STACK_MAX_LINES lines (and the same byte cap). The same
 * problem back to back (level, area, message and stack) is one entry with a
 * repeat count and the last time — compared once scrubbed (two warnings
 * that differ only in a path are one problem) and collapsed BEFORE it is
 * masked, so a flood of one warning costs one masking, not one per line. A
 * failure inside the
 * recording is swallowed, and a console call made while recording (a value
 * whose toJSON logs, say) reaches the console but is not recorded again: the
 * recording never recurses and never throws at its caller.
 *
 * User-authored text never enters the ring through the console: a module
 * that logs the user's own command line, folder or title names its fixed
 * message once with `withholdConsoleDetails` and passes that text as a
 * further argument. The console shows every argument; the ring records the
 * fixed message alone (src/stores/terminalStore.js's notice fallbacks,
 * AC15).
 *
 * Masking (`maskDiagnosticText`), on every entry as it is recorded and again
 * on the whole report when it is built — home, user and host are not all
 * known when the first entries come in:
 *   1. secrets, by scrollbackSnapshot.js's masker (`maskSecretsInText`, and
 *      `maskLines` for text of several lines, so a private-key block spread
 *      over lines is one block): one secret masker for the whole app. First,
 *      so that a name replaced below can never break a secret's shape (a
 *      URL credential whose user part is the user's name);
 *   2. each home folder in every spelling — either slash, doubled
 *      backslashes (JSON, Rust's {:?}), any case, the `\\?\` prefix, a
 *      file:// URL with %-escapes, the 8.3 short name of its last segment —
 *      becomes '~';
 *   3. any user's home (/Users/x, /home/x, /var/home/x, C:\Users\x and
 *      C:/Users/x, Documents and Settings) keeps its prefix, the user's
 *      segment becomes '<user>';
 *   4. the host name, its .local form and its first label become '<host>';
 *   5. each user name of 3 or more characters becomes '<user>' as a whole
 *      word, any case, and its 8.3 short form (ALICEC~1) too. Shorter names
 *      are left to the path rules: 'al' in 'also' is not a name. A text cut
 *      short that ends in the start of a user or host name ('… al…') has
 *      that start masked too;
 *   2b. after step 1 and before step 2, the diagnostics' own secret rules
 *      (`maskDiagnosticSecrets`), stricter than the app's masker, which
 *      scrollback shares and which these do not change: the value of
 *      NAME=value or NAME: value whatever its length when the name has
 *      SECRET, TOKEN, PASSWORD, PASSWD, PASS, API_KEY, APIKEY, AUTH,
 *      CREDENTIAL or PRIVATE in it (a file name such as auth.rs:12 is not
 *      a name); a word of 32 or more hex digits, digits and letters both
 *      in it; a run of 40 or more base64
 *      or base64url characters with an upper-case letter, a lower-case
 *      letter and a digit in it (words, versions, short git hashes and
 *      paths without all three are left alone) — each becomes '[hidden]';
 *   6. C0, DEL and C1 characters other than a newline are written as \u
 *      escapes (as imeTrace.js writes DEL and C1), so no raw escape sequence
 *      reaches the clipboard.
 * Every case-insensitive: Windows and macOS file names are, and masking more
 * on Linux costs nothing. Masking twice gives what masking once gave. The
 * home rules start only at the first slash of a run (a lookbehind), so a
 * message of a thousand slashes costs one pass, not one per slash (R6: the
 * report's masking runs on the page's main thread).
 */
import { HIDDEN, maskLines, maskSecretsInText, utf8Length } from './scrollbackSnapshot.js';
import { useSystemStore } from '../stores/systemStore.js';
import { useToastStore } from '../stores/toastStore.js';

/** The most entries the page ring keeps. */
export const PAGE_RING_MAX_ENTRIES = 200;
/** The most message and stack text the page ring keeps, in UTF-8 bytes. */
export const PAGE_RING_MAX_BYTES = 64 * 1024;
/** A message (and a stack) is cut to this many UTF-8 bytes. */
export const PAGE_MESSAGE_MAX_BYTES = 1024;
/** A stack keeps this many lines. */
export const PAGE_STACK_MAX_LINES = 8;
/** A toast's `diagnostic` is cut to this many characters. */
export const TOAST_DIAGNOSTIC_MAX_CHARS = 80;

/** What an error toast is kept as, whatever its text (see the header). */
export const TOAST_ENTRY = 'error toast';
/**
 * The fixed heads NexTerm's own console lines start with (failure-3 N1): a
 * console line's first argument is kept only when it starts with one of
 * these. Derived from the console sites of src/, and pinned both ways by
 * tests/adversarial/diagnostics_console_sites.test.js (DCS-05): every site's
 * head is listed here, and every head listed is some site's.
 */
export const CONSOLE_HEADS = Object.freeze([
  '[AgentHistory] ',
  '[Attention] ',
  '[Branch] ',
  '[CommandPalette] ',
  '[EditorPrompts] ',
  '[EditorStore] ',
  '[IPC Mock] ',
  '[IPC] ',
  '[Progress] ',
  '[ProjectCommands] ',
  '[SystemStore] ',
  '[Terminal] ',
  '[TerminalStore] ',
  '[control] ',
  '[drop] ',
  '[git] ',
  '[keep-awake] ',
  '[menu] ',
  '[openExternal] ',
  '[perf] ',
  '[resources] ',
  '[scrollback] ',
  '[settings] ',
  '[system] ',
  '[unsaved] ',
  '[updates] ',
  'Error executing palette item:',
]);
/**
 * A library's console lines kept by their whole first argument, which must
 * equal one of these exactly: xterm's parser error (its LogService writes
 * 'xterm.js: ' + 'Parsing error: ', and the parser's state, terminal bytes
 * included, as a further argument). Pinned against the bundled xterm by
 * DCS-06, so a changed xterm fails the scan rather than being trusted.
 */
export const CONSOLE_LIBRARY_LINES = Object.freeze(['xterm.js: Parsing error: ']);
/**
 * What any other console line is kept as, by level — a library's (Monaco,
 * React), or one that starts with no head above: fixed words, never its
 * text (failure-3 N1). A library's line can name a folder, a file or the
 * working directory in words no scrubber can bound.
 */
export const CONSOLE_LIBRARY_ENTRY = Object.freeze({
  error: 'console error from a library (text withheld)',
  warn: 'console warning from a library (text withheld)',
});
/** What a quoted span becomes in a recorded message. */
export const SCRUB_TEXT = '<text>';
/** What a URL becomes in a recorded message. */
export const SCRUB_URL = '<url>';
/** What a path becomes in a recorded message. */
export const SCRUB_PATH = '<path>';
/** What an e-mail address becomes in a recorded message. */
export const SCRUB_EMAIL = '<email>';
/** What an IPv4 or IPv6 address becomes in a recorded message. */
export const SCRUB_IP = '<ip>';

/** What a home folder becomes. */
export const MASK_HOME = '~';
/** What a user name, or a user's segment in a home path, becomes. */
export const MASK_USER = '<user>';
/** What the host name becomes. */
export const MASK_HOST = '<host>';

const LEVELS = new Set(['error', 'warn', 'info']);
/**
 * Text is masked before it is cut, so a cut can never leave half a secret
 * behind; this much is masked (four times the cap), the rest of a longer
 * text is never kept anyway.
 */
const MASKED_SPAN = PAGE_MESSAGE_MAX_BYTES * 4;
const ELLIPSIS = '\u2026';

// ---- The ring --------------------------------------------------------------

/** { seq, time_ms, level, area, message, stack, repeat }, oldest first. */
let entries = [];
let bytes = 0;
let dropped = 0;
let seq = 0;
/** The newest entry's text before masking, for the repeat check. */
let lastKey = null;

/** A placeholder the scrubber or the masker wrote, at the end of a text: what it stands for is gone already. */
const PLACEHOLDER_END = /(?:<(?:path|url|text|email|ip|user|host)>|\[hidden\])$/;

/**
 * `head`, the start of a longer text cut at `next` (the character just after
 * the cut; anything but white space, or undefined, when that is not known),
 * without the word the cut landed in (failure-2 section 4): the start of a
 * key or a name too short for any rule to recognise never stays behind. A
 * cut between two words keeps both; a word that ends in a placeholder is
 * whole (the span it stands for ran to the cut). White space at the end is
 * trimmed. Pure; used by every cut of the page ring and the report.
 */
export function dropCutWord(head, next = 'x') {
  const text = String(head ?? '');
  if (next !== undefined && next !== null && next !== '' && /\s/.test(next)) return text.trimEnd();
  const word = /\S+$/.exec(text);
  if (!word || PLACEHOLDER_END.test(word[0])) return text.trimEnd();
  return text.slice(0, word.index).trimEnd();
}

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

const entryBytes = (entry) => utf8Length(entry.message) + (entry.stack ? utf8Length(entry.stack) : 0);

/** Mask, then cut: what a message or a stack is kept as. `cutBefore`: the text was cut short before it came here. */
function kept(text, material, cutBefore = false) {
  const long = text.length > MASKED_SPAN;
  const masked = maskDiagnosticText(long ? text.slice(0, MASKED_SPAN) : text, material, { cut: long || cutBefore });
  return cutUtf8(masked, PAGE_MESSAGE_MAX_BYTES);
}

/**
 * Record a problem in the page ring: `level` 'error', 'warn' or 'info',
 * `area` a short name of where it came from ('window', 'promise', 'console',
 * 'toast', …), `message` and an optional `stack`. Masked as it is kept. The
 * capture calls this; so may a caller with a problem to note (an error
 * boundary). Returns a copy of the entry kept, or null when nothing was.
 */
export function recordPageProblem({ level = 'error', area = 'page', message = '', stack = null } = {}) {
  try {
    const lvl = LEVELS.has(level) ? level : 'error';
    const where = String(area || 'page').slice(0, 40);
    const raw = String(message ?? '');
    const long = raw.length > MASKED_SPAN;
    // Scrubbed first: the repeat check and the masking see only what may be kept. A text read
    // only in part loses the word that read cut (scrubbing can shrink it below the 1 KiB cut).
    const read = scrubDiagnosticText(long ? raw.slice(0, MASKED_SPAN) : raw);
    const text = long ? `${dropCutWord(read, raw[MASKED_SPAN])}${ELLIPSIS}` : read;
    // A stack's lines as frames: a script's URL or path as its basename:line:col, the rest scrubbed.
    const trace = stack
      ? String(stack)
          .split('\n')
          .slice(0, PAGE_STACK_MAX_LINES)
          .map((line) => frameLine(line.length > MASKED_SPAN ? line.slice(0, MASKED_SPAN) : line))
          .join('\n')
      : null;
    const key = `${lvl}\u0000${where}\u0000${text.slice(0, MASKED_SPAN)}\u0000${trace?.slice(0, MASKED_SPAN) ?? ''}`;
    const now = Date.now();
    const newest = entries[entries.length - 1];
    if (newest && key === lastKey) {
      newest.repeat += 1;
      newest.time_ms = now;
      return { ...newest };
    }
    const material = knownMaskMaterial();
    const entry = {
      seq: (seq += 1),
      time_ms: now,
      level: lvl,
      area: where,
      message: kept(text, material, long),
      stack: trace ? kept(trace, material) : null,
      repeat: 1,
    };
    entries.push(entry);
    bytes += entryBytes(entry);
    lastKey = key;
    while (entries.length > PAGE_RING_MAX_ENTRIES || (bytes > PAGE_RING_MAX_BYTES && entries.length > 1)) {
      bytes -= entryBytes(entries.shift());
      dropped += 1;
    }
    return { ...entry };
  } catch (_) {
    return null;
  }
}

/** What the page ring holds: copies of its entries, oldest first, and how many were dropped. */
export function pageDiagnostics() {
  return { entries: entries.map((e) => ({ ...e })), dropped };
}

/** For the suites: an empty ring, the counters back at zero, no mask material known. */
export function resetPageDiagnostics() {
  entries = [];
  bytes = 0;
  dropped = 0;
  seq = 0;
  lastKey = null;
  known.homes.clear();
  known.users.clear();
  known.hosts.clear();
}

// ---- Console messages whose details are the user's own text -----------------

const detailsWithheld = new Set();

/**
 * Name `message`, a fixed console message, as one whose further arguments are
 * the user's own text — a command line, a folder, a title. The console shows
 * them; the page ring records `message` alone. Returns `message`, so a module
 * names it once: `const NOT_SHOWN = withholdConsoleDetails('[Store] …:')`.
 */
export function withholdConsoleDetails(message) {
  if (typeof message === 'string' && message) detailsWithheld.add(message);
  return message;
}

// ---- Scrubbing: what the masker cannot know -----------------------------------

/** A word character, as the quote rule sees one: an apostrophe inside a word ("cmd's") opens nothing. */
const WORD = '[\\p{L}\\p{N}_]';
/**
 * A quoted span, its quotes included: '…' and ‘…’ opening at a word's edge
 * and closing at one, an apostrophe inside a word ("Bob's") part of the
 * span; "…", `…`, “…”, «…», ‹…›, 「…」, 『…』 and „…“. A quote never closed
 * runs to the end of the text: what follows an opening quote is the quoted
 * text, cut short or not (R3: 'Bob's Secret Plan' is one span).
 */
const QUOTED = new RegExp(
  [
    `(^|[^\\p{L}\\p{N}_])'(?:[^']|'(?=${WORD}))*(?:'(?!${WORD})|$)`,
    '"[^"]*(?:"|$)',
    '`[^`]*(?:`|$)',
    '\u201c[^\u201d]*(?:\u201d|$)',
    `\u2018(?:[^\u2019]|\u2019(?=${WORD}))*(?:\u2019(?!${WORD})|$)`,
    '\u00ab[^\u00bb]*(?:\u00bb|$)',
    '\u2039[^\u203a]*(?:\u203a|$)',
    '\u300c[^\u300d]*(?:\u300d|$)',
    '\u300e[^\u300f]*(?:\u300f|$)',
    '\u201e[^\u201c\u201d]*(?:[\u201c\u201d]|$)',
  ].join('|'),
  'gu'
);
/** Any URL: a scheme, `://`, and everything up to a space, a quote or a bracket of the placeholders. */
const URL_SPAN = /\b[A-Za-z][A-Za-z0-9+.-]{0,30}:\/\/[^\s"'`<>\u201c\u201d]*/g;
/** A character of a path, as far as scrubbing needs them: anything but a space, a quote or a placeholder's bracket. */
const PATH_CHAR = '[^\\s"\'`<>|\u201c\u201d]';
/**
 * Where a path, an scp target or an e-mail address may start: the text's
 * start, a space, a bracket, `=`, `,`, `;`, `:`, and `<`, `>` or `|` (a
 * redirection, a pipe: `a>/srv/q`). A placeholder (`<path>`) never starts
 * one: none of the starts below is a letter.
 */
const LEAD = '(^|[\\s(\\[{=,;:<>|])';
/**
 * A path at the start of a word (after LEAD): `/…` (a slash alone, as in
 * "1 / 2", is none), `~/…` and `~name/…`, `./…` and `../…`, `C:\…` or
 * `C:/…`, `\\server\…` and `\\?\…` (its backslashes possibly doubled, as
 * JSON writes them). A word after a space that has a separator in it
 * continues the path: the rest of a folder name with a space in it.
 */
const ABSOLUTE_PATH = new RegExp(
  `${LEAD}((?:~[^\\s\\\\/"'\`<>|:]{0,64}[\\\\/]|\\.{1,2}[\\\\/]|[\\\\/](?=${PATH_CHAR})|[A-Za-z]:[\\\\/])${PATH_CHAR}*(?: [^\\s"'\`<>|\\\\/\u201c\u201d]*[\\\\/]${PATH_CHAR}*)*)`,
  'g'
);
/**
 * A Windows home under Users\ (or Documents and Settings), at the start of
 * a word: the user's segment runs to the next separator, spaces included
 * (`C:\Users\Bob Smith`, where ABSOLUTE_PATH alone would stop at the
 * space and leave `Smith`), then the rest of the path as ABSOLUTE_PATH
 * reads it. A segment with no separator after it runs to the end of the
 * line or a character no file name has: fail closed.
 */
const WINDOWS_HOME_PATH = new RegExp(
  `${LEAD}((?:[\\\\/]{2,4}[?.][\\\\/]{1,2})?[A-Za-z]:[\\\\/]+(?:Users|Documents and Settings)[\\\\/]+[^\\\\/\\r\\n"'\`<>|:*?\u201c\u201d]*(?:[\\\\/]${PATH_CHAR}*(?: [^\\s"'\`<>|\\\\/\u201c\u201d]*[\\\\/]${PATH_CHAR}*)*)?)`,
  'gi'
);
/** scp's `user@host:path` (git@github.com:acme/repo.git): one path. */
const SCP_PATH = new RegExp(`${LEAD}([A-Za-z0-9._-]{1,64}@[A-Za-z0-9.-]{1,253}:(?![\\\\/]{2})${PATH_CHAR}+)`, 'g');
/** An e-mail address (and so `mailto:` the address, and `user@host` with no dot). */
const EMAIL = new RegExp(`${LEAD}([A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9-]{1,63}(?:\\.[A-Za-z0-9-]{1,63})*)(?![A-Za-z0-9@-])`, 'g');
/** An IPv4 address: four numbers, not part of a longer dotted number (a version such as 20621.1.15.11.10). */
const IPV4 = /(?<![\d.])(?:\d{1,3}\.){3}\d{1,3}(?!\.?\d)/g;
/** An IPv6 address: eight groups, or a `::` form with a group (`fe80::1`, `::1`); never a time (10:20:30) or a Rust path. */
const IPV6 = /(?<![\w:.])(?:(?:[0-9A-Fa-f]{1,4}:){7}[0-9A-Fa-f]{1,4}|(?:[0-9A-Fa-f]{1,4}:){1,7}:(?:[0-9A-Fa-f]{1,4}(?::[0-9A-Fa-f]{1,4}){0,6})?|::[0-9A-Fa-f]{1,4}(?::[0-9A-Fa-f]{1,4}){0,6})(?![\w:])/g;
/** What a URL or a path ends in that belongs to the sentence around it: put back after the placeholder. */
const TRAILING = /[.,;:!?)\]}]+$/;
/** Any character one of the rules above can start at; text with none is left as it is. */
const SCRUB_TRIGGER = /['"`\u201c\u201e\u2018\u00ab\u2039\u300c\u300e/\\:~@]|\d\.\d/;

function placeholder(match, mask) {
  const tail = TRAILING.exec(match)?.[0] ?? '';
  return `${mask}${tail}`;
}

/**
 * `text` with every quoted span written SCRUB_TEXT, every URL SCRUB_URL,
 * every path (scp's user@host:path too) SCRUB_PATH, every e-mail address
 * SCRUB_EMAIL and every IP address SCRUB_IP (see the header, "Fail
 * closed") — in that order, so a quoted path with spaces in it goes whole
 * and a URL's host is not read as an address. Scrubbing twice gives what
 * scrubbing once gave; text with none of them is returned as it was. Used
 * on every message the page ring keeps and on the backend's entries when
 * the report is built; run before `maskDiagnosticText`.
 */
export function scrubDiagnosticText(text) {
  let out = typeof text === 'string' ? text : String(text ?? '');
  if (!SCRUB_TRIGGER.test(out)) return out;
  out = out.replace(QUOTED, (match, before = '') => `${before ?? ''}${SCRUB_TEXT}`);
  out = out.replace(URL_SPAN, (match) => placeholder(match, SCRUB_URL));
  out = out.replace(SCP_PATH, (match, before, path) => `${before}${placeholder(path, SCRUB_PATH)}`);
  out = out.replace(EMAIL, (match, before) => `${before}${SCRUB_EMAIL}`);
  out = out.replace(WINDOWS_HOME_PATH, (match, before, path) => `${before}${placeholder(path, SCRUB_PATH)}`);
  out = out.replace(ABSOLUTE_PATH, (match, before, path) => `${before}${placeholder(path, SCRUB_PATH)}`);
  out = out.replace(IPV4, SCRUB_IP);
  out = out.replace(IPV6, SCRUB_IP);
  return out;
}

// ---- What a console argument, an error or a rejection reads as ---------------

function errorLike(value) {
  try {
    return value instanceof Error || (value !== null && typeof value === 'object' && typeof value.message === 'string' && 'stack' in value);
  } catch (_) {
    return false;
  }
}

const IDENTIFIER = /^[A-Za-z_$][A-Za-z0-9_$.-]{0,39}$/;
const CODE = /^[A-Za-z0-9_.-]{1,40}$/;

/** An error's name as code names one, or 'Error'. Never throws. */
function errorName(error) {
  try {
    return typeof error.name === 'string' && IDENTIFIER.test(error.name) ? error.name : 'Error';
  } catch (_) {
    return 'Error';
  }
}

/** An error's code when it looks like one (`ENOENT`, `ERR_X`, a number), else null. Never throws. */
function errorCode(error) {
  try {
    const c = error.code;
    if ((typeof c === 'string' && CODE.test(c)) || (typeof c === 'number' && Number.isFinite(c))) return String(c);
  } catch (_) {
    return null;
  }
  return null;
}

/** An error's name and code, `[Error ENOENT]` — never its message (the header's "Fail closed"). Never throws. */
function errorTag(error) {
  const code = errorCode(error);
  return code ? `[${errorName(error)} ${code}]` : `[${errorName(error)}]`;
}

/** What a value that is neither text nor an error adds: its kind alone. */
function kindOf(value) {
  if (value === null) return '[null]';
  if (Array.isArray(value)) return '[array]';
  return `[${typeof value}]`;
}

/** A script URL's last segment, without its query: `index-abc.js`. */
function basenameOf(url) {
  const path = String(url).split(/[?#]/)[0];
  return path.split(/[\\/]/).filter(Boolean).pop() ?? path;
}

/** A frame's script URL as its basename, its `:line:col` (and a closing bracket) kept: `index-abc.js:10:5)`. */
function frameScript(url) {
  const tail = /(?::\d+){1,2}\)?$/.exec(url)?.[0] ?? '';
  return `${basenameOf(url.slice(0, url.length - tail.length))}${tail}`;
}

/** A script's path (no scheme) in a frame, before its `:line:col`: only the file's name is kept. */
const FRAME_PATH = /(^|[\s(@])((?:[A-Za-z]:)?[\\/][^\s()@]*[\\/])([^\s()@\\/]+(?::\d+){1,2})(?=\)|\s|$)/g;

/** A JavaScriptCore frame once its script is a basename: the function, `@`, the script and its position. */
const JSC_PARTS = /^([^@\n]{0,200})@(\S*:\d+(?::\d+)?)$/;

/**
 * One line of a stack: a script's URL or path as its basename:line:col, then
 * scrubbed — a JavaScriptCore frame's two halves each on its own, so
 * `openIt@index-abc.js:10:5` is not read as an e-mail address. Never throws.
 */
function frameLine(line) {
  try {
    const text = String(line).replace(URL_SPAN, frameScript).replace(FRAME_PATH, (m, before, dir, file) => `${before}${file}`);
    const jsc = JSC_PARTS.exec(text);
    return jsc ? `${scrubDiagnosticText(jsc[1])}@${scrubDiagnosticText(jsc[2])}` : scrubDiagnosticText(text);
  } catch (_) {
    return '';
  }
}

/** A V8 frame (`    at f (x.js:1:2)`), or a JavaScriptCore one (`f@x.js:1:2`, `global code@x.js:1:2`). */
const V8_FRAME = /^\s*at\s/;
const JSC_FRAME = /^[^@\n]{0,200}@\S*:\d+(?::\d+)?$/;

/**
 * An error's stack as frames only: V8 starts it with `name: message` (the
 * message's lines too), which is dropped, and so is every line that is not
 * a frame; a frame's script URL becomes its basename:line:col. Null when no
 * frame is left.
 */
function framesOf(error, name, message) {
  let stack;
  try {
    stack = typeof error.stack === 'string' ? error.stack : '';
  } catch (_) {
    stack = '';
  }
  if (!stack) return null;
  const head = message ? `${name}: ${message}` : name;
  if (stack.startsWith(head)) stack = stack.slice(head.length);
  const lines = stack.split('\n');
  const frames = (lines.some((line) => V8_FRAME.test(line)) ? lines.filter((line) => V8_FRAME.test(line)) : lines.filter((line) => JSC_FRAME.test(line.trim())))
    .slice(0, PAGE_STACK_MAX_LINES)
    .map(frameLine)
    .filter((line) => line.trim());
  return frames.length ? frames.join('\n') : null;
}

/** Where a stack's first frame that names one says it ran: `index-abc.js:10:5`, or null. */
function locationOf(frames) {
  for (const line of String(frames ?? '').split('\n')) {
    const at = /([A-Za-z0-9_.$~-]{1,80}):(\d{1,7}):(\d{1,7})\)?\s*$/.exec(line);
    if (at) return `${at[1]}:${at[2]}:${at[3]}`;
  }
  return null;
}

/** A script's name and position from a window 'error' event: `index-abc.js:12:34`, or null. */
function eventLocation(event) {
  try {
    if (!event?.filename) return null;
    const name = basenameOf(event.filename);
    const line = Number.isFinite(event.lineno) ? Math.trunc(event.lineno) : 0;
    const col = Number.isFinite(event.colno) ? Math.trunc(event.colno) : 0;
    return `${/^[A-Za-z0-9_.$~-]{1,80}$/.test(name) ? name : 'script'}:${line}:${col}`;
  } catch (_) {
    return null;
  }
}

/** An error's name, when the browser gives only the event's message: `TypeError` of 'Uncaught TypeError: …'; else 'Error'. */
function nameInMessage(message) {
  const m = /^(?:Uncaught\s+)?([A-Z][A-Za-z0-9_$]{0,39}(?:Error|Exception))(?=:|\s*$)/.exec(typeof message === 'string' ? message : '');
  return m ? m[1] : 'Error';
}

/**
 * What the ring keeps of a thrown or rejected value (Queen, retry 2: no
 * message text): `words` — an error's name and its code (`TypeError`,
 * `Error ENOENT`), a text as its length only (`(text, 24 chars)`, `text`
 * set), undefined and null as such, any other value its kind — the error's
 * frames, and where its first frame ran. Never throws.
 */
function thrownOf(value) {
  try {
    if (errorLike(value)) {
      const name = errorName(value);
      let message = '';
      try {
        message = typeof value.message === 'string' ? value.message : '';
      } catch (_) {
        message = '';
      }
      const code = errorCode(value);
      const stack = framesOf(value, name, message);
      return { words: code ? `${name} ${code}` : name, stack, at: locationOf(stack), text: false };
    }
    if (typeof value === 'string') return { words: `(text, ${value.length} ${value.length === 1 ? 'char' : 'chars'})`, stack: null, at: null, text: true };
    if (value === undefined || value === null) return { words: String(value), stack: null, at: null, text: false };
    return { words: kindOf(value), stack: null, at: null, text: false };
  } catch (_) {
    return { words: '[a value that could not be read]', stack: null, at: null, text: false };
  }
}

const withPlace = (words, at) => (at ? `${words} at ${at}` : words);

/**
 * What the ring keeps of a thrown or rejected value: an error's name, its
 * code and where it was thrown (`TypeError at index-abc.js:10:5`), a text
 * as its length, any other value its kind — never a message. For the error
 * boundary's entry (ErrorBoundary.jsx), so it reads as a window error does.
 * Never throws.
 */
export function keptThrownText(value) {
  const thrown = thrownOf(value);
  return withPlace(thrown.words, thrown.at);
}

/** A console argument that is not text, as the ring keeps it: an error's name and code, any other value its kind. Never throws. */
function valueTag(value) {
  try {
    if (errorLike(value)) return errorTag(value);
    return kindOf(value);
  } catch (_) {
    return '[a value that could not be read]';
  }
}

/** NexTerm's own console line, or xterm's parser error: a first argument the ring may keep (CONSOLE_HEADS, CONSOLE_LIBRARY_LINES). */
const ownLine = (text) => CONSOLE_HEADS.some((head) => text.startsWith(head)) || CONSOLE_LIBRARY_LINES.includes(text);

/**
 * A console call as the ring keeps it (the header's "Fail closed"): a
 * withheld message alone; a first argument with one of NexTerm's heads, or
 * xterm's parser error, as it is (scrubbed later); any other line as
 * CONSOLE_LIBRARY_ENTRY for its level, and a first argument that is not
 * text as its tag. Then the names and codes of the errors after it.
 */
function consoleMessage(level, args) {
  const first = args[0];
  const text = typeof first === 'string';
  if (text && detailsWithheld.has(first)) return first;
  const parts = text && ownLine(first) ? [first] : [CONSOLE_LIBRARY_ENTRY[level] ?? CONSOLE_LIBRARY_ENTRY.error];
  if (!text) parts.push(valueTag(first));
  for (const arg of args.slice(1)) if (errorLike(arg)) parts.push(errorTag(arg));
  return parts.join(' ');
}

// ---- The capture -------------------------------------------------------------

/** Set while something is being recorded: a console call made meanwhile is not recorded again. */
let recording = false;
/** The capture installed, or null. */
let installed = null;
/** The error the top-level boundary is taking, between getDerivedStateFromError and componentDidCatch; else null. */
let boundaryError = null;
/** React's development line for an error a boundary caught; a release build logs the error itself. */
const REACT_CAUGHT = /^The above error occurred in /;

/**
 * Called by the top-level error boundary (ErrorBoundary.jsx) with the error
 * it is taking, from getDerivedStateFromError, and with null once its
 * componentDidCatch has recorded it. Meanwhile React's own console line for
 * that error is not recorded (the header's "Fail closed"): the boundary's
 * entry says it once, with the component stack.
 */
export function noteBoundaryCatching(error) {
  boundaryError = error ?? null;
}

/** React's console line for the error the boundary is taking. */
function reactCaughtLine(args) {
  if (boundaryError === null) return false;
  return args.some((arg) => arg === boundaryError) || (typeof args[0] === 'string' && REACT_CAUGHT.test(args[0]));
}

function guarded(fn) {
  if (recording) return;
  recording = true;
  try {
    fn();
  } catch (_) {
    // Recording must never break what it records.
  } finally {
    recording = false;
  }
}

function recordConsole(level, args) {
  guarded(() => {
    if (reactCaughtLine(args)) return;
    recordPageProblem({ level, area: 'console', message: consoleMessage(level, args) });
  });
}

function wrapConsole(target, method) {
  const original = target[method];
  if (typeof original !== 'function') return null;
  const level = method === 'error' ? 'error' : 'warn';
  const wrapper = function diagnosticsConsole(...args) {
    try {
      return original.apply(this, args);
    } finally {
      recordConsole(level, args);
    }
  };
  target[method] = wrapper;
  return () => {
    if (target[method] === wrapper) target[method] = original;
  };
}

/** An error toast as the ring keeps it: TOAST_ENTRY, and the caller's fixed `diagnostic` when it set one. Never its text. */
function toastEntry(toast) {
  const whole = typeof toast?.diagnostic === 'string' ? toast.diagnostic.replace(/\s+/g, ' ').trim() : '';
  const note = whole.length > TOAST_DIAGNOSTIC_MAX_CHARS ? dropCutWord(whole.slice(0, TOAST_DIAGNOSTIC_MAX_CHARS), whole[TOAST_DIAGNOSTIC_MAX_CHARS]) : whole;
  return note ? `${TOAST_ENTRY}: ${note}` : TOAST_ENTRY;
}

function noteSystem(state) {
  if (!state) return;
  noteMaskMaterial({ home_dirs: state.homeDir ? [state.homeDir] : [], host_name: state.hostname ?? null });
}

/**
 * Start recording the page's problems in the ring (see the header). Every
 * target can be handed in, for the suites: `win` (window, for 'error' and
 * 'unhandledrejection'), `console`, `toastStore` and `systemStore` (zustand
 * stores, or anything with `getState` and `subscribe`); one left out or null
 * is not watched. Installed once: a second call while installed changes
 * nothing. Returns a function that removes the capture and puts every
 * original back.
 */
export function installDiagnosticsCapture({
  win = globalThis.window,
  console: target = globalThis.console,
  toastStore = useToastStore,
  systemStore = useSystemStore,
} = {}) {
  if (installed) return installed.uninstall;
  const undo = [];

  if (win && typeof win.addEventListener === 'function') {
    const onError = (event) =>
      guarded(() => {
        // Name, code and place only, never the message (the header).
        const error = event?.error;
        const thrown = error !== undefined && error !== null ? thrownOf(error) : { words: nameInMessage(event?.message), stack: null, at: null };
        const at = eventLocation(event) ?? thrown.at;
        recordPageProblem({ level: 'error', area: 'window', message: withPlace(`Uncaught ${thrown.words}`, at), stack: thrown.stack });
      });
    const onRejection = (event) =>
      guarded(() => {
        const thrown = thrownOf(event?.reason);
        const message = thrown.text ? `Unhandled rejection ${thrown.words}` : withPlace(`Unhandled rejection: ${thrown.words}`, thrown.at);
        recordPageProblem({ level: 'error', area: 'promise', message, stack: thrown.stack });
      });
    win.addEventListener('error', onError);
    win.addEventListener('unhandledrejection', onRejection);
    undo.push(() => {
      win.removeEventListener?.('error', onError);
      win.removeEventListener?.('unhandledrejection', onRejection);
    });
  }

  if (target) {
    for (const method of ['error', 'warn']) {
      const restore = wrapConsole(target, method);
      if (restore) undo.push(restore);
    }
  }

  if (toastStore && typeof toastStore.subscribe === 'function') {
    const unsubscribe = toastStore.subscribe((state, before) =>
      guarded(() => {
        const seen = new Set((before?.toasts ?? []).map((t) => t.id));
        for (const toast of state?.toasts ?? []) {
          if (toast.kind === 'error' && !seen.has(toast.id)) recordPageProblem({ level: 'error', area: 'toast', message: toastEntry(toast) });
        }
      })
    );
    undo.push(unsubscribe);
  }

  if (systemStore && typeof systemStore.subscribe === 'function') {
    guarded(() => noteSystem(systemStore.getState?.()));
    undo.push(systemStore.subscribe((state) => guarded(() => noteSystem(state))));
  }

  const uninstall = () => {
    if (installed?.uninstall !== uninstall) return;
    installed = null;
    for (const step of undo.reverse()) {
      try {
        step();
      } catch (_) {
        // Put back what can be.
      }
    }
  };
  installed = { uninstall };
  return uninstall;
}

// ---- Mask material -----------------------------------------------------------

/** What the page knows so far: noted from the system store and the backend's snapshot. */
const known = { homes: new Set(), users: new Set(), hosts: new Set() };

const cleanList = (list) =>
  (Array.isArray(list) ? list : [list]).filter((v) => typeof v === 'string').map((v) => v.trim()).filter(Boolean);

/** A home folder's last segment: the user's name as the folder spells it. */
const lastSegment = (home) => home.split(/[\\/]+/).filter(Boolean).pop() ?? '';

/**
 * Add to what the page masks from now on: `{ home_dirs, user_names,
 * host_name }`, the backend snapshot's `mask` field (or the system store's
 * home and host; `host_names`, as `knownMaskMaterial` gives them, too). A
 * home's last segment counts as a user name, as the backend's does.
 */
export function noteMaskMaterial(material) {
  if (!material || typeof material !== 'object') return;
  for (const home of cleanList(material.home_dirs ?? [])) {
    known.homes.add(home);
    const name = lastSegment(home);
    if (name && !/^[A-Za-z]:$/.test(name)) known.users.add(name);
  }
  for (const user of cleanList(material.user_names ?? [])) known.users.add(user);
  for (const host of [...cleanList(material.host_name ?? []), ...cleanList(material.host_names ?? [])]) known.hosts.add(host);
}

/** Everything noted so far, as `{ home_dirs, user_names, host_names }`. */
export function knownMaskMaterial() {
  return { home_dirs: [...known.homes], user_names: [...known.users], host_names: [...known.hosts] };
}

// ---- Masking -------------------------------------------------------------------

const escapeRegExp = (text) => text.replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&');
/** One or more slashes either way: a path's separator, doubled backslashes (JSON, {:?}) included. */
const SEP = '[\\\\/]+';
/**
 * No slash just before: a home rule starts at the first slash of a run only.
 * Without it, `[\\/]+` tried again from every slash of a long run before
 * the literal after it failed: quadratic (R6, 1.3 s for a report of slash
 * runs); with it, one try per run.
 */
const NO_SEP_BEFORE = '(?<![\\\\/])';
/** The extended-length prefix `\\?\` (or `//?/`), its backslashes possibly doubled. */
const EXTENDED = '[\\\\/]{2,4}\\?[\\\\/]{1,2}';
/** A path segment's characters, as far as masking needs them. */
const SEGMENT_CHAR = '[^\\\\/\\s"\'<>|:*?`(){}\\[\\],;]';

/** One character of a path segment: itself, or its %-escape in a file:// URL. */
function segmentCharPattern(ch) {
  const encoded = encodeURIComponent(ch);
  return encoded === ch ? escapeRegExp(ch) : `(?:${escapeRegExp(ch)}|${escapeRegExp(encoded)})`;
}

/** The 8.3 short form Windows gives a long name: its first six letters or digits, `~`, a number. */
function shortNamePattern(name) {
  const plain = name.replace(/[^A-Za-z0-9]/g, '');
  return plain ? `${escapeRegExp(plain.slice(0, 6))}~\\d+` : null;
}

/** A home folder in every spelling (see the header, step 2), or null for a root. */
function homePattern(home) {
  const parts = home.split(/[\\/]+/).filter(Boolean);
  if (parts.length === 0 || (parts.length === 1 && /^[A-Za-z]:$/.test(parts[0]))) return null;
  const segments = parts.map((part, i) => {
    const whole = [...part].map(segmentCharPattern).join('');
    const short = i === parts.length - 1 ? shortNamePattern(part) : null;
    return short ? `(?:${whole}|${short})` : whole;
  });
  // A home that starts with a slash starts after a prefix or where no slash is just before (NO_SEP_BEFORE, R6).
  const head = /^[\\/]/.test(home) ? `(?:file:\\/\\/\\/?|${EXTENDED}|${NO_SEP_BEFORE})${SEP}` : `(?:file:\\/\\/\\/?|${EXTENDED})?`;
  return new RegExp(`${head}${segments.join(SEP)}(?![\\p{L}\\p{N}_-])`, 'giu');
}

/** Any user's home: the prefix kept, the user's segment masked (step 3). Starts at a drive letter or a run's first slash (R6). */
const ANY_HOME = new RegExp(`((?:[A-Za-z]:|${NO_SEP_BEFORE})${SEP}(?:Users|home|Documents and Settings)${SEP})(${SEGMENT_CHAR}+)`, 'giu');
/**
 * A Windows home (a drive letter, or a backslash first): the user's segment
 * runs to the next separator, spaces included — `C:\\Users\\Bob Smith`
 * is one user, not 'Bob' (R5). With no separator after it, to the end of the
 * line or a character no file name has. Before ANY_HOME.
 */
const WINDOWS_HOME = new RegExp(
  `((?:[A-Za-z]:|${NO_SEP_BEFORE}(?=\\\\))${SEP}(?:Users|Documents and Settings)${SEP})([^\\\\/\\r\\n"'<>|:*?\`]+)`,
  'giu'
);

/** A name whose value is a secret's whatever its length (step 2b). */
const SECRET_NAME = /SECRET|TOKEN|PASSW(?:OR)?D|PASS|API_?KEY|AUTH|CREDENTIAL|PRIVATE/i;
/** A file name in front of `:line` (`auth.rs:12`): not a name. */
const SOURCE_FILE = /\.(?:rs|js|jsx|mjs|cjs|ts|tsx|json|toml|md|html|css|py|go|sh|txt|log)$/i;
/**
 * NAME=value or NAME: value — the name whole (no name character before it),
 * the value an auth scheme and its token, one word, or a quoted span.
 */
const NAMED_VALUE = /(?<![A-Za-z0-9_.-])([A-Za-z0-9_.-]{1,64})(=|:[ \t]*)(\[hidden\]|<[a-z]{2,5}>|(?:bearer|basic|token|digest)[ \t]+(?:\[hidden\]|<[a-z]{2,5}>|[^\s,;&)\]}]+)|"[^"\n]*"?|'[^'\n]*'?|[^\s,;&)\]}]+)/gi;
/** An auth scheme in front of its token: the scheme stays. */
const AUTH_SCHEME = /^((?:bearer|basic|token|digest)[ \t]+)(.*)$/i;
/** A value that is already a placeholder. */
const NOT_A_VALUE = /^(?:\[hidden\]|<[a-z]{2,5}>|~)$/i;
/** A word of letters and digits, for the hex rule. */
const LONG_WORD = /(?<![A-Za-z0-9])[A-Za-z0-9]{32,}(?![A-Za-z0-9])/g;
/** A run of base64 or base64url characters, padding included. */
const LONG_BASE64 = /(?<![A-Za-z0-9+/_-])[A-Za-z0-9+/_-]{40,}={0,2}(?![A-Za-z0-9+/_=-])/g;

/**
 * The diagnostics' own secret rules (step 2b), on top of the app's masker:
 * a secret name's value whatever its length, 32 hex digits or more, and a
 * base64 run of 40 or more with an upper-case letter, a lower-case letter
 * and a digit in it. Each is a scan without nested repeats: linear.
 */
export function maskDiagnosticSecrets(text) {
  let out = typeof text === 'string' ? text : String(text ?? '');
  out = out.replace(NAMED_VALUE, (match, name, sep, value, offset, whole) => {
    if (!SECRET_NAME.test(name) || SOURCE_FILE.test(name)) return match;
    // `::` (a Rust path), `==` (a comparison) and a URL's `://` are not separators.
    const after = whole[offset + name.length + 1];
    if ((sep === '=' && after === '=') || (sep.startsWith(':') && (after === ':' || after === '/' || whole[offset - 1] === ':'))) return match;
    const scheme = AUTH_SCHEME.exec(value);
    if (scheme) return NOT_A_VALUE.test(scheme[2]) ? match : `${name}${sep}${scheme[1]}${HIDDEN}`;
    if (NOT_A_VALUE.test(value)) return match;
    return `${name}${sep}${HIDDEN}`;
  });
  // Hex with a digit and a letter in it: a run of one letter ('bbbb…') or a long number is not a key.
  out = out.replace(LONG_WORD, (word) => (/^[0-9a-f]+$/i.test(word) && /[0-9]/.test(word) && /[a-f]/i.test(word) ? HIDDEN : word));
  out = out.replace(LONG_BASE64, (run) => (/[A-Z]/.test(run) && /[a-z]/.test(run) && /[0-9]/.test(run) ? HIDDEN : run));
  return out;
}

/** A name as a whole word (not inside a longer word), any case — and never the word inside a placeholder. */
function wordPattern(alternatives) {
  return new RegExp(`(^|[^\\p{L}\\p{N}_])(${alternatives.join('|')})(?=$|[^\\p{L}\\p{N}_])`, 'giu');
}

function replaceWords(text, pattern, mask) {
  return text.replace(pattern, (match, before, word, offset, whole) => {
    const at = offset + before.length;
    const opened = whole[at - 1];
    const closed = whole[at + word.length];
    // `<user>`, `<host>`, `[hidden]`: a placeholder already, left as it is.
    if ((opened === '<' && closed === '>') || (opened === '[' && closed === ']')) return match;
    return `${before}${mask}`;
  });
}

const byLength = (a, b) => b.length - a.length;

let cachedRules = { key: null, rules: null };

function rulesFor(material) {
  const homes = cleanList(material?.home_dirs ?? []);
  const users = cleanList(material?.user_names ?? []);
  const hosts = [...cleanList(material?.host_names ?? []), ...cleanList(material?.host_name ?? [])];
  const key = JSON.stringify([homes, users, hosts]);
  if (cachedRules.key === key) return cachedRules.rules;

  const homePatterns = [...new Set(homes)].sort(byLength).map(homePattern).filter(Boolean);

  const hostForms = new Set();
  for (const host of hosts) {
    const base = host.replace(/\.local\.?$/i, '');
    hostForms.add(`${base}.local`);
    hostForms.add(base);
    const label = base.split('.')[0];
    if (label.length >= 3) hostForms.add(label);
  }
  const hostWords = [...hostForms].filter((h) => h.length >= 3).sort(byLength).map(escapeRegExp);

  const userWords = [];
  for (const user of new Set(users)) {
    if (user.length < 3) continue;
    userWords.push(escapeRegExp(user));
    const short = shortNamePattern(user);
    if (short) userWords.push(short);
  }
  userWords.sort(byLength);

  // For a text cut short: the starts of names (step 5's last sentence).
  const names = [...new Set([...users, ...hostForms])].map((n) => n.toLowerCase()).filter((n) => n.length >= 3);
  const rules = {
    names,
    homePatterns,
    hostPattern: hostWords.length ? wordPattern(hostWords) : null,
    userPattern: userWords.length ? wordPattern(userWords) : null,
  };
  cachedRules = { key, rules };
  return rules;
}

/** Secrets hidden by the app's one masker: line by line for text of several lines, so a key block is seen whole. */
function maskSecrets(text, cut) {
  if (!text.includes('\n')) return maskSecretsInText(text, { cut });
  const lines = text.split('\n').map((line) => ({ runs: [{ sgr: '', text: line }] }));
  maskLines(lines);
  const plain = lines.map((line) => line.runs.map((run) => run.text).join(''));
  if (cut) plain[plain.length - 1] = maskSecretsInText(plain[plain.length - 1], { cut });
  return plain.join('\n');
}

const CONTROL = /[\u0000-\u0009\u000b-\u001f\u007f-\u009f]/g;

/**
 * `text` with secrets, home folders, user names and the host name masked and
 * control characters escaped (see the header for each step and its order).
 * `material` is `{ home_dirs, user_names, host_name | host_names }`, by
 * default everything the page has noted (`noteMaskMaterial`). `cut`: the text
 * was cut short at its end, so a token it ends in is hidden even when too
 * short to be recognised (`maskSecretsInText`'s own option).
 */
export function maskDiagnosticText(text, material = knownMaskMaterial(), { cut = false } = {}) {
  let out = typeof text === 'string' ? text : String(text ?? '');
  if (out === '') return out;
  const { names, homePatterns, hostPattern, userPattern } = rulesFor(material);
  out = maskDiagnosticSecrets(maskSecrets(out, cut));
  for (const pattern of homePatterns) out = out.replace(pattern, MASK_HOME);
  out = out.replace(WINDOWS_HOME, (match, prefix) => `${prefix}${MASK_USER}`);
  out = out.replace(ANY_HOME, (match, prefix) => `${prefix}${MASK_USER}`);
  if (hostPattern) out = replaceWords(out, hostPattern, MASK_HOST);
  if (userPattern) out = replaceWords(out, userPattern, MASK_USER);
  if (cut) {
    // Cut inside a name ('… al' of alice): its start is masked too.
    const tail = /(?<![\p{L}\p{N}_])[\p{L}\p{N}_.-]{2,}$/u.exec(out);
    if (tail && names.some((n) => n.length > tail[0].length && n.startsWith(tail[0].toLowerCase()))) out = `${out.slice(0, tail.index)}${MASK_USER}`;
  }
  return out.replace(CONTROL, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);
}
