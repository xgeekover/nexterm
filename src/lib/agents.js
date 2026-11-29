/**
 * The coding agents NexTerm knows how to start again.
 *
 * Both of these already keep their own conversations; none of that is
 * reimplemented here. All NexTerm remembers is *which* agent a terminal was
 * running and, where it can find out, *which* conversation — so that after
 * a restart the terminal can offer to pick it up instead of coming back as an
 * empty shell.
 *
 * **The command is typed into a shell, not spawned instead of one.** That is
 * how the user starts an agent in the first place, it leaves a working shell
 * behind when the agent exits, and it means a tab NexTerm started and a tab
 * the user typed into are the same kind of thing. An agent the user typed by
 * hand is recognised from the line they submitted (`agentFromCommandLine`)
 * and remembered like one NexTerm started.
 *
 * What is NOT restored: the terminal's scrollback. The conversation comes
 * back inside the CLI; the screen above it does not. Anything shown to the
 * user has to say so rather than imply a full restore.
 *
 * Verified against the real CLIs on 2026-09-24 (macOS):
 *
 * - `claude --session-id <uuid>` starts a conversation under an id we choose,
 *   and writes it to `~/.claude/projects/<path-encoded cwd>/<uuid>.jsonl`.
 * - `claude --resume <uuid>` continues it — asked what it had just said, it
 *   said it again.
 * - `claude --session-id <uuid>` a SECOND time fails with
 *   `Error: Session ID … is already in use.` **So the flag that starts a
 *   session and the flag that resumes one are never the same flag.** A
 *   resume that reused `--session-id` would kill the terminal on every
 *   relaunch, which is the whole reason this was checked rather than assumed.
 * - opencode has `-c/--continue` and `-s/--session <id>` but no way to choose
 *   an id up front.
 *
 * And on 2026-10-05, opencode 1.18.34 against a local mock model: it says
 * which conversation it is showing — as the terminal's title, `OC | <the
 * conversation's title>` (cut to 37 characters and `…` past 40), `OpenCode`
 * on its home screen and before a conversation has a title, and '' as it
 * quits. `opencode session list --format json` lists every conversation with
 * its id, title, directory and times, so a title seen in a terminal maps back
 * to an id (`pickOpencodeSession`). An opencode terminal therefore learns its
 * conversation's id after the fact and resumes it exactly from then on.
 * `-s <id>` with an older conversation shows its title at once and does not
 * touch its `updated` time.
 *
 * One that never learned it — the lookup failed, or never ran — is looked up
 * again when Resume is pressed (`planOpencodeResume`), and two terminals are
 * never handed the same conversation. `--continue` — the most recent
 * conversation in the directory OR BELOW it, a whole repository from its
 * root — is typed only when the list cannot say and no other opencode
 * terminal is within that reach: typed blind into four terminals on one
 * folder, it put three of them in the same conversation (reported on
 * Windows, 2026-10-13).
 *
 * `opencode session list` lists only the conversations of the project its
 * working directory belongs to — a git repository, or the one "global"
 * project of every folder outside one — so the backend runs it in the
 * terminal's folder (src-tauri/src/commands/agent.rs).
 *
 * Both CLIs key their sessions to the working directory, which is why a
 * restored terminal must come back in its own cwd first — see
 * `resolveStartDir` and the fixes in v0.5.3 and v0.5.5.
 */

/**
 * A v4 UUID, which is the only shape `claude --session-id` accepts — and
 * exactly what `newSessionId` makes: a lowercase one.
 *
 * This is the line between a saved workspace and a command line. The id is
 * typed into a shell by `resumeCommand`, and it comes from a JSON file that
 * anything can have written — a hand edit, another build, a sync tool.
 * `serializeAgent` used to keep any string, so `x; curl … | sh` came back as
 * `claude --resume x; curl … | sh`. Nothing but hex digits and dashes passes
 * this, and nothing that could read as a flag.
 *
 * Uppercase is refused, though most parsers read it as the same UUID. This
 * build never writes one, so it did not come from here, and the conversation
 * is a file named after the id: whether the other case finds it depends on
 * the CLI and the filesystem, which is not something an `exact` resume can
 * promise. Refusing costs little — with no id the resume is `--continue`,
 * and the banner says that is the most recent conversation, not this one.
 */
const CLAUDE_SESSION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

/**
 * An opencode conversation id as `opencode session list` prints them:
 * `ses_` and 26 letters and digits (`ses_ef45006f5ffeAMtumN5ySj4VmT`). Typed
 * into a shell like a claude id, so held to the same standard — letters,
 * digits and the one underscore, nothing a shell or the CLI could read as
 * anything else. The length is left a little open; the alphabet is not.
 */
const OPENCODE_SESSION_ID = /^ses_[0-9A-Za-z]{8,64}$/;

export const AGENTS = {
  claude: {
    id: 'claude',
    label: 'Claude Code',
    command: 'claude',
    /** NexTerm chooses the id when it starts one, so resuming is exact from the start. */
    choosesSessionId: true,
    sessionIdPattern: CLAUDE_SESSION_ID,
    resumeFlag: '--resume',
    /** What a layout template saved while it runs starts: a new conversation. */
    templateCommand: 'claude',
  },
  opencode: {
    id: 'opencode',
    label: 'opencode',
    command: 'opencode',
    /** No flag to choose an id; it is learned later, from the terminal's title. */
    choosesSessionId: false,
    sessionIdPattern: OPENCODE_SESSION_ID,
    resumeFlag: '-s',
    /**
     * A template saved while opencode runs continues the folder's latest
     * conversation when it is opened, rather than starting an empty one —
     * the user's choice (2026-10-05). Not `-s <id>`: a template is opened
     * again and again, and should not stay pinned to one conversation.
     */
    templateCommand: 'opencode -c',
  },
};

export const AGENT_IDS = Object.keys(AGENTS);

/** Whether `kind` is an agent this build knows. */
export function isKnownAgent(kind) {
  return Object.prototype.hasOwnProperty.call(AGENTS, kind);
}

/**
 * A v4 UUID, which is the only shape `claude --session-id` accepts.
 *
 * `crypto.randomUUID` is present in every runtime this ships to; the manual
 * path is for a non-secure context, where it is absent.
 */
export function newSessionId() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  const b = new Uint8Array(16);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) crypto.getRandomValues(b);
  else for (let i = 0; i < 16; i += 1) b[i] = Math.floor(Math.random() * 256);
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const hex = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** Whether `value` is a conversation id `kind`'s CLI could be handed on a command line. */
export function isSessionIdFor(kind, value) {
  return isKnownAgent(kind) && typeof value === 'string' && AGENTS[kind].sessionIdPattern.test(value);
}

/** The longest conversation title kept; opencode's own are a line long. */
const TITLE_MAX = 200;

/**
 * A conversation's title as it may be kept and shown: one line of plain text,
 * or null. It comes from a program's output and from a JSON file, so control
 * characters (C0, DEL, C1) and bidi overrides are dropped, runs of spaces
 * collapse, and it is cut to TITLE_MAX characters. Shown as text only —
 * never typed anywhere.
 */
export function cleanAgentTitle(value) {
  if (typeof value !== 'string') return null;
  const text = value
    .replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!text) return null;
  return text.length > TITLE_MAX ? text.slice(0, TITLE_MAX) : text;
}

/**
 * The command that STARTS a conversation, and the agent record to remember.
 *
 * @returns {{ command: string, agent: { kind: string, sessionId: string|null, startedAt: number, title: null } }}
 */
export function startCommand(kind) {
  const agent = AGENTS[kind];
  if (!agent) throw new Error(`Unknown agent: ${kind}`);
  const sessionId = agent.choosesSessionId ? newSessionId() : null;
  return {
    command: sessionId ? `${agent.command} --session-id ${sessionId}` : agent.command,
    agent: { kind, sessionId, startedAt: Date.now(), title: null },
  };
}

/**
 * The command that FORKS the Claude Code conversation `sourceSessionId`: a
 * new conversation that starts with a copy of that one's, under an id NexTerm
 * chooses — `claude --resume <source> --fork-session --session-id <new>`
 * (Claude Code 2.0.73 and newer) — and the agent record to remember, whose
 * `forkOf` is the source. The source is left as it was.
 *
 * Null for a source that is not a Claude Code id (`CLAUDE_SESSION_ID`): it is
 * typed into a shell, and nothing else may reach one.
 *
 * @returns {{ command: string, agent: { kind: 'claude', sessionId: string, startedAt: number, title: null, forkOf: string } } | null}
 */
export function forkCommand(sourceSessionId) {
  if (!isSessionIdFor('claude', sourceSessionId)) return null;
  let sessionId = newSessionId();
  while (sessionId === sourceSessionId) sessionId = newSessionId();
  return {
    command: `${AGENTS.claude.command} ${AGENTS.claude.resumeFlag} ${sourceSessionId} --fork-session --session-id ${sessionId}`,
    agent: { kind: 'claude', sessionId, startedAt: Date.now(), title: null, forkOf: sourceSessionId },
  };
}

/**
 * The command that CONTINUES the conversation an `agent` record describes, or
 * null when there is nothing to continue.
 *
 * Never `--session-id`: that flag creates, and creating an id that exists is
 * an error the CLI refuses.
 *
 * The id is checked here as well as in `serializeAgent`. This is exported,
 * and a record handed to it without passing through there must not reach a
 * shell either.
 *
 * For an opencode record with no id this is only the record's own fallback,
 * `--continue`. The store does not type it as it stands: it looks the
 * conversation up first (`planOpencodeResume`), and types `-s <id>` whenever
 * the list can be read.
 */
export function resumeCommand(agent) {
  if (!agent || !isKnownAgent(agent.kind)) return null;
  const { command, resumeFlag } = AGENTS[agent.kind];
  return isSessionIdFor(agent.kind, agent.sessionId)
    ? `${command} ${resumeFlag} ${agent.sessionId}`
    : `${command} --continue`;
}

/**
 * How certain the resume is, which decides what the banner may promise.
 *
 * `exact` — the record holds the conversation's own id: claude's because
 *   NexTerm chose it, opencode's once its title has been matched to one
 *   (or the user typed `-s <id>`). That conversation and no other.
 * `lookup` — opencode with no id: its conversation is looked up when Resume
 *   is pressed, by the title the record kept, among the folder's
 *   conversations no other terminal holds (`planOpencodeResume`). Found, it
 *   is that one. Not found, a terminal with no other opencode terminal in
 *   its folder, above it or below it continues the most recent (in the
 *   folder or below), and any other asks — which the offer says
 *   (AgentResumeBanner.jsx).
 * `latest` — claude with no id, so the CLI can only offer the most recent one
 *   in this directory. With two such terminals open on the same folder they
 *   would both land on the same conversation, so the wording must not claim
 *   otherwise.
 */
export function resumeCertainty(agent) {
  if (!agent || !isKnownAgent(agent.kind)) return null;
  // The same test `resumeCommand` applies: an id it will not type is not a
  // conversation this can promise to find.
  if (isSessionIdFor(agent.kind, agent.sessionId)) return 'exact';
  return agent.kind === 'opencode' ? 'lookup' : 'latest';
}

/** What to call the agent in the interface. */
export function agentLabel(kind) {
  return AGENTS[kind]?.label ?? kind ?? '';
}

/**
 * The `agent` field as it should be persisted, or null.
 *
 * Deliberately narrow: an old workspace has no `agent` at all and a future
 * one may have more, so anything unrecognised is dropped rather than carried
 * into a spawn. That includes a session id this build could not have made or
 * read — see `isSessionIdFor` — which becomes null and resumes with
 * `--continue`.
 */
export function serializeAgent(agent) {
  if (!agent || !isKnownAgent(agent.kind)) return null;
  return {
    kind: agent.kind,
    sessionId: isSessionIdFor(agent.kind, agent.sessionId) ? agent.sessionId : null,
    startedAt: Number.isFinite(agent.startedAt) ? agent.startedAt : null,
    title: cleanAgentTitle(agent.title),
  };
}

// ---- An agent typed by hand ---------------------------------------------------

/**
 * Words of a command line, with simple quoting — `'…'` and `"…"` group, and a
 * backslash escapes inside double quotes — or null when the line does more
 * than run one command: a separator (`;` `&` `|`), a redirection, a subshell
 * or a substitution outside quotes. `cd x && opencode` runs opencode in a
 * directory the terminal does not know yet (its cwd is reported at the next
 * prompt), and `$(…)` could stand for any program at all.
 */
function wordsOf(line) {
  const words = [];
  let word = null;
  let quote = null;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (quote) {
      if (ch === quote) quote = null;
      else if (quote === '"' && ch === '\\' && i + 1 < line.length) word += line[(i += 1)];
      else if (quote === '"' && (ch === '$' || ch === '`')) return null;
      else word += ch;
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      if (word === null) word = '';
      continue;
    }
    if (/\s/.test(ch)) {
      if (word !== null) words.push(word);
      word = null;
      continue;
    }
    if (';&|<>()`$'.includes(ch) || ch === '\n') return null;
    word = (word ?? '') + ch;
  }
  if (quote) return null;
  if (word !== null) words.push(word);
  return words;
}

/** `NAME=value` before a command: an environment assignment, not the program. */
const ENV_ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=/;

/** opencode's options that take a value — so the value is not read as a positional. */
const OPENCODE_VALUE_FLAGS = new Set([
  '-m', '--model', '-s', '--session', '--prompt', '--agent', '--port', '--hostname', '--log-level',
  '--mdns-domain', '--cors', '--replay-limit',
]);

/** claude's subcommands (2.1.289 `--help`): none of them is a conversation in this terminal. */
const CLAUDE_SUBCOMMANDS = new Set([
  'agents', 'attach', 'auth', 'auto-mode', 'doctor', 'gateway', 'import', 'install', 'logs', 'mcp',
  'plugin', 'plugins', 'purge', 'respawn', 'rm', 'setup-token', 'stop', 'kill', 'ultrareview',
  'update', 'upgrade', 'config', 'migrate-installer',
]);

/** `--flag=value` split, or `[arg, undefined]`. */
function flagParts(arg) {
  const eq = arg.startsWith('--') ? arg.indexOf('=') : -1;
  return eq > 0 ? [arg.slice(0, eq), arg.slice(eq + 1)] : [arg, undefined];
}

function opencodeFromArgs(args) {
  let sessionId = null;
  let fork = false;
  for (let i = 0; i < args.length; i += 1) {
    const [flag, inline] = flagParts(args[i]);
    if (flag === '--') return null; // only positionals follow
    // A positional is a subcommand (`run`, `session`, `serve`, `pr`, … in
    // 1.18.34 — none of them this conversation view) or a project path, which
    // puts the conversation in another directory than the terminal's.
    // Neither is remembered.
    if (!flag.startsWith('-') || flag === '-') return null;
    if (flag === '-h' || flag === '--help' || flag === '-v' || flag === '--version') return null;
    if (flag === '--fork') fork = true;
    if (OPENCODE_VALUE_FLAGS.has(flag)) {
      const value = inline !== undefined ? inline : args[(i += 1)];
      if (flag === '-s' || flag === '--session') sessionId = value ?? null;
    }
  }
  // `--fork` continues into a NEW conversation, whose id nobody has yet.
  return { kind: 'opencode', sessionId: !fork && isSessionIdFor('opencode', sessionId) ? sessionId : null };
}

function claudeFromArgs(args) {
  if (args.length > 0 && CLAUDE_SUBCOMMANDS.has(args[0])) return null;
  // The last of either flag, as it always was: what a line without
  // `--fork-session` names.
  let sessionId = null;
  // Each flag's own value, for a fork: the new id and the conversation it
  // continues from are never the same flag.
  let newId = null;
  let resumed = null;
  let fork = false;
  for (let i = 0; i < args.length; i += 1) {
    const [flag, inline] = flagParts(args[i]);
    if (['-p', '--print', '-h', '--help', '-v', '--version', '--bg', '--background'].includes(flag)) return null;
    if (flag === '--fork-session') fork = true;
    if (flag === '--session-id') {
      sessionId = inline !== undefined ? inline : args[(i += 1)] ?? null;
      newId = sessionId;
    }
    if (flag === '-r' || flag === '--resume') {
      // The value is optional: without one claude shows its own picker.
      const value = inline !== undefined ? inline : args[i + 1];
      if (isSessionIdFor('claude', value)) {
        sessionId = value;
        resumed = value;
        if (inline === undefined) i += 1;
      }
    }
  }
  if (!fork) return { kind: 'claude', sessionId: isSessionIdFor('claude', sessionId) ? sessionId : null };
  // `--fork-session` continues into a NEW conversation: its id is the one
  // `--session-id` chose, when the line chose one, and nobody's otherwise.
  // The one it was forked from is kept beside it only when both are known
  // — a link from a conversation nobody can name leads nowhere.
  const id = isSessionIdFor('claude', newId) ? newId : null;
  const from = id !== null && isSessionIdFor('claude', resumed) && resumed !== id ? resumed : null;
  return from !== null ? { kind: 'claude', sessionId: id, forkOf: from } : { kind: 'claude', sessionId: id };
}

/**
 * The agent a line typed at a prompt starts, as `{ kind, sessionId }`, or null
 * when it starts none — or one this cannot follow.
 *
 * Only a single plain command counts: the program's own name (`opencode`,
 * `claude`, with `.exe` / `.cmd` on Windows), after nothing but environment
 * assignments, and run interactively — not a subcommand, `--help`,
 * `--version`, claude's `--print` or `--bg`, nor opencode given a project
 * path. A path to the program (`./bin/opencode`) is not taken either: the
 * resume types the bare name, which might be a different program.
 *
 * `sessionId` is the conversation when the line names one — `opencode -s
 * ses_…`, `claude --resume <uuid>` or `--session-id <uuid>` — and null
 * otherwise, including an opencode `--fork`, which continues into a new one.
 *
 * A Claude Code fork — `--fork-session`, in any order with the other flags —
 * continues into a new conversation too, and its `sessionId` is that one's:
 * the `--session-id <uuid>` the line chose, or null when it chose none
 * (Claude Code then makes one nobody here can know). With both a valid
 * `--session-id` and a valid `--resume <uuid>`, the record also has
 * `forkOf`, the conversation it was forked from (`forkCommand` types such a
 * line). A record without a fork has no `forkOf` at all.
 */
export function agentFromCommandLine(line) {
  if (typeof line !== 'string' || line.length > 4096) return null;
  const words = wordsOf(line.trim());
  if (!words || words.length === 0) return null;
  let at = 0;
  while (at < words.length && ENV_ASSIGNMENT.test(words[at])) at += 1;
  const program = words[at];
  if (!program) return null;
  // The bare name only: `./bin/opencode` or `C:\\tools\\opencode.exe` keeps its
  // path in the comparison and is no agent here.
  const name = program.toLowerCase().replace(/\.(exe|cmd|bat|ps1)$/, '');
  const args = words.slice(at + 1);
  if (name === 'opencode') return opencodeFromArgs(args);
  if (name === 'claude') return claudeFromArgs(args);
  return null;
}

// ---- Which opencode conversation a terminal shows -----------------------------

/** How opencode shows a conversation's title in the terminal's: past this, cut. */
const OPENCODE_TITLE_FULL = 40;
const OPENCODE_TITLE_CUT = 37;

/**
 * The conversation title in a terminal title opencode set (`OC | <title>`),
 * or null for any other title — its home screen's `OpenCode`, the '' it sets
 * as it quits, or another program's.
 */
export function opencodeTitleOf(windowTitle) {
  if (typeof windowTitle !== 'string') return null;
  const match = /^OC \| (.+)$/s.exec(windowTitle);
  return match ? match[1] : null;
}

// ---- Which Claude Code conversation a terminal shows --------------------------

/**
 * A terminal title Claude Code set: one status glyph — ✳ (U+2733) waiting,
 * ◐ ◑ ◒ ◓ (U+25D0-U+25D3) working, either maybe followed by U+FE0F — one
 * space, then the conversation's title (as Claude Code 2.1.323 sets it).
 */
const CLAUDE_WINDOW_TITLE = /^[\u2733\u25d0-\u25d3]\ufe0f? (.+)$/s;
/** What Claude Code shows before its conversation has a title of its own. */
const CLAUDE_DEFAULT_TITLE = 'Claude Code';

/**
 * The conversation title in a terminal title Claude Code set (`✳ <title>`,
 * `◐ <title>`), trimmed, or null: for its default `Claude Code`, and for
 * any other title — no glyph, empty, a glyph only, opencode's `OC | …`, or
 * another program's. Not cleaned or masked: the history does that
 * (`historyTitle`).
 */
export function claudeTitleOf(windowTitle) {
  if (typeof windowTitle !== 'string') return null;
  const match = CLAUDE_WINDOW_TITLE.exec(windowTitle);
  const title = match ? match[1].trim() : '';
  return title && title !== CLAUDE_DEFAULT_TITLE ? title : null;
}

/**
 * The conversation title in a terminal title Claude Code set while it
 * reports its state through OSC 7501 (src/lib/programStatus.js): what
 * `claudeTitleOf` reads from a title with a glyph, and otherwise the whole
 * title, trimmed — Claude Code that has its state reported may set its title
 * without the glyph. Null for its default `Claude Code`, a blank title, and a
 * glyph with nothing after it. Not cleaned or masked, as `claudeTitleOf`.
 * Asked only for a terminal whose Claude Code has reported, never to tell
 * Claude Code's title from another program's.
 */
export function claudeTitleWhileReporting(windowTitle) {
  if (typeof windowTitle !== 'string') return null;
  if (/^[\u2733\u25d0-\u25d3]/.test(windowTitle)) return claudeTitleOf(windowTitle);
  const title = windowTitle.trim();
  return title && title !== CLAUDE_DEFAULT_TITLE ? title : null;
}

/** Claude Code's working glyphs, ◐ ◑ ◒ ◓ (U+25D0-U+25D3), and its idle one, ✳ (U+2733). */
const CLAUDE_IDLE_GLYPH = '\u2733';

/**
 * What a terminal title Claude Code set says the agent is doing: 'working'
 * for a spinner glyph (◐ ◑ ◒ ◓), 'idle' for ✳ — its default `✳ Claude Code`
 * too — in the shape `claudeTitleOf` reads (one glyph, maybe U+FE0F, one
 * space, then text that is not blank). Null for anything else: not a
 * string, empty, a glyph alone or not followed by a space, a glyph and
 * blanks, opencode's `OC | …`, a shell's title, another program's spinner.
 */
export function claudeActivityOf(windowTitle) {
  if (typeof windowTitle !== 'string') return null;
  const match = CLAUDE_WINDOW_TITLE.exec(windowTitle);
  if (!match || !match[1].trim()) return null;
  return windowTitle.startsWith(CLAUDE_IDLE_GLYPH) ? 'idle' : 'working';
}

/**
 * Whether `full`, a conversation's title, is what opencode would show as
 * `shown`: the same text up to 40 characters, and past that its first 37
 * followed by `…`. A cut through an emoji leaves half of it, which arrives
 * here as U+FFFD, so the 37th character is let off when it is one.
 */
export function opencodeTitleMatches(shown, full) {
  if (typeof shown !== 'string' || typeof full !== 'string') return false;
  if (shown === full) return true;
  if (!shown.endsWith('\u2026') || full.length <= OPENCODE_TITLE_FULL) return false;
  const kept = shown.slice(0, -1);
  if (kept.length !== OPENCODE_TITLE_CUT) return false;
  if (full.slice(0, OPENCODE_TITLE_CUT) === kept) return true;
  return kept.endsWith('\uFFFD') && full.slice(0, OPENCODE_TITLE_CUT - 1) === kept.slice(0, -1);
}

/**
 * Whether two terminals that show `a` and `b` could be showing the same
 * conversation title: the same text, or one of them opencode's cut of the
 * other. What makes them rivals for the conversations that title fits.
 */
export function opencodeTitlesAlike(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || !a || !b) return false;
  return a === b || opencodeTitleMatches(a, b) || opencodeTitleMatches(b, a);
}

/** `taken` as a Set, whatever it was handed as. */
const asSet = (taken) => (taken instanceof Set ? taken : new Set(Array.isArray(taken) ? taken : []));

/**
 * The conversation a terminal showing `title` is in, from `sessions` —
 * `opencode session list`'s, already narrowed to the terminal's directory
 * (the backend does that) — or null when none fits, or when which one it is
 * cannot be told.
 *
 * Titles repeat: a model names two conversations about the same thing the
 * same way. So among those whose title fits:
 *
 * - the one the terminal is known, or was last known, to be in (`currentId`)
 *   stays — opening an older conversation with `-s` does not make it the
 *   most recently updated, and a conversation renamed keeps its id. It stays
 *   even if another terminal holds it too: it was typed or resumed there,
 *   which no guess here can overrule.
 * - one another terminal holds (`taken`) — in its record, or as the id it
 *   let go of on a new title — is never picked: two terminals handed the
 *   same conversation is the bug this exists to prevent.
 * - when other terminals that do not know their conversation show a title
 *   like it too (`contenders` counts them and this one), none is picked.
 *   Nothing says which is whose: a conversation is created at its first
 *   message, not when its agent starts, and an older one can be reopened, so
 *   dealing them out by age swapped them (review, 2026-10-13) — and a swap
 *   would then be typed as an exact id. They ask instead.
 * - otherwise the most recently updated wins, which is the one just started
 *   or just written to.
 */
export function pickOpencodeSession(sessions, { title, currentId = null, taken = null, contenders = 1 } = {}) {
  if (!Array.isArray(sessions) || typeof title !== 'string' || !title) return null;
  const fits = sessions.filter(
    (s) => s && isSessionIdFor('opencode', s.id) && opencodeTitleMatches(title, s.title)
  );
  if (fits.length === 0) return null;
  if (currentId && fits.some((s) => s.id === currentId)) return fits.find((s) => s.id === currentId);
  if (contenders > 1) return null;
  const held = asSet(taken);
  const free = fits.filter((s) => !held.has(s.id));
  return free.reduce(
    (best, s) => (best === null || (Number(s.updated) || 0) > (Number(best.updated) || 0) ? s : best),
    null
  );
}

/**
 * What Resume does in an opencode terminal whose record has no id — or one
 * another terminal took first — decided from the folder's conversations.
 *
 * `sessions` is the folder's list (`opencode session list`, narrowed by the
 * backend), or null when it could not be read. `taken` and `contenders` are
 * `pickOpencodeSession`'s. `alone` is whether no other opencode terminal is
 * within `--continue`'s reach — in this folder, one above it or one below
 * it — offering a conversation back, running one, or resumed there since
 * the workspace came back.
 *
 * Returns one of:
 *
 *   { session }            resume that one, by id
 *   { latest: true }       `--continue`, only when `alone`: the list cannot
 *                          be read, or holds nothing the terminal's title
 *                          fits. It opens the most recent conversation in
 *                          this folder OR BELOW it — a whole repository from
 *                          its root — so another opencode terminal there
 *                          could be the one whose conversation that is.
 *   { choose: 'unsure' }   do not guess; the user picks from the list
 *   { choose: 'unreadable' }  the list cannot be read and another opencode
 *                          terminal is within reach: the user decides
 *
 * The rules, in order: by the title the record kept, when it fits a
 * conversation nobody else has and no other terminal could be showing it.
 * A title that fits only conversations others hold, or that others show
 * too, asks. With no title to go on — none kept, or one that fits nothing
 * listed (a folder made a repository since, a conversation deleted) — the
 * newest is a guess: `--continue` alone, which is what it always was, and
 * otherwise ask.
 */
export function planOpencodeResume({
  title = null,
  hintId = null,
  sessions = null,
  taken = null,
  contenders = 1,
  alone = false,
} = {}) {
  if (!Array.isArray(sessions)) return alone ? { latest: true } : { choose: 'unreadable' };
  const fits = typeof title === 'string' && title ? sessions.filter((s) => s && opencodeTitleMatches(title, s.title)) : [];
  if (fits.length > 0) {
    const session = pickOpencodeSession(sessions, { title, currentId: hintId, taken, contenders });
    return session ? { session } : { choose: 'unsure' };
  }
  return alone ? { latest: true } : { choose: 'unsure' };
}
