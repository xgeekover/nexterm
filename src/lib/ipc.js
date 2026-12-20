/**
 * NexTerm IPC Bridge
 * Provides transparent communication to Tauri v2 Rust backend when running in desktop shell,
 * and a seamless in-memory mock PTY + FS when running in browser mode.
 */

import {
  DEFAULT_PROJECT_FILES,
} from './constants.js';
// The backend's `size_label`, as the refusals below say a size: one copy, shared with the preview.
import { sizeLabel } from './sizeLabel.js';

function parseCommandLine(cmdLine) {
  const tokens = [];
  const regex = /"([^"\\]*(?:\\.[^"\\]*)*)"|'([^'\\]*(?:\\.[^'\\]*)*)'|(\S+)/g;
  let match;
  while ((match = regex.exec(cmdLine)) !== null) {
    if (match[1] !== undefined) tokens.push(match[1].replace(/\\"/g, '"'));
    else if (match[2] !== undefined) tokens.push(match[2].replace(/\\'/g, "'"));
    else tokens.push(match[3]);
  }
  return tokens;
}

function normalizePath(p) {
  const parts = p.split('/');
  const stack = [];
  for (const part of parts) {
    if (!part || part === '.') continue;
    if (part === '..') {
      if (stack.length > 0) stack.pop();
    } else {
      stack.push(part);
    }
  }
  return '/' + stack.join('/');
}

function resolvePath(baseDir, relOrAbs) {
  if (!relOrAbs) return baseDir;
  if (relOrAbs.startsWith('/')) return normalizePath(relOrAbs);
  return normalizePath(`${baseDir.replace(/\/+$/, '')}/${relOrAbs}`);
}

/**
 * Another machine, by spelling — the backend's `is_network_path`
 * (src-tauri/src/fs/mod.rs) and terminalLinks.js's `isNetworkPath`, restated
 * so the mock imports nothing of the app's.
 */
function namesAnotherMachine(path) {
  const plain = path.startsWith('\\\\?\\UNC\\')
    ? `\\\\${path.slice(8)}`
    : /^\\\\\?\\[A-Za-z]:/.test(path)
      ? path.slice(4)
      : path;
  return /^(?:[\\/]{2}|[\\/]\?\?[\\/])/.test(plain);
}

/** At most this many paths per `fs_path_kinds`, and this many bytes each — the backend's limits (src-tauri/src/fs/reveal.rs). */
const MOCK_MAX_KIND_PATHS = 64;
const MOCK_MAX_KIND_PATH_BYTES = 4096;

/**
 * The programs `fs_open_in_external_editor` never runs as the editor — shells,
 * the OS openers and the wrappers that run their arguments — by file stem,
 * any case, `.exe` or not: the backend's `REFUSED_PROGRAMS`
 * (src-tauri/src/fs/external_editor.rs), name for name. ipc_contract.test.js
 * holds the two lists to the same names.
 */
const MOCK_REFUSED_EDITORS = new Set([
  'sh', 'bash', 'zsh', 'fish', 'dash', 'ksh', 'csh', 'tcsh', 'nu', 'cmd', 'powershell', 'pwsh',
  'open', 'xdg-open', 'gio', 'kde-open', 'kde-open5', 'gnome-open', 'exo-open', 'wslview', 'start',
  'explorer', 'rundll32',
  'env', 'nohup', 'xargs', 'osascript', 'cscript', 'wscript', 'mshta', 'wsl', 'conhost',
]);

/** The program an external editor command starts with: its first word, quotes taken off. */
function mockEditorProgram(command) {
  const text = String(command ?? '').trim();
  const quote = text[0] === '"' || text[0] === "'" ? text[0] : null;
  if (!quote) return text.split(/\s+/)[0] ?? '';
  const end = text.indexOf(quote, 1);
  return end < 0 ? null : text.slice(1, end);
}

/** Folders `git_branch` looks in for a repository, and the longest name it hands back — the backend's (src-tauri/src/fs/git.rs). */
const MOCK_BRANCH_WALK_MAX = 64;
const MOCK_BRANCH_CHARS_MAX = 100;
/** What a branch name may not hold — the backend's `ref_name_ok` and `invisible`. */
const MOCK_BRANCH_REFUSED = /[\u{0000}-\u{001f}\u{007f}-\u{009f}\u{00ad}\u{034f}\u{061c}\u{115f}\u{1160}\u{17b4}\u{17b5}\u{180b}-\u{180f}\u{200b}\u{200e}\u{200f}\u{2028}-\u{202e}\u{2060}-\u{2064}\u{2066}-\u{206f}\u{3164}\u{feff}\u{ffa0}\u{fff9}-\u{fffb}\u{1d173}-\u{1d17a}\u{e0000}-\u{e007f} ~^:?*[\\]/u;

/** A branch name as the backend hands it back (`branch_name`), or null for one it refuses. */
function mockBranchName(name) {
  const text = String(name);
  if (!text || text === '@' || /^[-/]/.test(text) || /[/.]$/.test(text)) return null;
  if (text.includes('..') || text.includes('//') || text.includes('@{') || MOCK_BRANCH_REFUSED.test(text)) return null;
  if (!text.split('/').every((part) => !part.startsWith('.') && !part.endsWith('.lock'))) return null;
  const chars = Array.from(text);
  return chars.length <= MOCK_BRANCH_CHARS_MAX ? text : `${chars.slice(0, MOCK_BRANCH_CHARS_MAX - 1).join('')}\u{2026}`;
}

/** The most of `.nexterm/commands.json` that `project_commands_read` reads — the backend's `MAX_BYTES` (src-tauri/src/fs/project_commands.rs). */
const MOCK_PROJECT_COMMANDS_MAX_BYTES = 256 * 1024;

/**
 * `fs_read_image`'s limits and the fixed words its refusals start with —
 * `MAX_IMAGE_BYTES`, `MAX_IMAGE_SIDE`, `MAX_IMAGE_PIXELS`, `NOT_FOUND`,
 * `NOT_AN_IMAGE` and `TOO_LARGE` in src-tauri/src/fs/preview.rs. Restated so
 * the mock imports nothing of the app's, and held to the backend's source by
 * tests/adversarial/image_preview.test.js.
 */
const MOCK_IMAGE_MAX_BYTES = 20 * 1024 * 1024;
const MOCK_IMAGE_MAX_SIDE = 32768;
const MOCK_IMAGE_MAX_PIXELS = 32 * 1024 * 1024;
const MOCK_IMAGE_NOT_FOUND = 'File not found';
const MOCK_IMAGE_NOT_AN_IMAGE = 'File is not an image NexTerm can show';
const MOCK_IMAGE_TOO_LARGE = 'Image is too large to preview';
/** The formats the backend tells by their bytes; anything else is "no PNG, JPEG, GIF, WebP or SVG". */
const MOCK_IMAGE_MIMES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/svg+xml']);

/** How many bytes standard base64 `data` holds. */
function mockBase64Bytes(data) {
  const padding = data.endsWith('==') ? 2 : data.endsWith('=') ? 1 : 0;
  return Math.max(0, (data.length / 4) * 3 - padding);
}

/** `bytes` (a Uint8Array) as standard base64, in slices so a large file does not overflow the call stack. */
function mockBase64Of(bytes) {
  let binary = '';
  for (let at = 0; at < bytes.length; at += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
  }
  return btoa(binary);
}

/**
 * Whether `text` starts as an SVG, the way the backend tells one
 * (`starts_as_svg`, src-tauri/src/fs/preview.rs): after one byte-order mark,
 * XML white space, processing instructions, comments and a doctype, the
 * first element is `<svg` followed by white space, `>` or `/`. Looked at
 * within the first 64 Ki characters, as the backend looks within its first
 * 64 KB.
 */
function mockStartsAsSvg(text) {
  let rest = text.slice(0, 64 * 1024).replace(/^\u{feff}/u, '');
  for (;;) {
    rest = rest.replace(/^[ \t\r\n]+/, '');
    let end = -1;
    if (rest.startsWith('<?')) {
      end = rest.indexOf('?>', 2);
      if (end !== -1) end += 2;
    } else if (rest.startsWith('<!--')) {
      end = rest.indexOf('-->', 4);
      if (end !== -1) end += 3;
    } else if (rest.slice(0, 9).toUpperCase() === '<!DOCTYPE') {
      let depth = 0;
      let quote = null;
      for (let at = 9; at < rest.length && end === -1; at += 1) {
        const char = rest[at];
        if (quote) {
          if (char === quote) quote = null;
        } else if (char === '"' || char === "'") quote = char;
        else if (char === '[') depth += 1;
        else if (char === ']') depth = Math.max(0, depth - 1);
        else if (char === '>' && depth === 0) end = at + 1;
      }
    } else {
      return /^<svg[ \t\r\n>/]/.test(rest);
    }
    if (end === -1) return false;
    rest = rest.slice(end);
  }
}

/**
 * The mock's own image files, which `fs_read_image` answers from: by path,
 * `{ mime, data, width, height }` as the backend would read them — `data`
 * standard base64, `width` and `height` the header's, absent for an SVG. An
 * entry may also say `bytes`, its size on disk, which then counts instead of
 * the size of `data`: a file too large to hold here. Not in the Explorer's
 * tree, Go to File or the search, so the mock's tree stays what every suite
 * knows: a suite or a view opens one by its path, and a suite adds its own
 * to `mockBridge.images`.
 *
 * - logo.png: a real 4 × 3 PNG (RGBA), a light column on a dark ground.
 * - logo.svg: a 64 × 64 prompt glyph.
 */
const MOCK_IMAGE_SVG_TEXT = '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 64 64">'
  + '<rect width="64" height="64" rx="12" fill="#1e1e2e"/>'
  + '<path d="M16 20l12 12-12 12M32 44h16" stroke="#89b4fa" stroke-width="5" fill="none"/></svg>\n';
const MOCK_IMAGES = {
  '/workspace/assets/logo.png': {
    mime: 'image/png',
    data: 'iVBORw0KGgoAAAANSUhEUgAAAAQAAAADCAYAAAC09K7GAAAAF0lEQVR42mOQk9P737nl138QDcIMBAUANcIWVJdRDv4AAAAASUVORK5CYII=',
    width: 4,
    height: 3,
  },
  '/workspace/assets/logo.svg': { mime: 'image/svg+xml', data: btoa(MOCK_IMAGE_SVG_TEXT) },
};

/**
 * The saved scrollback's caps, as the backend keeps them: 2 MiB of UTF-8 a
 * file and 50 MiB in all — `MAX_FILE_BYTES` and `TOTAL_MAX_BYTES` in
 * src-tauri/src/scrollback.rs (the page's own copy of the first is in
 * src/lib/scrollbackSnapshot.js). Restated here so the mock imports nothing
 * of the app's.
 */
const MOCK_SCROLLBACK_MAX_FILE_BYTES = 2 * 1024 * 1024;
const MOCK_SCROLLBACK_TOTAL_MAX_BYTES = 50 * 1024 * 1024;
/**
 * The only tab ids that name a saved file — the backend's `is_tab_id`: a
 * counter, or the `<ms>-<n>` of builds before v0.1.2 that a restored layout
 * still carries. ASCII digits only: `[0-9]` is, in a JS pattern.
 */
const MOCK_SCROLLBACK_ID = /^tab-term-(?:[1-9][0-9]{0,8}|[1-9][0-9]{12}-[1-9][0-9]{0,3})$/;
/**
 * Where the mock keeps the saved scrollback, so that it survives a reload of
 * the page as the backend's files survive a restart: `{ [tabId]: { content,
 * at } }`, `at` the time of the last write, which is what the total cap goes
 * by. It shares the page's storage with the app's own state, so a write it
 * has no room for is refused, as the backend's would be on a full disk.
 */
const MOCK_SCROLLBACK_KEY = 'nexterm.mock.scrollback';

/** UTF-8 bytes of `text`, which is what the backend's caps count. */
function mockUtf8Bytes(text) {
  return new TextEncoder().encode(text).length;
}

/**
 * The agent session history, as the backend keeps it in
 * `agent-sessions.json` (src-tauri/src/agent_history.rs, whose module doc
 * says why each rule is there). Restated so the mock imports nothing of the
 * app's, and held to the backend by tests/adversarial/agent_history_contract.test.js,
 * which replays what `cargo test` recorded the backend answering
 * (tests/fixtures/agent-history.json). Every constant is the backend's.
 *
 * An entry forked from another (Fork Conversation) has `forkOf`, that
 * one's id, after its nine fields and only when there is one; it is not
 * curated, so it alone never makes the file version 2.
 *
 * What the user curated is kept the same way: an entry's `name`, `pinned`,
 * `archived` and `groupId`, after its nine fields and each only when it is
 * not at its default, and the `groups` after the entries — written as
 * format version 2 only once something is curated, and otherwise as the
 * version 1 text NexTerm 0.26.0 writes (`mockHistoryText`). An upsert never
 * reads them (`mockHistoryMerge`); the curation commands change them.
 *
 * The mock keeps the file's TEXT under MOCK_AGENT_HISTORY_KEY in the page's
 * storage — a memory stand-in without one — so a suite can delete it or
 * write garbage into it (`agentHistoryDeleteFile`, `agentHistoryCorruptFile`)
 * as a user could the file. There are no links, locks, temporary files or
 * bytes that are not UTF-8 here; a lone surrogate stands in for the last.
 * `agentHistoryHoldAsides` stands in for another program holding the files
 * moved aside open, which a clear then cannot delete.
 *
 * Where JSON.parse and serde_json read a text differently, the mock reads it
 * as the backend does: an escaped lone surrogate (`"\ud800"`, in a value or a
 * key) and nesting past MOCK_AGENT_HISTORY_MAX_DEPTH make it "not JSON", so
 * the file is moved aside; `-0` is a float to serde_json, so no time and no
 * version. The contract replays each of these.
 *
 * Known difference, the one left: the backend refuses a time or a version
 * written with a fraction or an exponent (`5.0`, `1e3`, `1E3`), which
 * JSON.parse cannot tell from `5` and `1000`; the mock keeps such an entry.
 * Only a hand-edited file can hold one, and the page checks every entry
 * again before it types anything (`historyRecord`).
 */
const MOCK_AGENT_HISTORY_KEY = 'nexterm.mock.agentHistory';
const MOCK_AGENT_HISTORY_FILE = 'agent-sessions.json';
const MOCK_AGENT_HISTORY_VERSION = 2;
const MOCK_AGENT_HISTORY_UNCURATED_VERSION = 1;
const MOCK_AGENT_HISTORY_CAP = 200;
const MOCK_AGENT_HISTORY_MAX_CURATED = 200;
const MOCK_AGENT_HISTORY_MAX_GROUPS = 50;
const MOCK_AGENT_HISTORY_MAX_NAME_CHARS = 200;
const MOCK_AGENT_HISTORY_MAX_GROUP_NAME_CHARS = 100;
const MOCK_AGENT_HISTORY_MAX_GROUP_ID_CHARS = 64;
const MOCK_AGENT_HISTORY_MAX_READ_BYTES = 1024 * 1024;
const MOCK_AGENT_HISTORY_KEEP_BAD = 3;
const MOCK_AGENT_HISTORY_MAX_CWD_BYTES = 4096;
const MOCK_AGENT_HISTORY_MAX_TITLE_CHARS = 200;
const MOCK_AGENT_HISTORY_MAX_OTHER_ID_CHARS = 128;
const MOCK_AGENT_HISTORY_NEWER = 'The agent session history was written by a newer NexTerm';
const MOCK_AGENT_HISTORY_INVALID = 'Not a valid agent session';
const MOCK_AGENT_HISTORY_COPIES_LEFT = 'The agent session history was emptied, but';
const MOCK_AGENT_HISTORY_INVALID_GROUP = 'Not a valid agent session group';
const MOCK_AGENT_HISTORY_TOO_MANY_GROUPS = 'There can be at most 50 agent session groups';
const MOCK_AGENT_HISTORY_TOO_MANY_CURATED = 'At most 200 agent sessions can be pinned, renamed or in a group; unpin one, clear its name or take it out of its group first';
/** `is_group_id`: ASCII, no `u` flag needed. */
const MOCK_AGENT_GROUP_ID = new RegExp(`^[0-9A-Za-z_-]{1,${MOCK_AGENT_HISTORY_MAX_GROUP_ID_CHARS}}$`);
// Why a curated field, a group, or a change to one, is refused: the backend's words.
const MOCK_HISTORY_BAD_NAME = `its name is not one line of at most ${MOCK_AGENT_HISTORY_MAX_NAME_CHARS} characters`;
const MOCK_HISTORY_BAD_PINNED = 'its pinned is neither true nor false';
const MOCK_HISTORY_BAD_ARCHIVED = 'its archived is neither true nor false';
const MOCK_HISTORY_BAD_GROUP_ID = "its groupId is not a group's id";
const MOCK_HISTORY_BAD_ID = `its id is not 1 to ${MOCK_AGENT_HISTORY_MAX_GROUP_ID_CHARS} ASCII letters, digits, - and _`;
const MOCK_HISTORY_BAD_GROUP_NAME = `its name is not one line of at most ${MOCK_AGENT_HISTORY_MAX_GROUP_NAME_CHARS} characters`;
const MOCK_HISTORY_BAD_COLLAPSED = 'its collapsed is neither true nor false';
/** `BAD_AHEAD_MS`: a name moved aside further ahead of the clock than this orders nothing. */
const MOCK_AGENT_HISTORY_BAD_AHEAD_MS = 24 * 60 * 60 * 1000;
/** serde_json's recursion limit: arrays and objects inside each other, the file's object included. */
const MOCK_AGENT_HISTORY_MAX_DEPTH = 127;
/** `is_kind`: ASCII, no `u` flag needed. */
const MOCK_AGENT_KIND = /^[a-z][a-z0-9-]{0,31}$/;
/** The two id shapes the backend knows — src/lib/agents.js `CLAUDE_SESSION_ID` and `OPENCODE_SESSION_ID`. */
const MOCK_AGENT_SESSION_IDS = new Map([
  ['claude', /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/],
  ['opencode', /^ses_[0-9A-Za-z]{8,64}$/],
]);
/** `refused_char`: C0, DEL, C1, the line and paragraph separators, the bidi controls. */
const MOCK_AGENT_REFUSED_CHAR = /[\u0000-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]/;
/** `is_absolute`: `/…`, `\\…`, or a drive letter and a separator. */
const MOCK_AGENT_ABSOLUTE = /^(?:\/|\\\\|[A-Za-z]:[\\/])/;

/**
 * Claude Code's own record of its conversations, as `claude_conversations`
 * reads it (src-tauri/src/claude_conversations.rs, whose module doc says
 * why): at most MOCK_CLAUDE_MAX_IDS ids a call, each checked to be a Claude
 * Code session id before anything is looked up, and for each one
 * `{ sessionId, saved, title }` — `saved` true when a transcript is there;
 * false only when the projects folder holds none AND Claude Code's
 * `session-env/<id>` marker folder is there (the session started, and saved
 * nothing); null in every other case;
 * `title` the newest `ai-title` record's `aiTitle`, else the newest
 * `last-prompt` record's `lastPrompt`, a string that is not blank, cut to
 * MOCK_CLAUDE_MAX_TITLE_CHARS characters.
 *
 * The mock's transcripts are `mockBridge.claudeTranscripts`: null for no
 * `projects` folder (every answer null — the default, so a suite that does
 * not set it resumes with `--resume` as before), or `{ [sessionId]: records }`
 * with `records` a transcript's records oldest first, as objects, or null for
 * one that is there but not read (a link). The session markers are
 * `mockBridge.claudeSessionMarkers`, the ids whose `session-env/<id>` is a
 * real folder (none by default). What the mock does not have: bytes,
 * so neither the 256 KiB window nor a cut first line — the backend's own tests
 * cover those.
 */
const MOCK_CLAUDE_MAX_IDS = 200;
const MOCK_CLAUDE_MAX_TITLE_CHARS = 1000;
const MOCK_CLAUDE_TOO_MANY = 'At most 200 Claude Code conversations can be looked up at once';

/** `newest_title`: the newest ai-title, else the newest last-prompt. */
function mockClaudeTitle(records) {
  const text = (record, type, field) => {
    if (!record || typeof record !== 'object' || record.type !== type) return null;
    const value = record[field];
    return typeof value === 'string' && value.trim() !== '' ? Array.from(value).slice(0, MOCK_CLAUDE_MAX_TITLE_CHARS).join('') : null;
  };
  const newest = (type, field) => {
    for (let at = records.length - 1; at >= 0; at -= 1) {
      const found = text(records[at], type, field);
      if (found !== null) return found;
    }
    return null;
  };
  return newest('ai-title', 'aiTitle') ?? newest('last-prompt', 'lastPrompt');
}

/** A field of `entry` as the backend reads it: missing is null. */
function mockHistoryField(entry, name) {
  return Object.prototype.hasOwnProperty.call(entry, name) ? entry[name] : null;
}

/** `is_session_id_for`. */
function mockHistoryIdFits(kind, id) {
  const pattern = MOCK_AGENT_SESSION_IDS.get(kind);
  if (pattern) return pattern.test(id);
  const chars = Array.from(id).length;
  return chars >= 1 && chars <= MOCK_AGENT_HISTORY_MAX_OTHER_ID_CHARS && !MOCK_AGENT_REFUSED_CHAR.test(id);
}

/** `key_of`. */
function mockHistoryKey(kind, sessionId, cwd, title) {
  return sessionId !== null ? `${kind}:${sessionId}` : `${kind}:~${cwd}\u0000${title ?? ''}`;
}

/**
 * `entry_from`: `{ entry }` with its key made from its fields, or `{ why }`
 * — the same questions in the same order as the backend, with its answers.
 */
function mockHistoryEntry(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return { why: 'it is not an object' };
  const field = (name) => mockHistoryField(value, name);
  // `-0` is a float to serde_json: no time.
  const isTime = (v) => Number.isSafeInteger(v) && v >= 0 && !Object.is(v, -0);
  const kind = field('kind');
  if (typeof kind !== 'string' || !MOCK_AGENT_KIND.test(kind)) return { why: "its kind is not an agent's name" };
  const sessionId = field('sessionId');
  if (sessionId !== null && (typeof sessionId !== 'string' || !mockHistoryIdFits(kind, sessionId))) {
    return { why: `its session id is not one that ${kind} gives a conversation` };
  }
  const cwd = field('cwd');
  if (typeof cwd !== 'string' || cwd === '' || mockUtf8Bytes(cwd) > MOCK_AGENT_HISTORY_MAX_CWD_BYTES
    || !MOCK_AGENT_ABSOLUTE.test(cwd) || MOCK_AGENT_REFUSED_CHAR.test(cwd)) {
    return { why: 'its folder is not an absolute path' };
  }
  const title = field('title');
  if (title !== null) {
    const chars = typeof title === 'string' ? Array.from(title).length : 0;
    if (chars < 1 || chars > MOCK_AGENT_HISTORY_MAX_TITLE_CHARS || MOCK_AGENT_REFUSED_CHAR.test(title)) {
      return { why: `its title is not one line of at most ${MOCK_AGENT_HISTORY_MAX_TITLE_CHARS} characters` };
    }
  }
  const startedAt = field('startedAt');
  if (!isTime(startedAt)) return { why: 'its startedAt is not a time' };
  const lastUsedAt = field('lastUsedAt');
  if (!isTime(lastUsedAt)) return { why: 'its lastUsedAt is not a time' };
  const endedAt = field('endedAt');
  if (endedAt !== null && !isTime(endedAt)) return { why: 'its endedAt is not a time' };
  const endReason = field('endReason');
  if (endReason !== null && endReason !== 'exited' && endReason !== 'closed') {
    return { why: 'its endReason is neither exited nor closed' };
  }
  if ((endedAt === null) !== (endReason === null)) {
    return { why: 'it has an endedAt without an endReason, or an endReason without an endedAt' };
  }
  // Asked last, as there: the conversation a fork was forked from, of its kind's shape.
  const forkOf = field('forkOf');
  if (forkOf !== null && (typeof forkOf !== 'string' || !mockHistoryIdFits(kind, forkOf))) {
    return { why: `its forkOf is not one that ${kind} gives a conversation` };
  }
  return {
    entry: {
      key: mockHistoryKey(kind, sessionId, cwd, title),
      kind, sessionId, cwd, title, startedAt, lastUsedAt, endedAt, endReason, forkOf,
    },
  };
}

/**
 * An entry as the backend keeps and answers it (`Entry`): its nine fields in
 * their order, then `forkOf` only when there is one, then each curated one
 * only when it is not at its default.
 */
function mockHistoryStored(e) {
  const out = {
    key: e.key, kind: e.kind, sessionId: e.sessionId, cwd: e.cwd, title: e.title,
    startedAt: e.startedAt, lastUsedAt: e.lastUsedAt, endedAt: e.endedAt, endReason: e.endReason,
  };
  if (e.forkOf != null) out.forkOf = e.forkOf;
  if (e.name != null) out.name = e.name;
  if (e.pinned === true) out.pinned = true;
  if (e.archived === true) out.archived = true;
  if (e.groupId != null) out.groupId = e.groupId;
  return out;
}

/** `Entry::is_protected`: pinned, renamed or in a group — archived alone is not. */
const mockHistoryProtected = (e) => e.pinned === true || e.name != null || e.groupId != null;
/** `Entry::is_curated`: anything curated, archived included — what makes the file version 2. */
const mockHistoryCurated = (e) => mockHistoryProtected(e) || e.archived === true;

/** `is_name` and `is_group_name`: one line of 1 to `max` characters. */
function mockHistoryLine(text, max) {
  if (typeof text !== 'string') return false;
  const chars = Array.from(text).length;
  return chars >= 1 && chars <= max && !MOCK_AGENT_REFUSED_CHAR.test(text);
}

const mockHistoryObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const mockHistoryHas = (v, name) => Object.prototype.hasOwnProperty.call(v, name);

/**
 * `stored_entry_from`: an entry of the file — `mockHistoryEntry`'s, and what
 * the user curated, each field of its shape (missing and null its default)
 * — as `{ entry }`, or `{ why }`.
 */
function mockHistoryStoredEntry(value) {
  const read = mockHistoryEntry(value);
  if (read.why) return read;
  const field = (name) => mockHistoryField(value, name);
  const name = field('name');
  if (name !== null && !mockHistoryLine(name, MOCK_AGENT_HISTORY_MAX_NAME_CHARS)) return { why: MOCK_HISTORY_BAD_NAME };
  const pinned = field('pinned');
  if (pinned !== null && typeof pinned !== 'boolean') return { why: MOCK_HISTORY_BAD_PINNED };
  const archived = field('archived');
  if (archived !== null && typeof archived !== 'boolean') return { why: MOCK_HISTORY_BAD_ARCHIVED };
  const groupId = field('groupId');
  if (groupId !== null && (typeof groupId !== 'string' || !MOCK_AGENT_GROUP_ID.test(groupId))) {
    return { why: MOCK_HISTORY_BAD_GROUP_ID };
  }
  return { entry: mockHistoryStored({ ...read.entry, name, pinned, archived, groupId }) };
}

/** `changes_from`: `{ changes }` for an update, or `{ why }` — the same questions in the same order. */
function mockHistoryChanges(value) {
  if (!mockHistoryObject(value)) return { why: 'the changes are not an object' };
  if (Object.keys(value).some((field) => !['name', 'pinned', 'archived', 'groupId'].includes(field))) {
    return { why: 'a change names something other than name, pinned, archived and groupId' };
  }
  const changes = {};
  if (mockHistoryHas(value, 'name')) {
    if (value.name === null || value.name === '') changes.name = null;
    else if (mockHistoryLine(value.name, MOCK_AGENT_HISTORY_MAX_NAME_CHARS)) changes.name = value.name;
    else return { why: MOCK_HISTORY_BAD_NAME };
  }
  if (mockHistoryHas(value, 'pinned')) {
    if (typeof value.pinned !== 'boolean') return { why: MOCK_HISTORY_BAD_PINNED };
    changes.pinned = value.pinned;
  }
  if (mockHistoryHas(value, 'archived')) {
    if (typeof value.archived !== 'boolean') return { why: MOCK_HISTORY_BAD_ARCHIVED };
    changes.archived = value.archived;
  }
  if (mockHistoryHas(value, 'groupId')) {
    if (value.groupId === null) changes.groupId = null;
    else if (typeof value.groupId === 'string' && MOCK_AGENT_GROUP_ID.test(value.groupId)) changes.groupId = value.groupId;
    else return { why: MOCK_HISTORY_BAD_GROUP_ID };
  }
  return { changes };
}

/** `new_group_from`: the page's new group `{ id, name }` as `{ group }`, not folded, or `{ why }`. */
function mockHistoryNewGroup(value) {
  if (!mockHistoryObject(value)) return { why: 'it is not an object' };
  const id = mockHistoryField(value, 'id');
  if (typeof id !== 'string' || !MOCK_AGENT_GROUP_ID.test(id)) return { why: MOCK_HISTORY_BAD_ID };
  const name = mockHistoryField(value, 'name');
  if (!mockHistoryLine(name, MOCK_AGENT_HISTORY_MAX_GROUP_NAME_CHARS)) return { why: MOCK_HISTORY_BAD_GROUP_NAME };
  return { group: { id, name, collapsed: false } };
}

/** `valid_groups`: a file's `groups`, each that is not one dropped, as is one with an id seen before and any past MAX_GROUPS. */
function mockHistoryGroups(value) {
  const groups = [];
  for (const v of Array.isArray(value) ? value : []) {
    if (groups.length === MOCK_AGENT_HISTORY_MAX_GROUPS) break;
    const { group } = mockHistoryNewGroup(v);
    if (!group) continue;
    const collapsed = mockHistoryField(v, 'collapsed');
    if (collapsed !== null && typeof collapsed !== 'boolean') continue;
    if (!groups.some((g) => g.id === group.id)) groups.push({ ...group, collapsed: collapsed === true });
  }
  return groups;
}

/** `group_changes_from`: `{ changes }` for a group, or `{ why }`. */
function mockHistoryGroupChanges(value) {
  if (!mockHistoryObject(value)) return { why: 'the changes are not an object' };
  if (Object.keys(value).some((field) => field !== 'name' && field !== 'collapsed')) {
    return { why: 'a change names something other than name and collapsed' };
  }
  const changes = {};
  if (mockHistoryHas(value, 'name')) {
    if (!mockHistoryLine(value.name, MOCK_AGENT_HISTORY_MAX_GROUP_NAME_CHARS)) return { why: MOCK_HISTORY_BAD_GROUP_NAME };
    changes.name = value.name;
  }
  if (mockHistoryHas(value, 'collapsed')) {
    if (typeof value.collapsed !== 'boolean') return { why: MOCK_HISTORY_BAD_COLLAPSED };
    changes.collapsed = value.collapsed;
  }
  return { changes };
}

/** Most recently used first; stable, as the backend's sort is. */
function mockHistorySort(entries) {
  return entries.sort((a, b) => b.lastUsedAt - a.lastUsedAt);
}

/**
 * `merge`: `incoming`, then the entry under its key, then the one it
 * replaces. The conversation it was forked from is the incoming one's, else
 * the first of `others` that has one. What the user curated comes from
 * `others` only — the incoming entry has none — and `unarchive` clears
 * archived.
 */
function mockHistoryMerge(incoming, others, unarchive = false) {
  const all = [incoming, ...others];
  const newestFirst = mockHistorySort([...all]);
  const newest = newestFirst[0];
  const title = incoming.sessionId !== null
    ? (newestFirst.find((e) => e.title !== null)?.title ?? null)
    : incoming.title;
  return mockHistoryStored({
    ...incoming,
    title,
    startedAt: Math.min(...all.map((e) => e.startedAt)),
    lastUsedAt: newest.lastUsedAt,
    endedAt: newest.endedAt,
    endReason: newest.endReason,
    forkOf: incoming.forkOf ?? others.find((e) => e.forkOf != null)?.forkOf ?? null,
    name: others.find((e) => e.name != null)?.name ?? null,
    pinned: others.some((e) => e.pinned === true),
    archived: !unarchive && others[0]?.archived === true,
    groupId: others.find((e) => e.groupId != null)?.groupId ?? null,
  });
}

/** `within_bounds`: newest first, the newest MAX_CURATED protected, and CAP + MAX_CURATED in all. */
function mockHistoryWithinBounds(entries) {
  const kept = [];
  let protectedKept = 0;
  for (const e of entries) {
    if (kept.length === MOCK_AGENT_HISTORY_CAP + MOCK_AGENT_HISTORY_MAX_CURATED) break;
    if (mockHistoryProtected(e)) {
      if (protectedKept === MOCK_AGENT_HISTORY_MAX_CURATED) continue;
      protectedKept += 1;
    }
    kept.push(e);
  }
  return kept;
}

/** `valid_entries`: one in a group that is not among `groups` is in none. */
function mockHistoryValid(values, groups = []) {
  const entries = [];
  for (const value of values) {
    const { entry } = mockHistoryStoredEntry(value);
    if (!entry || entries.some((e) => e.key === entry.key)) continue;
    const grouped = entry.groupId == null || groups.some((g) => g.id === entry.groupId);
    entries.push(grouped ? entry : mockHistoryStored({ ...entry, groupId: null }));
  }
  return mockHistoryWithinBounds(mockHistorySort(entries));
}

/**
 * Whether serde_json reads what JSON.parse made of a text: no string or key
 * holding a lone surrogate — escaped, as the text itself is well formed —
 * and no deeper than MOCK_AGENT_HISTORY_MAX_DEPTH.
 */
function mockHistorySerdeReads(doc) {
  const wellFormed = (s) => typeof s.isWellFormed !== 'function' || s.isWellFormed();
  const stack = [[doc, 1]];
  while (stack.length > 0) {
    const [value, depth] = stack.pop();
    if (typeof value === 'string') {
      if (!wellFormed(value)) return false;
      continue;
    }
    if (value === null || typeof value !== 'object') continue;
    if (depth > MOCK_AGENT_HISTORY_MAX_DEPTH) return false;
    for (const [key, inner] of Object.entries(value)) {
      if (!Array.isArray(value) && !wellFormed(key)) return false;
      stack.push([inner, depth + 1]);
    }
  }
  return true;
}

/** `parse` and the size check before it: `{ why }` for a file to move aside, or `{ version, entries }`. */
function mockHistoryParse(text) {
  if (mockUtf8Bytes(text) > MOCK_AGENT_HISTORY_MAX_READ_BYTES) {
    return { why: `it is larger than ${MOCK_AGENT_HISTORY_MAX_READ_BYTES} bytes` };
  }
  if (typeof text.isWellFormed === 'function' && !text.isWellFormed()) return { why: 'it is not UTF-8 text' };
  let doc;
  try {
    doc = JSON.parse(text);
  } catch (_) {
    return { why: 'it is not JSON' };
  }
  if (!mockHistorySerdeReads(doc)) return { why: 'it is not JSON' };
  if (doc === null || typeof doc !== 'object' || Array.isArray(doc)) return { why: 'it is not an agent session history' };
  const version = mockHistoryField(doc, 'version');
  if (!Number.isSafeInteger(version) || version < 1) return { why: 'it has no format version' };
  const entries = mockHistoryField(doc, 'entries');
  if (version <= MOCK_AGENT_HISTORY_VERSION && !Array.isArray(entries)) return { why: 'it has no list of entries' };
  const groups = mockHistoryGroups(mockHistoryField(doc, 'groups'));
  return { version, entries: mockHistoryValid(Array.isArray(entries) ? entries : [], groups), groups };
}

/**
 * The file's text for `entries` and `groups`, byte for byte as the backend
 * writes it (`document_text`): version 1 without groups while nothing is
 * curated, else version 2 with them.
 */
function mockHistoryText(entries, groups = []) {
  const document = groups.length === 0 && !entries.some(mockHistoryCurated)
    ? { version: MOCK_AGENT_HISTORY_UNCURATED_VERSION, entries }
    : { version: MOCK_AGENT_HISTORY_VERSION, entries, groups };
  return `${JSON.stringify(document, null, 2)}\n`;
}

/**
 * `fitted_text`: `{ entries, text }` with the least recently used dropped —
 * never the one keyed `written`, the unprotected first and a protected one
 * only once no other is left — until the text is within the read cap. The
 * fewest that make it fit, as the backend finds them.
 */
function mockHistoryFitted(entries, groups, written) {
  const fits = (list) => mockUtf8Bytes(mockHistoryText(list, groups)) <= MOCK_AGENT_HISTORY_MAX_READ_BYTES;
  const mayGo = entries.map((e, at) => (e.key === written ? -1 : at)).filter((at) => at !== -1).reverse();
  const unprotected = mayGo.filter((at) => !mockHistoryProtected(entries[at]));
  const droppable = [...unprotected, ...mayGo.filter((at) => mockHistoryProtected(entries[at]))];
  if (fits(entries) || droppable.length === 0) return { entries, text: mockHistoryText(entries, groups) };
  const without = (n) => {
    const gone = new Set(droppable.slice(0, n));
    return entries.filter((_, at) => !gone.has(at));
  };
  let low = 1;
  let high = droppable.length;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (fits(without(middle))) high = middle;
    else low = middle + 1;
  }
  if (low > unprotected.length) {
    console.warn(`[IPC Mock] The agent session history would not fit in ${MOCK_AGENT_HISTORY_MAX_READ_BYTES} bytes: ${low - unprotected.length} pinned, renamed or grouped entries, the least recently used, were dropped from it`);
  }
  const kept = without(low);
  return { entries: kept, text: mockHistoryText(kept, groups) };
}

/** The time in the name of a file moved aside (`bad_ms`): none past the largest safe integer. */
function mockHistoryBadMs(name) {
  const match = /^agent-sessions\.json\.bad-([0-9]{1,20})$/.exec(name);
  const ms = match ? Number(match[1]) : null;
  return ms !== null && ms <= Number.MAX_SAFE_INTEGER ? ms : null;
}

/** `copies_left`: why a clear fails that emptied the history but left `left` copies of it. */
function mockHistoryCopiesLeft(left) {
  const copies = left === 1 ? '1 damaged copy of it' : `${left} damaged copies of it`;
  return `${MOCK_AGENT_HISTORY_COPIES_LEFT} ${copies} kept aside could not be deleted. Try again; or delete ${MOCK_AGENT_HISTORY_FILE}.bad-* in NexTerm's data folder`;
}

/**
 * What Tauri hands the command as its JSON argument `key` (`entry`, a
 * `group`, `changes`): what survives the trip as JSON, or its refusal —
 * missing, or a string with a lone surrogate, which serde_json refuses
 * before any command runs.
 */
function mockHistoryWire(command, args, key) {
  if (args?.[key] === undefined) throw mockInvalidArgs(command, key, `command ${command} missing required key ${key}`);
  const wellFormed = (v) => {
    if (typeof v === 'string') return typeof v.isWellFormed !== 'function' || v.isWellFormed();
    if (v === null || typeof v !== 'object') return true;
    return Object.entries(v).every(([k, inner]) => wellFormed(k) && wellFormed(inner));
  };
  if (!wellFormed(args[key])) throw mockInvalidArgs(command, key, 'unexpected end of hex escape (a lone surrogate)');
  return JSON.parse(JSON.stringify(args[key]));
}

/** An `Option<bool>` argument as Tauri reads it: missing and null are none, anything else but a boolean refused. */
function mockOptionalBoolArg(command, args, key) {
  const value = args?.[key] ?? null;
  if (value !== null && typeof value !== 'boolean') throw mockInvalidArgs(command, key, 'invalid type: expected a boolean');
  return value === true;
}

/** An `Option<String>` argument as Tauri reads it: missing and null are none. */
function mockOptionalStringArg(command, args, key) {
  return (args?.[key] ?? null) === null ? null : mockStringArg(command, args, key);
}

/**
 * The control API's error codes (src-tauri/src/control/protocol.rs, `Code`;
 * the page's `CONTROL_ERROR` in src/lib/controlScope.js is the same set).
 */
const MOCK_CONTROL_CODES = Object.freeze([
  'bad_request', 'unknown_command', 'unauthorized', 'disabled', 'forbidden', 'not_found',
  'refused', 'rate_limited', 'not_rendered', 'not_responding', 'too_large', 'internal',
]);

/** The most control requests waiting for the page at once (bridge.rs, `MAX_WAITING`). */
const MOCK_CONTROL_MAX_WAITING = 64;

/** How long the backend waits for the page's reply (bridge.rs, `REPLY_TIMEOUT`). */
const MOCK_CONTROL_REPLY_MS = 3000;

/**
 * The page's `error` made safe to pass on, as the backend makes it
 * (protocol.rs, `page_failure`): a code outside the set is `internal`, a
 * message a string of at most 1000 characters.
 */
function mockControlFailure(error) {
  const given = error !== null && typeof error === 'object' ? error : {};
  const code = MOCK_CONTROL_CODES.includes(given.code) ? given.code : 'internal';
  const message = typeof given.message === 'string'
    ? [...given.message].slice(0, 1000).join('')
    : `NexTerm refused the request (${code})`;
  return { code, message };
}

/**
 * In-app updates (src-tauri/src/commands/update.rs): the event the download's
 * progress comes on, `{ version, downloaded, total }` — the version being
 * fetched, the bytes so far and the size announced (null when none was) —
 * sent when the whole percent changes (each MiB when the size is unknown).
 */
export const UPDATE_PROGRESS_EVENT = 'update-download-progress';

/**
 * The codes an update command's error starts with — the backend's `Code`, in
 * its order (`Code::ALL`; ipc_contract.test.js holds the two lists together).
 * The error itself is the code alone, or the code, ': ' and the plugin's words.
 */
export const UPDATE_ERROR_CODES = Object.freeze([
  'not-configured',
  'unsupported-platform',
  'manual-install',
  'no-update',
  'not-downloaded',
  'busy',
  'check-failed',
  'download-failed',
  'bad-signature',
  'install-failed',
]);

/**
 * The code of an update command's rejection — the backend rejects with a
 * string, the mock with an Error of the same words — or null for anything
 * else.
 */
export function updateErrorCode(error) {
  const text = typeof error === 'string' ? error : typeof error?.message === 'string' ? error.message : '';
  const code = text.split(':', 1)[0];
  return UPDATE_ERROR_CODES.includes(code) ? code : null;
}

/**
 * Each install kind's OS and installer, as src-tauri/src/updater/mod.rs has
 * them (`InstallKind::os`, `InstallKind::installer`): null for "any OS" and
 * for the kinds NexTerm does not update itself.
 */
const MOCK_UPDATE_KINDS = {
  app: ['macos', 'app'],
  nsis: ['windows', 'nsis'],
  msi: ['windows', 'msi'],
  appimage: ['linux', 'appimage'],
  deb: ['linux', null],
  rpm: ['linux', null],
  portable: [null, null],
  unknown: [null, null],
};

/** The build's key in latest.json, as the backend's `target_key` works it out, or null. */
function mockUpdateTarget(kind, os, arch) {
  const platform = { 'macos aarch64': 'darwin-aarch64', 'windows x86_64': 'windows-x86_64', 'linux x86_64': 'linux-x86_64' }[`${os} ${arch}`];
  const known = Object.prototype.hasOwnProperty.call(MOCK_UPDATE_KINDS, kind) ? MOCK_UPDATE_KINDS[kind] : null;
  if (!platform || !known) return null;
  const [only, installer] = known;
  if (only && only !== os) return null;
  return installer ? `${platform}-${installer}` : platform;
}

/** An update command's rejection, in the backend's words. */
function mockUpdateError(code, detail) {
  return new Error(detail === undefined ? code : `${code}: ${detail}`);
}

/** Tauri's own refusal of an argument that is missing or of the wrong type: the command never runs. */
function mockInvalidArgs(command, key, why) {
  return new Error(`invalid args \`${key}\` for command \`${command}\`: ${why}`);
}

/**
 * A command's string argument, refused as Tauri refuses it: missing — a
 * `tabId` where the command takes `tab_id` is that — or not a string. And a
 * string with a lone surrogate, which the page can hold and the IPC cannot
 * carry: it goes as JSON, and serde_json refuses `\ud800` without its pair
 * ("unexpected end of hex escape") before any command sees it.
 */
function mockStringArg(command, args, key) {
  const value = args?.[key];
  if (value === undefined) throw mockInvalidArgs(command, key, `command ${command} missing required key ${key}`);
  if (typeof value !== 'string') throw mockInvalidArgs(command, key, 'invalid type: expected a string');
  if (typeof value.isWellFormed === 'function' && !value.isWellFormed()) {
    throw mockInvalidArgs(command, key, 'unexpected end of hex escape (a lone surrogate)');
  }
  return value;
}

/**
 * `tabId`, a scrollback command's `tab_id`, or the backend's refusal of one
 * that cannot name a file. Asked after every argument is taken, as the
 * command's body asks it.
 */
function mockScrollbackId(tabId) {
  if (!MOCK_SCROLLBACK_ID.test(tabId)) {
    const chars = Array.from(tabId);
    const shown = JSON.stringify(chars.slice(0, 40).join(''));
    throw new Error(`Not a terminal tab's id: ${shown}${chars.length > 40 ? '\u{2026}' : ''}`);
  }
  return tabId;
}

/** The saved scrollback as stored, keeping only entries the backend could have written: a tab id's, with text and a time. */
function mockScrollbackParse(raw) {
  if (raw == null) return {};
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (_) {
    return {};
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
  const store = {};
  for (const [tabId, entry] of Object.entries(parsed)) {
    if (!MOCK_SCROLLBACK_ID.test(tabId) || !entry || typeof entry.content !== 'string' || !Number.isFinite(entry.at)) continue;
    store[tabId] = { content: entry.content, at: entry.at };
  }
  return store;
}

/** SHA-256's round constants and first hash: the fractional parts of the cube and square roots of the first primes. */
const SHA256_K = [
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
];
const SHA256_H = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];

/** SHA-256 of `bytes` (a Uint8Array), computed here: FIPS 180-4, as the backend's `sha2` computes it. */
function sha256Here(bytes) {
  const rotate = (x, n) => (x >>> n) | (x << (32 - n));
  // The message, a 1 bit, zeros, and its length in bits as 64 bits — to a
  // whole number of 64-byte blocks.
  const padded = new Uint8Array(Math.ceil((bytes.length + 9) / 64) * 64);
  padded.set(bytes);
  padded[bytes.length] = 0x80;
  const view = new DataView(padded.buffer);
  const bits = bytes.length * 8;
  view.setUint32(padded.length - 8, Math.floor(bits / 2 ** 32));
  view.setUint32(padded.length - 4, bits >>> 0);
  const hash = SHA256_H.slice();
  const w = new Uint32Array(64);
  for (let block = 0; block < padded.length; block += 64) {
    for (let i = 0; i < 16; i += 1) w[i] = view.getUint32(block + i * 4);
    for (let i = 16; i < 64; i += 1) {
      const s0 = rotate(w[i - 15], 7) ^ rotate(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotate(w[i - 2], 17) ^ rotate(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = w[i - 16] + s0 + w[i - 7] + s1;
    }
    let [a, b, c, d, e, f, g, h] = hash;
    for (let i = 0; i < 64; i += 1) {
      const t1 = (h + (rotate(e, 6) ^ rotate(e, 11) ^ rotate(e, 25)) + ((e & f) ^ (~e & g)) + SHA256_K[i] + w[i]) >>> 0;
      const t2 = ((rotate(a, 2) ^ rotate(a, 13) ^ rotate(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) >>> 0;
      h = g;
      g = f;
      f = e;
      e = (d + t1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (t1 + t2) >>> 0;
    }
    [a, b, c, d, e, f, g, h].forEach((v, i) => {
      hash[i] = (hash[i] + v) >>> 0;
    });
  }
  return hash.map((v) => v.toString(16).padStart(8, '0')).join('');
}

/**
 * SHA-256 of `bytes` in lowercase hex, as `project_commands_read` hands it
 * back. Web Crypto where the runtime has it — Node 20 and later, and a page
 * served from localhost or https — else `sha256Here`: a page opened over
 * plain http from another address has no `crypto.subtle`. Looked up on each
 * call, so a suite can take it away.
 */
async function mockSha256Hex(bytes) {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle || typeof subtle.digest !== 'function') return sha256Here(bytes);
  const digest = new Uint8Array(await subtle.digest('SHA-256', bytes));
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export function isTauri() {
  if (typeof window === 'undefined') return false;
  return Boolean(window.__TAURI_INTERNALS__ || window.__TAURI__);
}

class BrowserMockBridge {
  constructor() {
    this.sessionCounter = 1;
    this.ptySessions = new Map();
    // Whether `pty_spawn` says the new shell reports its first prompt
    // (`reports_prompt`). Off unless a test turns it on (prompt_hold): the
    // backend says yes for zsh, and the mock's default shell is '/bin/zsh',
    // so mirroring it would hold every line dozens of suites type at the
    // prompt wait into a shell that never draws a prompt here.
    this.reportsPrompt = false;
    this.eventListeners = new Map();
    this.files = new Map(Object.entries(DEFAULT_PROJECT_FILES));
    this.directories = new Set(['/workspace', '/workspace/src', '/workspace/tests']);
    // The image files `fs_read_image` answers from, besides the SVGs among
    // `files` — see MOCK_IMAGES.
    this.images = new Map(Object.entries(MOCK_IMAGES).map(([path, image]) => [path, { ...image }]));
    this.agentLogs = new Map();
    this.systemInfo = {
      os: 'macos',
      arch: 'aarch64',
      // Same field names the Rust command serialises, so a caller written
      // against the mock works against the real backend.
      default_shell: '/bin/zsh',
      home_dir: '/Users/developer',
      app_version: '0.1.5',
    };
    // What `show_desktop_notification` was asked to show, oldest first. There
    // is no desktop here; the suites read this instead.
    this.desktopNotifications = [];
    // What `set_taskbar_progress` put on the taskbar, oldest first, as
    // `{ status, progress }` the way the backend takes it. There is no
    // taskbar here; the suites read this.
    this.taskbarProgress = [];
    // What `clipboard_read` answers — the backend's own shape. There is no
    // system clipboard here: the suites put on it what a right-click should
    // find, and a copy made in the page never reaches it.
    this.clipboard = { text: '', has_image: false };
    // The text `clipboard_write_text` last put on the clipboard (a program's
    // OSC 52 the user allowed, src/lib/osc52.js, or Copy Diagnostics' report,
    // src/lib/diagnosticsReport.js), or null, and how many writes went through. The write also lands in `this.clipboard`, as it
    // would on the system clipboard. The suites read these.
    this.lastClipboardWrite = null;
    this.clipboardWrites = 0;
    // What `diagnostics_snapshot` answers from (src-tauri/src/diagnostics.rs):
    // the problems the backend recorded, oldest first, as `{ seq, time_ms,
    // level, area, message, repeat }` (a real backend's `message` is a site's
    // fixed summary or a panic's location, never its stderr line), and how
    // many it let go of. Empty here,
    // as in a backend that has met no problem; the suites put in it what a
    // report should show.
    this.diagnosticsEntries = [];
    this.diagnosticsDropped = 0;
    // The conversations `agent_sessions` answers from, in the shape
    // `opencode session list --format json` prints — `directory` included,
    // which the backend narrows by and does not hand back.
    this.agentSessions = [];
    // What `app_set_unsaved` was last told, the questions `app_close_ack`
    // said were heard, and how often `app_close_window` and `app_quit` were
    // asked for. Nothing closes or quits here; the suites read these.
    this.unsaved = false;
    this.closeAcks = [];
    this.windowCloses = 0;
    this.quitRequests = 0;
    // Keep-awake (src-tauri/src/power.rs): how the backend would hold the
    // computer awake — 'none' here, as a browser holds nothing, so
    // `power_set_keep_awake` answers false and Settings says it is not
    // available; a suite that wants a supported backend names a method
    // ('caffeinate', 'systemd-inhibit', 'SetThreadExecutionState'). What it
    // was asked, oldest first, as booleans, and whether it holds now.
    this.keepAwakeMethod = 'none';
    this.keepAwakeCalls = [];
    this.keepAwakeHeld = false;
    // In-app updates (src-tauri/src/commands/update.rs) — see `resetUpdates`.
    this.resetUpdates();
    // What `fs_reveal_path` was asked to show, oldest first, as `{ path,
    // kind }`. There is no file manager here; the suites read this.
    this.revealed = [];
    // What `fs_open_in_external_editor` was asked to run, oldest first, as
    // `{ command, path }`. No editor is started here; the suites read this.
    this.externalEditorOpens = [];
    // What `fs_delete_path` moved to the Trash, oldest first, as `{ path,
    // recursive }` — there is no Trash here; the suites read this. And, while
    // set, why the next moves fail: the reason the backend gives after "Not
    // moved to the Trash: " (src-tauri/src/fs/trash.rs), as a string, or a
    // function of the path answering one (or null to let that path move).
    this.trashed = [];
    this.trashRefusal = null;
    // The repositories `git_branch` knows, by the folder that holds `.git`,
    // as `{ branch, detached }` — the suites add their own. And every folder
    // it was asked about, oldest first (the last 200): the suites count IPC
    // by it.
    this.gitBranches = { '/workspace': { branch: 'main', detached: false } };
    this.branchLookups = [];
    // While set, what `project_commands_read` answers instead of reading the
    // virtual `.nexterm/commands.json`: an answer in the backend's shape —
    // `{ status: 'refused', reason }` is only to be had this way; `root` is
    // added unless it has one — or a function of the open folder giving one,
    // or null to read the file. And
    // the open folder of every read, oldest first (the last 200): the suites
    // count reads by it.
    this.projectCommandsAnswer = null;
    this.projectCommandsReads = [];
    // The saved scrollback while the page has no storage to keep it in —
    // Node, a private window that throws on a look at it — in the shape
    // `MOCK_SCROLLBACK_KEY` holds. Gone with the page, as nothing else
    // could keep it.
    this.scrollbackMemory = {};
    // The agent session history's file while the page has no storage to
    // keep it in: its text, or null when there is no file. The files the
    // backend would have moved aside (`agent-sessions.json.bad-<ms>`), as
    // `{ name, text }` oldest first, at most 3 — kept for the life of the
    // page only. And whether the refusal of a newer file was logged.
    this.agentHistoryMemory = null;
    this.agentHistoryBad = [];
    this.agentHistoryNewerSaid = false;
    // Claude Code's transcripts, as `claude_conversations` reads them: null
    // for no `projects` folder (every answer "cannot tell"), or by session id
    // the records of each, oldest first — null for one that is there but not
    // read. See MOCK_CLAUDE_MAX_IDS.
    this.claudeTranscripts = null;
    this.claudeSessionMarkers = [];
    // The control API (stage 7, src-tauri/src/control/). There is no
    // listener here — no socket, no pipe, no tokens: the suites hand the
    // page a request with `controlRequest`, as the backend would once it had
    // checked the caller. `controlSettings` is what `control_set_settings`
    // was last told (the backend's defaults until then), `controlReplies`
    // every `control_reply` the page sent, oldest first (the last 200), and
    // `controlWaiting` the requests waiting for one, by id.
    this.controlSettings = { enabled: true, type_and_read: false, other_terminals: false };
    this.controlReplies = [];
    this.controlWaiting = new Map();
    this.controlCounter = 0;
  }

  /**
   * Hand the page a control request, as the backend does once it has
   * checked the caller's token, size and rate (src-tauri/src/control/
   * bridge.rs): the event `control-request` with `{ id, session_id, cmd,
   * args, type_and_read, other_terminals, deadline_at }` — the bridge's own
   * id, the session the caller's token belongs to, `args` as given (`{}`
   * when none), the settings `control_set_settings` last gave, and when the
   * backend stops waiting (`Date.now()` + `timeoutMs`, milliseconds since
   * the epoch; the page must not act on a request past it). Never a token.
   *
   * Resolves with what the caller would be answered: `{ ok: true, result }`
   * from the page's `control_reply`, or `{ ok: false, error: { code,
   * message } }` — the page's error made safe as the backend makes it, or
   * the backend's own refusal without the page being asked: `disabled`
   * while the API is off, and for `send`, `read-screen` and a `new-split`
   * with a `command` while typing and reading are off; `rate_limited` with
   * 64 waiting already; `not_responding` when no reply came within
   * `timeoutMs` (the backend's 3 s), after which a reply for it is ignored.
   * The backend's per-token and per-minute limits are not kept here.
   *
   * `{ raw: true }` emits `request` exactly as given (an id is added if it
   * has none), the backend's refusals skipped — to try the page's own
   * checks against what the backend would never send.
   */
  async controlRequest(request, { timeoutMs = MOCK_CONTROL_REPLY_MS, raw = false } = {}) {
    const fail = (code, message) => ({ ok: false, error: { code, message } });
    const settings = this.controlSettings;
    if (!raw) {
      if (!settings.enabled) return fail('disabled', 'the control API is off (Settings \u25b8 Automation \u25b8 Control)');
      const typing = request?.cmd === 'send' || request?.cmd === 'read-screen'
        || (request?.cmd === 'new-split' && request?.args != null && Object.prototype.hasOwnProperty.call(request.args, 'command'));
      if (typing && !settings.type_and_read) {
        return fail('disabled', 'typing into and reading terminals is off (Settings \u25b8 Automation \u25b8 Control)');
      }
    }
    if (this.controlWaiting.size >= MOCK_CONTROL_MAX_WAITING) {
      return fail('rate_limited', `${MOCK_CONTROL_MAX_WAITING} requests are already waiting for NexTerm; try again in a moment`);
    }
    this.controlCounter += 1;
    const id = raw && request?.id !== undefined ? request.id : this.controlCounter;
    const payload = raw
      ? { ...request, id }
      : {
        id,
        session_id: request?.session_id,
        cmd: request?.cmd,
        args: request?.args ?? {},
        type_and_read: settings.type_and_read,
        other_terminals: settings.other_terminals,
        deadline_at: Date.now() + timeoutMs,
      };
    let timer = null;
    const answered = new Promise((resolve) => {
      this.controlWaiting.set(id, resolve);
      timer = setTimeout(() => {
        if (this.controlWaiting.get(id) !== resolve) return;
        this.controlWaiting.delete(id);
        resolve(fail('not_responding', `NexTerm is not responding (no answer within ${MOCK_CONTROL_REPLY_MS / 1000} s)`));
      }, timeoutMs);
    });
    try {
      await this.emit('control-request', payload);
      return await answered;
    } finally {
      clearTimeout(timer);
      if (this.controlWaiting.get(id)) this.controlWaiting.delete(id);
    }
  }

  /**
   * The saved scrollback: `{ store, kept }`, `kept` when it came from the
   * page's storage and goes back there. Every look at the storage is in a
   * try, as in src/lib/persistence.js: a webview can throw on the mere
   * access.
   */
  scrollbackLoad() {
    let raw = null;
    try {
      if (typeof localStorage === 'undefined' || localStorage === null) {
        return { store: { ...this.scrollbackMemory }, kept: false };
      }
      raw = localStorage.getItem(MOCK_SCROLLBACK_KEY);
    } catch (_) {
      return { store: { ...this.scrollbackMemory }, kept: false };
    }
    return { store: mockScrollbackParse(raw), kept: true };
  }

  /** Put `store` back where `scrollbackLoad` found it. A storage that will not take it fails the command, as a full disk fails the backend's. */
  scrollbackSave(store, kept) {
    if (!kept) {
      this.scrollbackMemory = store;
      return;
    }
    try {
      localStorage.setItem(MOCK_SCROLLBACK_KEY, JSON.stringify(store));
    } catch (err) {
      throw new Error(`The saved scrollback could not be written: ${err?.message ?? err}`);
    }
  }

  /**
   * The agent session history's file: `{ text, kept }`, `text` null when
   * there is none, `kept` when it lives in the page's storage. As
   * `scrollbackLoad`, every look at the storage is in a try.
   */
  agentHistoryRead() {
    try {
      if (typeof localStorage === 'undefined' || localStorage === null) {
        return { text: this.agentHistoryMemory, kept: false };
      }
      return { text: localStorage.getItem(MOCK_AGENT_HISTORY_KEY), kept: true };
    } catch (_) {
      return { text: this.agentHistoryMemory, kept: false };
    }
  }

  /** Replace the file with `text` (null: delete it). A storage that will not take it fails the command, as a full disk fails the backend's write. */
  agentHistoryWriteText(text, kept) {
    if (!kept) {
      this.agentHistoryMemory = text;
      return;
    }
    try {
      if (text === null) localStorage.removeItem(MOCK_AGENT_HISTORY_KEY);
      else localStorage.setItem(MOCK_AGENT_HISTORY_KEY, text);
    } catch (err) {
      throw new Error(`The agent session history could not be saved: ${err?.message ?? err}`);
    }
  }

  /** Test hook: the file's text as it is now, or null when there is none. */
  agentHistoryFile() {
    return this.agentHistoryRead().text;
  }

  /** Test hook: the user deletes the file, while the app runs or while it is closed. */
  agentHistoryDeleteFile() {
    this.agentHistoryWriteText(null, this.agentHistoryRead().kept);
  }

  /** Test hook: something writes `text` over the file — by default a history cut short mid-write. */
  agentHistoryCorruptFile(text = '{"version":1,"entries":[{"kind":"claude","sessionId":"0f8f') {
    this.agentHistoryWriteText(String(text), this.agentHistoryRead().kept);
  }

  /** Test hook: another program holds every file moved aside so far open — a clear cannot delete them. */
  agentHistoryHoldAsides(held = true) {
    for (const bad of this.agentHistoryBad) bad.heldOpen = held;
  }

  /** `set_aside`: the unreadable `text` moved aside, the newest KEEP_BAD kept, a new history started. */
  agentHistorySetAside(text, why, kept) {
    const now = Date.now();
    const times = this.agentHistoryBad
      .map((b) => mockHistoryBadMs(b.name))
      .filter((ms) => ms !== null && ms <= now + MOCK_AGENT_HISTORY_BAD_AHEAD_MS);
    const last = Math.max(-1, ...times);
    const name = `${MOCK_AGENT_HISTORY_FILE}.bad-${Math.max(now, last + 1)}`;
    this.agentHistoryBad.push({ name, text });
    while (this.agentHistoryBad.length > MOCK_AGENT_HISTORY_KEEP_BAD) this.agentHistoryBad.shift();
    console.warn(`[IPC Mock] The agent session history could not be read (${why}); it was moved aside to ${name}, and a new one was started`);
    this.agentHistoryWriteText(mockHistoryText([]), kept);
  }

  /**
   * `load`: `{ version, entries, groups, kept }` — the file made when it is
   * missing, moved aside and started again when it cannot be read; either
   * way a version 1 empty history.
   */
  agentHistoryLoad() {
    const { text, kept } = this.agentHistoryRead();
    const empty = { version: MOCK_AGENT_HISTORY_UNCURATED_VERSION, entries: [], groups: [], kept };
    if (text === null) {
      this.agentHistoryWriteText(mockHistoryText([]), kept);
      return empty;
    }
    const parsed = mockHistoryParse(text);
    if (parsed.why) {
      this.agentHistorySetAside(text, parsed.why, kept);
      return empty;
    }
    return { ...parsed, kept };
  }

  /** `writable`: `{ entries, groups }` to change, or the refusal of a newer file, logged once. */
  agentHistoryWritable({ version, entries, groups }) {
    if (version <= MOCK_AGENT_HISTORY_VERSION) return { entries, groups };
    const why = `${MOCK_AGENT_HISTORY_NEWER} (format version ${version}); this one reads it and changes nothing in it`;
    if (!this.agentHistoryNewerSaid) {
      this.agentHistoryNewerSaid = true;
      console.warn(`[IPC Mock] ${why}`);
    }
    throw new Error(why);
  }

  /** `room_to_protect`: refused when `after`, in place of `before`, would be one protected entry past MAX_CURATED. */
  agentHistoryRoomToProtect(entries, before, after) {
    if (mockHistoryProtected(after) && !mockHistoryProtected(before)
      && entries.filter(mockHistoryProtected).length >= MOCK_AGENT_HISTORY_MAX_CURATED) {
      throw new Error(MOCK_AGENT_HISTORY_TOO_MANY_CURATED);
    }
  }

  /**
   * What `fs_path_kinds` answers for one path: 'dir', 'file' or null, from
   * the virtual tree — the backend's rules (src-tauri/src/fs/reveal.rs): an
   * absolute path of a sane length, never one on another machine, and not
   * confined to the open folder. Outside the tree the mock knows the two
   * folders `fs_dir_exists` knows: the filesystem root and the home.
   */
  /**
   * Whether a terminal asked to start in `path` starts there
   * (`Workspace::start_dir`): what `fs_dir_exists` answers, and what a
   * `pty_spawn` with `strict_cwd` asks.
   */
  canStartIn(path) {
    const wanted = String(path ?? '').trim();
    if (!wanted) return false;
    const root = this.root ?? '/workspace';
    const target = resolvePath(root, wanted);
    if (!wanted.startsWith('/') && target !== root && !target.startsWith(`${root}/`)) {
      return false; // `..` out of the open folder, which `confine` refuses
    }
    // Outside the virtual tree the mock knows two directories that every
    // machine has: the filesystem root, and the home it reports.
    if (target === '/' || target === this.systemInfo.home_dir) return true;
    return (
      this.directories.has(target)
      || [...this.files.keys()].some((f) => f.startsWith(target + '/'))
    );
  }

  kindOf(path) {
    if (typeof path !== 'string' || !path) return null;
    if (new TextEncoder().encode(path).length > MOCK_MAX_KIND_PATH_BYTES) return null;
    if (namesAnotherMachine(path) || !path.startsWith('/')) return null;
    const target = normalizePath(path);
    if (this.files.has(target)) return 'file';
    if (target === '/' || target === this.systemInfo.home_dir) return 'dir';
    const isDir = this.directories.has(target) || [...this.files.keys()].some((f) => f.startsWith(`${target}/`));
    return isDir ? 'dir' : null;
  }

  listen(event, callback) {
    if (!this.eventListeners.has(event)) {
      this.eventListeners.set(event, new Set());
    }
    this.eventListeners.get(event).add(callback);
    return () => {
      this.eventListeners.get(event)?.delete(callback);
    };
  }

  /**
   * A terminal's typing hidden or not (spec P4), told the way the backend
   * tells it (src-tauri/src/pty/echo_watch.rs): `pty-echo { session_id,
   * secret }` only when it changes. The mock's own `sudo` and `read -s` go
   * through here, and a test or a browser session can call it directly to
   * put a terminal on a password prompt. Returns whether anything was said.
   */
  async setEcho(sessionId, secret) {
    const session = this.ptySessions.get(sessionId);
    if (!session || Boolean(session.secret) === Boolean(secret)) return false;
    session.secret = Boolean(secret);
    await this.emit('pty-echo', { session_id: sessionId, secret: session.secret });
    return true;
  }

  /**
   * Who runs the program in a terminal's foreground, as `pty_foreground_owner`
   * answers it (src-tauri/src/pty/owner.rs): true (the user's own, the
   * mock's default), false (`sudo`, `su` or a root shell in the foreground),
   * or null (cannot be told — what Windows always answers). A test puts a
   * terminal in either state with this. Returns whether the session exists.
   */
  setForegroundOwner(sessionId, sameUser) {
    const session = this.ptySessions.get(sessionId);
    if (!session) return false;
    session.foregroundSameUser = sameUser === null ? null : Boolean(sameUser);
    return true;
  }

  /** The backend's last word for a session that ends secret: `secret: false`, before its `pty-exit`. */
  async endEcho(sessionId) {
    if (this.ptySessions.get(sessionId)?.secret) await this.setEcho(sessionId, false);
  }

  /**
   * The update commands' state as a backend that just started has it, which
   * the suites set to drive the page through every state:
   *
   * - `updateFacts`: what the build is — `kind`, how it was installed
   *   ('app', 'nsis', 'msi' and 'appimage' are updated in the app; 'deb',
   *   'rpm', 'portable' and 'unknown' are only told), and `configured`,
   *   whether it carries a key and an endpoint. The shipped build's by
   *   default: not configured, a build from source. Its key in latest.json
   *   follows from the kind and `systemInfo`'s os and arch, as the backend's.
   * - `updateRelease`: what the endpoint would answer as newer — null for
   *   nothing, else `{ version, notes, size }` (size in bytes, 4096 if left out).
   * - `updateFailure`: while set, how the next steps fail — `{ check,
   *   download, signature, install }`, each the plugin's words the error
   *   carries: `check-failed`, `download-failed`, `bad-signature` (a
   *   download whose signature does not check out), `install-failed`.
   * - `updateHold`: while set, a function the mock awaits half-way through a
   *   check (`{ step: 'check' }`) and after a download's first chunk
   *   (`{ step: 'download' }`), so a suite sees 'checking' and 'downloading';
   *   a rejection fails the step as the network would.
   * - `updateRequests`: what reached the endpoint, the download and the
   *   installer, counted; `updateRestarts`: the restarts asked for. Nothing
   *   downloads, installs or restarts here.
   */
  resetUpdates() {
    this.updateFacts = { kind: 'unknown', configured: false };
    this.updateRelease = null;
    this.updateFailure = null;
    this.updateHold = null;
    this.updateRequests = { check: 0, download: 0, install: 0 };
    this.updateRestarts = 0;
    // Where an update is, as the backend's `Session`: `offer` the update
    // found (`{ version, notes, size }`), `downloaded`/`total` its bytes.
    this.updateStage = { state: 'idle', offer: null, downloaded: 0, total: null };
  }

  /** `update_status`'s answer, in the backend's `Status` fields. */
  updateStatus() {
    const kind = String(this.updateFacts?.kind ?? 'unknown');
    const { state, offer, downloaded, total } = this.updateStage;
    return {
      kind,
      in_app: Boolean(MOCK_UPDATE_KINDS[kind]?.[1]),
      configured: this.updateFacts?.configured === true,
      target: mockUpdateTarget(kind, this.systemInfo.os, this.systemInfo.arch),
      current_version: String(this.systemInfo.app_version ?? ''),
      state,
      version: offer ? offer.version : null,
      notes: offer ? offer.notes : null,
      downloaded,
      total,
    };
  }

  /** What the build refuses before anything is asked, as the backend's `Updates`; null when it allows. */
  updateRefusal(installing) {
    const status = this.updateStatus();
    if (!status.configured) return 'not-configured';
    if (status.target === null) return 'unsupported-platform';
    if (installing && !status.in_app) return 'manual-install';
    return null;
  }

  /** Awaits `updateHold` for `step`, if a suite set one. */
  async updateHoldAt(step) {
    if (typeof this.updateHold === 'function') await this.updateHold({ step });
  }

  async emit(event, payload) {
    const listeners = this.eventListeners.get(event);
    if (listeners) {
      for (const cb of Array.from(listeners)) {
        try {
          await cb({ event, payload, id: Date.now() });
        } catch (e) {
          console.error(`[IPC Mock] Error in event listener for ${event}:`, e);
        }
      }
    }
  }

  async runDynamicVirtualTests(session) {
    const { session_id } = session;
    const testFiles = Array.from(this.files.keys()).filter((p) => p.endsWith('.test.js') || p.includes('/' + 'tests' + '/'));

    if (testFiles.length === 0) {
      await this.emit('pty-output', { session_id, data: 'No test files found.\r\n' });
      await this.emit('pty-command-done', { session_id, exit_code: 0 });
      return;
    }

    let allPassed = true;
    let totalPassed = 0;
    let totalFailed = 0;
    let outputBuffer = '';

    for (const testPath of testFiles) {
      const relPath = testPath.replace(/^\/workspace\//, '');
      try {
        this.evaluateVirtualModule(testPath);
        outputBuffer += `\x1b[32mPASS\x1b[0m ${relPath} (1 passed, 0 failed)\r\n`;
        totalPassed++;
      } catch (err) {
        allPassed = false;
        totalFailed++;
        const errMsg = err && err.message ? err.message : String(err);
        outputBuffer += `\x1b[31mFAIL\x1b[0m ${relPath}\nAssertionError: ${errMsg}\n    at ${relPath}:4:7\nExit code: 1\r\n`;
      }
    }

    if (allPassed) {
      outputBuffer += `Test Suites: 1 passed, 1 total\nTests:       ${totalPassed} passed, ${totalPassed} total\r\n`;
      await this.emit('pty-output', { session_id, data: outputBuffer });
      await this.emit('pty-command-done', { session_id, exit_code: 0 });
    } else {
      outputBuffer += `Test Suites: 1 failed, 1 total\nTests:       ${totalFailed} failed, ${totalPassed} passed, ${totalPassed + totalFailed} total\r\n`;
      await this.emit('pty-output', { session_id, data: outputBuffer });
      await this.emit('pty-command-done', { session_id, exit_code: 1 });
    }
  }

  evaluateVirtualModule(entryPath) {
    const moduleCache = new Map();
    const self = this;

    function virtualRequire(specifier, fromFile) {
      let resolved = specifier;
      if (specifier.startsWith('.')) {
        const fromDir = fromFile.slice(0, fromFile.lastIndexOf('/'));
        resolved = resolvePath(fromDir, specifier);
        if (!resolved.endsWith('.js') && !resolved.endsWith('.jsx')) {
          if (self.files.has(resolved + '.js')) resolved += '.js';
          else if (self.files.has(resolved + '.jsx')) resolved += '.jsx';
        }
      }

      if (moduleCache.has(resolved)) {
        return moduleCache.get(resolved);
      }

      const content = self.files.get(resolved);
      if (content === undefined) {
        throw new Error(`Cannot find module '${specifier}' imported from '${fromFile}'`);
      }

      let code = content
        .replace(/export\s+function\s+([a-zA-Z0-9_$]+)/g, 'exports.$1 = function $1')
        .replace(/export\s+const\s+([a-zA-Z0-9_$]+)\s*=/g, 'exports.$1 =')
        .replace(/export\s+let\s+([a-zA-Z0-9_$]+)\s*=/g, 'exports.$1 =')
        .replace(/export\s+default\s+/g, 'module.exports = ')
        .replace(/import\s+\{([^}]+)\}\s+from\s+['"]([^'"]+)['"];?/g, (m, imp, src) => {
          return `const { ${imp} } = __req('${src}', '${resolved}');`;
        })
        .replace(/import\s+([a-zA-Z0-9_$]+)\s+from\s+['"]([^'"]+)['"];?/g, (m, imp, src) => {
          return `const ${imp} = __req('${src}', '${resolved}');`;
        });

      const moduleObj = { exports: {} };
      const fn = new Function('__req', 'module', 'exports', code);
      fn((s, f) => virtualRequire(s, f || resolved), moduleObj, moduleObj.exports);
      moduleCache.set(resolved, moduleObj.exports);
      return moduleObj.exports;
    }

    virtualRequire(entryPath, entryPath);
  }

  async invoke(command, args = {}) {
    switch (command) {
      // 1. pty_spawn
      case 'pty_spawn': {
        const { cols = 80, rows = 24, shell = '/bin/zsh' } = args;
        // `claude_normal_screen` (optional, absent = on) is the backend's to
        // turn into CLAUDE_CODE_DISABLE_ALTERNATE_SCREEN; the mock keeps what
        // it was asked, for the suites.
        this.lastClaudeNormalScreen = args.claude_normal_screen ?? null;
        // `auto_typed` (optional, absent = false) is the backend's to turn
        // into DISABLE_AUTO_UPDATE for a shell NexTerm will type into; kept
        // the same way.
        this.lastAutoTyped = args.auto_typed ?? null;
        // `strict_cwd`: that directory or no terminal at all, as the
        // backend's `Workspace::strict_spawn_dir` — no fallback.
        if (args.strict_cwd === true && !this.canStartIn(args.cwd)) {
          throw new Error(`No terminal can start in ${JSON.stringify(String(args.cwd ?? ''))}: it is not a folder on this machine`);
        }
        // `null` is how the store says "backend, you decide" — the real one
        // then uses the open folder. A default parameter only covers
        // `undefined`, so a null used to become the session's cwd, and the
        // first `ls` or `cd` in that terminal threw on it.
        const cwd = args.cwd ?? this.root ?? '/workspace';
        const sessionId = `pty-${this.sessionCounter++}`;
        const sessionInfo = {
          session_id: sessionId,
          cols: Math.max(10, Math.min(cols, 500)),
          rows: Math.max(2, Math.min(rows, 200)),
          cwd,
          shell,
          active: true,
          created_at: Date.now(),
        };
        // Only when a test asked for it (see the constructor): absent, as
        // from a backend that predates the field, is "does not report".
        if (this.reportsPrompt === true) sessionInfo.reports_prompt = true;
        this.ptySessions.set(sessionId, sessionInfo);
        return sessionInfo;
      }

      // 2. pty_write
      case 'pty_write': {
        const { session_id, data } = args;
        const session = this.ptySessions.get(session_id);
        if (!session) {
          throw new Error(`PTY session not found: ${session_id}`);
        }
        // At a password prompt (`sudo`, `read -s` below) what is written is
        // the password: nothing is echoed, and a line ends the prompt.
        if (session.secret) {
          if (/[\r\n]/.test(data || '')) {
            await this.emit('pty-output', { session_id, data: '\r\n' });
            await this.setEcho(session_id, false);
            await this.emit('pty-command-done', { session_id, exit_code: 0 });
          }
          return null;
        }
        const trimmed = (data || '').trim();
        if (!trimmed) return null;

        if (!session._queue) session._queue = Promise.resolve();
        session._queue = session._queue.then(async () => {
          const tokens = parseCommandLine(trimmed);
          const cmd = tokens[0];
          const cmdArgs = tokens.slice(1);

          // The real backend emits this from OSC 133's "C" marker the moment a
          // command starts producing output, and every branch below ends with
          // the matching `pty-command-done`. Emitting it once here keeps the
          // pair honest: when the mock and the backend disagree, the mock wins
          // the test and the user loses — it has happened twice.
          await this.emit('pty-command-started', { session_id });

          if (cmd === 'ls' || cmd === 'dir') {
            const targetDir = cmdArgs[0] ? resolvePath(session.cwd, cmdArgs[0]) : session.cwd;
            const normalized = targetDir.replace(/\/+$/, '');
            const entries = new Set();
            for (const d of this.directories) {
              if (d.startsWith(normalized + '/') && d !== normalized) {
                entries.add(d.slice(normalized.length + 1).split('/')[0]);
              }
            }
            for (const f of this.files.keys()) {
              if (f.startsWith(normalized + '/') && f !== normalized) {
                entries.add(f.slice(normalized.length + 1).split('/')[0]);
              }
            }
            if (entries.size === 0 && !this.directories.has(normalized)) {
              await this.emit('pty-output', { session_id, data: `ls: ${cmdArgs[0] || targetDir}: No such file or directory\r\n` });
              await this.emit('pty-command-done', { session_id, exit_code: 1 });
            } else {
              const fileList = Array.from(entries).sort().join('  \n');
              await this.emit('pty-output', { session_id, data: `${fileList}\r\n` });
              await this.emit('pty-command-done', { session_id, exit_code: 0 });
            }
          } else if (cmd === 'pwd') {
            await this.emit('pty-output', { session_id, data: `${session.cwd}\r\n` });
            await this.emit('pty-command-done', { session_id, exit_code: 0 });
          } else if (cmd === 'cd') {
            const target = cmdArgs[0] || '/workspace';
            const resolved = resolvePath(session.cwd, target);
            if (this.directories.has(resolved) || Array.from(this.files.keys()).some((f) => f.startsWith(resolved + '/'))) {
              session.cwd = resolved;
              await this.emit('pty-command-done', { session_id, exit_code: 0 });
            } else {
              await this.emit('pty-output', { session_id, data: `cd: no such file or directory: ${target}\r\n` });
              await this.emit('pty-command-done', { session_id, exit_code: 1 });
            }
          } else if (cmd === 'echo') {
            const echoContent = cmdArgs.join(' ');
            await this.emit('pty-output', { session_id, data: `${echoContent}\r\n` });
            await this.emit('pty-command-done', { session_id, exit_code: 0 });
          } else if (cmd === 'cat') {
            const targetFile = cmdArgs[0] ? resolvePath(session.cwd, cmdArgs[0]) : null;
            if (targetFile && this.files.has(targetFile)) {
              await this.emit('pty-output', { session_id, data: `${this.files.get(targetFile)}\r\n` });
              await this.emit('pty-command-done', { session_id, exit_code: 0 });
            } else {
              await this.emit('pty-output', { session_id, data: `cat: ${cmdArgs[0] || ''}: No such file or directory\r\n` });
              await this.emit('pty-command-done', { session_id, exit_code: 1 });
            }
          } else if (cmd === 'clear') {
            await this.emit('pty-output', { session_id, data: '\x1b[2J\x1b[H' });
            await this.emit('pty-command-done', { session_id, exit_code: 0 });
          } else if (cmd === 'git') {
            const sub = cmdArgs[0];
            if (sub === 'status') {
              const gitStatus = `On branch main\nYour branch is up to date with 'origin/main'.\n\nnothing to commit, working tree clean\r\n`;
              await this.emit('pty-output', { session_id, data: gitStatus });
              await this.emit('pty-command-done', { session_id, exit_code: 0 });
            } else if (sub === 'branch') {
              await this.emit('pty-output', { session_id, data: `* main\r\n` });
              await this.emit('pty-command-done', { session_id, exit_code: 0 });
            } else if (sub === '--version' || sub === 'version') {
              await this.emit('pty-output', { session_id, data: `git version 2.45.0\r\n` });
              await this.emit('pty-command-done', { session_id, exit_code: 0 });
            } else {
              await this.emit('pty-output', { session_id, data: `git: '${sub}' is not a git command. See 'git --help'.\r\n` });
              await this.emit('pty-command-done', { session_id, exit_code: 1 });
            }
          } else if (cmd === 'whoami') {
            await this.emit('pty-output', { session_id, data: `developer\r\n` });
            await this.emit('pty-command-done', { session_id, exit_code: 0 });
          } else if (cmd === 'date') {
            await this.emit('pty-output', { session_id, data: `${new Date().toUTCString()}\r\n` });
            await this.emit('pty-command-done', { session_id, exit_code: 0 });
          } else if (cmd === 'npm' && (cmdArgs[0] === 'test' || cmdArgs[0] === 't')) {
            await this.runDynamicVirtualTests(session);
          } else if (cmd === 'sudo' || (cmd === 'read' && cmdArgs.includes('-s'))) {
            // A password prompt: echo off in canonical mode, as the real
            // backend reads it. Still running until a line is written.
            await this.emit('pty-output', {
              session_id,
              data: cmd === 'sudo' ? '[sudo] password for developer: ' : '',
            });
            await this.setEcho(session_id, true);
          } else if (cmd === 'exit' || cmd === 'logout') {
            // The one command that really does end the session.
            const code = Number(cmdArgs[0]) || 0;
            session.active = false;
            await this.endEcho(session_id);
            await this.emit('pty-exit', { session_id, exit_code: code });
            this.ptySessions.delete(session_id);
          } else {
            const shellName = (session.shell || '').includes('zsh') ? 'zsh' : 'bash';
            await this.emit('pty-output', { session_id, data: `${shellName}: command not found: ${cmd}\r\n` });
            await this.emit('pty-command-done', { session_id, exit_code: 127 });
          }
        });
        await session._queue;
        return null;
      }

      // 3. pty_resize
      case 'pty_resize': {
        const { session_id, cols, rows } = args;
        const session = this.ptySessions.get(session_id);
        if (!session) throw new Error(`PTY session not found: ${session_id}`);
        session.cols = Math.max(10, Math.min(cols, 500));
        session.rows = Math.max(2, Math.min(rows, 200));
        return null;
      }

      // Whether a terminal's typing is hidden right now (spec P4): the
      // backend reads the line discipline there and then; the mock answers
      // from what `setEcho` last said. An unknown session is an error there
      // as here.
      // Flow control (src-tauri/src/pty/flow_gate.rs): the mock's shells
      // print a line at a time and never wait for the page.
      case 'pty_ack':
      case 'pty_flow_reset':
        return null;
      // The OSC 7501 setting (src-tauri/src/pty/program_status.rs): the
      // mock's shells never probe, so there is nothing to turn on or off.
      case 'pty_set_program_status':
        return null;
      case 'pty_input_hidden': {
        const { session_id } = args;
        const session = this.ptySessions.get(session_id);
        if (!session) throw new Error(`PTY session not found: ${session_id}`);
        return Boolean(session.secret);
      }
      // Who runs the foreground program (`setForegroundOwner`): `{ same_user }`.
      case 'pty_foreground_owner': {
        const sessionId = mockStringArg(command, args, 'session_id');
        const session = this.ptySessions.get(sessionId);
        if (!session) throw new Error(`PTY session not found: ${sessionId}`);
        return { same_user: session.foregroundSameUser === undefined ? true : session.foregroundSameUser };
      }
      // CPU and memory of each terminal's process tree
      // (src-tauri/src/pty/resources.rs). The mock's shells are no processes,
      // so there is nothing to measure: every one is left out, as the
      // backend leaves out a terminal it cannot measure.
      case 'pty_resource_usage': {
        const sessionIds = args?.session_ids;
        if (sessionIds === undefined) {
          throw mockInvalidArgs(command, 'session_ids', `command ${command} missing required key session_ids`);
        }
        if (!Array.isArray(sessionIds) || !sessionIds.every((id) => typeof id === 'string')) {
          throw mockInvalidArgs(command, 'session_ids', 'invalid type: expected a sequence of strings');
        }
        return [];
      }

      // 4. pty_kill
      case 'pty_kill': {
        const { session_id } = args;
        const session = this.ptySessions.get(session_id);
        if (session) {
          session.active = false;
          await this.endEcho(session_id);
          await this.emit('pty-exit', { session_id, exit_code: 130 });
          this.ptySessions.delete(session_id);
        }
        return null;
      }

      // The browser mock keeps its own session map, and it survives a
      // reload just as the Rust one does — so it has to reap too, or browser
      // mode would disagree with the app about what leaking looks like.
      case 'pty_retain_only': {
        const { session_ids = [] } = args;
        const keep = new Set(session_ids);
        let reaped = 0;
        for (const id of Array.from(this.ptySessions.keys())) {
          if (keep.has(id)) continue;
          const session = this.ptySessions.get(id);
          if (session) session.active = false;
          await this.endEcho(id);
          this.ptySessions.delete(id);
          await this.emit('pty-exit', { session_id: id, exit_code: 130 });
          reaped += 1;
        }
        return reaped;
      }

      // 5. pty_list_sessions
      case 'pty_list_sessions': {
        return Array.from(this.ptySessions.values());
      }

      // 6a. fs_get_root / fs_pick_root — browser mode has a single virtual root
      case 'fs_get_root': {
        return '/workspace';
      }
      case 'fs_pick_root': {
        return null; // no native dialog in the browser mock
      }
      // The real command asks `Workspace::start_dir` — the question a new
      // terminal asks — so it reads a path the way the spawn will: an absolute
      // one as it stands, even outside the open folder, and a relative one
      // inside the open folder and nowhere else. The mock's open folder is the
      // one `fs_set_root` last opened, else the virtual root `fs_get_root`
      // reports.
      case 'fs_dir_exists': {
        return this.canStartIn(args?.path);
      }

      // fs_path_kinds / fs_reveal_path — the names in a terminal's output
      // that a Cmd/Ctrl+click shows in the file manager (src/lib/outputPaths.js,
      // src-tauri/src/fs/reveal.rs). Kinds come from the virtual tree
      // (`kindOf`); more than one call's worth of paths is refused whole, as
      // there. A reveal is refused for what the backend refuses and otherwise
      // recorded in `revealed`, nothing being there to show it.
      case 'fs_path_kinds': {
        const paths = Array.isArray(args?.paths) ? args.paths : [];
        if (paths.length > MOCK_MAX_KIND_PATHS) {
          throw new Error(`At most ${MOCK_MAX_KIND_PATHS} paths can be asked about at once, not ${paths.length}`);
        }
        return paths.map((p) => this.kindOf(p));
      }
      case 'fs_reveal_path': {
        const path = String(args?.path ?? '');
        if (namesAnotherMachine(path)) throw new Error(`Path is on another machine or a device: ${path}`);
        if (!path.startsWith('/')) throw new Error(`Not an absolute path: ${path}`);
        const kind = this.kindOf(path);
        if (!kind) throw new Error(`Cannot show '${path}': No such file or directory`);
        this.revealed.push({ path, kind });
        return null;
      }
      // fs_open_in_external_editor — Open in External Editor in the Explorer
      // (src-tauri/src/fs/external_editor.rs). Refused as the backend refuses
      // it, in its words: no folder open, a path outside it or not there, no
      // command, unclosed quotes, a shell or an OS opener. Otherwise recorded
      // in `externalEditorOpens`; nothing is started.
      case 'fs_open_in_external_editor': {
        const command = String(args?.command ?? '');
        const path = String(args?.path ?? '');
        const root = this.root ?? '/workspace';
        const target = resolvePath(root, path);
        if (!path || (target !== root && !target.startsWith(`${root}/`))) {
          throw new Error(`Path is outside the open folder: ${path}`);
        }
        if (!this.kindOf(target)) throw new Error(`Path does not exist: ${path}`);
        const program = mockEditorProgram(command);
        if (program === null) throw new Error('The external editor command has a quote that is never closed');
        if (!program) throw new Error('No external editor is set');
        const stem = program.split(/[\\/]/).pop().replace(/[. ]+$/, '').toLowerCase().replace(/\.exe$/, '');
        if (MOCK_REFUSED_EDITORS.has(stem)) {
          throw new Error(
            `'${program}' is a shell or opens files in their default app, so NexTerm does not run it as the external editor. Set the editor itself, for example code or subl -w`
          );
        }
        this.externalEditorOpens.push({ command, path });
        return null;
      }

      // 6. fs_read_dir
      // The real one validates through `Workspace::set_root` and refuses a
      // folder that has moved. The mock only knows its own virtual tree, so it
      // accepts a path it has directories for and refuses anything else —
      // which is the behaviour the UI branches on.
      case 'fs_set_root': {
        const { path } = args || {};
        const wanted = String(path || '').replace(/\/+$/, '');
        const known = this.directories.has(wanted)
          || [...this.files.keys()].some((f) => f.startsWith(wanted + '/'));
        if (!wanted || !known) throw new Error(`Cannot open '${path}'`);
        this.root = wanted;
        return wanted;
      }

      // The real one shells out to the user's own git. The mock stands in with
      // a repository shaped like one — a branch, a couple of changed files —
      // so browser QA and the render suite exercise the same code paths.
      case 'git_status': {
        return {
          branch: 'main',
          ahead: 1,
          behind: 0,
          truncated: false,
          files: [
            { path: '/workspace/src/App.jsx', status: 'modified', staged: false },
            { path: '/workspace/README.md', status: 'untracked', staged: false },
          ],
        };
      }

      // git_branch — the branch a terminal's folder is on, for the TERMINALS
      // side bar (src-tauri/src/fs/git.rs `branch_of`). Refused as the backend
      // refuses: what Tauri cannot read into `dir: String`, in its own words;
      // and, answered null, by spelling — empty, overlong, holding NUL, `..`
      // in it, another machine, or not absolute on the platform the mock
      // plays (`systemInfo.os`: on Windows `C:\…`, `C:/…` and `\\?\C:\…`,
      // elsewhere `/…`). Then the nearest of 64 folders, from `dir` up, that
      // `gitBranches` holds a repository for, its name checked as the backend
      // checks it, and `repo` the folder's `.git`.
      //
      // What it does not model, and the backend's own tests cover: there is no
      // disk here, so any folder spelled right is taken to exist; no links
      // (none followed, none refused); no mapped network drives; no `.git`
      // files — worktrees and submodules — and no reftable; no Windows
      // devices; and nothing is ever unreadable.
      case 'git_branch': {
        const wire = JSON.parse(JSON.stringify(args ?? {}));
        if (!Object.prototype.hasOwnProperty.call(wire, 'dir')) {
          throw new Error('invalid args `dir` for command `git_branch`: command git_branch missing required key dir');
        }
        const { dir } = wire;
        if (typeof dir !== 'string') {
          throw new Error(`invalid args \`dir\` for command \`git_branch\`: invalid type: ${dir === null ? 'null' : typeof dir === 'number' ? `integer \`${dir}\`` : typeof dir}, expected a string`);
        }
        this.branchLookups.push(dir);
        if (this.branchLookups.length > 200) this.branchLookups.shift();
        if (!dir || dir.includes('\0') || new TextEncoder().encode(dir).length > MOCK_MAX_KIND_PATH_BYTES) return null;
        if (namesAnotherMachine(dir)) return null;
        const windows = this.systemInfo.os === 'windows';
        let drive = '';
        let rest = dir;
        if (windows) {
          const match = /^(?:\\\\\?\\)?([A-Za-z]):[\\/](.*)$/s.exec(dir);
          if (!match) return null;
          drive = `${match[1].toUpperCase()}:`;
          rest = match[2];
        } else if (!dir.startsWith('/')) {
          return null;
        }
        const parts = rest.split(windows ? /[\\/]/ : '/').filter(Boolean);
        if (parts.includes('..')) return null;
        const sep = windows ? '\\' : '/';
        const spell = (names) => (windows ? `${drive}${sep}${names.join(sep)}` : `/${names.join('/')}`);
        // A key of `gitBranches` as the backend would see the folder: on
        // Windows the drive's case is not the folder's.
        const keyOf = (folder) =>
          Object.keys(this.gitBranches).find((k) => (windows ? k.toLowerCase() === folder.toLowerCase() : k === folder));
        for (let up = 0; up < MOCK_BRANCH_WALK_MAX && up <= parts.length; up += 1) {
          const folder = spell(parts.slice(0, parts.length - up));
          const key = keyOf(folder);
          const repo = key === undefined ? null : this.gitBranches[key];
          if (!repo) continue;
          const branch = mockBranchName(repo.branch ?? '');
          return branch === null ? null : { branch, detached: repo.detached === true, repo: `${key}${sep}.git` };
        }
        return null;
      }

      // project_commands_read — the open folder's `.nexterm/commands.json`,
      // for the command palette (src-tauri/src/fs/project_commands.rs). From
      // the virtual tree under the mock's open folder (the one `fs_set_root`
      // last opened, else `/workspace`), answered as the backend answers for
      // a file on disk: `none` when it is not there; an `error`, in the
      // backend's words, when `.nexterm` is a file, when `commands.json` is a
      // folder, or when its UTF-8 is over 256 KB; else `ok`, its text — one
      // leading byte-order mark dropped — and the SHA-256 of its UTF-8 bytes,
      // mark and all. Every answer names the folder read in `root`, as
      // `fs_set_root` handed it out (the mock always has a folder open).
      // Written through `fs_write_file`, the file announces itself with
      // `fs-change` as any other does.
      //
      // `projectCommandsAnswer` answers instead while it is set, given the
      // folder read as its `root` unless it has a `root` of its own — one for
      // another folder, as a stale answer would, or `root: undefined` for
      // none at all, as with no folder open. There are no links, other
      // machines or network drives here, and no bytes that are not UTF-8, so
      // a `refused` — or an `error` for those — is had only that way.
      case 'project_commands_read': {
        const root = (this.root ?? '/workspace').replace(/\/+$/, '');
        this.projectCommandsReads.push(root);
        if (this.projectCommandsReads.length > 200) this.projectCommandsReads.shift();
        const forced = typeof this.projectCommandsAnswer === 'function'
          ? this.projectCommandsAnswer(root)
          : this.projectCommandsAnswer;
        if (forced) {
          const named = Object.prototype.hasOwnProperty.call(forced, 'root') ? forced : { ...forced, root };
          return JSON.parse(JSON.stringify(named));
        }
        const dir = `${root}/.nexterm`;
        const file = `${dir}/commands.json`;
        if (this.files.has(dir)) return { status: 'error', root, reason: '`.nexterm` is not a folder.' };
        if (this.directories.has(file) || [...this.files.keys()].some((key) => key.startsWith(`${file}/`))) {
          return { status: 'error', root, reason: '`.nexterm/commands.json` is not a regular file.' };
        }
        if (!this.files.has(file)) return { status: 'none', root };
        const bytes = new TextEncoder().encode(String(this.files.get(file) ?? ''));
        if (bytes.length > MOCK_PROJECT_COMMANDS_MAX_BYTES) {
          return { status: 'error', root, reason: '`.nexterm/commands.json` is larger than 256 KB.' };
        }
        const sha256 = await mockSha256Hex(bytes);
        const text = new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes);
        return { status: 'ok', root, text: text.startsWith('\u{feff}') ? text.slice(1) : text, sha256 };
      }

      case 'fs_read_dir': {
        const { path, max_depth = 10 } = args;
        const normalized = (path || '/workspace').replace(/\/+$/, '');
        // The Rust backend returns a NESTED tree — each directory carries its
        // own `children` — and hides the same build/VCS folders. The mock used
        // to return one flat list, which let callers that only walked the top
        // level look correct here and lose data against the real backend.
        const SKIPPED = ['.git', 'node_modules', 'target', '.agents', 'dist'];

        const childrenOf = (dirPath, depth) => {
          const prefix = `${dirPath}/`;
          const nodes = [];
          for (const dir of this.directories) {
            if (!dir.startsWith(prefix)) continue;
            const rel = dir.slice(prefix.length);
            if (rel.includes('/')) continue;
            if (SKIPPED.includes(rel)) continue;
            nodes.push({
              name: rel,
              path: dir,
              is_dir: true,
              size: 0,
              children: depth > 1 ? childrenOf(dir, depth - 1) : [],
            });
          }
          for (const [filePath, content] of this.files.entries()) {
            if (!filePath.startsWith(prefix)) continue;
            const rel = filePath.slice(prefix.length);
            if (rel.includes('/')) continue;
            nodes.push({
              name: rel,
              path: filePath,
              is_dir: false,
              size: typeof content === 'string' ? content.length : 0,
            });
          }
          // The Rust backend sorts directories first, then by name, and the
          // explorer renders whatever order it is handed — so a mock that
          // skipped this showed a different tree from the real app.
          nodes.sort((a, b) => {
            if (a.is_dir !== b.is_dir) return a.is_dir ? -1 : 1;
            return a.name.toLowerCase().localeCompare(b.name.toLowerCase());
          });
          return nodes;
        };

        return childrenOf(normalized, Math.max(1, max_depth));
      }

      case 'fs_read_file': {
        const { path } = args;
        if (!this.files.has(path)) {
          // One of the mock's images is there, and is no text — but an SVG,
          // which is UTF-8 text the backend reads like any other.
          const image = this.images.get(path);
          if (image?.mime === 'image/svg+xml') {
            const binary = atob(image.data);
            return new TextDecoder().decode(Uint8Array.from(binary, (char) => char.charCodeAt(0)));
          }
          if (image) throw new Error(`File is not UTF-8 text: ${path}`);
          throw new Error(`File not found: ${path}`);
        }
        return this.files.get(path);
      }

      // fs_read_image — an image file for an image tab, in the backend's
      // shape (src-tauri/src/fs/preview.rs): `{ mime, data, bytes, width,
      // height }`, `data` standard base64, `width` and `height` null for an
      // SVG. From the mock's images (`this.images`, MOCK_IMAGES), else from
      // a text file among `files` that starts as an SVG; refused in the
      // backend's words and order: nothing there, a folder, over 20 MB
      // (before anything else is looked at), a text file that is no SVG, a
      // raster image without a valid size, a size past 32768 px a side or
      // 32 Mi pixels. Every folder is open here, as for `fs_read_file`: no
      // confinement refusal is had from the mock.
      case 'fs_read_image': {
        const path = mockStringArg(command, args, 'path');
        const notAnImage = (why) => new Error(`${MOCK_IMAGE_NOT_AN_IMAGE} (${why}): ${path}`);
        const tooManyBytes = (bytes) => new Error(
          `${MOCK_IMAGE_TOO_LARGE} (${sizeLabel(bytes)}; the limit is ${MOCK_IMAGE_MAX_BYTES / (1024 * 1024)} MB): ${path}`
        );
        if (this.files.has(path)) {
          const text = String(this.files.get(path) ?? '');
          const bytes = new TextEncoder().encode(text);
          if (bytes.length > MOCK_IMAGE_MAX_BYTES) throw tooManyBytes(bytes.length);
          if (!mockStartsAsSvg(text)) throw notAnImage('it is no PNG, JPEG, GIF, WebP or SVG');
          return { mime: 'image/svg+xml', data: mockBase64Of(bytes), bytes: bytes.length, width: null, height: null };
        }
        const image = this.images.get(path);
        if (!image) {
          const folder = this.directories.has(path) || [...this.files.keys(), ...this.images.keys()].some((key) => key.startsWith(`${path}/`));
          if (folder) throw notAnImage('it is not a file');
          throw new Error(`${MOCK_IMAGE_NOT_FOUND}: ${path}`);
        }
        const data = typeof image.data === 'string' ? image.data : '';
        const bytes = Number.isSafeInteger(image.bytes) && image.bytes >= 0 ? image.bytes : mockBase64Bytes(data);
        if (bytes > MOCK_IMAGE_MAX_BYTES) throw tooManyBytes(bytes);
        if (!MOCK_IMAGE_MIMES.has(image.mime)) throw notAnImage('it is no PNG, JPEG, GIF, WebP or SVG');
        if (image.mime === 'image/svg+xml') return { mime: image.mime, data, bytes, width: null, height: null };
        const { width, height } = image;
        if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width <= 0 || height <= 0) {
          throw notAnImage('its header is not valid');
        }
        if (width > MOCK_IMAGE_MAX_SIDE || height > MOCK_IMAGE_MAX_SIDE || width * height > MOCK_IMAGE_MAX_PIXELS) {
          throw new Error(
            `${MOCK_IMAGE_TOO_LARGE} (${width} \u{00d7} ${height}; the limit is ${MOCK_IMAGE_MAX_SIDE} px per side and ${MOCK_IMAGE_MAX_PIXELS / (1024 * 1024)} Mi pixels): ${path}`
          );
        }
        return { mime: image.mime, data, bytes, width, height };
      }

      case 'fs_file_size': {
        const { path } = args;
        if (!this.files.has(path)) {
          throw new Error(`Failed to read the size of '${path}': No such file or directory`);
        }
        return new TextEncoder().encode(this.files.get(path)).length;
      }

      // 8. fs_write_file
      // The real one walks the disk in Rust (src-tauri/src/fs/search.rs) with
      // caps and the Explorer's ignore list. This searches the virtual files
      // the mock holds, with the same result shape — when the mock and the
      // backend disagree the mock wins the test and the user loses, and that
      // has happened twice.
      case 'fs_search': {
        const { query, case_sensitive, whole_word, regex } = args || {};
        const needle = String(query || '').trim();
        if (!needle) return { files: [], total_matches: 0, files_searched: 0, truncated: false };
        let test;
        try {
          const escaped = regex ? needle : needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
          const pattern = whole_word ? `\\b(?:${escaped})\\b` : escaped;
          const re = new RegExp(pattern, case_sensitive ? '' : 'i');
          test = (line) => {
            const m = re.exec(line);
            return m ? m.index : -1;
          };
        } catch (err) {
          throw new Error(`bad pattern: ${err.message}`);
        }
        const files = [];
        let total = 0;
        let searched = 0;
        for (const [path, content] of this.files.entries()) {
          if (/node_modules|\.git|target|dist/.test(path)) continue;
          searched += 1;
          const matches = [];
          String(content || '').split('\n').forEach((line, i) => {
            const at = test(line);
            if (at >= 0 && matches.length < 50) {
              matches.push({ line: i + 1, column: at + 1, text: line.slice(0, 400) });
              total += 1;
            }
          });
          if (matches.length) files.push({ path, matches, truncated: false });
        }
        return { files, total_matches: total, files_searched: searched, truncated: false };
      }

      // Every file under the open folder, for Go to File — which used to list
      // only the Explorer's tree, five levels deep. The real one walks the
      // disk (src-tauri) and answers in this shape: paths in path order,
      // without the folders the Explorer skips, at most `limit` of them, and
      // `truncated` when there were more. The mock's folder is always open.
      case 'fs_list_files': {
        const root = (this.root ?? '/workspace').replace(/\/+$/, '');
        const limit = Number.isInteger(args?.limit) && args.limit > 0 ? args.limit : 20000;
        const SKIPPED = ['.git', 'node_modules', 'target', '.agents', 'dist'];
        const all = [...this.files.keys()]
          .filter((path) => path.startsWith(`${root}/`))
          .filter((path) => !path.slice(root.length + 1).split('/').slice(0, -1).some((dir) => SKIPPED.includes(dir)))
          .sort();
        return { files: all.slice(0, limit), truncated: all.length > limit };
      }

      case 'fs_write_file': {
        const { path, content } = args;
        this.files.set(path, content);
        await this.emit('fs-change', { path, kind: 'modify' });
        return null;
      }

      // 9. fs_create_file
      case 'fs_create_file': {
        const { path } = args;
        if (this.files.has(path)) {
          throw new Error(`File already exists: ${path}`);
        }
        this.files.set(path, '');
        await this.emit('fs-change', { path, kind: 'create' });
        return null;
      }

      // 10. fs_create_dir
      case 'fs_create_dir': {
        const { path } = args;
        this.directories.add(path);
        await this.emit('fs-change', { path, kind: 'create_dir' });
        return null;
      }

      // 11. fs_rename_path — one atomic move, like the Rust command.
      case 'fs_rename_path': {
        const { from, to } = args;
        const isDir = this.directories.has(from);
        if (!this.files.has(from) && !isDir) {
          throw new Error(`Path does not exist: ${from}`);
        }
        if ((this.files.has(to) || this.directories.has(to)) && to !== from) {
          throw new Error(`A file or folder named '${to.split('/').pop()}' already exists`);
        }
        if (isDir && to.startsWith(`${from}/`)) {
          throw new Error(`Cannot move '${from}' inside itself`);
        }
        const move = (map, isSet) => {
          for (const key of Array.from(isSet ? map.keys() : map.keys())) {
            if (key !== from && !key.startsWith(`${from}/`)) continue;
            const next = to + key.slice(from.length);
            if (isSet) {
              map.delete(key);
              map.add(next);
            } else {
              const value = map.get(key);
              map.delete(key);
              map.set(next, value);
            }
          }
        };
        move(this.files, false);
        move(this.directories, true);
        await this.emit('fs-change', { path: to, kind: 'rename' });
        return null;
      }

      // fs_copy_path — a file, or a folder and everything in it, copied as it
      // is: the folders the Explorer hides (.git, node_modules, dist…) come
      // along, and the backend copies bytes, so a binary file is no
      // different. A destination that exists is refused before anything is
      // written, never merged into or overwritten.
      case 'fs_copy_path': {
        const { from, to } = args;
        const within = (key, dir) => key === dir || key.startsWith(`${dir}/`);
        const known = () => [...this.files.keys(), ...this.directories];
        const isDir = !this.files.has(from) && known().some((key) => within(key, from));
        if (!this.files.has(from) && !isDir) {
          throw new Error(`Path does not exist: ${from}`);
        }
        if (known().some((key) => within(key, to))) {
          throw new Error(`A file or folder named '${to.split('/').pop()}' already exists`);
        }
        if (isDir && to.startsWith(`${from}/`)) {
          throw new Error(`Cannot copy '${from}' into itself`);
        }
        if (isDir) this.directories.add(to);
        for (const dir of [...this.directories]) {
          if (within(dir, from)) this.directories.add(to + dir.slice(from.length));
        }
        for (const [key, value] of [...this.files]) {
          if (within(key, from)) this.files.set(to + key.slice(from.length), value);
        }
        await this.emit('fs-change', { path: to, kind: 'create' });
        return null;
      }

      // 11. fs_delete_path — for good, or with `trash: true` to the Trash
      // (the Recycle Bin on Windows). The backend moves to the bin only what
      // it would delete, after the same checks, so a path that is not there
      // is refused in the same words either way; a move that fails says so
      // with its own fixed words, and nothing is deleted.
      case 'fs_delete_path': {
        const { path, recursive = false, trash = false } = args;
        const isFile = this.files.has(path);
        if (!isFile && !this.directories.has(path)) {
          throw new Error(`Path does not exist: ${path}`);
        }
        if (trash) {
          const refusal = typeof this.trashRefusal === 'function' ? this.trashRefusal(path) : this.trashRefusal;
          if (refusal) {
            const bin = this.systemInfo.os === 'windows' ? 'Recycle Bin' : 'Trash';
            throw new Error(`Not moved to the ${bin}: ${refusal}`);
          }
          this.trashed.push({ path, recursive: Boolean(recursive) });
        }
        if (isFile) {
          this.files.delete(path);
        } else if (recursive) {
          // The folder and what is inside it — not a sibling whose name only
          // begins the same (`src` and `src-old`).
          const within = (key) => key === path || key.startsWith(`${path}/`);
          for (const f of Array.from(this.files.keys())) {
            if (within(f)) this.files.delete(f);
          }
          for (const d of Array.from(this.directories.keys())) {
            if (within(d)) this.directories.delete(d);
          }
        } else {
          this.directories.delete(path);
        }
        await this.emit('fs-change', { path, kind: 'delete' });
        return null;
      }

      // 17. system_get_info
      case 'system_get_info': {
        return this.systemInfo;
      }

      // 18. system_list_shells — the backend FINDS these on the real machine.
      // The mock answers with a plausible pair so the picker has something to
      // show in browser QA, and never claims a path that means anything.
      case 'system_list_shells': {
        return [
          { id: 'login-shell', label: 'zsh (login shell)', spec: '/bin/zsh' },
          { id: 'bash', label: 'bash', spec: '/bin/bash' },
        ];
      }

      // 19. show_desktop_notification — the backend hands it to the OS and
      // answers whether it could (false when the OS denies NexTerm). Nothing
      // can be shown from here, so the answer is false, and what was asked
      // for is kept — the last 50 — for the suites to read.
      case 'show_desktop_notification': {
        const { title = '', body = '' } = args;
        this.desktopNotifications.push({ title: String(title), body: String(body) });
        if (this.desktopNotifications.length > 50) this.desktopNotifications.shift();
        return false;
      }

      // 19b. set_taskbar_progress — the backend shows the window's progress on
      // the Windows taskbar (src-tauri/src/commands/taskbar.rs; elsewhere it
      // takes and refuses the same and shows nothing). Refused as the backend
      // refuses, and nothing else: what Tauri cannot read into
      // `status: String` and `progress: Option<u64>` — in its own words — and
      // then a status that is not one of the five. What it is handed is JSON:
      // a key left undefined is missing, NaN and Infinity are null, and
      // missing or null is `None`. A percentage is held at 100, and none is
      // passed on for 'none' or 'indeterminate'. Kept — the last 50 — for the
      // suites to read.
      case 'set_taskbar_progress': {
        const wire = JSON.parse(JSON.stringify(args ?? {}));
        const invalid = (key, why) => new Error(`invalid args \`${key}\` for command \`set_taskbar_progress\`: ${why}`);
        // serde's word for what it found instead.
        const found = (v) => {
          if (v === null) return 'invalid type: null';
          if (typeof v === 'boolean') return `invalid type: boolean \`${v}\``;
          if (typeof v === 'string') return `invalid type: string ${JSON.stringify(v)}`;
          if (Array.isArray(v)) return 'invalid type: sequence';
          if (typeof v === 'object') return 'invalid type: map';
          if (!Number.isInteger(v) || Math.abs(v) >= 2 ** 64) return `invalid type: floating point \`${v}\``;
          return v < 0 ? `invalid value: integer \`${v}\`` : `invalid type: integer \`${v}\``;
        };
        if (!Object.prototype.hasOwnProperty.call(wire, 'status')) {
          throw invalid('status', 'command set_taskbar_progress missing required key status');
        }
        const { status } = wire;
        if (typeof status !== 'string') throw invalid('status', `${found(status)}, expected a string`);
        const progress = wire.progress ?? null;
        if (progress !== null && !(typeof progress === 'number' && Number.isInteger(progress) && progress >= 0 && progress < 2 ** 64)) {
          throw invalid('progress', `${found(progress)}, expected u64`);
        }
        if (!['none', 'normal', 'indeterminate', 'paused', 'error'].includes(status)) {
          throw new Error('unknown taskbar progress status');
        }
        const amount = status === 'none' || status === 'indeterminate' || progress === null ? null : Math.min(progress, 100);
        this.taskbarProgress.push({ status, progress: amount });
        if (this.taskbarProgress.length > 50) this.taskbarProgress.shift();
        return null;
      }

      // 20. clipboard_read — the backend reads the system clipboard for a
      // right-click paste: its text ('' when it holds none), whether an
      // image is on it and the paths of the files on it (bundle 7, F7; []
      // when none). The mock answers with whatever `this.clipboard` holds.
      case 'clipboard_read': {
        const { text = '', has_image = false, files = [] } = this.clipboard || {};
        return {
          text: typeof text === 'string' ? text : '',
          has_image: has_image === true,
          files: Array.isArray(files) ? files.filter((path) => typeof path === 'string') : [],
        };
      }

      // 20b. clipboard_write_text — the backend puts `text` on the system
      // clipboard, refusing an empty one and more than 131072 bytes of UTF-8
      // before it touches it (MAX_WRITE_BYTES, src-tauri/src/commands/
      // clipboard.rs), in words that never quote the text. The mock refuses
      // the same, and records the rest in `lastClipboardWrite`.
      case 'clipboard_write_text': {
        const { text } = args;
        if (typeof text !== 'string' || text === '') throw new Error('nothing to put on the clipboard');
        const bytes = new TextEncoder().encode(text).length;
        if (bytes > 131072) throw new Error(`too much to put on the clipboard: ${bytes} bytes, more than 131072`);
        this.lastClipboardWrite = text;
        this.clipboardWrites += 1;
        this.clipboard = { text, has_image: false };
        return null;
      }

      // 21. agent_sessions — the backend runs `opencode session list` and keeps
      // the conversations of `cwd`, newest first. The mock reads
      // `this.agentSessions`; any other agent is refused, as there.
      case 'agent_sessions': {
        const { kind, cwd = '' } = args;
        if (kind !== 'opencode') throw new Error(`${kind} keeps no list NexTerm can read`);
        const trim = (p) => String(p ?? '').replace(/[\\/]+$/, '');
        return (this.agentSessions || [])
          .filter((s) => trim(s.directory) === trim(cwd))
          .sort((a, b) => (b.updated ?? 0) - (a.updated ?? 0))
          .map(({ id, title, updated, created }) => ({ id, title, updated, created }));
      }

      // 21b. claude_conversations — whether Claude Code saved each
      // conversation, and the title it gave it, from its own transcripts
      // (src-tauri/src/claude_conversations.rs). The mock reads
      // `this.claudeTranscripts`; see MOCK_CLAUDE_MAX_IDS.
      case 'claude_conversations': {
        const ids = args?.ids;
        if (ids === undefined) throw mockInvalidArgs(command, 'ids', `command ${command} missing required key ids`);
        if (!Array.isArray(ids) || ids.some((id) => typeof id !== 'string')) {
          throw mockInvalidArgs(command, 'ids', 'invalid type: expected a sequence of strings');
        }
        if (ids.length > MOCK_CLAUDE_MAX_IDS) throw new Error(MOCK_CLAUDE_TOO_MANY);
        const claudeId = MOCK_AGENT_SESSION_IDS.get('claude');
        const transcripts = this.claudeTranscripts;
        return ids.map((sessionId) => {
          if (!claudeId.test(sessionId) || !transcripts || typeof transcripts !== 'object') {
            return { sessionId, saved: null, title: null };
          }
          if (!Object.prototype.hasOwnProperty.call(transcripts, sessionId)) {
            const started = Array.isArray(this.claudeSessionMarkers) && this.claudeSessionMarkers.includes(sessionId);
            return { sessionId, saved: started ? false : null, title: null };
          }
          const records = transcripts[sessionId];
          if (!Array.isArray(records)) return { sessionId, saved: null, title: null };
          return { sessionId, saved: true, title: mockClaudeTitle(records) };
        });
      }

      // 22. app_set_unsaved / app_close_ack / app_close_window / app_quit —
      // the backend keeps whether an editor tab is unsaved, holds a close or
      // a quit while one is and asks the page, waits only for a page that
      // says it heard, and closes or quits once the user has answered
      // (src-tauri/src/commands/app.rs).
      case 'app_set_unsaved': {
        this.unsaved = args?.unsaved === true;
        return null;
      }
      case 'app_close_ack': {
        this.closeAcks.push(args?.id);
        return null;
      }
      case 'app_close_window': {
        this.windowCloses += 1;
        return null;
      }
      case 'app_quit': {
        this.quitRequests += 1;
        // The backend lets the computer sleep again on every quit.
        this.keepAwakeHeld = false;
        return null;
      }
      // Keep-awake (src-tauri/src/commands/power.rs). `on` a boolean, as
      // Tauri takes it; the answer is whether it is held now: on twice holds
      // once, and where unsupported nothing is held and on answers false.
      case 'power_set_keep_awake': {
        if (typeof args?.on !== 'boolean') {
          throw mockInvalidArgs(command, 'on', args?.on === undefined
            ? `command ${command} missing required key on`
            : 'invalid type: expected a boolean');
        }
        this.keepAwakeCalls.push(args.on);
        this.keepAwakeHeld = args.on && this.keepAwakeMethod !== 'none';
        return this.keepAwakeHeld;
      }
      case 'power_keep_awake_support': {
        const method = typeof this.keepAwakeMethod === 'string' ? this.keepAwakeMethod : 'none';
        return { supported: method !== 'none', method };
      }
      // Whether a terminal's scrollback is waiting to be saved: the backend
      // then holds a window's close (never a macOS quit) and asks, as for an
      // unsaved tab. Nothing closes here, so there is nothing to hold; the
      // argument is still checked, as Tauri checks it.
      case 'app_set_pending_save': {
        if (typeof args?.pending !== 'boolean') {
          throw mockInvalidArgs(command, 'pending', args?.pending === undefined
            ? `command ${command} missing required key pending`
            : 'invalid type: expected a boolean');
        }
        return null;
      }

      // 22b. control_reply / control_set_settings — the control API's
      // commands (src-tauri/src/commands/control.rs). `control_reply` is the
      // page's answer to a `control-request` (see `controlRequest`): `id` a
      // u64 and `ok` a boolean, as Tauri takes them; `result` and `error`
      // may be left out. A reply for an id nobody is waiting for is kept in
      // `controlReplies` and otherwise ignored, as there.
      // `control_set_settings` takes the three switches, each a boolean, and
      // answers `{ enabled, listening, error }` — `listening` is always
      // false here: the browser has no listener.
      case 'control_reply': {
        const id = args?.id;
        if (id === undefined) throw mockInvalidArgs(command, 'id', `command ${command} missing required key id`);
        if (!(Number.isInteger(id) && id >= 0 && id < 2 ** 64)) {
          throw mockInvalidArgs(command, 'id', 'invalid type: expected u64');
        }
        if (args?.ok === undefined) throw mockInvalidArgs(command, 'ok', `command ${command} missing required key ok`);
        if (typeof args.ok !== 'boolean') throw mockInvalidArgs(command, 'ok', 'invalid type: expected a boolean');
        // What it is handed is JSON: undefined is missing, and missing or
        // null is `None`.
        const wire = JSON.parse(JSON.stringify({ result: args.result ?? null, error: args.error ?? null }));
        const reply = { id, ok: args.ok, result: wire.result, error: wire.error };
        this.controlReplies.push(reply);
        if (this.controlReplies.length > 200) this.controlReplies.shift();
        const resolve = this.controlWaiting.get(id);
        if (resolve) {
          this.controlWaiting.delete(id);
          resolve(args.ok ? { ok: true, result: wire.result } : { ok: false, error: mockControlFailure(wire.error) });
        }
        return null;
      }
      case 'control_set_settings': {
        for (const key of ['enabled', 'type_and_read', 'other_terminals']) {
          if (args?.[key] === undefined) throw mockInvalidArgs(command, key, `command ${command} missing required key ${key}`);
          if (typeof args[key] !== 'boolean') throw mockInvalidArgs(command, key, 'invalid type: expected a boolean');
        }
        const { enabled, type_and_read: typeAndRead, other_terminals: otherTerminals } = args;
        this.controlSettings = { enabled, type_and_read: typeAndRead, other_terminals: otherTerminals };
        return { enabled, listening: false, error: null };
      }

      // 23. scrollback_write / scrollback_read / scrollback_delete /
      // scrollback_retain_only / scrollback_clear — each terminal's saved
      // output, one file per tab in the app's local data folder
      // (src-tauri/src/scrollback.rs). The mock keeps it in the page's
      // storage (`MOCK_SCROLLBACK_KEY`), so that it survives a reload as the
      // files survive a restart, with the backend's rules: only a tab id of
      // its one shape names anything (`tab_id`, snake_case, as Tauri is
      // told to take it); 2 MiB of UTF-8 a file, a larger write refused with
      // nothing changed and a larger entry not read; 50 MiB in all, the
      // least recently written going first after each write — never the one
      // just written. There are no links, temporary files or bytes that are
      // not UTF-8 here.
      case 'scrollback_write': {
        const asked = mockStringArg(command, args, 'tab_id');
        const content = mockStringArg(command, args, 'content');
        const tabId = mockScrollbackId(asked);
        const bytes = mockUtf8Bytes(content);
        if (bytes > MOCK_SCROLLBACK_MAX_FILE_BYTES) {
          throw new Error(`The scrollback of ${tabId} is ${bytes} bytes; at most ${MOCK_SCROLLBACK_MAX_FILE_BYTES} are saved`);
        }
        const { store, kept } = this.scrollbackLoad();
        // Taken out and put back last, so that entries written at the same
        // millisecond still go in the order they were written.
        delete store[tabId];
        store[tabId] = { content, at: Date.now() };
        const sizes = new Map(Object.entries(store).map(([id, entry]) => [id, mockUtf8Bytes(entry.content)]));
        let total = [...sizes.values()].reduce((sum, size) => sum + size, 0);
        const others = Object.entries(store)
          .filter(([id]) => id !== tabId)
          .sort(([, a], [, b]) => a.at - b.at);
        for (const [id] of others) {
          if (total <= MOCK_SCROLLBACK_TOTAL_MAX_BYTES) break;
          total -= sizes.get(id);
          delete store[id];
        }
        this.scrollbackSave(store, kept);
        return null;
      }
      case 'scrollback_read': {
        const tabId = mockScrollbackId(mockStringArg(command, args, 'tab_id'));
        const entry = this.scrollbackLoad().store[tabId];
        if (!entry) return null;
        if (mockUtf8Bytes(entry.content) > MOCK_SCROLLBACK_MAX_FILE_BYTES) {
          console.warn(`[IPC Mock] The saved scrollback of ${tabId} is not restored: it is larger than ${MOCK_SCROLLBACK_MAX_FILE_BYTES} bytes`);
          return null;
        }
        return entry.content;
      }
      case 'scrollback_delete': {
        const tabId = mockScrollbackId(mockStringArg(command, args, 'tab_id'));
        const { store, kept } = this.scrollbackLoad();
        if (Object.prototype.hasOwnProperty.call(store, tabId)) {
          delete store[tabId];
          this.scrollbackSave(store, kept);
        }
        return null;
      }
      case 'scrollback_retain_only': {
        const tabIds = args?.tab_ids;
        if (tabIds === undefined) throw mockInvalidArgs(command, 'tab_ids', `command ${command} missing required key tab_ids`);
        if (!Array.isArray(tabIds) || tabIds.some((id) => typeof id !== 'string')) {
          throw mockInvalidArgs(command, 'tab_ids', 'invalid type: expected a sequence of strings');
        }
        const keep = new Set(tabIds);
        const { store, kept } = this.scrollbackLoad();
        const doomed = Object.keys(store).filter((id) => !keep.has(id));
        for (const id of doomed) delete store[id];
        if (doomed.length > 0) this.scrollbackSave(store, kept);
        return doomed.length;
      }
      case 'scrollback_clear': {
        const { store, kept } = this.scrollbackLoad();
        const count = Object.keys(store).length;
        if (count > 0) this.scrollbackSave({}, kept);
        return count;
      }

      // 24. agent_history_list / agent_history_groups / agent_history_upsert /
      // agent_history_update / agent_history_group_create /
      // agent_history_group_update / agent_history_group_delete /
      // agent_history_remove / agent_history_clear — the agent session
      // history, one file in the app's local data folder
      // (src-tauri/src/agent_history.rs). The mock keeps the file's text
      // (MOCK_AGENT_HISTORY_KEY) with the backend's rules: made by the first
      // operation that finds it missing, moved aside when it cannot be read,
      // read only when newer; an entry checked field by field and keyed from
      // its fields; merged per key and with the provisional entry `replaces`
      // names, what the user curated kept; 200 unprotected at most after an
      // upsert, at most 200 pinned, renamed or grouped, and never more than
      // the 1 MiB it may be read back at, never the one just written going;
      // version 2 only while something is curated. Invalid input is refused
      // before the file is touched. Each answer is a copy: nothing the page
      // holds is the mock's own.
      case 'agent_history_list': {
        return this.agentHistoryLoad().entries.map((e) => ({ ...e }));
      }
      case 'agent_history_groups': {
        const { version, groups } = this.agentHistoryLoad();
        return { version, readOnly: version > MOCK_AGENT_HISTORY_VERSION, groups: groups.map((g) => ({ ...g })) };
      }
      case 'agent_history_upsert': {
        const wire = mockHistoryWire(command, args, 'entry');
        const replaces = mockOptionalStringArg(command, args, 'replaces');
        const unarchive = mockOptionalBoolArg(command, args, 'unarchive');
        const { entry: incoming, why } = mockHistoryEntry(wire);
        if (why) throw new Error(`${MOCK_AGENT_HISTORY_INVALID}: ${why}`);
        const loaded = this.agentHistoryLoad();
        const { entries, groups } = this.agentHistoryWritable(loaded);
        const take = (pick) => {
          const at = entries.findIndex(pick);
          return at === -1 ? [] : entries.splice(at, 1);
        };
        const others = take((e) => e.key === incoming.key);
        if (replaces !== null && replaces !== incoming.key) {
          others.push(...take((e) => e.key === replaces && e.sessionId === null && e.kind === incoming.kind));
        }
        const merged = mockHistoryMerge(incoming, others, unarchive);
        entries.unshift(merged);
        mockHistorySort(entries);
        // `keep_cap`: never a protected entry, never the one just written.
        let unprotected = entries.filter((e) => !mockHistoryProtected(e)).length;
        while (unprotected > MOCK_AGENT_HISTORY_CAP) {
          const at = entries.findLastIndex((e) => !mockHistoryProtected(e) && e.key !== merged.key);
          if (at === -1) break;
          entries.splice(at, 1);
          unprotected -= 1;
        }
        this.agentHistoryWriteText(mockHistoryFitted(entries, groups, merged.key).text, loaded.kept);
        return { ...merged };
      }
      case 'agent_history_update': {
        const key = mockStringArg(command, args, 'key');
        const { changes, why } = mockHistoryChanges(mockHistoryWire(command, args, 'changes'));
        if (why) throw new Error(`${MOCK_AGENT_HISTORY_INVALID}: ${why}`);
        const loaded = this.agentHistoryLoad();
        const { entries, groups } = this.agentHistoryWritable(loaded);
        const at = entries.findIndex((e) => e.key === key);
        if (at === -1) return null;
        if (typeof changes.groupId === 'string' && !groups.some((g) => g.id === changes.groupId)) {
          throw new Error(`${MOCK_AGENT_HISTORY_INVALID}: its groupId names no group`);
        }
        const entry = mockHistoryStored({ ...entries[at], ...changes });
        this.agentHistoryRoomToProtect(entries, entries[at], entry);
        entries[at] = entry;
        this.agentHistoryWriteText(mockHistoryFitted(entries, groups, key).text, loaded.kept);
        return { ...entry };
      }
      case 'agent_history_group_create': {
        const wire = mockHistoryWire(command, args, 'group');
        const moveKey = mockOptionalStringArg(command, args, 'move_key');
        const { group, why } = mockHistoryNewGroup(wire);
        if (why) throw new Error(`${MOCK_AGENT_HISTORY_INVALID_GROUP}: ${why}`);
        const loaded = this.agentHistoryLoad();
        const { entries, groups } = this.agentHistoryWritable(loaded);
        if (groups.some((g) => g.id === group.id)) throw new Error(`${MOCK_AGENT_HISTORY_INVALID_GROUP}: another group has its id`);
        if (groups.length >= MOCK_AGENT_HISTORY_MAX_GROUPS) throw new Error(MOCK_AGENT_HISTORY_TOO_MANY_GROUPS);
        const at = moveKey === null ? -1 : entries.findIndex((e) => e.key === moveKey);
        if (at !== -1) {
          const entry = mockHistoryStored({ ...entries[at], groupId: group.id });
          this.agentHistoryRoomToProtect(entries, entries[at], entry);
          entries[at] = entry;
        }
        groups.push(group);
        this.agentHistoryWriteText(mockHistoryFitted(entries, groups, at === -1 ? null : entries[at].key).text, loaded.kept);
        return { ...group };
      }
      case 'agent_history_group_update': {
        const id = mockStringArg(command, args, 'id');
        const wire = mockHistoryWire(command, args, 'changes');
        if (!MOCK_AGENT_GROUP_ID.test(id)) throw new Error(`${MOCK_AGENT_HISTORY_INVALID_GROUP}: ${MOCK_HISTORY_BAD_ID}`);
        const { changes, why } = mockHistoryGroupChanges(wire);
        if (why) throw new Error(`${MOCK_AGENT_HISTORY_INVALID_GROUP}: ${why}`);
        const loaded = this.agentHistoryLoad();
        const { entries, groups } = this.agentHistoryWritable(loaded);
        const group = groups.find((g) => g.id === id);
        if (!group) return null;
        if (changes.name !== undefined) group.name = changes.name;
        if (changes.collapsed !== undefined) group.collapsed = changes.collapsed;
        this.agentHistoryWriteText(mockHistoryFitted(entries, groups, null).text, loaded.kept);
        return { ...group };
      }
      case 'agent_history_group_delete': {
        const id = mockStringArg(command, args, 'id');
        if (!MOCK_AGENT_GROUP_ID.test(id)) throw new Error(`${MOCK_AGENT_HISTORY_INVALID_GROUP}: ${MOCK_HISTORY_BAD_ID}`);
        const loaded = this.agentHistoryLoad();
        const { entries, groups } = this.agentHistoryWritable(loaded);
        const at = groups.findIndex((g) => g.id === id);
        if (at === -1) return null;
        groups.splice(at, 1);
        let ungrouped = 0;
        for (let i = 0; i < entries.length; i += 1) {
          if (entries[i].groupId !== id) continue;
          entries[i] = mockHistoryStored({ ...entries[i], groupId: null });
          ungrouped += 1;
        }
        this.agentHistoryWriteText(mockHistoryFitted(entries, groups, null).text, loaded.kept);
        return ungrouped;
      }
      case 'agent_history_remove': {
        const key = mockStringArg(command, args, 'key');
        const loaded = this.agentHistoryLoad();
        const { entries, groups } = this.agentHistoryWritable(loaded);
        const at = entries.findIndex((e) => e.key === key);
        if (at === -1) return false;
        entries.splice(at, 1);
        this.agentHistoryWriteText(mockHistoryFitted(entries, groups, null).text, loaded.kept);
        return true;
      }
      case 'agent_history_clear': {
        // The files moved aside go too: a cleared history leaves no copies,
        // and no groups — the version 1 empty history. A refused clear (a
        // newer file) touches neither. One held open
        // (`agentHistoryHoldAsides`) stays, and the clear says so.
        const loaded = this.agentHistoryLoad();
        const { entries } = this.agentHistoryWritable(loaded);
        this.agentHistoryWriteText(mockHistoryText([]), loaded.kept);
        this.agentHistoryBad = this.agentHistoryBad.filter((b) => b.heldOpen === true);
        if (this.agentHistoryBad.length > 0) throw new Error(mockHistoryCopiesLeft(this.agentHistoryBad.length));
        return entries.length;
      }

      // 25. diagnostics_snapshot — what the backend knows for Copy
      // Diagnostics (src-tauri/src/diagnostics.rs `DiagnosticsSnapshot`): the
      // problems it recorded, the app and OS facts, the webview's version
      // where it can tell, and the mask material the page masks the report
      // with and never prints. The Rust structs' field names and kinds
      // (ipc_contract.test.js reads both): the ring is
      // `this.diagnosticsEntries`, copied field by field so nothing else
      // rides along, and the facts are invented, like `this.systemInfo`'s,
      // for the OS it names.
      case 'diagnostics_snapshot': {
        const home = String(this.systemInfo.home_dir ?? '');
        const os = {
          windows: { name: 'Windows 11', version: '24H2', build: '26100', kernel: null },
          linux: { name: 'Linux', version: 'Example Linux 24.04', build: null, kernel: '6.8.0-mock' },
        }[this.systemInfo.os] ?? { name: 'macOS', version: '15.2', build: '24C101', kernel: null };
        const user = home.replace(/[\\/]+$/, '').split(/[\\/]/).pop();
        return {
          entries: this.diagnosticsEntries.map(({ seq, time_ms, level, area, message, repeat }) => ({
            seq, time_ms, level, area, message, repeat,
          })),
          dropped: this.diagnosticsDropped,
          app_version: String(this.systemInfo.app_version ?? ''),
          debug_build: false,
          os: {
            name: os.name,
            version: os.version,
            build: os.build,
            arch: String(this.systemInfo.arch ?? 'aarch64'),
            kernel: os.kernel,
          },
          webview: null,
          mask: {
            home_dirs: home ? [home] : [],
            user_names: user ? [user] : [],
            host_name: 'mock-host',
          },
        };
      }

      // 26. update_status / update_check / update_download /
      // update_install_and_restart — in-app updates
      // (src-tauri/src/commands/update.rs), driven by the fields
      // `resetUpdates` describes. Each takes nothing from the page. The
      // same refusals in the same order as the backend: the build's
      // (not-configured, unsupported-platform, manual-install for a download
      // or an install) before anything is asked or counted, then the
      // session's (no-update, not-downloaded, busy). A failed step goes back
      // to where it started from.
      case 'update_status':
        return this.updateStatus();
      case 'update_check': {
        const refusal = this.updateRefusal(false);
        if (refusal) throw mockUpdateError(refusal);
        const stage = this.updateStage;
        if (['checking', 'downloading', 'installing'].includes(stage.state)) throw mockUpdateError('busy');
        // Downloaded and waiting for the restart: nothing to ask.
        if (stage.state === 'ready') return this.updateStatus();
        const before = stage;
        this.updateStage = { state: 'checking', offer: null, downloaded: 0, total: null };
        this.updateRequests.check += 1;
        try {
          await this.updateHoldAt('check');
          if (typeof this.updateFailure?.check === 'string') throw new Error(this.updateFailure.check);
        } catch (e) {
          this.updateStage = before;
          throw mockUpdateError('check-failed', e?.message ?? String(e));
        }
        const release = this.updateRelease;
        this.updateStage = release
          ? {
            state: 'available',
            offer: {
              version: String(release.version),
              notes: typeof release.notes === 'string' ? release.notes : null,
              size: Number.isInteger(release.size) && release.size > 0 ? release.size : 4096,
            },
            downloaded: 0,
            total: null,
          }
          : { state: 'idle', offer: null, downloaded: 0, total: null };
        return this.updateStatus();
      }
      case 'update_download': {
        const refusal = this.updateRefusal(true);
        if (refusal) throw mockUpdateError(refusal);
        const stage = this.updateStage;
        if (stage.state === 'idle') throw mockUpdateError('no-update');
        if (['checking', 'downloading', 'installing'].includes(stage.state)) throw mockUpdateError('busy');
        // Already downloaded: nothing to fetch.
        if (stage.state === 'ready') return this.updateStatus();
        const { offer } = stage;
        this.updateStage = { state: 'downloading', offer, downloaded: 0, total: null };
        this.updateRequests.download += 1;
        try {
          // Four chunks, each a new whole percent: an event each.
          const chunk = Math.ceil(offer.size / 4);
          for (let downloaded = chunk; ; downloaded += chunk) {
            const at = Math.min(downloaded, offer.size);
            this.updateStage = { state: 'downloading', offer, downloaded: at, total: offer.size };
            await this.emit(UPDATE_PROGRESS_EVENT, { version: offer.version, downloaded: at, total: offer.size });
            if (at === Math.min(chunk, offer.size)) await this.updateHoldAt('download');
            if (at >= offer.size) break;
          }
          if (typeof this.updateFailure?.download === 'string') throw new Error(this.updateFailure.download);
        } catch (e) {
          this.updateStage = { state: 'available', offer, downloaded: 0, total: null };
          throw mockUpdateError('download-failed', e?.message ?? String(e));
        }
        if (typeof this.updateFailure?.signature === 'string') {
          this.updateStage = { state: 'available', offer, downloaded: 0, total: null };
          throw mockUpdateError('bad-signature', this.updateFailure.signature);
        }
        this.updateStage = { state: 'ready', offer, downloaded: offer.size, total: offer.size };
        return this.updateStatus();
      }
      case 'update_install_and_restart': {
        const refusal = this.updateRefusal(true);
        if (refusal) throw mockUpdateError(refusal);
        const stage = this.updateStage;
        if (stage.state === 'installing') throw mockUpdateError('busy');
        if (stage.state !== 'ready') throw mockUpdateError('not-downloaded');
        this.updateStage = { ...stage, state: 'installing' };
        this.updateRequests.install += 1;
        if (typeof this.updateFailure?.install === 'string') {
          // The download is kept for another try.
          this.updateStage = stage;
          throw mockUpdateError('install-failed', this.updateFailure.install);
        }
        this.updateRestarts += 1;
        return null;
      }

      default:
        throw new Error(`Unknown IPC command: ${command}`);
    }
  }
}

export const mockBridge = new BrowserMockBridge();

/**
 * The Tauri bridge modules, loaded once.
 *
 * Only a failure to LOAD these may fall back to the mock. A rejection from a
 * command is the command's own answer — every Rust command returns
 * `Result<_, String>`, so a refusal or a real I/O failure arrives as a
 * rejection — and it has to reach the caller. Answering it with fabricated
 * mock data is how a failed save came to be reported as a success.
 */
let corePromise = null;
let eventPromise = null;

function loadBridge(which) {
  if (which === 'core') {
    if (!corePromise) {
      corePromise = import('@tauri-apps/api/core').catch((err) => {
        corePromise = null; // let a later call retry
        throw err;
      });
    }
    return corePromise;
  }
  if (!eventPromise) {
    eventPromise = import('@tauri-apps/api/event').catch((err) => {
      eventPromise = null;
      throw err;
    });
  }
  return eventPromise;
}

/**
 * Invoke an IPC command. Inside Tauri this is the real command and its errors
 * are real; in a browser it is the mock bridge.
 */
export async function invoke(command, args = {}) {
  if (isTauri()) {
    let core;
    try {
      core = await loadBridge('core');
    } catch (err) {
      console.error(
        `[IPC] Tauri core module failed to load; serving '${command}' from the browser mock:`,
        err
      );
      return mockBridge.invoke(command, args);
    }
    // Deliberately outside the try: let the command's own rejection through.
    return core.invoke(command, args);
  }
  return mockBridge.invoke(command, args);
}

/**
 * Whether each of `paths` exists, and as what: 'file', 'dir' or null each, in
 * order (`fs_path_kinds`). Absolute paths only, MAX_KIND_PATHS at most
 * (src/lib/outputPaths.js), and null for one on another machine, which is
 * never looked at.
 */
export function pathKinds(paths) {
  return invoke('fs_path_kinds', { paths });
}

/**
 * Show `path` in the file manager (`fs_reveal_path`): a folder opened there,
 * anything else selected in its folder — never opened. Rejects with the
 * backend's reason when it cannot.
 */
export function revealInFileManager(path) {
  return invoke('fs_reveal_path', { path });
}

/**
 * Open `path` — a file or folder in the open folder — in the external editor
 * the user set (`fs_open_in_external_editor`): `command` is split into a
 * program and its arguments without a shell and run with `path` added as the
 * last argument. Never waits for the editor, and never falls back to the OS
 * default app. Rejects with the backend's reason when it is refused or cannot
 * start (src-tauri/src/fs/external_editor.rs).
 */
export function openInExternalEditor(command, path) {
  return invoke('fs_open_in_external_editor', { command, path });
}

/**
 * For each of `ids`, Claude Code session ids (200 at most), whether Claude
 * Code saved a conversation under it and the title it gave it, in order:
 * `{ sessionId, saved: true|false|null, title: string|null }`
 * (`claude_conversations`, src-tauri/src/claude_conversations.rs). Read-only.
 */
export function claudeConversations(ids) {
  return invoke('claude_conversations', { ids });
}

/**
 * Put `text` on the system clipboard (`clipboard_write_text`, arboard), for a
 * program's OSC 52 the user allowed (src/lib/osc52.js) and for Copy
 * Diagnostics' report (src/lib/diagnosticsReport.js). Unlike
 * `navigator.clipboard.writeText`, it does not need the click that asked to
 * be still running (release check H9), so the text may be made after an
 * await. Rejects, without the text in the reason, when it is empty or over
 * 131072 bytes, or the OS refused.
 */
export function writeClipboardText(text) {
  return invoke('clipboard_write_text', { text });
}

/**
 * What the backend knows for Copy Diagnostics (`diagnostics_snapshot`,
 * src-tauri/src/diagnostics.rs): `{ entries, dropped, app_version,
 * debug_build, os: { name, version, build, arch, kernel }, webview, mask:
 * { home_dirs, user_names, host_name } }`. `entries` are the problems the
 * backend recorded, oldest first, as `{ seq, time_ms, level, area, message,
 * repeat }`, and are NOT masked; `mask` is what to mask the report with, and
 * is never to be printed. Read-only: nothing is written or sent.
 */
export function diagnosticsSnapshot() {
  return invoke('diagnostics_snapshot');
}

/**
 * In-app updates (src-tauri/src/commands/update.rs). Each answers the status
 * — `{ kind, in_app, configured, target, current_version, state, version,
 * notes, downloaded, total }`, `state` one of 'idle', 'checking',
 * 'available', 'downloading', 'ready', 'installing' — or rejects with one of
 * `UPDATE_ERROR_CODES` (`updateErrorCode` reads it). Nothing is asked of the
 * network in a build that is not configured. `updateInstallAndRestart`
 * installs and restarts NexTerm: only the restart warning's "Restart Now"
 * calls it.
 */
export function updateStatus() {
  return invoke('update_status');
}

export function updateCheck() {
  return invoke('update_check');
}

export function updateDownload() {
  return invoke('update_download');
}

export function updateInstallAndRestart() {
  return invoke('update_install_and_restart');
}

const unwrap = (callback) => (evt) => callback(evt?.payload !== undefined ? evt.payload : evt);

/**
 * Listen to an IPC event. Returns an unlisten function.
 */
export async function listen(event, callback) {
  if (isTauri()) {
    let mod;
    try {
      mod = await loadBridge('event');
    } catch (err) {
      console.error(
        `[IPC] Tauri event module failed to load; subscribing '${event}' on the browser mock:`,
        err
      );
      return mockBridge.listen(event, unwrap(callback));
    }
    // Same rule as invoke: a failed subscription must surface, not silently
    // swap a live PTY stream for a simulated one.
    return mod.listen(event, unwrap(callback));
  }
  return mockBridge.listen(event, unwrap(callback));
}

export default {
  invoke,
  listen,
  isTauri,
  mockBridge,
};
