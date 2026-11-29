/**
 * What a program's OSC 7501 status report (Orca's Program Status channel)
 * means for a terminal's agent: whether it is trusted, which state it shows,
 * what its message may say, and what the window title still does.
 *
 * The backend reads the reports from the PTY output, answers Claude Code's
 * probe while Settings ▸ Terminal allows it (src-tauri/src/pty/program_status.rs),
 * and sends each valid one as `pty-program-status`
 * `{ session_id, state, kind, app, id, progress, msg, title }` — a field the
 * report did not carry is null — and `pty-program-status-reset`
 * `{ session_id, reason: 'prompt'|'ris' }` when a shell prompt or a full
 * reset ends whatever was reported. The store applies them
 * (`noteProgramStatus`, src/stores/terminalStore.js).
 *
 * **Ownership.** Once a report passed the gate (`programStatusAccepted`),
 * the terminal's current agent run is OSC 7501-owned: its state comes from
 * the reports only, and the window title only names the conversation
 * (`conversationTitleOf`). It ends with `clear`, a reset, the agent's exit or a
 * new agent record, and the title path (agentActivity.js) takes over again.
 * A terminal that never reported keeps the title path as it always was.
 *
 * Pure: no stores, no timers. Every time is handed in, as in agentActivity.js.
 */
import { endAgentTurn, nextAgentActivity, NO_AGENT_ACTIVITY } from './agentActivity.js';
import { historyTitle } from './agentHistory.js';
import { claudeTitleOf, claudeTitleWhileReporting } from './agents.js';
import { BODY_MAX, sanitizeText } from './programNotifications.js';
import { agentRuns } from './terminalStatus.js';

/**
 * The program a report names (`app`) -> the agent record (agents.js `kind`)
 * it may report for. One row per agent whose reports are read; Codex and
 * Gemini (B5) are added here.
 */
export const PROGRAM_STATUS_AGENTS = Object.freeze({ 'claude-code': 'claude' });

/** The states a report can carry (the backend drops any other). */
export const PROGRAM_STATUS_STATES = Object.freeze(['idle', 'working', 'done', 'blocked', 'error', 'clear']);

/** What a blocked report asks of you, and how it is named (Q3). */
export const BLOCKED_KIND_LABELS = Object.freeze({
  permission: 'Needs approval',
  question: 'Question',
  auth: 'Sign-in needed',
});

/** The longest message kept, in characters (Q4). */
export const PROGRAM_STATUS_MESSAGE_MAX = 200;

/** How often a message alone may change what the store holds for one terminal (non-functional: hover redraws). */
export const PROGRAM_STATUS_MESSAGE_INTERVAL_MS = 1000;

/** The agent kind `app` may report for, or null for a program no row names. */
export function programStatusAgentOf(app) {
  return typeof app === 'string' && Object.prototype.hasOwnProperty.call(PROGRAM_STATUS_AGENTS, app)
    ? PROGRAM_STATUS_AGENTS[app]
    : null;
}

/** `kind` when it is one a blocked report can carry, else null. */
export function blockedKindOf(kind) {
  return typeof kind === 'string' && Object.prototype.hasOwnProperty.call(BLOCKED_KIND_LABELS, kind) ? kind : null;
}

/** What the side bar and a notification call a blocked `kind`, or a plain "Blocked" for none. */
export function blockedKindLabel(kind) {
  const known = blockedKindOf(kind);
  return known ? BLOCKED_KIND_LABELS[known] : 'Blocked';
}

/**
 * The report in `payload` (a `pty-program-status` event) in the shape this
 * module reads, or null when it is not one: `state` one of
 * PROGRAM_STATUS_STATES, every other field a string (a number for
 * `progress`) or null.
 */
export function programStatusReport(payload) {
  if (!payload || typeof payload !== 'object') return null;
  const { state } = payload;
  if (typeof state !== 'string' || !PROGRAM_STATUS_STATES.includes(state)) return null;
  const text = (value) => (typeof value === 'string' ? value : null);
  return Object.freeze({
    state,
    kind: text(payload.kind),
    app: text(payload.app),
    id: text(payload.id),
    progress: typeof payload.progress === 'number' && Number.isFinite(payload.progress) ? payload.progress : null,
    msg: text(payload.msg),
    title: text(payload.title),
  });
}

/**
 * The trust gate (F4): whether `report` may change `tab`'s agent state.
 * Only with the setting on (`enabled`), only the root record (no `id`: a
 * subagent's is not the terminal's), only from a program a row of
 * PROGRAM_STATUS_AGENTS names, and only for a tab whose record is that very
 * agent, believed to run (`agentRuns`) and not only offered back. Any other
 * report changes nothing: a program in a terminal can write OSC 7501 as well
 * as Claude Code can.
 *
 * The one report believed without `app` is the root `clear`: it only lets go
 * of the run, as a shell prompt or a full reset does, and Claude Code
 * 2.1.332 sends its own as `state=clear` alone as it quits (the H1 capture,
 * tests/fixtures/claude-2.1.332-osc7501.json); Orca also drops every record
 * on a root clear, whatever its app. A clear that names another program is
 * still not this agent's.
 */
export function programStatusAccepted(tab, report, { enabled = true } = {}) {
  if (enabled !== true || !report || !tab?.agent) return false;
  if (report.id !== null && report.id !== undefined) return false;
  const unnamedClear = report.state === 'clear' && (report.app === null || report.app === undefined);
  const agent = unnamedClear ? tab.agent.kind : programStatusAgentOf(report.app);
  if (!agent || tab.agent.kind !== agent || !Object.values(PROGRAM_STATUS_AGENTS).includes(agent)) return false;
  if (tab.agentResumeOffered) return false;
  return agentRuns(tab);
}

/**
 * What a report's message may show (F7): its control characters (C0, DEL,
 * C1) and bidirectional marks dropped (`sanitizeText`), then as the history
 * keeps a title (`historyTitle`) — one line, runs of whitespace one space,
 * its secrets hidden — at most PROGRAM_STATUS_MESSAGE_MAX characters. Null for
 * nothing left. Shown as text only, never typed anywhere: the one helper every
 * place that shows the message uses.
 */
export function programStatusMessage(msg) {
  if (typeof msg !== 'string') return null;
  const visible = sanitizeText(msg, Number.MAX_SAFE_INTEGER);
  if (!visible) return null;
  const kept = historyTitle(visible);
  if (!kept) return null;
  return kept.length > PROGRAM_STATUS_MESSAGE_MAX ? kept.slice(0, PROGRAM_STATUS_MESSAGE_MAX) : kept;
}

/**
 * What a notification says of a blocked report (Q4b): its kind's wording
 * (`blockedKindLabel`), then its message (`programStatusMessage`: cleaned,
 * masked, at most 200 characters) — "Needs approval: Run npm test?" — never
 * the raw text. The same for the entry in the bell and on the desktop.
 */
export function programStatusBlockedBody(kind, msg) {
  const label = blockedKindLabel(kind);
  const said = programStatusMessage(msg);
  return sanitizeText(said ? `${label}: ${said}` : label, BODY_MAX);
}

/**
 * A finished turn's note (`body`, agentActivity.js `agentDoneBody`) with
 * what the done or error report said (Q4): "Waiting for you after 12s of
 * work · All 14 tests pass" — the message as `programStatusMessage` keeps it.
 * `body` itself for a report with no message, as on the title path.
 */
export function programStatusDoneBody(body, msg) {
  const said = programStatusMessage(msg);
  return said ? sanitizeText(`${body} \u{00B7} ${said}`, BODY_MAX) : body;
}

/**
 * F6, the conversation title in `windowTitle` — the one place that decides
 * what a window title still says. Claude Code 2.1.332, once its probe is
 * answered, drops only the glyph and keeps the conversation's name in the
 * title (the H1 capture, tests/fixtures/claude-2.1.332-osc7501.json), then
 * sets '' as it quits. For a terminal whose run is `owned`, a title never
 * changes the state (the store does not ask), and names the conversation
 * with or without a glyph (`claudeTitleWhileReporting`); one that names none — and
 * no title at all — leaves the last one known standing. For any other,
 * `claudeTitleOf`: the glyph required, as always. Null when it names none.
 */
export function conversationTitleOf(windowTitle, owned) {
  return owned === true ? claudeTitleWhileReporting(windowTitle) : claudeTitleOf(windowTitle);
}

/**
 * The agent record (agentActivity.js) after an accepted `report` arrived at
 * `now` (monotonic) and `wall` (F5). Returns `{ record, changed, settle,
 * periodEnds, done, kind, error, release }`:
 *
 *   working  Working at once, the turn opened or moved on
 *   blocked  Blocked, with its `kind`; the turn stays open
 *   done     Idle at once and the turn closed, with no settle time: `done`
 *            is the completion `agentDoneDecision` judges
 *   error    as done, with `error` true: the done path in error wording
 *   idle     Idle, and no completion of whatever turn was open; `error`
 *            null: the last turn's error mark stays
 *   clear    `release`: ownership ends, the record is forgotten, and the
 *            title path takes over (the store does it)
 *
 * `changed` and `settle` as `nextAgentActivity`'s; `prev`'s idle title still
 * waiting is never settled once a report came.
 */
export function programStatusStep(prev, report, now, wall) {
  const was = prev ?? NO_AGENT_ACTIVITY;
  const none = { periodEnds: false, done: null, kind: null, error: false, release: false };
  switch (report?.state) {
    case 'working': {
      const step = nextAgentActivity(was, 'working', now, wall);
      return { ...none, ...step };
    }
    case 'blocked': {
      const step = nextAgentActivity(was, 'blocked', now, wall);
      return { ...none, ...step, kind: blockedKindOf(report.kind) };
    }
    case 'done':
    case 'error': {
      const step = endAgentTurn(was, now, wall);
      return { ...none, ...step, error: report.state === 'error' };
    }
    case 'idle': {
      const step = endAgentTurn(was, now, wall, { report: false });
      return { ...none, ...step, error: null };
    }
    default:
      return {
        ...none,
        record: NO_AGENT_ACTIVITY,
        changed: was.shown !== null,
        settle: was.pending ? 'cancel' : null,
        release: true,
      };
  }
}

/**
 * What the store keeps of an owned terminal's state, `agentActivity[tabId]`:
 * `{ state, since, kind, message, error }`, frozen — `kind` the blocked kind
 * or null, `message` the cleaned report message or null, `error` whether the
 * last turn ended in an error (until the next turn). A terminal on the title
 * path keeps `{ state, since }`, as before.
 */
export function ownedActivityEntry(record, { kind = null, message = null, error = false } = {}) {
  return Object.freeze({
    state: record.shown,
    since: record.since,
    kind: record.shown === 'blocked' ? kind : null,
    message,
    error: record.shown === 'idle' && error === true,
  });
}

/** Whether `next` (`ownedActivityEntry`) shows anything `prev` does not, apart from its message. */
export function ownedEntryShownChanged(prev, next) {
  if (!prev || prev.message === undefined) return true;
  return prev.state !== next.state || prev.since !== next.since || prev.kind !== next.kind || prev.error !== next.error;
}
