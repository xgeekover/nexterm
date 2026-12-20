import { create } from 'zustand';

/**
 * Short feedback for an action that leaves nothing else on screen (bundle 3,
 * U6): "Path copied" after a copy, say, which changes nothing the user can
 * see. ToastHost (src/components/common/ToastHost.jsx) draws these over the
 * bottom right corner of the window, beside the corner notices.
 *
 * - A confirmation ('confirm') goes by itself after TOAST_MS. An error
 *   ('error') stays until it is dismissed: an error that went while the user
 *   looked elsewhere would never have been said.
 * - At most MAX_TOASTS are up, oldest first in `toasts` (drawn newest at the
 *   bottom); a further one drops the oldest.
 * - A text already up is not shown twice: the new toast replaces the older
 *   one (a new id, at the bottom) and a confirmation's TOAST_MS starts again,
 *   so copying twice reads as one "Path copied" that stays its full time.
 * - Every toast that goes, by its timer, by `dismiss`, by being replaced or
 *   dropped, has its timer cleared with it.
 * - An error can also be taken down from the keyboard, since a toast never
 *   takes focus and its Dismiss button needs the mouse. Escape outside a
 *   terminal takes down the newest error (`dismissNewestError`, run by the
 *   'escape' command in src/lib/keybindings.js), one per press, as a stack
 *   of errors is read from the bottom. The palette's "Dismiss Error Toasts"
 *   takes down every error at once (`dismissAllErrors`). Neither touches a
 *   confirmation: it goes by itself, its timer left running.
 *
 * - A toast may carry an `action`, `{ label, run }`: a button beside its
 *   words that runs `run()` and takes the toast down (the update toasts'
 *   Download and Install…, Open Download Page and Restart Now…,
 *   src/stores/updateStore.js). A confirmation with an action stays until it
 *   is dismissed or acted on, as an error does: an offer that went after
 *   3 seconds could not be taken up.
 *
 * - An error may carry a `diagnostic`: fixed words of its caller's (a
 *   constant, never built from the user's data) that Copy Diagnostics' page
 *   ring keeps in place of the toast's text, which it never keeps
 *   (src/lib/diagnostics.js). Nothing draws it.
 *
 * The timer functions are the global ones, looked up when used; the suites
 * hand in their own (`setToastTimers`) and put everything back with
 * `resetToasts`, so no real timer is left running behind a test.
 */

/** How long a confirmation stays up, in ms. index.css fades it out over its last 150 ms. */
export const TOAST_MS = 3000;

/** How many toasts are up at most. */
export const MAX_TOASTS = 3;

const GLOBAL_TIMERS = {
  setTimeout: (fn, ms) => globalThis.setTimeout(fn, ms),
  clearTimeout: (handle) => globalThis.clearTimeout(handle),
};

let timers = GLOBAL_TIMERS;
/** The timer of each confirmation still up, by toast id. */
const pending = new Map();
let seq = 0;

function stopTimer(id) {
  if (!pending.has(id)) return;
  timers.clearTimeout(pending.get(id));
  pending.delete(id);
}

export const useToastStore = create((set, get) => ({
  /** [{ id, kind: 'confirm' | 'error', text, diagnostic?, action? }], oldest first. */
  toasts: [],

  /**
   * Show `text` as a confirmation (the default) or, with kind 'error', as an
   * error that stays; an error keeps `diagnostic` when it is non-empty text
   * (see the header), and `action` (`{ label, run }`) when its label is
   * non-empty text and `run` a function. Returns the new toast's id, or null
   * for an empty text (nothing is shown).
   */
  show: ({ kind = 'confirm', text, diagnostic, action } = {}) => {
    const words = String(text ?? '').trim();
    if (!words) return null;
    const toast = { id: (seq += 1), kind: kind === 'error' ? 'error' : 'confirm', text: words };
    if (toast.kind === 'error' && typeof diagnostic === 'string' && diagnostic.trim()) toast.diagnostic = diagnostic.trim();
    if (typeof action?.run === 'function' && typeof action.label === 'string' && action.label.trim()) {
      toast.action = { label: action.label.trim(), run: action.run };
    }
    const kept = [];
    for (const t of get().toasts) {
      if (t.text === words) stopTimer(t.id);
      else kept.push(t);
    }
    kept.push(toast);
    while (kept.length > MAX_TOASTS) stopTimer(kept.shift().id);
    if (toast.kind === 'confirm' && !toast.action) {
      pending.set(
        toast.id,
        timers.setTimeout(() => {
          pending.delete(toast.id);
          get().dismiss(toast.id);
        }, TOAST_MS)
      );
    }
    set({ toasts: kept });
    return toast.id;
  },

  /** Take the toast `id` down (a click on its Dismiss, or its timer). */
  dismiss: (id) => {
    stopTimer(id);
    const toasts = get().toasts;
    if (toasts.some((t) => t.id === id)) set({ toasts: toasts.filter((t) => t.id !== id) });
  },

  /**
   * Take the newest error down (Escape), and nothing else. True when one was
   * up and is gone; false, with nothing set, when no error is up.
   */
  dismissNewestError: () => {
    const toasts = get().toasts;
    for (let i = toasts.length - 1; i >= 0; i -= 1) {
      if (toasts[i].kind !== 'error') continue;
      get().dismiss(toasts[i].id);
      return true;
    }
    return false;
  },

  /**
   * Take every error down (the palette's "Dismiss Error Toasts") and keep the
   * confirmations, their timers running. Returns how many went; with none up
   * nothing is set.
   */
  dismissAllErrors: () => {
    const toasts = get().toasts;
    const kept = toasts.filter((t) => t.kind !== 'error');
    if (kept.length === toasts.length) return 0;
    set({ toasts: kept });
    return toasts.length - kept.length;
  },
}));

/**
 * For the suites: use `next` ({ setTimeout, clearTimeout }) for the timers
 * from now on, or the global ones again with no argument. Returns a function
 * that puts back the timers used before.
 */
export function setToastTimers(next) {
  const before = timers;
  timers = next ?? GLOBAL_TIMERS;
  return () => {
    timers = before;
  };
}

/** For the suites: every toast down, every timer cleared, the global timers back. */
export function resetToasts() {
  for (const id of [...pending.keys()]) stopTimer(id);
  timers = GLOBAL_TIMERS;
  useToastStore.setState({ toasts: [] });
}
