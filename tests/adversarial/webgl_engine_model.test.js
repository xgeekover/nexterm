/**
 * The real `terminalRegistry.js`, driven like the app drives it, against a
 * model of each engine's WebGL context cap (`webgl/engines.js`: WebKit's and
 * Chromium's rules, with the source they come from).
 *
 * Why a model: what decides which terminal goes blank is the engine's choice
 * of whom to push out, and no test that runs in Node has an engine. The
 * real-app check on macOS (2026-10-04) found what the headless Chromium lab
 * could not: pane A showing one idle terminal, pane B switching between three
 * tabs 20 times — fast, or a second apart — and pane A's context was pushed
 * out both times, blank for about four seconds. That registry gave a terminal
 * a context only while on screen, so every switch made one; WebKit keeps a
 * context lost on purpose in its count until garbage collection, and pushes
 * out the context that has gone longest without drawing — an unfocused, idle
 * terminal draws nothing.
 *
 * The same scenarios (`webgl/scenarios.js`) run against that registry push
 * pane A out in all four WebKit scenarios with an idle pane (fast switches,
 * paced switches, twenty terminals through one pane, close and reopen), make
 * a context on every switch, and four contexts for two atlas merges. Here
 * they must do none of that, on either engine.
 */
import { register } from 'node:module';
import { describe, test, assert } from '../e2e/harness/testFramework.js';
import { WebKitEngine, ChromiumEngine } from './webgl/engines.js';
import {
  idlePaneWhileTabsSwitch,
  groupSwitches,
  twentyThroughOnePane,
  closeAndReopenBesideIdlePane,
  weakrefDriftBesideIdlePane,
  atlasMerges,
  lostContexts,
  eighteenOnScreen,
  hiddenReleaseByTimers,
  flappingHiddenTerminals,
  agedTabsBesideIdlePane,
  groupSwitchesAfterAging,
  twentyThroughOnePaneWithAging,
} from './webgl/scenarios.js';

// Every `@xterm/*` import of the registry resolves to the double.
register('./webgl/loader.mjs', import.meta.url);

const registryUrl = new URL('../../src/components/terminal/terminalRegistry.js', import.meta.url).href;
const ENGINES = ['webkit', 'chromium'];

/** The registry warns when WebGL is unavailable; the model makes that happen on purpose. */
async function quietly(fn) {
  const { warn, log } = console;
  console.warn = () => {};
  console.log = () => {};
  try {
    return await fn();
  } finally {
    console.warn = warn;
    console.log = log;
  }
}

describe('WebGL engine model: the rules it follows', () => {
  const timers = { setTimeout: (fn) => fn() };

  test('WM-01: WebKit recycles the context drawn longest ago, and a lost one keeps its slot', () => {
    const engine = new WebKitEngine({ timers, describeOwner: (o) => ({ tabId: o }) });
    const contexts = Array.from({ length: 16 }, (_, i) => engine.create(`t${i}`));
    engine.draw(contexts[0]); // t0 drew last: t1 is now the one drawn longest ago
    contexts[5].getExtension('WEBGL_lose_context').loseContext();
    assert.equal(engine.slotsHeld, 16, 'lost on purpose, still counted');
    engine.create('t16');
    assert.deepEqual(engine.evictions.map((e) => e.tabId), ['t1'], 'not t0: drawing made it recent');
    assert.equal(contexts[1].isContextLost(), true);
    contexts[5].collectable = true;
    engine.gc();
    assert.equal(engine.slotsHeld, 15, 'collected: the slot comes back');
  });

  test('WM-02: Chromium loses the least recently flushed, and a lost one frees its slot at once', () => {
    const engine = new ChromiumEngine({ timers, describeOwner: (o) => ({ tabId: o }) });
    const contexts = Array.from({ length: 16 }, (_, i) => engine.create(`t${i}`));
    engine.draw(contexts[0]);
    engine.create('t16');
    assert.deepEqual(engine.evictions.map((e) => e.tabId), ['t0'], 'a draw alone is not a flush');
    engine.draw(contexts[1]);
    engine.endFrame();
    contexts[2].getExtension('WEBGL_lose_context').loseContext();
    assert.equal(engine.slotsHeld, 15, 'the slot came back at once');
    engine.create('t17');
    engine.create('t18');
    assert.deepEqual(engine.evictions.map((e) => e.tabId), ['t0', 't3'], 't1 was flushed with its frame');
  });
});

describe('WebGL engine model: switching tabs and groups', () => {
  for (const engine of ENGINES) {
    for (const paced of [false, true]) {
      const how = paced ? 'a second apart' : 'as fast as they come';
      test(`WM-03 (${engine}, ${how}): twenty tab switches make no context and push out nobody`, async () => {
        const r = await quietly(() => idlePaneWhileTabsSwitch({ registryUrl, engine, paced }));
        assert.equal(r.createdBySwitching, 0, 'every terminal kept the context it was first shown with');
        assert.deepEqual(r.evictions, 0);
        assert.deepEqual(r.onScreenWithoutWebgl, []);
        assert.equal(r.stats.lost, 0, 'pane A never lost its context');
        assert.equal(r.stats.live, 4, 'A, B1, B2, B3 — one each, hidden or not');
      });
    }

    test(`WM-10 (${engine}): forty group switches, fast and paced, make no context and push out nobody`, async () => {
      const r = await quietly(() => groupSwitches({ registryUrl, engine }));
      assert.equal(r.createdBySwitching, 0);
      assert.equal(r.evictions, 0);
      assert.deepEqual(r.onScreenWithoutWebgl, []);
      assert.equal(r.stats.lost, 0);
    });
  }
});

describe('WebGL engine model: more terminals than contexts', () => {
  for (const engine of ENGINES) {
    for (const idlePane of [false, true]) {
      const beside = idlePane ? ' beside an idle pane' : '';
      test(`WM-04 (${engine}): twenty terminals through one pane${beside}, twice round`, async () => {
        const r = await quietly(() => twentyThroughOnePane({ registryUrl, engine, idlePane }));
        assert.deepEqual(r.evictedOnScreen, [], 'nothing on screen is ever pushed out');
        assert.deepEqual(r.evictedLive, [], 'only contexts NexTerm had already let go');
        assert.deepEqual(r.shownWithoutWebgl, [], 'every terminal is drawn by WebGL from the moment it is shown');
        assert.deepEqual(r.onScreenWithoutWebgl, []);
        assert.equal(r.stats.live, 16, 'the page holds the cap, no more');
        if (engine === 'chromium') assert.equal(r.evictions, 0, 'a context let go frees its slot at once');
        if (idlePane) assert.ok(r.stats.drawnAhead > 0, 'pane A drew ahead of the contexts made near the cap');
      });
    }

    test(`WM-05 (${engine}): closing terminals and opening more beside an idle pane pushes out nothing on screen`, async () => {
      const r = await quietly(() => closeAndReopenBesideIdlePane({ registryUrl, engine }));
      assert.deepEqual(r.evictedOnScreen, []);
      assert.deepEqual(r.evictedLive, []);
      assert.deepEqual(r.onScreenWithoutWebgl, []);
      assert.equal(r.stats.lost, 0);
    });

    test(`WM-06 (${engine}): eighteen on screen — sixteen drawn by WebGL, two wait, closing two hands theirs on`, async () => {
      const r = await quietly(() => eighteenOnScreen({ registryUrl, engine }));
      assert.equal(r.withWebgl, 16);
      assert.equal(r.waiting, 2, 'waiting on the DOM renderer, not evicting each other');
      assert.deepEqual(r.onScreenWithoutWebglAfterClosingTwo, []);
      assert.deepEqual(r.evictedOnScreen, [], 'the closed ones go, not a neighbour');
      assert.deepEqual(r.evictedLive, []);
    });
  }

  test('WM-07 (webkit): the same twenty with the collector running between switches', async () => {
    const r = await quietly(() => twentyThroughOnePane({ registryUrl, engine: 'webkit', idlePane: true, gc: true }));
    assert.deepEqual(r.evictedOnScreen, []);
    assert.deepEqual(r.evictedLive, []);
    assert.deepEqual(r.shownWithoutWebgl, []);
  });

  test('WM-11 (webkit, M2): a WeakRef that clears before its slot is freed must not evict an on-screen idle pane', async () => {
    // Control: no drift in the WeakRef count, so A was never at risk either way.
    const control = await quietly(() => weakrefDriftBesideIdlePane({ registryUrl, drift: false }));
    assert.deepEqual(control.evictedOnScreen, []);
    assert.equal(control.idlePaneLiveWebgl, true);

    // Closing twelve tabs releases twelve contexts together; WebKit keeps every
    // one of their slots until its sweeper runs, but with the drift applied the
    // `lingering` WeakRef count already reads zero right then. Opening three
    // more beside idle pane A must still not push A out.
    const r = await quietly(() => weakrefDriftBesideIdlePane({ registryUrl, drift: true }));
    assert.deepEqual(r.evictedOnScreen, [], 'fails on f8a757d: A, drawn only once, was the oldest context');
    assert.equal(r.idlePaneLiveWebgl, true);
    assert.deepEqual(r.onScreenWithoutWebgl, []);
  });
});

describe('WebGL engine model: an atlas merge and a lost context', () => {
  for (const engine of ENGINES) {
    test(`WM-08 (${engine}): two atlas merges are repaired without a single new context`, async () => {
      const r = await quietly(() => atlasMerges({ registryUrl, engine }));
      assert.equal(r.createdByMerges, 0, 'remaking every renderer would make up to sixteen at once');
      assert.equal(r.createdByShowingAfter, 0, 'the hidden ones kept theirs too');
      assert.equal(r.staleFrames, 0, 'no frame drew from pages or cells as they were before a merge');
      assert.equal(r.blankRowFrames, 0, 'no frame drew part of a cleared model');
      assert.equal(r.flagStuckAfterMerges, false, 'no whole-model rebuild on every frame');
      assert.equal(r.stats.atlasRepairs, 2, 'one repair per merge, however many renderers reported it');
      assert.deepEqual(r.onScreenWithoutWebgl, []);
    });

    test(`WM-09 (${engine}): a lost context comes back — on screen after the backoff, hidden the moment it is shown`, async () => {
      const r = await quietly(() => lostContexts({ registryUrl, engine }));
      assert.equal(r.visibleBackAfterMs, 4000, "addon-webgl's 3 s wait for a restore, then the 1 s retry");
      assert.equal(r.hiddenHeldContext, true, 'the hidden terminal had kept its context');
      assert.equal(r.hiddenOnWebglWhenShown, true, 'not blank for the rest of the 3 s wait');
      assert.deepEqual(r.onScreenWithoutWebgl, []);
    });
  }
});

/**
 * B10-A: a terminal hidden for five minutes on end gives its renderer back
 * and gets a new one when shown. The churn this file guards against must not
 * come back with it: switching makes no context within the five minutes, a
 * terminal shown after them makes exactly one, and nothing on screen — the
 * idle pane least of all — is ever pushed out.
 */
describe('WebGL engine model: hidden for five minutes', () => {
  for (const engine of ENGINES) {
    test(`WM-12 (${engine}): with only timers running, hidden renderers go at five minutes and not a second before`, async () => {
      const r = await quietly(() => hiddenReleaseByTimers({ registryUrl, engine }));
      assert.deepEqual(r.heldBefore.withWebgl, ['B1', 'B2', 'B3'], 'kept while hidden, as WM-03');
      assert.equal(r.heldBefore.hidden, 3);
      assert.equal(r.oneSecondShort.releasedHidden, 0, 'a second short: none');
      assert.deepEqual(r.oneSecondShort.withWebgl, ['B1', 'B2', 'B3']);
      assert.equal(r.atFirstDue.releasedHidden, 1, 'B1 at its five minutes, by the wake timer alone');
      assert.deepEqual(r.atFirstDue.withWebgl, ['B2', 'B3'], 'the others are not due yet');
      assert.equal(r.atLastDue.releasedHidden, 3, 'every hidden renderer');
      assert.equal(r.atLastDue.hidden, 0);
      assert.equal(r.atLastDue.live, 2, 'what is left is what is on screen: A and B4');
      assert.equal(r.releasedInfo.hasGpu, false);
      assert.equal(r.releasedInfo.grid, null);
      assert.deepEqual([r.releasedInfo.cols, r.releasedInfo.rows], [80, 24], 'the terminal itself is untouched');
      assert.equal(r.createdByShow, 1, 'shown again: one context');
      assert.equal(r.backOnWebgl, true, 'drawn by WebGL from the moment it is shown');
      assert.deepEqual(r.backInfo.grid, { cols: r.backInfo.cols, rows: r.backInfo.rows }, 'sized to the terminal');
      assert.equal(r.backInfo.hiddenSince, null);
      assert.equal(r.agedByLab, 1, "the lab's aging goes through the same rule: B4, hidden since B1 came back");
      assert.equal(r.releasedByLabAfter, 0, 'nothing hidden left holding one');
      assert.equal(r.stats.releasedHidden, 4);
      assert.equal(r.stats.live, r.onScreen);
      assert.equal(r.stats.lost, 0);
      assert.deepEqual(r.evictedOnScreen, []);
      assert.deepEqual(r.onScreenWithoutWebgl, []);
    });

    test(`WM-13 (${engine}): shown 100 ms every four minutes for half an hour, nothing is released or made`, async () => {
      const r = await quietly(() => flappingHiddenTerminals({ registryUrl, engine }));
      assert.equal(r.shows, 21, 'seven rounds of F1, F2 and back');
      assert.deepEqual(r.notClearedOnShow, [], 'every show clears hiddenSince');
      assert.deepEqual(r.notRestartedOnHide, [], 'every hide starts the five minutes again');
      assert.equal(r.releasedHiddenByFlapping, 0);
      assert.equal(r.releasedByFlapping, 0);
      assert.equal(r.createdByFlapping, 0, 'no context for any of the 21 shows');
      assert.equal(r.liveAfterFlapping, 4, 'A, M, F1, F2: one each');
      assert.equal(r.releasedWhenLeftAlone, 2, 'control: left alone five minutes, F1 and F2 do go');
      assert.equal(r.evictions, 0);
      assert.deepEqual(r.onScreenWithoutWebgl, []);
    });

    for (const paced of [false, true]) {
      const how = paced ? 'a second apart' : 'as fast as they come';
      test(`WM-14 (${engine}, ${how}): beside an idle pane, twenty switches among aged tabs push out nothing on screen`, async () => {
        const r = await quietly(() => agedTabsBesideIdlePane({ registryUrl, engine, paced }));
        assert.equal(r.afterAging.releasedHidden, 13, 'B1..B13 aged out');
        assert.equal(r.afterAging.live, 2, 'A and B14');
        if (engine === 'webkit') assert.equal(r.afterAging.slotsHeld, 15, 'WebKit, no collector: the thirteen still hold slots');
        assert.deepEqual(r.firstShows, Array(10).fill(1), 'each first show of an aged tab: exactly one context');
        assert.deepEqual(r.repeatShows, Array(10).fill(0), 'shown again within five minutes: none');
        assert.deepEqual(r.evictedOnScreen, [], 'the idle pane is never the one pushed out');
        assert.deepEqual(r.evictedLive, [], 'only contexts NexTerm had already let go');
        assert.deepEqual(r.shownWithoutWebgl, [], 'both panes drawn by WebGL after every switch');
        assert.equal(r.idlePaneLiveWebgl, true);
        assert.deepEqual(r.onScreenWithoutWebgl, []);
        assert.equal(r.stats.lost, 0);
      });
    }

    test(`WM-15 (${engine}): twenty group switches after aging make one context per aged terminal shown, no more`, async () => {
      const r = await quietly(() => groupSwitchesAfterAging({ registryUrl, engine }));
      assert.equal(r.releasedByFirstAging, 2, 'the hidden group aged out');
      assert.equal(r.releasedBySecondAging, 2, 'and again');
      assert.equal(r.shownWithoutRenderer, 4, 'two shows of an aged group, two terminals each');
      assert.equal(r.createdBySwitching, r.shownWithoutRenderer, 'one context per aged terminal shown');
      for (const s of r.switches) {
        assert.equal(s.created, s.withoutRenderer, `group ${s.group}: at most one per terminal per show`);
        assert.deepEqual(s.withoutWebgl, [], `group ${s.group}: drawn by WebGL as it is shown`);
      }
      assert.equal(r.evictions, 0);
      assert.deepEqual(r.onScreenWithoutWebgl, []);
      assert.equal(r.stats.lost, 0);
    });

    test(`WM-16 (${engine}): twenty terminals through one pane beside an idle pane, aged between rounds`, async () => {
      const r = await quietly(() => twentyThroughOnePaneWithAging({ registryUrl, engine }));
      assert.equal(r.agings.length, 3);
      for (const [round, a] of r.agings.entries()) {
        assert.ok(a.heldHidden > 0, `round ${round}: hidden renderers were held`);
        assert.equal(a.released, a.heldHidden, `round ${round}: every one of them aged out`);
        assert.equal(a.hidden, 0);
        assert.equal(a.live, 2, `round ${round}: A and the last one shown`);
      }
      assert.deepEqual(r.evictedOnScreen, [], 'nothing on screen is ever pushed out');
      assert.deepEqual(r.evictedLive, [], 'only contexts NexTerm had already let go');
      assert.deepEqual(r.shownWithoutWebgl, [], 'every terminal, and A, drawn by WebGL from the moment it is shown');
      assert.deepEqual(r.onScreenWithoutWebgl, []);
      assert.equal(r.stats.lost, 0);
      if (engine === 'chromium') assert.equal(r.evictions, 0, 'a context let go frees its slot at once');
    });
  }
});
