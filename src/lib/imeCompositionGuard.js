/**
 * Korean (and any other IME) composition on Windows and Linux: what xterm
 * 6.0's CompositionHelper gets wrong, kept from it.
 *
 * Off macOS no inline IME is installed (src/lib/hangulInlineIme.js), so every
 * syllable goes through xterm's own CompositionHelper. The headless repro
 * (tests/adversarial/ime_composition_headless.test.js, T-20261205-073945-8a18)
 * found two ways it loses or doubles text:
 *
 * 1. **Backspace in the middle of a syllable, reported with keyCode 8.**
 *    CompositionHelper.keydown takes any key but 229, CapsLock and the
 *    modifiers to mean the composition is over (CompositionHelper.ts:96-107):
 *    it sends the half-built syllable at once and then, for the same keydown,
 *    a DEL (Keyboard.ts:86). The IME is still composing, so from then on xterm
 *    and the IME disagree: a second Backspace deletes committed text, the
 *    IME's next same-length rewrite re-sends the whole textarea (:201-202), a
 *    stale offset sends a syllable twice (:170), until the next
 *    compositionstart or Enter. Chromium reports such a Backspace as 229; a
 *    webview and IME pair that reports 8 (unverified for WebView2 with the new
 *    Microsoft IME) hits all of this. The Backspace belongs to the IME, which
 *    edits its syllable; xterm must not see it. So while a composition is
 *    active a plain Backspace keydown is stopped before xterm's listener runs
 *    (`stopImmediatePropagation`), and NOT prevented. If the IME answers it,
 *    the IME edits its syllable. If no IME answers, the browser's default
 *    action deletes the uncommitted syllable (`deleteContentBackward`) and
 *    drops the composition without a `compositionend` (seen in headless
 *    Chromium); rule 3 then ends xterm's composition. Preventing the key
 *    instead would make it do nothing at all.
 *    Every other key keeps today's path: Enter mid-syllable still sends the
 *    syllable and then CR, an arrow still commits. A Backspace with no
 *    composition reaches xterm as before (one DEL). Delete (46) is left alone:
 *    whether the IME takes it or commits and lets it delete is not known, and
 *    stopping it could lose a real delete.
 *
 *    A keydown that reaches xterm while composing, other than 229, CapsLock
 *    and the modifiers, makes xterm end its composition (the same lines
 *    :96-107), and the browser often ends its own with no `compositionend`
 *    (Enter and Ctrl+C empty the textarea, CoreBrowserTerminal.ts:1086-1088).
 *    The guard stops following the composition there too, and on any keydown
 *    it lets through that says `isComposing === false`. Otherwise the next
 *    plain Backspace would be held with nothing composing, and lost.
 *
 * 2. **Focus taken mid-syllable.** Blink commits the composition as the
 *    textarea blurs (`compositionend`, then `blur`, in one task). xterm reads
 *    the textarea for it in a setTimeout(0) (CompositionHelper.ts:154-176),
 *    but its blur handler has emptied the textarea by then
 *    (CoreBrowserTerminal.ts:292), so the syllable is lost. This sees the
 *    `blur` first (a capture listener on an ancestor runs before xterm's own
 *    on the textarea) and, when a `compositionend` xterm has not yet sent is
 *    pending, sends its text once with `term.input` — before xterm's focus-out
 *    report (`CSI O`). It cannot go out twice: xterm's blur handler empties
 *    the textarea in the same dispatch, so xterm's timeout reads '' and sends
 *    nothing (`input.length > 0`, :173); and a pending text is dropped as soon
 *    as xterm's `onData` carries it, or once xterm's timeout has run.
 *
 * 3. **A composition the browser drops silently.** A `beforeinput` on the
 *    textarea with `isComposing === false` while the guard follows a
 *    composition means the browser has none any more, though no
 *    `compositionend` came; xterm, which saw none either, would stay
 *    composing, its composition view up, and send a stray chunk at the next
 *    key. The guard then dispatches one `compositionend` (data '') on the
 *    textarea, so xterm's own CompositionHelper finalizes through its normal
 *    path: it reads the textarea after the edit, and sends nothing for a
 *    syllable that was deleted. An `input` counts the same only when no
 *    `beforeinput` came before it: Chromium's composition cancel
 *    (`imeSetComposition('')`) sends `beforeinput` composing, then an `input`
 *    that says not composing, then its own `compositionend`, and that is a
 *    composition still alive. Only trusted events count.
 *    The rule calibrates itself on the engine: it acts on `isComposing ===
 *    false` only once a `beforeinput` or `input` of the same composition
 *    (since its compositionstart) has said `isComposing === true`. Chromium's
 *    composition edits say true, so it is armed after the first jamo. An
 *    engine whose composition edits always say false (unverified for
 *    WebKitGTK on Linux) never arms it, and keeps xterm's own handling,
 *    instead of having every composition ended after its first jamo.
 *
 * What is followed is the DOM composition only: capture-phase
 * `compositionstart` / `compositionupdate` / `compositionend`, `beforeinput`
 * and `input` on xterm's helper textarea, and a keydown's own `isComposing`.
 * Only public API and DOM events are used (`term.textarea`, `term.input`,
 * `term.onData`, `dispatchEvent`); xterm's private state is never read or
 * written here.
 *
 * Not done (nothing reproduced it): recovering an xterm stuck composing
 * while keydown 229 keeps arriving with no composition events. The opt-in IME
 * trace (src/lib/imeTrace.js) records what is needed to see it.
 *
 * Installed by the terminal registry where installHangulInlineIme returned
 * null; refuses on macOS and on a terminal that has the inline IME.
 */
import { isMac } from './platform.js';
import { hangulImeFor } from './hangulInlineIme.js';
import { recordImeTrace } from './imeTrace.js';

const installed = new WeakMap();

/**
 * keyCodes xterm keeps composing through (CompositionHelper.ts:96-104): 229
 * (a key the IME took), CapsLock, Shift, Ctrl, Alt. Any other keydown that
 * reaches it ends its composition.
 */
const KEEPS_COMPOSING = new Set([229, 20, 16, 17, 18]);

/** A Backspace with no Ctrl, Alt or Meta: the key the IME uses to edit its syllable. */
function isPlainBackspace(e) {
  if (e.ctrlKey || e.altKey || e.metaKey) return false;
  return e.key === 'Backspace' || e.keyCode === 8;
}

/**
 * The guard's decisions, apart from the DOM, so they can be replayed in Node.
 * `send(text)` types text as the user would (`term.input(text, true)`);
 * `defer(fn)` runs `fn` in a later task (setTimeout 0); `endComposition()`
 * dispatches one `compositionend` (data '') on xterm's textarea.
 */
export function createImeCompositionGuard({
  send = () => {},
  defer = (fn) => setTimeout(fn, 0),
  trace = () => {},
  endComposition = () => {},
} = {}) {
  // Between compositionstart and compositionend on xterm's textarea.
  let composing = false;
  // A Backspace was kept from xterm, and the IME has not answered it with a
  // composition event yet (see `keyDown`).
  let heldUnanswered = false;
  // The browser has no composition, but xterm, which saw none end, still has
  // one: a keydown said `isComposing === false` and xterm keeps composing
  // through its key (229, CapsLock, a modifier). Rule 3 still ends it.
  let orphaned = false;
  // A `beforeinput` came and its `input` has not yet: that input then decides nothing.
  let beforeInputOpen = false;
  // A trusted beforeinput or input of the current composition said
  // `isComposing === true`: this engine reports composing edits, so one that
  // says false means the composition is gone (rule 3). Reset at compositionstart.
  let composingEditSeen = false;
  // The text of compositionend(s) xterm has not sent yet ('' when none).
  let pending = '';
  // Which compositionend set `pending`, so a late clear leaves a newer one.
  let generation = 0;

  const stopFollowing = () => {
    composing = false;
    heldUnanswered = false;
    orphaned = false;
  };

  return {
    get composing() {
      return composing;
    },
    get pending() {
      return pending;
    },

    compositionStart() {
      stopFollowing();
      composing = true;
      composingEditSeen = false;
    },

    compositionUpdate() {
      heldUnanswered = false;
    },

    /**
     * Remember what was committed until xterm has sent it. xterm schedules
     * its read in this same dispatch, after this capture listener, so a
     * timeout set from inside one of ours runs after xterm's.
     */
    compositionEnd(data) {
      stopFollowing();
      const text = typeof data === 'string' ? data : '';
      if (text === '') return;
      pending += text;
      generation += 1;
      const mine = generation;
      defer(() =>
        defer(() => {
          if (generation === mine) pending = '';
        })
      );
    },

    /**
     * A keydown from the textarea: `{ stop: true }` keeps it from xterm (and
     * from the container's later listeners). Never asks to prevent the
     * default: the IME, or the browser, still gets the key.
     */
    keyDown(e) {
      // A Backspace held from xterm that the IME never answered, and the
      // browser says nothing is composing now: the composition this followed
      // is gone without a compositionend reaching here. Stop following it, so
      // a Backspace is never held for long by a composition that is not there.
      // xterm saw no end either: it stays orphaned until this key or rule 3 ends it.
      if (composing && heldUnanswered && e.isComposing === false) {
        composing = false;
        orphaned = true;
        trace({ kind: 'guard', action: 'composition-dropped' });
      }
      heldUnanswered = false;
      const backspace = isPlainBackspace(e) && e.keyCode !== 229; // 229: xterm keeps composing through it on its own
      if (backspace && (composing || e.isComposing === true)) {
        heldUnanswered = true;
        trace({ kind: 'guard', action: 'backspace-to-ime', keyCode: e.keyCode });
        return { stop: true };
      }
      // The key reaches xterm.
      if (!KEEPS_COMPOSING.has(e.keyCode)) {
        // xterm ends its composition for it (CompositionHelper.ts:105-107),
        // and the browser may end its own with no compositionend.
        if (composing || orphaned) trace({ kind: 'guard', action: 'composition-ended-by-key', keyCode: e.keyCode });
        stopFollowing();
      } else if (composing && e.isComposing === false) {
        // The browser says nothing is composing; xterm keeps composing
        // through this key, so rule 3 must still end it.
        stopFollowing();
        orphaned = true;
        trace({ kind: 'guard', action: 'composition-dropped', keyCode: e.keyCode });
      }
      return { stop: false };
    },

    /**
     * A trusted `beforeinput` (`before` true) or `input` on the textarea. If
     * it says nothing is composing while a composition is followed, and this
     * composition's edits have said composing before, the browser dropped
     * it: xterm is told through one `compositionend`. Returns whether it was.
     */
    inputEvent(e, before) {
      let composingNow = e?.isComposing;
      if (composingNow === true) composingEditSeen = true;
      if (before) {
        beforeInputOpen = true;
      } else {
        // An input decides only when no beforeinput came first: Chromium's
        // composition cancel sends beforeinput composing, then an input that
        // says it is not, then its own compositionend.
        const opened = beforeInputOpen;
        beforeInputOpen = false;
        if (opened) composingNow = undefined;
      }
      if (composingNow !== false || !(composing || orphaned)) return false;
      // An engine that never says composing on its edits: false means nothing.
      if (!composingEditSeen) return false;
      stopFollowing();
      trace({ kind: 'guard', action: 'composition-end-dispatched', inputType: e.inputType ?? null });
      endComposition();
      return true;
    },

    /**
     * xterm sent `data`. Any non-empty chunk while a commit is pending is
     * xterm's own send of it (whole, or from an offset), or comes after it.
     */
    data(data) {
      if (pending !== '' && typeof data === 'string' && data !== '') pending = '';
    },

    /**
     * The textarea is losing focus, before xterm's own blur handler empties
     * it: send what was committed and not yet sent. Returns what was sent.
     */
    blur() {
      stopFollowing();
      beforeInputOpen = false;
      const text = pending;
      if (text === '') return '';
      pending = '';
      trace({ kind: 'guard', action: 'sent-on-blur', data: text });
      send(text);
      return text;
    },
  };
}

/**
 * One `compositionend` (data '') on xterm's textarea, as the browser sends
 * it, so xterm's CompositionHelper finalizes the composition the browser
 * dropped: it hides its composition view, stops composing, and reads the
 * textarea in a timeout. Nothing where there is no CompositionEvent.
 */
function dispatchCompositionEnd(textarea) {
  if (!textarea || typeof textarea.dispatchEvent !== 'function') return;
  const Ctor = textarea.ownerDocument?.defaultView?.CompositionEvent ?? globalThis.CompositionEvent;
  if (typeof Ctor !== 'function') return;
  textarea.dispatchEvent(new Ctor('compositionend', { bubbles: true, data: '' }));
}

/**
 * The DOM side, as an xterm addon so it is disposed with its terminal.
 * Capture listeners on `container`, an ancestor of xterm's helper textarea,
 * so they run before xterm's own listeners there.
 */
class ImeCompositionGuardAddon {
  constructor(container, defer) {
    this._container = container;
    this._defer = defer;
    this._removers = [];
    this._guard = null;
  }

  activate(term) {
    const guard = createImeCompositionGuard({
      send: (text) => term.input(text, true),
      trace: (entry) => recordImeTrace(term, entry),
      endComposition: () => dispatchCompositionEnd(term.textarea),
      ...(this._defer ? { defer: this._defer } : {}),
    });
    this._guard = guard;
    const fromTextarea = (e) => Boolean(e?.target) && e.target === term.textarea;
    const on = (type, handler) => {
      this._container.addEventListener(type, handler, true);
      this._removers.push(() => this._container.removeEventListener(type, handler, true));
    };
    on('compositionstart', (e) => {
      if (fromTextarea(e)) guard.compositionStart();
    });
    on('compositionupdate', (e) => {
      if (fromTextarea(e)) guard.compositionUpdate();
    });
    on('compositionend', (e) => {
      if (fromTextarea(e)) guard.compositionEnd(e.data);
    });
    on('keydown', (e) => {
      if (!fromTextarea(e)) return;
      if (guard.keyDown(e).stop) e.stopImmediatePropagation();
    });
    // Only the browser's own edits say whether it is composing: a script's
    // InputEvent is never taken for a dropped composition.
    on('beforeinput', (e) => {
      if (fromTextarea(e) && e.isTrusted !== false) guard.inputEvent(e, true);
    });
    on('input', (e) => {
      if (fromTextarea(e) && e.isTrusted !== false) guard.inputEvent(e, false);
    });
    // `blur` does not bubble, but a capture listener on an ancestor still
    // sees it, before xterm's handler empties the textarea.
    on('blur', (e) => {
      if (fromTextarea(e)) guard.blur();
    });
    const data = term.onData?.((d) => guard.data(d));
    if (data) this._removers.push(() => data.dispose());
  }

  get composing() {
    return this._guard?.composing ?? false;
  }

  dispose() {
    for (const remove of this._removers.splice(0)) remove();
  }
}

/**
 * Install the guard on a terminal, once, right after `term.open(container)`.
 * Returns null, touching nothing, on macOS and on a terminal that has the
 * macOS inline IME (`hangulImeFor`). `defer` replaces setTimeout(fn, 0)
 * (tests replay xterm's timeouts and the guard's in one queue).
 */
export function installImeCompositionGuard(term, container, { mac = isMac, defer = null } = {}) {
  if (mac || !term || !container) return null;
  if (hangulImeFor(term)) return null;
  const existing = installed.get(term);
  if (existing) return existing;
  const addon = new ImeCompositionGuardAddon(container, defer);
  term.loadAddon(addon);
  installed.set(term, addon);
  return addon;
}

/** The guard installed on `term`, or null (always null on macOS). */
export function imeCompositionGuardFor(term) {
  return (term && installed.get(term)) || null;
}

export default { createImeCompositionGuard, installImeCompositionGuard, imeCompositionGuardFor };
