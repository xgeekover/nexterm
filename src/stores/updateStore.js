import { create } from 'zustand';
// A namespace import: the mounted suites bundle the components that read this
// store with an ipc.js of their own that has only what they need, and a
// command missing there is then a rejection here, not a bundle that fails.
import * as ipc from '../lib/ipc.js';
import {
  DEFAULT_UPDATE_MODE,
  SYSTEM_CLOCK,
  UPDATE_ACTIONS as A,
  UPDATE_EVENTS as E,
  createUpdateScheduler,
  normalizeUpdateMode,
  offerFor,
  updateActions,
} from '../lib/updateMode.js';
import { useToastStore } from './toastStore.js';

/**
 * In-app updates (B7, plan step P4): where an update is, as the page shows
 * it, and the one place the update commands (src/lib/ipc.js, run 2) are
 * called from. What to do on each event is never decided here: every step
 * asks `updateActions(mode, status, event)` (src/lib/updateMode.js) and does
 * what it answers, so Off, Check and Install behave as the suites pin them
 * (tests/adversarial/update_mode.test.js, update_store.test.js).
 *
 * `state`, as the About window, the toasts and the notification center say it:
 *
 * - 'idle': nothing newer known — "NexTerm is up to date" once a check said so.
 * - 'checking': `update_check` is out.
 * - 'available': a newer version NexTerm can install itself; nothing is
 *   downloaded until Download and Install… (or, in Install mode, the
 *   background download starts at once).
 * - 'manual': a newer version for a copy NexTerm does not update itself
 *   (.deb, .rpm, the portable zip, a build from source): Open Download Page.
 * - 'downloading': `update_download` is out; `progress` follows
 *   'update-download-progress'.
 * - 'ready': downloaded and checked; Restart to finish updating.
 * - 'error': the last check the user asked for, or the last download,
 *   failed; `error` is the code (`UPDATE_ERROR_CODES`).
 * - 'not-configured': this build never checks — no update key, or no
 *   updates published for this system.
 *
 * **Only Restart Now installs, and only Restart Now restarts** (plan step
 * P6, HUMAN DECISION Q2). `requestRestart()` — the 'Restart Now…' of the
 * ready toast, the notification center's entry and the status bar's 'Update
 * ready' — opens the restart warning (`restartDialog`, drawn once by
 * src/components/common/UpdateRestartDialog.jsx; a second request while it is
 * open opens nothing more). `confirmRestart()` is its Restart Now and the one
 * caller of `update_install_and_restart`: first the restart preparer
 * (`setRestartPreparer`; App.jsx hands in `prepareRestart` of
 * src/hooks/useUnsavedGuard.js — the Save / Don't Save / Cancel prompt, then
 * the bounded scrollback flush), and only once that resolved true the
 * command. Cancel in the prompt is Later. A rejected command is shown in the
 * warning, the status read again, and nothing was closed. `later()` is Later
 * and Escape: the update stays ready, and so do its entry in the
 * notification center and the status bar's 'Update ready'. No mode restarts
 * on its own: Install stops at 'ready'. That entry, and the toast that
 * offers the restart, last no longer than 'ready' does: a status that says
 * otherwise (a refused install found nothing downloaded, say) takes both
 * down, and an update that can still be downloaded is offered in the
 * notification center again (`settleReady`). An error that took the entry's
 * place before that stays, and the toast goes all the same.
 *
 * **Told once per version.** `updateActions` has no memory: in Check mode,
 * and for the kinds NexTerm does not update itself in Install mode too, every
 * 24 h check would tell of the same version again. A check of its own tells
 * of a version only when it is newer than the last one told
 * (`notifiedVersion`); a check the user asked for always answers. A ready
 * update that is gone altogether is forgotten there too, so the check that
 * finds it again tells of it.
 *
 * The automatic checks run while `startUpdates()` is on (App.jsx starts it
 * once, and stops it on unmount): one scheduler (`createUpdateScheduler`), its
 * mode the setting's (`setMode`). A check the user asks for does not move the
 * schedule.
 */

/** Every `state`, in the order a found update goes through them, then the others. */
export const UPDATE_STATES = Object.freeze([
  'idle',
  'checking',
  'available',
  'manual',
  'downloading',
  'ready',
  'error',
  'not-configured',
]);

/** Where the release's own page is: the public repository's tag page. */
export const RELEASES_URL = 'https://github.com/xgeekover/nexterm/releases';

/** A version as the releases are tagged: 1.2.3, maybe with a pre-release part. */
const VERSION = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;

/**
 * The download page of `version`: its tag's release page,
 * https://github.com/xgeekover/nexterm/releases/tag/v<version>. A version that
 * is not one (never from NexTerm's own latest.json) gets the list of releases
 * instead of an address built from it.
 */
export function downloadPageUrl(version) {
  return typeof version === 'string' && VERSION.test(version) ? `${RELEASES_URL}/tag/v${version}` : RELEASES_URL;
}

/**
 * -1, 0 or 1 as `a` is older than, the same as, or newer than `b`, by
 * semver's precedence (semver.org §11): major, minor and patch as numbers; a
 * pre-release older than its release; two pre-releases by their
 * dot-separated identifiers left to right — numbers as numbers, a number
 * older than a word, words by ASCII order, and fewer identifiers older when
 * all before are equal (1.0.0-alpha < 1.0.0-alpha.1 < 1.0.0-alpha.beta <
 * 1.0.0-beta < 1.0.0-beta.2 < 1.0.0-beta.11 < 1.0.0-rc.1 < 1.0.0). Build
 * metadata (after `+`) is ignored.
 */
export function compareVersions(a, b) {
  const parse = (v) => {
    const text = String(v).split('+', 1)[0];
    const dash = text.indexOf('-');
    const core = dash === -1 ? text : text.slice(0, dash);
    return {
      nums: core.split('.').map((n) => Number.parseInt(n, 10) || 0),
      pre: dash === -1 ? null : text.slice(dash + 1).split('.'),
    };
  };
  const NUMERIC = /^\d+$/;
  const comparePart = (p, q) => {
    const pn = NUMERIC.test(p);
    const qn = NUMERIC.test(q);
    if (pn && qn) {
      // As numbers of any length: the longer one (leading zeros aside) is larger.
      const pd = p.replace(/^0+(?=\d)/, '');
      const qd = q.replace(/^0+(?=\d)/, '');
      if (pd.length !== qd.length) return pd.length < qd.length ? -1 : 1;
      return pd === qd ? 0 : pd < qd ? -1 : 1;
    }
    if (pn) return -1;
    if (qn) return 1;
    return p === q ? 0 : p < q ? -1 : 1;
  };
  const x = parse(a);
  const y = parse(b);
  for (let i = 0; i < 3; i += 1) {
    const d = (x.nums[i] ?? 0) - (y.nums[i] ?? 0);
    if (d !== 0) return d < 0 ? -1 : 1;
  }
  if (x.pre === null || y.pre === null) return x.pre === y.pre ? 0 : x.pre === null ? 1 : -1;
  for (let i = 0; i < Math.min(x.pre.length, y.pre.length); i += 1) {
    const d = comparePart(x.pre[i], y.pre[i]);
    if (d !== 0) return d;
  }
  return x.pre.length === y.pre.length ? 0 : x.pre.length < y.pre.length ? -1 : 1;
}

/** The page's `state` for `update_status`'s answer (null before it is known). */
export function updateStateOf(status) {
  if (!status || typeof status !== 'object') return 'idle';
  if (status.configured !== true || typeof status.target !== 'string' || status.target === '') return 'not-configured';
  switch (status.state) {
    case 'checking':
      return 'checking';
    case 'available':
      return status.in_app === true ? 'available' : 'manual';
    case 'downloading':
      return 'downloading';
    case 'ready':
    case 'installing':
      return 'ready';
    default:
      return 'idle';
  }
}

/** What a build that never checks says when asked: the Updates row's reasons, short. */
export function notConfiguredText(status) {
  if (status && status.configured === true) return 'NexTerm publishes no updates for this system';
  return 'This build cannot check for updates: it was made without an update key';
}

/** Each error code, said in a few words. */
const ERROR_WORDS = Object.freeze({
  'not-configured': 'This build cannot check for updates',
  'unsupported-platform': 'NexTerm publishes no updates for this system',
  'manual-install': 'This copy is not updated in the app; use Open Download Page',
  'no-update': 'There is no update to download',
  'not-downloaded': 'The update has not been downloaded',
  busy: 'An update check or download is already running',
  'check-failed': 'Could not check for updates',
  'download-failed': 'The update could not be downloaded',
  'bad-signature': 'The downloaded update failed its signature check and was not kept',
  'install-failed': 'The update could not be installed',
});

/** An error toast's words: what went wrong, and the code in brackets. */
export function updateErrorText(code) {
  const known = typeof code === 'string' && Object.prototype.hasOwnProperty.call(ERROR_WORDS, code);
  return known ? `${ERROR_WORDS[code]} (${code})` : 'The update did not go through';
}

/** The About window's status line for the store's state `s`. */
export function updateStatusLine(s) {
  const version = s?.version ?? s?.status?.version ?? null;
  switch (s?.state) {
    case 'checking':
      return 'Checking for updates…';
    case 'available':
      return `NexTerm ${version} is available`;
    case 'manual':
      return `NexTerm ${version} is available from its download page`;
    case 'downloading': {
      const percent = s.progress?.percent;
      return Number.isFinite(percent) ? `Downloading… ${percent}%` : 'Downloading…';
    }
    case 'ready':
      return 'Restart to finish updating';
    case 'error':
      return updateErrorText(s.error);
    case 'not-configured':
      return notConfiguredText(s.status);
    default:
      return s?.checked ? 'NexTerm is up to date' : 'Not checked yet';
  }
}

/** The labels of what a toast or an entry offers. */
export const UPDATE_OFFER_LABELS = Object.freeze({
  'download-and-install': 'Download and Install…',
  'open-download-page': 'Open Download Page',
  restart: 'Restart Now…',
  'check-again': 'Check Again',
  'try-again': 'Try Again',
});

/**
 * Whether Restart Now can install for `mode` and `status` (the last
 * `update_status` answer): `updateActions` answers INSTALL_AND_RESTART to
 * RESTART_CONFIRMED — a finished download of a kind NexTerm installs itself.
 * The one rule `confirmRestart` goes by, and the restart warning's (F-B5): it
 * turns Restart Now off when false, as after a refusal that left the update
 * not ready (`not-downloaded`).
 */
export function canInstallUpdate(mode, status) {
  return updateActions(mode, status, { type: E.RESTART_CONFIRMED }).includes(A.INSTALL_AND_RESTART);
}

/** A test's hook for the opener; App.jsx hands in openExternal (src/lib/openExternal.js). */
let opener = null;

/**
 * What runs before the restart (`confirmRestart`): resolves true to go on,
 * false when the user cancelled. App.jsx hands in `prepareRestart`
 * (src/hooks/useUnsavedGuard.js); with none, nothing restarts.
 */
let preparer = null;

/** Use `prepare()` before a restart from now on (null for none); returns what puts back the one before. */
export function setRestartPreparer(prepare) {
  const before = preparer;
  preparer = typeof prepare === 'function' ? prepare : null;
  return () => {
    preparer = before;
  };
}

/** The restart warning's phases while Restart Now is under way: Later waits them out. */
const RESTART_BUSY = new Set(['saving', 'installing']);

/**
 * Use `open(url)` to open the download page from now on (null for none).
 * Returns a function that puts back the one used before.
 */
export function setUpdateOpener(open) {
  const before = opener;
  opener = typeof open === 'function' ? open : null;
  return () => {
    opener = before;
  };
}

/** The live session of `startUpdates`, or null. */
let session = null;
/** The check or download out now, so a second ask waits on it instead of asking again. */
let inFlight = null;
/**
 * The id of the last 'Restart to finish updating' toast, still up or not;
 * null before the first, and once a status said its update is ready no more
 * (`settleReady`).
 */
let readyToast = null;

const toast = (t) => useToastStore.getState().show(t);

const INITIAL = Object.freeze({
  /** The setting (`settings.updateMode`), as `setMode` was last told it. */
  mode: DEFAULT_UPDATE_MODE,
  /** `update_status`'s last answer (or a command's), null before the first. */
  status: null,
  state: 'idle',
  /** The newer version known (the status's), or null. */
  version: null,
  /** `{ downloaded, total, percent }` while downloading (total and percent null when the size is unknown), else null. */
  progress: null,
  /** The code of the last failure, while `state` is 'error'. */
  error: null,
  /** Whether a check answered that nothing is newer. */
  checked: false,
  /** The newest version told of, so a check of its own does not tell it again. */
  notifiedVersion: null,
  /** The notification center's update entry (NotificationCenter.jsx), or null. */
  entry: null,
  /**
   * The restart warning while it is open, else null: `{ phase, error }`,
   * `phase` 'ask', 'saving' (the unsaved prompt and the scrollback flush),
   * 'installing' (`update_install_and_restart` out), 'restarting', or
   * 'failed' with `error` the code.
   */
  restartDialog: null,
});

export const useUpdateStore = create((set, get) => {
  /** Take in a status: its state, its version and, while downloading, its bytes. */
  const apply = (status, extra = {}) => {
    const state = updateStateOf(status);
    const total = Number.isFinite(status?.total) ? status.total : null;
    const downloaded = Number.isFinite(status?.downloaded) ? status.downloaded : 0;
    set({
      status,
      state,
      version: typeof status?.version === 'string' ? status.version : null,
      error: null,
      progress:
        state === 'downloading' || state === 'ready'
          ? { downloaded, total, percent: total ? Math.min(100, Math.floor((downloaded * 100) / total)) : null }
          : null,
      ...extra,
    });
    settleReady(status);
  };

  /** `update_status`, taken in; null (and nothing changed) when it cannot be asked. */
  const refresh = async () => {
    try {
      const status = await ipc.updateStatus();
      apply(status);
      return status;
    } catch (err) {
      console.warn('[updates] could not read the update status:', err);
      return null;
    }
  };

  /**
   * The notification center's entry; a 'ready' one is kept until the
   * restart, or until the update is ready no more (`settleReady`). The same
   * entry posted again (the same id: the same version's offer after another
   * check the user asked for, or its ready entry after Later or Cancel)
   * keeps whether it was read and when it came, so the bell does not show it
   * as new; another version or another step is new, and unread. An error is
   * news each time it happens: always unread.
   */
  const post = (entry) => {
    const before = get().entry;
    const same = Boolean(before) && before.id === entry.id && entry.update !== 'error';
    set({ entry: { ...entry, kind: 'update', read: same ? before.read === true : false, at: same ? before.at : Date.now() } });
  };

  /** The version `status` offers, or null. */
  const offeredVersion = (status) => (typeof status?.version === 'string' && status.version ? status.version : null);

  /**
   * The entry that offers `status`'s version, and that version counted as
   * told of (`notifiedVersion`, raised to it, never lowered). No toast.
   * Returns the words and the label a toast of it has.
   */
  const postAvailable = (status) => {
    const version = offeredVersion(status);
    const { notifiedVersion } = get();
    if (notifiedVersion === null || compareVersions(version, notifiedVersion) > 0) set({ notifiedVersion: version });
    const offer = offerFor(status);
    const label = UPDATE_OFFER_LABELS[offer];
    const title = `NexTerm ${version} is available`;
    post({
      id: `update-available-${version}`,
      update: offer === 'download-and-install' ? 'available' : 'manual',
      title,
      body:
        offer === 'download-and-install'
          ? 'Download and Install… fetches it; NexTerm restarts only when you say so'
          : 'This copy is updated from its download page',
      action: label,
      keep: false,
    });
    return { title, label };
  };

  const notifyAvailable = (byUser) => {
    const { status, notifiedVersion } = get();
    const version = offeredVersion(status);
    if (version === null) return;
    if (!byUser && notifiedVersion !== null && compareVersions(version, notifiedVersion) <= 0) return;
    const { title, label } = postAvailable(status);
    toast({ text: title, action: { label, run: () => get().download() } });
  };

  /**
   * After a status was taken in: a 'ready' entry whose update is ready no
   * more would offer a restart that does nothing, and could not be dismissed.
   * One that can be downloaded again is offered for that, with no toast (it
   * was told of before); with nothing to offer the entry goes, and what was
   * told of is forgotten, so the check that finds the update again tells of
   * it. Any other entry is left alone: an error that took the ready one's
   * place (a check the user asked for failed) is the latest news. Then what
   * was told of is forgotten when a ready update was announced and not
   * settled since (`readyToast`), and no version is on offer.
   * The toast that offers the restart goes in every case, and no other.
   * While installing, the page's state is still 'ready' (`updateStateOf`),
   * and nothing changes.
   */
  const settleReady = (status) => {
    const { entry, state } = get();
    if (state === 'ready') return;
    if (entry?.update === 'ready') {
      if (status?.state === 'available' && offeredVersion(status) !== null) postAvailable(status);
      else set({ entry: null, notifiedVersion: null });
    } else if (readyToast !== null && offeredVersion(status) === null) set({ notifiedVersion: null });
    if (readyToast !== null) useToastStore.getState().dismiss(readyToast);
    readyToast = null;
  };

  const notifyReady = ({ withToast }) => {
    const { version } = get();
    const title = 'Restart to finish updating';
    if (withToast) readyToast = toast({ text: title, action: { label: UPDATE_OFFER_LABELS.restart, run: () => get().requestRestart() } });
    post({
      id: `update-ready-${version ?? 'unknown'}`,
      update: 'ready',
      title,
      body: version ? `NexTerm ${version} is downloaded and installs when NexTerm restarts` : 'The update installs when NexTerm restarts',
      action: UPDATE_OFFER_LABELS.restart,
      keep: true,
    });
  };

  const notifyError = (code, step) => {
    const text = updateErrorText(code);
    toast({ kind: 'error', text, diagnostic: `Update ${typeof code === 'string' ? code : 'failed'}` });
    post({
      id: `update-error-${code}`,
      update: 'error',
      step,
      title: text,
      body: step === 'download' ? 'Nothing was installed' : 'The next check tries again',
      action: UPDATE_OFFER_LABELS[step === 'download' ? 'try-again' : 'check-again'],
      keep: false,
    });
  };

  /** Do what `updateActions` answered, in order. */
  const perform = async (actions, { byUser = false, code = null, step = null, withToast = true } = {}) => {
    for (const action of actions) {
      switch (action) {
        case A.CHECK:
          await runCheck(byUser);
          break;
        case A.DOWNLOAD:
          await runDownload(byUser);
          break;
        case A.OPEN_DOWNLOAD_PAGE:
          await openDownloadPage();
          break;
        case A.NOTIFY_AVAILABLE:
          notifyAvailable(byUser);
          break;
        case A.NOTIFY_UP_TO_DATE:
          toast({ text: 'NexTerm is up to date' });
          break;
        case A.NOTIFY_READY:
          notifyReady({ withToast });
          break;
        case A.NOTIFY_ERROR:
          notifyError(code, step);
          break;
        case A.ASK_RESTART:
          // The restart warning, once: a second ask while it is open opens
          // nothing more.
          if (!get().restartDialog) set({ restartDialog: { phase: 'ask', error: null } });
          break;
        case A.INSTALL_AND_RESTART:
          // The answer to RESTART_CONFIRMED only, sent by confirmRestart
          // once the preparer said go.
          await runInstall();
          break;
        default:
          break;
      }
    }
  };

  const runCheck = async (byUser) => {
    const before = get();
    set({ state: 'checking', error: null });
    let status;
    try {
      status = await ipc.updateCheck();
    } catch (err) {
      const code = ipc.updateErrorCode?.(err) ?? 'check-failed';
      if (code === 'not-configured' || code === 'unsupported-platform') {
        // The build's answer, not a failure: it never checks.
        await refresh();
        set({ state: 'not-configured', error: null });
        if (byUser) toast({ text: notConfiguredText(get().status) });
        return;
      }
      const actions = updateActions(get().mode, before.status, { type: E.CHECK_FAILED, code, byUser });
      if (byUser) set({ state: 'error', error: code });
      else set({ state: before.state === 'checking' ? 'idle' : before.state, error: before.error });
      await perform(actions, { byUser, code, step: 'check' });
      return;
    }
    apply(status, updateStateOf(status) === 'idle' ? { checked: true } : {});
    await perform(updateActions(get().mode, status, { type: E.CHECKED, status, byUser }), { byUser });
  };

  const runDownload = async (byUser) => {
    set({ state: 'downloading', error: null, progress: { downloaded: 0, total: null, percent: null } });
    let status;
    try {
      status = await ipc.updateDownload();
    } catch (err) {
      const code = ipc.updateErrorCode?.(err) ?? 'download-failed';
      await refresh();
      set({ state: 'error', error: code, progress: null });
      await perform(updateActions(get().mode, get().status, { type: E.DOWNLOAD_FAILED, code, byUser }), { byUser, code, step: 'download' });
      return;
    }
    apply(status);
    await perform(updateActions(get().mode, status, { type: E.DOWNLOADED, status, byUser }), { byUser });
  };

  /** `update_install_and_restart`, and the warning told how it went. */
  const runInstall = async () => {
    set({ restartDialog: { phase: 'installing', error: null } });
    try {
      await ipc.updateInstallAndRestart();
    } catch (err) {
      const code = ipc.updateErrorCode?.(err) ?? 'install-failed';
      console.warn('[updates] the update was not installed:', code);
      await refresh();
      set({ restartDialog: { phase: 'failed', error: code } });
      return;
    }
    set({ restartDialog: { phase: 'restarting', error: null } });
  };

  const openDownloadPage = async () => {
    const url = downloadPageUrl(get().version);
    if (!opener) {
      console.warn('[updates] no opener to show the download page with:', url);
      return false;
    }
    return opener(url);
  };

  /** One check or download at a time: a second ask while one is out waits on it. */
  const once = (fn) => {
    if (inFlight) return inFlight;
    const run = (async () => {
      try {
        await fn();
      } finally {
        inFlight = null;
      }
      return get().state;
    })();
    inFlight = run;
    return run;
  };

  return {
    ...INITIAL,

    /** Read `update_status` again (asks nothing of the network). */
    refresh,

    /**
     * Check for Updates: `byUser` for one the user asked for (Help menu,
     * palette, About), else the schedule's. Resolves to the state after it.
     */
    checkNow: ({ byUser = false } = {}) =>
      once(async () => {
        const status = get().status ?? (await refresh());
        const actions = updateActions(get().mode, status, { type: byUser ? E.USER_CHECK : E.SCHEDULED_CHECK });
        await perform(actions, { byUser });
      }),

    /** Check for Updates…, as the user asks for it: `checkNow({ byUser: true })`. */
    checkForUpdates: () => get().checkNow({ byUser: true }),

    /**
     * Download and Install… (the kinds NexTerm updates itself) or Open
     * Download Page (the others), as the found update's toast and entry offer
     * it. Downloads only; when it is done the update is ready and said so.
     */
    download: () =>
      once(async () => {
        const status = get().status;
        await perform(updateActions(get().mode, status, { type: E.USER_DOWNLOAD }), { byUser: true });
      }),

    /**
     * Restart Now… on the ready toast, the entry or the status bar: opens the
     * restart warning (once). True when it is open; never installs, never
     * restarts.
     */
    requestRestart: () => {
      const actions = updateActions(get().mode, get().status, { type: E.USER_RESTART });
      if (!actions.includes(A.ASK_RESTART)) return false;
      perform(actions);
      return true;
    },

    /**
     * Restart Now in the restart warning — the one way to
     * `update_install_and_restart`. The preparer first (the unsaved prompt,
     * then the scrollback flush); false from it (Cancel) is Later, and a
     * preparer that throws, or none at all, restarts nothing. Resolves to
     * 'restarting', 'failed', 'cancelled' or 'not-ready'.
     */
    confirmRestart: async () => {
      const dialog = get().restartDialog;
      if (dialog && (RESTART_BUSY.has(dialog.phase) || dialog.phase === 'restarting')) return 'busy';
      if (!canInstallUpdate(get().mode, get().status)) return 'not-ready';
      const actions = updateActions(get().mode, get().status, { type: E.RESTART_CONFIRMED });
      set({ restartDialog: { phase: 'saving', error: null } });
      let go = false;
      try {
        if (!preparer) throw new Error('no restart preparer');
        go = (await preparer()) === true;
      } catch (err) {
        console.warn('[updates] could not check for unsaved changes before the restart:', err);
        set({ restartDialog: { phase: 'failed', error: 'unsaved-check-failed' } });
        return 'failed';
      }
      if (!go) {
        set({ restartDialog: null });
        await perform(updateActions(get().mode, get().status, { type: E.RESTART_LATER }), { withToast: false });
        return 'cancelled';
      }
      await perform(actions);
      return get().restartDialog?.phase === 'restarting' ? 'restarting' : 'failed';
    },

    /**
     * Later, Escape and the ✕ in the restart warning: closed, still ready,
     * and still in the notification center and the status bar. Not while
     * Restart Now is saving or installing (false then).
     */
    later: () => {
      const dialog = get().restartDialog;
      if (dialog && RESTART_BUSY.has(dialog.phase)) return false;
      set({ restartDialog: null });
      if (dialog?.phase === 'restarting') return true;
      perform(updateActions(get().mode, get().status, { type: E.RESTART_LATER }), { withToast: false });
      return true;
    },

    /** The setting changed (App.jsx follows `settings.updateMode`). */
    setMode: (next) => {
      const mode = normalizeUpdateMode(next);
      if (mode === get().mode) return;
      set({ mode });
      session?.scheduler.setMode(mode);
      const actions = updateActions(mode, get().status, { type: E.MODE_CHANGED, status: get().status });
      if (actions.length > 0) once(() => perform(actions));
    },

    /** The entry's own control: what its toast offered, and the entry marked read. */
    actOnEntry: () => {
      const entry = get().entry;
      if (!entry) return;
      set({ entry: { ...entry, read: true } });
      if (entry.update === 'ready') get().requestRestart();
      else if (entry.update === 'error') {
        if (entry.step === 'download') get().download();
        else get().checkNow({ byUser: true });
      } else get().download();
    },

    /** The entry marked read (Mark all read). */
    markEntryRead: () => {
      const entry = get().entry;
      if (entry && entry.read !== true) set({ entry: { ...entry, read: true } });
    },

    /** The entry's ✕, and Clear all: gone — but a 'ready' one stays while the update is ready. */
    dismissEntry: () => {
      const entry = get().entry;
      if (entry && !entry.keep) set({ entry: null });
    },
  };
});

/** Check for Updates…, as the user asks for it: the Help menu, the palette, the About window. */
export function checkForUpdatesByUser() {
  return useUpdateStore.getState().checkForUpdates();
}

/**
 * The automatic checks and the download's progress, for as long as NexTerm
 * runs: App.jsx calls this once and the stop it returns on unmount. `mode` is
 * the setting's at start; `open` opens the download page (openExternal);
 * `prepareRestart` runs before a restart (`setRestartPreparer`);
 * `clock` is the suites' own or SYSTEM_CLOCK. While one is on, a second call
 * starts nothing (React's development double mount runs stop in between) and
 * returns a stop that does nothing.
 */
export function startUpdates({ mode, open, prepareRestart, clock = SYSTEM_CLOCK, firstDelayMs, intervalMs } = {}) {
  if (session) return () => {};
  const store = useUpdateStore;
  if (mode !== undefined) store.setState({ mode: normalizeUpdateMode(mode) });
  const restoreOpener = open ? setUpdateOpener(open) : () => {};
  const restorePreparer = prepareRestart ? setRestartPreparer(prepareRestart) : () => {};
  const scheduler = createUpdateScheduler({
    mode: store.getState().mode,
    onCheck: () => store.getState().checkNow({ byUser: false }),
    ...(firstDelayMs !== undefined ? { firstDelayMs } : {}),
    ...(intervalMs !== undefined ? { intervalMs } : {}),
  });
  const me = { scheduler, stopped: false, unlisten: null };
  session = me;

  const onProgress = (payload) => {
    if (me.stopped || store.getState().state !== 'downloading') return;
    const downloaded = Number.isFinite(payload?.downloaded) ? payload.downloaded : 0;
    const total = Number.isFinite(payload?.total) && payload.total > 0 ? payload.total : null;
    store.setState({ progress: { downloaded, total, percent: total ? Math.min(100, Math.floor((downloaded * 100) / total)) : null } });
  };
  Promise.resolve()
    .then(() => ipc.listen(ipc.UPDATE_PROGRESS_EVENT, onProgress))
    .then((unlisten) => {
      if (me.stopped) unlisten?.();
      else me.unlisten = unlisten;
    })
    .catch((err) => console.warn('[updates] could not follow the download progress:', err));
  // What this build is: no question to the network.
  store.getState().refresh();
  scheduler.start(clock);

  return () => {
    if (me.stopped) return;
    me.stopped = true;
    scheduler.stop();
    me.unlisten?.();
    me.unlisten = null;
    restoreOpener();
    restorePreparer();
    if (session === me) session = null;
  };
}

/** Whether `startUpdates` is on (for the suites). */
export function updatesStarted() {
  return session !== null;
}

/** For the suites: the store as at start, no session, nothing out. */
export function resetUpdateStore() {
  if (session) {
    session.stopped = true;
    session.scheduler.stop();
    session.unlisten?.();
    session = null;
  }
  inFlight = null;
  readyToast = null;
  opener = null;
  preparer = null;
  useUpdateStore.setState({ ...INITIAL });
}
