/**
 * One clock for everything that shows how many minutes something has lasted
 * (bundle 3, U5-F2): the TERMINALS rows' "Working 3m", "Idle 12m".
 *
 * One timer, whatever the number of subscribers, that always fires at the
 * next minute of the wall clock (hh:mm:00) — and, since the sleep fix below,
 * every MINUTE_CHECK_MS on the way there — so every row that shows a time
 * moves on at the same moment rather than each on its own schedule; and no
 * timer at all while nobody subscribes. It tells its subscribers once a
 * minute and never more often: a time is shown in whole minutes
 * (`elapsedLabel`, terminalStatus.js), and redrawing a row every second to
 * show the same text would be cost with nothing to show for it.
 *
 * Shaped for React's `useSyncExternalStore` (useMinuteNow.js): `subscribe`
 * and `getSnapshot` are fixed functions, and the snapshot is the number of
 * the current minute — the same number however often it is read within one,
 * so a render never sees it change under it, and a new one only at a minute's
 * boundary. Subscribers are counted one per `subscribe` call, the same
 * function twice counting twice, and each unsubscribe counts once however
 * often it is called.
 *
 * Catching up after a sleep (follow-up item 4, after v0.40.0; A-R5). A timer
 * does not run while the computer sleeps or while WebKit or WebView2 throttle
 * a page that is not in front; after it, the timer fires only when its own
 * delay is up, so a row went on saying "Working 3m" for up to a minute after
 * a wake that had moved the wall clock on by hours. So, while anyone
 * subscribes:
 *
 * - the clock listens for the page coming back — the document's
 *   `visibilitychange` (to visible), the window's `focus` and `pageshow` —
 *   and on each reads the wall clock again at once and sets its one timer
 *   afresh. Whether WKWebView and WebView2 send any of them on a wake is not
 *   known (docs/guide/knowing-what-every-terminal-is-doing.md H31, WINDOWS_VERIFICATION V83), hence also:
 * - the timer is set for the next minute's start or MINUTE_CHECK_MS (10 s),
 *   whichever comes first, so a missed minute is seen within 10 s of the
 *   timer running again, whatever the engine sends.
 *
 * Either way subscribers are told only when the minute has changed since
 * they were last told, so a row is still redrawn at most once a minute: a
 * check that finds the same minute tells nobody and costs one timeout. The
 * window's `focus` is listened to without capture, so it is the window's
 * own, not every element's. The listeners come with the first subscriber
 * and go with the last; creating a clock adds none.
 *
 * Pure apart from the timer and those listeners: the clock, the timer
 * functions and the event targets are handed in, so the suites drive time
 * and wakes themselves.
 */

export const MINUTE_MS = 60 * 1000;

/**
 * How often the clock looks at the wall clock while anyone subscribes, at
 * the longest (A-R5): a minute missed in a sleep or a throttled timer is
 * shown within this long of the timer running again.
 */
export const MINUTE_CHECK_MS = 10 * 1000;

/** The number of the minute `t` (ms on the wall clock) falls in. */
const minuteOf = (t) => Math.floor(t / MINUTE_MS);

/** How long from `t` to the start of the next minute: (0, MINUTE_MS]. */
export function msToNextMinute(t) {
  const into = ((t % MINUTE_MS) + MINUTE_MS) % MINUTE_MS;
  return MINUTE_MS - into;
}

/** How long from `t` to the clock's next look: the next minute's start, or MINUTE_CHECK_MS if sooner. */
export function msToNextCheck(t) {
  return Math.min(msToNextMinute(t), MINUTE_CHECK_MS);
}

/**
 * A minute clock. `now` reads the wall clock (`Date.now` by default);
 * `setTimeout` and `clearTimeout` are the timer's (the global ones by
 * default, looked up when used). `events` is `{ doc, win }`, what the clock
 * listens on for the page coming back (the global `document` and `window` by
 * default, looked up as the first subscriber comes, never when the clock is
 * made). Returns `{ subscribe, getSnapshot, getServerSnapshot, now }`.
 */
export function createMinuteClock({ now = () => Date.now(), setTimeout: set, clearTimeout: clear, events } = {}) {
  const setTimer = set ?? ((fn, ms) => globalThis.setTimeout(fn, ms));
  const clearTimer = clear ?? ((id) => globalThis.clearTimeout(id));
  const subscribers = new Set();
  let timer = null;
  let shown = null;
  /** The `{ doc, win }` listened on while anyone subscribes, else null. */
  let listening = null;

  function schedule() {
    timer = setTimer(tick, msToNextCheck(now()));
  }

  /** The page came back: read the wall clock now, and set the one timer afresh. */
  function catchUp() {
    if (subscribers.size === 0) return;
    if (timer !== null) clearTimer(timer);
    tick();
  }

  // Hidden is not coming back: the timer may be held back from then on.
  const onVisibility = () => {
    if (listening?.doc?.visibilityState !== 'hidden') catchUp();
  };

  function listen() {
    const { doc, win } = events ?? { doc: globalThis.document, win: globalThis.window };
    listening = { doc, win };
    doc?.addEventListener?.('visibilitychange', onVisibility);
    win?.addEventListener?.('focus', catchUp);
    win?.addEventListener?.('pageshow', catchUp);
  }

  function unlisten() {
    const { doc, win } = listening ?? {};
    listening = null;
    doc?.removeEventListener?.('visibilitychange', onVisibility);
    win?.removeEventListener?.('focus', catchUp);
    win?.removeEventListener?.('pageshow', catchUp);
  }

  function tick() {
    timer = null;
    const minute = minuteOf(now());
    // Set again before anyone hears of it, so that a subscriber leaving
    // while it is told — the last one — stops the clock it just set.
    if (subscribers.size > 0) schedule();
    // A check within the same minute, a timer that came early (the wall
    // clock was set back, a timer's rounding), or a catch-up that finds the
    // minute it last told of: nobody is told, and the timer is set again.
    if (minute === shown) return;
    shown = minute;
    for (const entry of [...subscribers]) if (subscribers.has(entry)) entry.listener();
  }

  function subscribe(listener) {
    const entry = { listener };
    subscribers.add(entry);
    if (listening === null) listen();
    if (timer === null) {
      shown = minuteOf(now());
      schedule();
    }
    return () => {
      if (!subscribers.delete(entry)) return;
      if (subscribers.size > 0) return;
      unlisten();
      if (timer !== null) {
        clearTimer(timer);
        timer = null;
      }
    };
  }

  const getSnapshot = () => minuteOf(now());

  return Object.freeze({
    subscribe,
    getSnapshot,
    // The server render (and the render suite's `renderToString`) reads the
    // same clock: there is nothing else to read, and no subscriber there.
    getServerSnapshot: getSnapshot,
    now: () => now(),
  });
}

/** The app's minute clock: every line that shows a time listens to this one. */
export const minuteClock = createMinuteClock();
