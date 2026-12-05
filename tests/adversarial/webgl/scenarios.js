/**
 * What a user does that makes WebGL contexts come and go, run against a model
 * browser (`harness.js`). Each scenario takes `{ registryUrl, engine }`, so
 * the same steps can be run against any version of `terminalRegistry.js`, and
 * returns plain numbers for the caller to judge.
 *
 * The first two are the real-app check of 2026-10-04 on macOS: pane A shows
 * one idle terminal while pane B switches between three tabs, 20 times as
 * fast as possible, then 20 times a second apart. The registry of that day
 * took pane A's context both times.
 */
import { openModel, settle } from './harness.js';

/** Every renderer the model ever made: frames drawn wrong after an atlas merge. */
function rendererDefects(app) {
  let staleFrames = 0;
  let blankRowFrames = 0;
  for (const r of app.world.renderers) {
    staleFrames += r.staleFrames;
    blankRowFrames += r.blankRowFrames;
  }
  return { staleFrames, blankRowFrames };
}

function evictionSummary(app) {
  return {
    evictions: app.engine.evictions.length,
    evictedOnScreen: app.evictionsOnScreen().map((e) => e.tabId),
    evictedLive: app.engine.evictions.filter((e) => !e.alreadyLost).map((e) => e.tabId),
  };
}

/**
 * Pane A shows one terminal and is left alone — unfocused, no output, so it
 * never draws. Pane B, focused, switches between three tabs 20 times.
 */
export async function idlePaneWhileTabsSwitch({ registryUrl, engine = 'webkit', paced = false }) {
  const app = await openModel({ registryUrl, engine });
  try {
    const A = app.pane();
    const B = app.pane();
    A.show('A');
    await app.run(200);
    app.focus(B);
    for (const tab of ['B1', 'B2', 'B3', 'B1']) {
      B.show(tab);
      await app.run(800);
    }
    await app.run(5000);
    const createdBefore = app.engine.created;
    const order = ['B2', 'B3', 'B1'];
    for (let i = 0; i < 20; i++) {
      B.show(order[i % 3]);
      if (paced) await app.run(1000);
      else await settle();
    }
    // Long enough for any loss to surface: the queued lost event, addon-webgl's
    // 3 s wait, and the registry's retries.
    await app.run(15000);
    return {
      ...evictionSummary(app),
      createdBySwitching: app.engine.created - createdBefore,
      onScreenWithoutWebgl: app.onScreenWithoutWebgl(),
      stats: app.reg.getGpuStats(),
    };
  } finally {
    await app.dispose();
  }
}

/**
 * Two groups of two panes each; switching groups unmounts one group's panes
 * and mounts the other's, 20 times as fast as possible, then 20 times 300 ms
 * apart.
 */
export async function groupSwitches({ registryUrl, engine = 'webkit' }) {
  const app = await openModel({ registryUrl, engine });
  try {
    const groups = [
      [app.pane(), app.pane()],
      [app.pane(), app.pane()],
    ];
    const tabs = [
      ['G1a', 'G1b'],
      ['G2a', 'G2b'],
    ];
    const showGroup = (g) => {
      for (const pane of groups[1 - g]) pane.unmount();
      groups[g].forEach((pane, i) => pane.show(tabs[g][i]));
      app.focus(groups[g][0]);
    };
    showGroup(0);
    await app.run(500);
    showGroup(1);
    await app.run(500);
    const createdBefore = app.engine.created;
    for (let i = 0; i < 20; i++) {
      showGroup(i % 2);
      await settle();
    }
    for (let i = 0; i < 20; i++) {
      showGroup(i % 2);
      await app.run(300);
    }
    await app.run(15000);
    return {
      ...evictionSummary(app),
      createdBySwitching: app.engine.created - createdBefore,
      onScreenWithoutWebgl: app.onScreenWithoutWebgl(),
      stats: app.reg.getGpuStats(),
    };
  } finally {
    await app.dispose();
  }
}

/**
 * Twenty terminals shown one after another in one pane, twice round —
 * optionally with pane A idle beside it. Past sixteen, every new context
 * pushes another out; it must be one nobody is looking at.
 */
export async function twentyThroughOnePane({ registryUrl, engine = 'webkit', idlePane = false, gc = false }) {
  const app = await openModel({ registryUrl, engine });
  try {
    if (idlePane) {
      app.pane().show('A');
      await app.run(200);
    }
    const P = app.pane();
    app.focus(P);
    const shownWithoutWebgl = [];
    for (let round = 0; round < 2; round++) {
      for (let i = 1; i <= 20; i++) {
        const tab = `T${i}`;
        P.show(tab);
        await settle();
        // The pane fits it and the browser paints it now: WebGL or not.
        if (!app.hasLiveWebgl(tab)) shownWithoutWebgl.push(`${tab}@${round}`);
        await app.run(500);
        if (gc) app.engine.gc();
      }
    }
    await app.run(15000);
    return {
      ...evictionSummary(app),
      created: app.engine.created,
      shownWithoutWebgl,
      onScreenWithoutWebgl: app.onScreenWithoutWebgl(),
      slotsHeld: app.engine.slotsHeld,
      stats: app.reg.getGpuStats(),
    };
  } finally {
    await app.dispose();
  }
}

/**
 * Terminals opened, some closed, more opened — the closed ones' contexts are
 * lost on purpose, and in WebKit they keep their slots until collected. Pane A
 * sits idle throughout.
 */
export async function closeAndReopenBesideIdlePane({ registryUrl, engine = 'webkit' }) {
  const app = await openModel({ registryUrl, engine });
  try {
    app.pane().show('A');
    await app.run(200);
    const B = app.pane();
    app.focus(B);
    for (let i = 1; i <= 12; i++) {
      B.show(`T${i}`);
      await app.run(400);
    }
    for (let i = 1; i <= 8; i++) {
      await app.close(`T${i}`);
      await app.run(200);
    }
    for (let i = 13; i <= 24; i++) {
      B.show(`T${i}`);
      await app.run(400);
    }
    await app.run(15000);
    return {
      ...evictionSummary(app),
      onScreenWithoutWebgl: app.onScreenWithoutWebgl(),
      stats: app.reg.getGpuStats(),
    };
  } finally {
    await app.dispose();
  }
}

/**
 * The glyph atlas merges pages twice while two terminals are on screen and
 * two more are hidden; then the hidden ones are shown.
 */
export async function atlasMerges({ registryUrl, engine = 'webkit' }) {
  const app = await openModel({ registryUrl, engine });
  try {
    const A = app.pane();
    const B = app.pane();
    A.show('A');
    app.focus(B);
    for (const tab of ['B1', 'B2', 'B3']) {
      B.show(tab);
      await app.run(400);
    }
    await app.run(1500);
    const createdBefore = app.engine.created;
    const atlas = app.world.atlas;
    atlas.merge();
    await settle();
    await app.run(300);
    app.world.atlas.merge();
    await settle();
    await app.run(1500);
    const createdByMerges = app.engine.created - createdBefore;
    const flagStuckAfterMerges = Boolean(app.world.atlas && app.world.atlas._requestClearModel);
    // The terminals that were hidden through both merges come back.
    for (const tab of ['B1', 'B2', 'B3']) {
      B.show(tab);
      await app.run(400);
    }
    await app.run(1500);
    return {
      createdByMerges,
      createdByShowingAfter: app.engine.created - createdBefore - createdByMerges,
      flagStuckAfterMerges,
      ...rendererDefects(app),
      onScreenWithoutWebgl: app.onScreenWithoutWebgl(),
      ...evictionSummary(app),
      stats: app.reg.getGpuStats(),
    };
  } finally {
    await app.dispose();
  }
}

/**
 * A context lost under a terminal: on screen (a GPU reset), and hidden (an
 * eviction) and shown again inside addon-webgl's 3 s wait.
 */
export async function lostContexts({ registryUrl, engine = 'webkit' }) {
  const app = await openModel({ registryUrl, engine });
  try {
    const P = app.pane();
    app.focus(P);
    P.show('L1');
    await app.run(500);
    P.show('L2');
    await app.run(500);

    const lose = (tab) => app.contextOf(tab)?.getExtension('WEBGL_lose_context').loseContext();
    lose('L2');
    const visibleTimeline = [];
    for (let t = 0; t < 8000; t += 500) {
      await app.run(500);
      visibleTimeline.push(app.hasLiveWebgl('L2'));
    }
    const visibleBackAfterMs = (visibleTimeline.indexOf(true) + 1) * 500;

    // L1 is hidden; whatever it holds is lost, then it is shown 1 s later.
    const hiddenHeldContext = Boolean(app.contextOf('L1'));
    if (hiddenHeldContext) lose('L1');
    await app.run(1000);
    P.show('L1');
    await settle();
    const hiddenOnWebglWhenShown = app.hasLiveWebgl('L1');
    await app.run(6000);
    return {
      visibleBackAfterMs: visibleTimeline.includes(true) ? visibleBackAfterMs : null,
      hiddenHeldContext,
      hiddenOnWebglWhenShown,
      onScreenWithoutWebgl: app.onScreenWithoutWebgl(),
      stats: app.reg.getGpuStats(),
    };
  } finally {
    await app.dispose();
  }
}

/**
 * A `WeakRef` that can be told its target is gone independently of whether
 * anything would actually collect it — modelling the gap between
 * JavaScriptCore, which clears a `WeakRef` at the end of marking, and WebKit,
 * which frees the context's slot only later, when the sweeper destroys it.
 * `drift()` clears every instance made so far, as if marking had finished
 * while every one of their slots was still held.
 */
class MarkedWeakRef {
  constructor(target) {
    this._target = target;
    this._cleared = false;
    MarkedWeakRef.instances.push(this);
  }
  deref() {
    return this._cleared ? undefined : this._target;
  }
  static instances = [];
  static drift() {
    for (const ref of MarkedWeakRef.instances) ref._cleared = true;
  }
}

/**
 * Pane A shows one idle terminal — drawn once, then never focused or printed
 * to again. Pane B, focused, holds thirteen more (fourteen contexts: nowhere
 * near the cap), then closes twelve of them — lost on purpose, so WebKit
 * keeps their slots until its sweeper runs — and opens three more.
 *
 * M2: the registry judges whether it is near the cap partly from `lingering`,
 * a count of just-released contexts kept with `WeakRef`. With `drift: true`,
 * those refs report cleared before WebKit's sweeper actually frees their
 * slots — exactly the JavaScriptCore/WebKit gap above — so the registry can
 * undercount and skip drawing the screen first. Without the fix, the next
 * context made then evicts A, the least recently drawn context in the real
 * engine, even though A is on screen and nothing the user did touched it.
 * `drift: false` is the control: with no gap in the count, A was never at
 * risk, fixed or not.
 */
export async function weakrefDriftBesideIdlePane({ registryUrl, drift = true }) {
  const RealWeakRef = globalThis.WeakRef;
  MarkedWeakRef.instances = [];
  globalThis.WeakRef = MarkedWeakRef;
  const app = await openModel({ registryUrl, engine: 'webkit' });
  try {
    const A = app.pane();
    A.show('A');
    await app.run(200);
    const B = app.pane();
    app.focus(B);
    for (let i = 1; i <= 13; i++) {
      B.show(`T${i}`);
      await app.run(300);
    }
    for (let i = 1; i <= 12; i++) {
      await app.close(`T${i}`);
      await app.run(100);
    }
    if (drift) MarkedWeakRef.drift();
    for (const tab of ['NEW1', 'NEW2', 'NEW3']) {
      B.show(tab);
      await app.run(300);
    }
    await app.run(8000);
    return {
      ...evictionSummary(app),
      idlePaneLiveWebgl: app.hasLiveWebgl('A'),
      onScreenWithoutWebgl: app.onScreenWithoutWebgl(),
      stats: app.reg.getGpuStats(),
    };
  } finally {
    await app.dispose();
    globalThis.WeakRef = RealWeakRef;
  }
}

/** Eighteen panes on screen at once: sixteen get WebGL, two wait; closing two hands theirs on. */
export async function eighteenOnScreen({ registryUrl, engine = 'webkit' }) {
  const app = await openModel({ registryUrl, engine });
  try {
    const panes = Array.from({ length: 18 }, () => app.pane());
    panes.forEach((pane, i) => pane.show(`S${i + 1}`));
    await settle();
    await app.run(1000);
    const withWebgl = app.onScreenTabs().filter((tab) => app.hasLiveWebgl(tab)).length;
    await app.close('S1');
    await app.close('S2');
    await app.run(3000);
    return {
      withWebgl,
      waiting: 18 - withWebgl,
      onScreenWithoutWebglAfterClosingTwo: app.onScreenWithoutWebgl(),
      ...evictionSummary(app),
    };
  } finally {
    await app.dispose();
  }
}

// ---- B10-A: a terminal hidden for five minutes gives its renderer back -----
//
// The minutes pass with `wait` — timers only, nothing drawn — so the release
// must come from the registry's own wake timer, and an idle pane on screen is
// at its most exposed. Run against a registry without the rule, nothing is
// ever released and the counts below say so.

/** The registry's threshold, or five minutes for a registry that has none. */
function hiddenReleaseMsOf(app) {
  return app.reg.terminalLab?.hiddenReleaseMs ?? 300000;
}

function gpuCounts(app) {
  const { releasedHidden = 0, live, hidden, released } = app.reg.getGpuStats();
  return { releasedHidden, live, hidden, released };
}

/**
 * Pane A idle, pane B shows B1..B4 in turn: B1..B3 hidden half a second
 * apart. Nobody touches anything; then B1 comes back, and B4 — hidden then —
 * is aged by the lab.
 */
export async function hiddenReleaseByTimers({ registryUrl, engine = 'webkit' }) {
  const app = await openModel({ registryUrl, engine });
  try {
    const lab = app.reg.terminalLab;
    const T = hiddenReleaseMsOf(app);
    app.pane().show('A');
    await app.run(200);
    const B = app.pane();
    app.focus(B);
    for (const tab of ['B1', 'B2', 'B3', 'B4']) {
      B.show(tab);
      await app.run(500);
    }
    const hidden = ['B1', 'B2', 'B3'];
    const hiddenSince = Object.fromEntries(hidden.map((tab) => [tab, lab.rendererInfo(tab)?.hiddenSince ?? null]));
    const snapshot = () => ({ ...gpuCounts(app), withWebgl: hidden.filter((tab) => app.hasLiveWebgl(tab)) });
    const heldBefore = snapshot();
    // Measured from the first hide, so no frame is involved: timers alone.
    const firstHide = app.time.now() - 1500;
    await app.waitUntil((hiddenSince.B1 ?? firstHide) + T - 1000);
    const oneSecondShort = snapshot();
    await app.waitUntil((hiddenSince.B1 ?? firstHide) + T);
    const atFirstDue = snapshot();
    await app.waitUntil((hiddenSince.B3 ?? firstHide + 1000) + T);
    const atLastDue = snapshot();
    const releasedInfo = lab.rendererInfo('B1');

    const createdBefore = app.engine.created;
    B.show('B1');
    await settle();
    const backOnWebgl = app.hasLiveWebgl('B1');
    const backInfo = lab.rendererInfo('B1');
    const createdByShow = app.engine.created - createdBefore;
    await app.run(500);
    const agedByLab = lab.ageHidden ? await lab.ageHidden(T) : null;
    const releasedByLabAfter = lab.releaseHiddenRenderers();
    await app.run(15000);
    return {
      heldBefore,
      oneSecondShort,
      atFirstDue,
      atLastDue,
      releasedInfo,
      backOnWebgl,
      backInfo,
      createdByShow,
      agedByLab,
      releasedByLabAfter,
      onScreen: app.onScreenTabs().length,
      ...evictionSummary(app),
      onScreenWithoutWebgl: app.onScreenWithoutWebgl(),
      stats: app.reg.getGpuStats(),
    };
  } finally {
    await app.dispose();
  }
}

/**
 * F1 and F2 are each shown for 100 ms every four minutes, for half an hour —
 * never five minutes hidden on end — then left alone for five minutes.
 */
export async function flappingHiddenTerminals({ registryUrl, engine = 'webkit' }) {
  const app = await openModel({ registryUrl, engine });
  try {
    const lab = app.reg.terminalLab;
    const T = hiddenReleaseMsOf(app);
    const CYCLE = 4 * 60000;
    app.pane().show('A');
    await app.run(200);
    const B = app.pane();
    app.focus(B);
    for (const tab of ['F1', 'F2', 'M']) {
      B.show(tab);
      await app.run(500);
    }
    const before = { ...gpuCounts(app), created: app.engine.created };
    const notClearedOnShow = [];
    const notRestartedOnHide = [];
    let shows = 0;
    const end = app.time.now() + 30 * 60000;
    while (app.time.now() + CYCLE <= end) {
      await app.wait(CYCLE - 200);
      for (const tab of ['F1', 'F2', 'M']) {
        const previous = B.tabId;
        B.show(tab);
        if (lab.rendererInfo(previous)?.hiddenSince !== app.time.now()) notRestartedOnHide.push(`${previous}@${shows}`);
        if (lab.rendererInfo(tab)?.hiddenSince !== null) notClearedOnShow.push(`${tab}@${shows}`);
        shows += 1;
        if (tab !== 'M') await app.run(100);
        else await settle();
      }
    }
    await app.waitUntil(end);
    const after = { ...gpuCounts(app), created: app.engine.created };
    await app.wait(T);
    const leftAlone = gpuCounts(app);
    return {
      shows,
      createdByFlapping: after.created - before.created,
      releasedByFlapping: after.released - before.released,
      releasedHiddenByFlapping: after.releasedHidden - before.releasedHidden,
      liveAfterFlapping: after.live,
      notClearedOnShow,
      notRestartedOnHide,
      releasedWhenLeftAlone: leftAlone.releasedHidden - after.releasedHidden,
      ...evictionSummary(app),
      onScreenWithoutWebgl: app.onScreenWithoutWebgl(),
      stats: app.reg.getGpuStats(),
    };
  } finally {
    await app.dispose();
  }
}

/**
 * Pane A idle beside pane B, which holds fourteen tabs; thirteen are hidden
 * past five minutes and give their contexts back (WebKit keeps the slots: no
 * collector here). Then pane B switches twenty times among ten of those —
 * each shown once fresh, then again within the five minutes.
 */
export async function agedTabsBesideIdlePane({ registryUrl, engine = 'webkit', paced = false }) {
  const app = await openModel({ registryUrl, engine });
  try {
    const T = hiddenReleaseMsOf(app);
    app.pane().show('A');
    await app.run(200);
    const B = app.pane();
    app.focus(B);
    const tabs = Array.from({ length: 14 }, (_, i) => `B${i + 1}`);
    for (const tab of tabs) {
      B.show(tab);
      await app.run(300);
    }
    await app.wait(T + 1000);
    const afterAging = { ...gpuCounts(app), slotsHeld: app.engine.slotsHeld };
    const createdBefore = app.engine.created;
    const shows = [];
    const shownWithoutWebgl = [];
    for (let i = 0; i < 20; i++) {
      const tab = tabs[i % 10];
      const created = app.engine.created;
      B.show(tab);
      await settle();
      shows.push({ tab, created: app.engine.created - created });
      for (const onScreen of app.onScreenTabs()) if (!app.hasLiveWebgl(onScreen)) shownWithoutWebgl.push(`${onScreen}@${i}`);
      if (paced) await app.run(1000);
    }
    await app.run(15000);
    return {
      afterAging,
      firstShows: shows.slice(0, 10).map((s) => s.created),
      repeatShows: shows.slice(10).map((s) => s.created),
      createdBySwitching: app.engine.created - createdBefore,
      shownWithoutWebgl,
      idlePaneLiveWebgl: app.hasLiveWebgl('A'),
      ...evictionSummary(app),
      onScreenWithoutWebgl: app.onScreenWithoutWebgl(),
      stats: app.reg.getGpuStats(),
    };
  } finally {
    await app.dispose();
  }
}

/**
 * The two groups of `groupSwitches`. The hidden group ages past five minutes,
 * ten switches as fast as they come; it ages again, ten more 300 ms apart.
 */
export async function groupSwitchesAfterAging({ registryUrl, engine = 'webkit' }) {
  const app = await openModel({ registryUrl, engine });
  try {
    const lab = app.reg.terminalLab;
    const T = hiddenReleaseMsOf(app);
    const groups = [
      [app.pane(), app.pane()],
      [app.pane(), app.pane()],
    ];
    const tabs = [
      ['G1a', 'G1b'],
      ['G2a', 'G2b'],
    ];
    const showGroup = (g) => {
      for (const pane of groups[1 - g]) pane.unmount();
      groups[g].forEach((pane, i) => pane.show(tabs[g][i]));
      app.focus(groups[g][0]);
    };
    showGroup(0);
    await app.run(500);
    showGroup(1);
    await app.run(500);
    const createdBefore = app.engine.created;
    const switches = [];
    const switchTo = async (g, paced) => {
      const withoutRenderer = tabs[g].filter((tab) => !lab.rendererInfo(tab)?.hasGpu).length;
      const created = app.engine.created;
      showGroup(g);
      await settle();
      switches.push({
        group: g,
        withoutRenderer,
        created: app.engine.created - created,
        withoutWebgl: tabs[g].filter((tab) => !app.hasLiveWebgl(tab)),
      });
      if (paced) await app.run(300);
    };
    await app.wait(T + 1000);
    const releasedByFirstAging = gpuCounts(app).releasedHidden;
    for (let i = 0; i < 10; i++) await switchTo(i % 2, false);
    await app.wait(T + 1000);
    const releasedBySecondAging = gpuCounts(app).releasedHidden - releasedByFirstAging;
    for (let i = 0; i < 10; i++) await switchTo(i % 2, true);
    await app.run(15000);
    return {
      releasedByFirstAging,
      releasedBySecondAging,
      switches,
      shownWithoutRenderer: switches.reduce((n, s) => n + s.withoutRenderer, 0),
      createdBySwitching: app.engine.created - createdBefore,
      ...evictionSummary(app),
      onScreenWithoutWebgl: app.onScreenWithoutWebgl(),
      stats: app.reg.getGpuStats(),
    };
  } finally {
    await app.dispose();
  }
}

/**
 * `twentyThroughOnePane` beside idle pane A, three rounds, every hidden
 * renderer aged out between rounds — so past the cap, every show is a new
 * context while the lost ones still hold WebKit slots.
 */
export async function twentyThroughOnePaneWithAging({ registryUrl, engine = 'webkit', rounds = 3 }) {
  const app = await openModel({ registryUrl, engine });
  try {
    const T = hiddenReleaseMsOf(app);
    app.pane().show('A');
    await app.run(200);
    const P = app.pane();
    app.focus(P);
    const shownWithoutWebgl = [];
    const agings = [];
    for (let round = 0; round < rounds; round++) {
      for (let i = 1; i <= 20; i++) {
        const tab = `T${i}`;
        P.show(tab);
        await settle();
        for (const onScreen of [tab, 'A']) if (!app.hasLiveWebgl(onScreen)) shownWithoutWebgl.push(`${onScreen}@${round}`);
        await app.run(500);
      }
      const held = gpuCounts(app);
      await app.wait(T + 1000);
      const aged = gpuCounts(app);
      agings.push({ heldHidden: held.hidden, released: aged.releasedHidden - held.releasedHidden, live: aged.live, hidden: aged.hidden });
    }
    await app.run(15000);
    return {
      agings,
      onScreen: app.onScreenTabs().length,
      created: app.engine.created,
      shownWithoutWebgl,
      ...evictionSummary(app),
      onScreenWithoutWebgl: app.onScreenWithoutWebgl(),
      stats: app.reg.getGpuStats(),
    };
  } finally {
    await app.dispose();
  }
}
