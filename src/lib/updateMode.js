/**
 * In-app updates (B7, plan step P3): what each Updates mode does, decided
 * without touching anything. No store, no IPC and no timer of its own, so the
 * suites walk every mode, install kind and event (tests/adversarial/
 * update_mode.test.js), and the update store (plan step P4) and the restart
 * warning (P6) act on one answer instead of each working it out.
 *
 * The setting is `updateMode` (src/stores/settingsStore.js), the row Updates
 * on the Workbench category's Updates page:
 *
 * - 'off': NexTerm asks nothing on its own: no check at startup, none on a
 *   timer. A Check for Updates the user asks for still checks.
 * - 'check', the default (HUMAN DECISION Q1): a check 30 s after start and
 *   one every 24 h while NexTerm runs (Q3). A newer version is told, and
 *   nothing is downloaded until the user asks for it.
 * - 'install': the same checks, and a newer version is downloaded in the
 *   background, then told as ready. Only for the kinds NexTerm updates itself
 *   (`in_app` in `update_status`); for the others it is 'check'.
 *
 * **No mode restarts NexTerm.** A restart closes every terminal, so
 * `INSTALL_AND_RESTART` is the answer to one event only: `RESTART_CONFIRMED`,
 * the restart warning's Restart Now (Q2). Nothing installs on quit.
 *
 * The status the decisions read is `update_status`'s answer (src/lib/ipc.js
 * `updateStatus`): `kind`, `in_app`, `configured`, `target` and `state` —
 * 'idle', 'checking', 'available', 'downloading', 'ready' or 'installing'.
 */

/** The modes, in the order the Settings row offers them. */
export const UPDATE_MODES = Object.freeze(['off', 'check', 'install']);

/** Check: told, never downloaded on its own (HUMAN DECISION Q1). */
export const DEFAULT_UPDATE_MODE = 'check';

/** The Settings row's choices: Off, Check and Install. */
export const UPDATE_MODE_OPTIONS = Object.freeze(
  [
    ['off', 'Off'],
    ['check', 'Check'],
    ['install', 'Install'],
  ].map(([value, label]) => Object.freeze({ value, label }))
);

/** The first check after start, in 'check' and 'install' (Q3). */
export const FIRST_CHECK_DELAY_MS = 30 * 1000;

/** And one every 24 h after that while NexTerm runs (Q3). */
export const CHECK_INTERVAL_MS = 24 * 60 * 60 * 1000;

/** Whether `value` is one of the three modes. */
export function isUpdateMode(value) {
  return UPDATE_MODES.includes(value);
}

/** `value` if it is a mode, else the default. */
export function normalizeUpdateMode(value) {
  return isUpdateMode(value) ? value : DEFAULT_UPDATE_MODE;
}

/** Whether `mode` checks on its own: 'check' and 'install' do, 'off' never. */
export function checksOnItsOwn(mode) {
  return normalizeUpdateMode(mode) !== 'off';
}

/** What happens, as the page tells the decisions. */
export const UPDATE_EVENTS = Object.freeze({
  /** The scheduler's timer (`createUpdateScheduler`). */
  SCHEDULED_CHECK: 'scheduled-check',
  /** Check for Updates…, asked for by the user (Help menu, palette, About). */
  USER_CHECK: 'user-check',
  /** `update_check` answered: `{ status, byUser }`. */
  CHECKED: 'checked',
  /** `update_check` rejected: `{ code, byUser }`. */
  CHECK_FAILED: 'check-failed',
  /** The user picked Download and Install… or Open Download Page. */
  USER_DOWNLOAD: 'user-download',
  /** `update_download` answered, the update ready to install: `{ status, byUser }`. */
  DOWNLOADED: 'downloaded',
  /** `update_download` rejected: `{ code, byUser }`. */
  DOWNLOAD_FAILED: 'download-failed',
  /** The user picked Restart to finish updating: the restart warning opens. */
  USER_RESTART: 'user-restart',
  /** Restart Now in the restart warning — the only way to a restart. */
  RESTART_CONFIRMED: 'restart-confirmed',
  /** Later, or Escape, in the restart warning. */
  RESTART_LATER: 'restart-later',
  /** The setting changed while NexTerm runs: `{ status }`, the mode being the new one. */
  MODE_CHANGED: 'mode-changed',
});

/** What the page is to do, in order. */
export const UPDATE_ACTIONS = Object.freeze({
  /** Call `update_check`. */
  CHECK: 'check',
  /** Call `update_download`. */
  DOWNLOAD: 'download',
  /** Open the release's download page (the kinds NexTerm does not update itself). */
  OPEN_DOWNLOAD_PAGE: 'open-download-page',
  /** Tell of a newer version, offering `offerFor(status)`. */
  NOTIFY_AVAILABLE: 'notify-available',
  /** Say there is nothing newer — only for a check the user asked for. */
  NOTIFY_UP_TO_DATE: 'notify-up-to-date',
  /** Say the update is downloaded: Restart to finish updating. */
  NOTIFY_READY: 'notify-ready',
  /** Say what went wrong, from the event's `code`. */
  NOTIFY_ERROR: 'notify-error',
  /** Open the restart warning (P6). */
  ASK_RESTART: 'ask-restart',
  /** Call `update_install_and_restart`. Only ever for `RESTART_CONFIRMED`. */
  INSTALL_AND_RESTART: 'install-and-restart',
});

const A = UPDATE_ACTIONS;
const E = UPDATE_EVENTS;
const NOTHING = Object.freeze([]);
const BUSY = ['checking', 'downloading', 'installing'];

const actions = (...list) => Object.freeze(list);

/** Whether the build asks the endpoint at all: a key and an endpoint, and a key in latest.json. */
function asks(status) {
  return status?.configured === true && typeof status.target === 'string' && status.target !== '';
}

/** Whether NexTerm downloads and installs for this copy itself. */
function inApp(status) {
  return status?.in_app === true;
}

/**
 * What a newer version is offered with: 'download-and-install' for the kinds
 * NexTerm updates itself, 'open-download-page' for the others (.deb, .rpm,
 * the portable zip, a build from source).
 */
export function offerFor(status) {
  return inApp(status) ? 'download-and-install' : 'open-download-page';
}

/**
 * The actions for `event` under `mode`, with `status` the last
 * `update_status` (or command) answer — null while not known. A frozen list,
 * empty for nothing to do. `mode` is read through `normalizeUpdateMode`, as
 * the store reads a saved value.
 */
export function updateActions(mode, status, event) {
  const m = normalizeUpdateMode(mode);
  const type = event?.type;
  const state = status?.state;
  const byUser = event?.byUser === true;

  switch (type) {
    case E.SCHEDULED_CHECK:
      // Off asks nothing on its own; nor does a build that would be refused,
      // nor one already checking, downloading, installing or holding a
      // downloaded update.
      if (m === 'off' || (status && !asks(status))) return NOTHING;
      if (BUSY.includes(state) || state === 'ready') return NOTHING;
      return actions(A.CHECK);

    case E.USER_CHECK:
      // In every mode, and in a build that is not configured too: the
      // backend's refusal is the answer the user sees, and it asks nothing.
      if (BUSY.includes(state)) return NOTHING;
      return actions(A.CHECK);

    case E.CHECKED: {
      const found = event.status ?? status;
      if (found?.state === 'ready') return actions(A.NOTIFY_READY);
      if (found?.state !== 'available') return byUser ? actions(A.NOTIFY_UP_TO_DATE) : NOTHING;
      // Install downloads in the background, for the kinds NexTerm updates
      // itself only; everything else is told.
      if (m === 'install' && inApp(found)) return actions(A.DOWNLOAD);
      return actions(A.NOTIFY_AVAILABLE);
    }

    case E.CHECK_FAILED:
      // A check of its own that failed (offline, say) is no news: the next
      // one tries again.
      return byUser ? actions(A.NOTIFY_ERROR) : NOTHING;

    case E.USER_DOWNLOAD:
      if (state === 'available') return actions(inApp(status) ? A.DOWNLOAD : A.OPEN_DOWNLOAD_PAGE);
      if (state === 'ready' && inApp(status)) return actions(A.ASK_RESTART);
      return NOTHING;

    case E.DOWNLOADED:
      // Told, never restarted, and no dialog opened on its own: the restart
      // warning opens when the user picks Restart to finish updating.
      return actions(A.NOTIFY_READY);

    case E.DOWNLOAD_FAILED:
      return actions(A.NOTIFY_ERROR);

    case E.USER_RESTART:
      return state === 'ready' && inApp(status) ? actions(A.ASK_RESTART) : NOTHING;

    case E.RESTART_CONFIRMED:
      return state === 'ready' && inApp(status) ? actions(A.INSTALL_AND_RESTART) : NOTHING;

    case E.RESTART_LATER:
      // The update stays ready, and says so (Q2).
      return state === 'ready' ? actions(A.NOTIFY_READY) : NOTHING;

    case E.MODE_CHANGED:
      // Switched to Install with a newer version found and not fetched yet.
      return m === 'install' && state === 'available' && inApp(status) ? actions(A.DOWNLOAD) : NOTHING;

    default:
      return NOTHING;
  }
}

/** Timers and time as the browser has them, for `createUpdateScheduler`'s `start`. */
export const SYSTEM_CLOCK = Object.freeze({
  setTimeout: (fn, ms) => globalThis.setTimeout(fn, ms),
  clearTimeout: (handle) => globalThis.clearTimeout(handle),
  now: () => Date.now(),
});

/**
 * The automatic checks: `onCheck()` is called 30 s after `start` and every
 * 24 h after that, while `mode` checks on its own. The scheduler only says
 * when; whether to check is `updateActions(mode, status, { type:
 * SCHEDULED_CHECK })`, which the caller asks in `onCheck`.
 *
 * - `start(clock)`: `clock` is `{ setTimeout(fn, ms), clearTimeout(handle),
 *   now() }` — `SYSTEM_CLOCK`, or the suites' own. A second `start` while
 *   started does nothing.
 * - `stop()`: no timer is left behind.
 * - `setMode(mode)`: Off takes the timer down at once. Back to Check or
 *   Install, the next check is 30 s away at the soonest, or 24 h after the
 *   last one if that is later — never a burst for the time spent off.
 *   Check to Install, or back, keeps the timer as it is.
 * - `nextCheckAt()`: when the next check is due on the clock, or null.
 *
 * A timer that fires early (a suspended machine's timers are not to be
 * trusted) waits out the rest, read from `now()`; one that fires late checks
 * once, not once for each check missed.
 */
export function createUpdateScheduler({
  mode = DEFAULT_UPDATE_MODE,
  onCheck,
  firstDelayMs = FIRST_CHECK_DELAY_MS,
  intervalMs = CHECK_INTERVAL_MS,
} = {}) {
  let current = normalizeUpdateMode(mode);
  let clock = null;
  let timer = null;
  let due = null;
  let lastCheckAt = null;

  const disarm = () => {
    if (timer !== null) clock.clearTimeout(timer);
    timer = null;
    due = null;
  };

  const wait = () => {
    timer = clock.setTimeout(fire, Math.max(0, due - clock.now()));
  };

  const arm = () => {
    disarm();
    if (!clock || !checksOnItsOwn(current)) return;
    const now = clock.now();
    due = Math.max(now + firstDelayMs, lastCheckAt === null ? -Infinity : lastCheckAt + intervalMs);
    wait();
  };

  function fire() {
    timer = null;
    if (!clock || !checksOnItsOwn(current)) {
      due = null;
      return;
    }
    const now = clock.now();
    if (now < due) {
      wait();
      return;
    }
    lastCheckAt = now;
    due = now + intervalMs;
    wait();
    // The next check is set before this one runs, so a check that throws
    // does not end the schedule.
    try {
      const result = onCheck?.();
      if (result && typeof result.catch === 'function') result.catch(() => {});
    } catch {
      // The caller reports its own failures (P4); the schedule goes on.
    }
  }

  return {
    start(nextClock) {
      if (clock) return;
      clock = nextClock;
      arm();
    },
    stop() {
      if (clock) disarm();
      clock = null;
    },
    setMode(next) {
      const before = checksOnItsOwn(current);
      current = normalizeUpdateMode(next);
      if (before !== checksOnItsOwn(current)) arm();
    },
    mode() {
      return current;
    },
    nextCheckAt() {
      return due;
    },
  };
}

/** How each kind NexTerm does not update itself is named in the row. */
const MANUAL_KIND_WORDS = Object.freeze({
  deb: 'This copy was installed from the .deb package',
  rpm: 'This copy was installed from the .rpm package',
  portable: 'This copy is the portable zip',
});

/** The row's description before the line about this build. */
export const UPDATE_MODE_DESCRIPTION =
  'Whether NexTerm looks for a newer version on its own (auto-update). Off: nothing is asked at startup or later; Check for Updates… still checks when you ask. Check: once 30 seconds after NexTerm starts and once a day while it runs; a newer version is told in a notification with Download and Install…, and nothing is downloaded until you choose it. Install: the same checks, and a newer version is downloaded in the background; you are then told to restart to finish updating. In every mode the restart waits for you: it closes your terminals and stops what runs in them, so NexTerm asks first and restarts only after Restart Now — never on its own, and not when you quit.';

/**
 * The line about this build, from `update_status`'s answer: why it never
 * checks (no update key, or no updates published for this system), or that
 * it is a copy NexTerm does not update itself. '' while the status is not
 * known, and for a copy NexTerm updates itself.
 */
export function updateModeStatusLine(status) {
  if (!status || typeof status !== 'object') return '';
  if (status.configured !== true) {
    return 'This build was made without an update key, so it never checks for updates and Check for Updates… says so; the choice is kept for a build that has one.';
  }
  if (!asks(status)) return 'NexTerm publishes no updates for this system, so this copy never checks for them.';
  if (inApp(status)) return '';
  const start = MANUAL_KIND_WORDS[status.kind] ?? 'This copy is not one NexTerm installed (a build from source, for example)';
  return `${start}, which NexTerm does not update itself: a newer version is told with its download page, and Install works as Check.`;
}

/** The Updates row's description: what each mode does, then the line about this build. */
export function updateModeDescription(status) {
  const line = updateModeStatusLine(status);
  return line ? `${UPDATE_MODE_DESCRIPTION} ${line}` : UPDATE_MODE_DESCRIPTION;
}
