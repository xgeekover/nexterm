/**
 * In-app updates, the modes (T-20261219-224308-9456, B7, plan step P3; AC5):
 * src/lib/updateMode.js — what Off, Check and Install do with each install
 * kind and event (`updateActions`), and when the automatic checks run
 * (`createUpdateScheduler`), on a clock the suite moves by hand.
 *
 * The decisions are driven here the way the update store (P4) will drive
 * them: each action is carried out through the run-2 wrappers in src/lib/
 * ipc.js against the browser mock, and what reached it is counted there
 * (`mockBridge.updateRequests`, `updateRestarts`). The mock refuses a
 * download for a kind NexTerm does not update itself before counting it, so
 * "no download" is also read from the actions themselves.
 */
import { describe, test, assert } from '../e2e/harness/testFramework.js';
import {
  CHECK_INTERVAL_MS,
  DEFAULT_UPDATE_MODE,
  FIRST_CHECK_DELAY_MS,
  SYSTEM_CLOCK,
  UPDATE_ACTIONS as A,
  UPDATE_EVENTS as E,
  UPDATE_MODES,
  UPDATE_MODE_OPTIONS,
  checksOnItsOwn,
  createUpdateScheduler,
  isUpdateMode,
  normalizeUpdateMode,
  offerFor,
  updateActions,
} from '../../src/lib/updateMode.js';
import {
  mockBridge,
  updateCheck,
  updateDownload,
  updateErrorCode,
  updateInstallAndRestart,
  updateStatus,
} from '../../src/lib/ipc.js';

const SECOND = 1000;
const HOUR = 60 * 60 * SECOND;

/** A clock moved by hand: timers fire in time order as it is advanced, each awaited with `settle`. */
function manualClock() {
  let now = 0;
  let seq = 0;
  const timers = new Map();
  return {
    now: () => now,
    setTimeout(fn, ms) {
      seq += 1;
      timers.set(seq, { at: now + Math.max(0, Number(ms) || 0), fn, seq });
      return seq;
    },
    clearTimeout(id) {
      timers.delete(id);
    },
    pending: () => timers.size,
    /** Moves time on without firing anything, as a machine asleep does. */
    jump(ms) {
      now += ms;
    },
    async advanceTo(until, settle = async () => {}) {
      for (;;) {
        let next = null;
        for (const [id, t] of timers) {
          if (t.at <= until && (!next || t.at < next.t.at || (t.at === next.t.at && t.seq < next.t.seq))) next = { id, t };
        }
        if (!next) break;
        timers.delete(next.id);
        now = Math.max(now, next.t.at);
        next.t.fn();
        await settle();
      }
      now = Math.max(now, until);
    },
  };
}

/** The kinds, each on the system NexTerm publishes it for (the mock's key follows os and arch). */
const KINDS = {
  app: { os: 'macos', arch: 'aarch64', inApp: true },
  nsis: { os: 'windows', arch: 'x86_64', inApp: true },
  msi: { os: 'windows', arch: 'x86_64', inApp: true },
  appimage: { os: 'linux', arch: 'x86_64', inApp: true },
  deb: { os: 'linux', arch: 'x86_64', inApp: false },
  rpm: { os: 'linux', arch: 'x86_64', inApp: false },
  portable: { os: 'windows', arch: 'x86_64', inApp: false },
  unknown: { os: 'macos', arch: 'aarch64', inApp: false },
};
const IN_APP = Object.keys(KINDS).filter((k) => KINDS[k].inApp);
const MANUAL = Object.keys(KINDS).filter((k) => !KINDS[k].inApp);

const USER_EVENTS = new Set([E.USER_CHECK, E.USER_DOWNLOAD, E.USER_RESTART, E.RESTART_CONFIRMED, E.RESTART_LATER]);

/**
 * NexTerm with the mock as its backend: `kind`, `configured` and `release`
 * set on the mock, the status read once at start, the scheduler started on
 * a manual clock in `mode`, and every action carried out as P4 will.
 */
async function app({ mode, kind = 'app', configured = true, release = { version: '9.9.9' } }) {
  mockBridge.resetUpdates();
  Object.assign(mockBridge.systemInfo, { os: KINDS[kind].os, arch: KINDS[kind].arch });
  mockBridge.updateFacts = { kind, configured };
  mockBridge.updateRelease = release;
  const clock = manualClock();
  const log = [];
  const inflight = new Set();
  let current = mode;
  let status = await updateStatus();

  const perform = async (action, event) => {
    const byUser = event.byUser ?? USER_EVENTS.has(event.type);
    if (action === A.CHECK) {
      try {
        status = await updateCheck();
        await send({ type: E.CHECKED, status, byUser });
      } catch (e) {
        status = await updateStatus();
        await send({ type: E.CHECK_FAILED, code: updateErrorCode(e), byUser });
      }
    } else if (action === A.DOWNLOAD) {
      try {
        status = await updateDownload();
        await send({ type: E.DOWNLOADED, status, byUser });
      } catch (e) {
        status = await updateStatus();
        await send({ type: E.DOWNLOAD_FAILED, code: updateErrorCode(e), byUser });
      }
    } else if (action === A.INSTALL_AND_RESTART) {
      try {
        await updateInstallAndRestart();
      } catch {
        // counted by the mock either way
      }
      status = await updateStatus();
    }
  };

  const send = async (event) => {
    const actions = updateActions(current, status, event);
    log.push({ at: clock.now(), event: event.type, byUser: event.byUser ?? USER_EVENTS.has(event.type), actions: [...actions] });
    for (const action of actions) await perform(action, event);
  };

  const scheduler = createUpdateScheduler({
    mode,
    onCheck: () => {
      const p = send({ type: E.SCHEDULED_CHECK, byUser: false });
      inflight.add(p);
      p.finally(() => inflight.delete(p));
      return p;
    },
  });
  scheduler.start(clock);
  const settle = async () => {
    while (inflight.size) await Promise.all([...inflight]);
  };

  return {
    clock,
    scheduler,
    log,
    send,
    status: () => status,
    setMode: async (next) => {
      current = next;
      scheduler.setMode(next);
      await send({ type: E.MODE_CHANGED, status, byUser: false });
    },
    run: (ms) => clock.advanceTo(clock.now() + ms, settle),
    counts: () => ({ ...mockBridge.updateRequests, restarts: mockBridge.updateRestarts }),
    actions: () => log.flatMap((entry) => entry.actions),
    checksAt: () => log.filter((entry) => entry.event === E.SCHEDULED_CHECK && entry.actions.includes(A.CHECK)).map((entry) => entry.at),
  };
}

/** Puts the mock back as the suites found it. */
async function keepingTheMock(fn) {
  const saved = { os: mockBridge.systemInfo.os, arch: mockBridge.systemInfo.arch };
  try {
    return await fn();
  } finally {
    mockBridge.resetUpdates();
    Object.assign(mockBridge.systemInfo, saved);
  }
}

describe('Updates: the modes, the setting\'s values and the clock (B7, P3)', () => {
  test('UM-01: three modes, Check by default (Q1), labelled Off / Check / Install; only exact values are modes; 30 s, then 24 h (Q3)', () => {
    assert.deepEqual([...UPDATE_MODES], ['off', 'check', 'install']);
    assert.equal(DEFAULT_UPDATE_MODE, 'check');
    assert.deepEqual(UPDATE_MODE_OPTIONS.map((o) => [o.value, o.label]), [['off', 'Off'], ['check', 'Check'], ['install', 'Install']]);
    assert.ok(Object.isFrozen(UPDATE_MODES) && Object.isFrozen(UPDATE_MODE_OPTIONS) && UPDATE_MODE_OPTIONS.every(Object.isFrozen));
    for (const mode of UPDATE_MODES) {
      assert.equal(isUpdateMode(mode), true);
      assert.equal(normalizeUpdateMode(mode), mode);
    }
    for (const odd of ['notify', 'auto', 'Off', 'CHECK', ' install', '', null, undefined, 0, true, {}, ['off']]) {
      assert.equal(isUpdateMode(odd), false, JSON.stringify(odd));
      assert.equal(normalizeUpdateMode(odd), 'check', JSON.stringify(odd));
    }
    assert.deepEqual(UPDATE_MODES.map(checksOnItsOwn), [false, true, true]);
    assert.equal(FIRST_CHECK_DELAY_MS, 30 * SECOND);
    assert.equal(CHECK_INTERVAL_MS, 24 * HOUR);
    assert.equal(offerFor({ in_app: true }), 'download-and-install');
    for (const status of [{ in_app: false }, {}, null]) assert.equal(offerFor(status), 'open-download-page');
  });

  test('UM-02: SYSTEM_CLOCK is the browser\'s timers and Date.now', () => {
    const real = { set: globalThis.setTimeout, clear: globalThis.clearTimeout };
    const calls = [];
    globalThis.setTimeout = (fn, ms) => (calls.push(['set', ms]), 'handle');
    globalThis.clearTimeout = (h) => calls.push(['clear', h]);
    try {
      assert.equal(SYSTEM_CLOCK.setTimeout(() => {}, 1234), 'handle');
      SYSTEM_CLOCK.clearTimeout('handle');
    } finally {
      globalThis.setTimeout = real.set;
      globalThis.clearTimeout = real.clear;
    }
    assert.deepEqual(calls, [['set', 1234], ['clear', 'handle']]);
    const before = Date.now();
    const now = SYSTEM_CLOCK.now();
    assert.ok(now >= before && now <= Date.now());
    assert.ok(Object.isFrozen(SYSTEM_CLOCK));
  });
});

describe('Updates: startup and 48 hours in each mode (AC5)', () => {
  test('UM-03: Off — no update_check at startup or in 48 h, for every kind, and no timer at all; a Check for Updates the user asks for still checks, once (F2)', async () => {
    await keepingTheMock(async () => {
      for (const kind of Object.keys(KINDS)) {
        const nexterm = await app({ mode: 'off', kind });
        assert.equal(nexterm.scheduler.nextCheckAt(), null, `${kind}: a check is due`);
        assert.equal(nexterm.clock.pending(), 0, `${kind}: a timer was set`);
        await nexterm.run(48 * HOUR);
        assert.deepEqual(nexterm.counts(), { check: 0, download: 0, install: 0, restarts: 0 }, kind);
        assert.deepEqual(nexterm.log, [], `${kind}: something was decided on its own`);
        await nexterm.send({ type: E.USER_CHECK });
        assert.deepEqual(nexterm.counts(), { check: 1, download: 0, install: 0, restarts: 0 }, `${kind}: the user's check`);
        assert.deepEqual(nexterm.actions(), [A.CHECK, A.NOTIFY_AVAILABLE], `${kind}: told, never downloaded, in Off`);
        await nexterm.run(48 * HOUR);
        assert.equal(nexterm.counts().check, 1, `${kind}: the user's check started a schedule`);
      }
    });
  });

  test('UM-04: Check — checks 30 s after start and 24 h later, for every kind; a newer version is told each time and never downloaded, installed or restarted', async () => {
    await keepingTheMock(async () => {
      for (const kind of Object.keys(KINDS)) {
        const nexterm = await app({ mode: 'check', kind });
        assert.equal(nexterm.scheduler.nextCheckAt(), 30 * SECOND);
        await nexterm.run(48 * HOUR);
        assert.deepEqual(nexterm.checksAt(), [30 * SECOND, 24 * HOUR + 30 * SECOND], kind);
        assert.deepEqual(nexterm.counts(), { check: 2, download: 0, install: 0, restarts: 0 }, kind);
        assert.equal(nexterm.actions().includes(A.DOWNLOAD), false, `${kind}: a download was decided`);
        assert.equal(nexterm.actions().filter((a) => a === A.NOTIFY_AVAILABLE).length, 2, kind);
        assert.equal(nexterm.status().state, 'available', kind);
        await nexterm.run(24 * HOUR);
        assert.equal(nexterm.counts().check, 3, `${kind}: the third day`);
      }
      // Nothing newer: the checks run and say nothing.
      const quiet = await app({ mode: 'check', kind: 'app', release: null });
      await quiet.run(48 * HOUR);
      assert.equal(quiet.counts().check, 2);
      assert.deepEqual(quiet.actions(), [A.CHECK, A.CHECK]);
    });
  });

  test('UM-05: Install — downloads in the background for the kinds NexTerm updates itself only, then says ready; the others are told as in Check; nothing installs or restarts', async () => {
    await keepingTheMock(async () => {
      for (const kind of IN_APP) {
        const nexterm = await app({ mode: 'install', kind });
        await nexterm.run(48 * HOUR);
        // The second day's check finds the update downloaded and asks nothing.
        assert.deepEqual(nexterm.counts(), { check: 1, download: 1, install: 0, restarts: 0 }, kind);
        assert.deepEqual(nexterm.actions(), [A.CHECK, A.DOWNLOAD, A.NOTIFY_READY], kind);
        assert.equal(nexterm.status().state, 'ready', kind);
      }
      for (const kind of MANUAL) {
        const nexterm = await app({ mode: 'install', kind });
        await nexterm.run(48 * HOUR);
        assert.deepEqual(nexterm.counts(), { check: 2, download: 0, install: 0, restarts: 0 }, kind);
        assert.equal(nexterm.actions().includes(A.DOWNLOAD), false, `${kind}: a download was decided`);
        assert.deepEqual(nexterm.actions(), [A.CHECK, A.NOTIFY_AVAILABLE, A.CHECK, A.NOTIFY_AVAILABLE], kind);
        // Its offer is the download page, also when the user picks it.
        assert.equal(offerFor(nexterm.status()), 'open-download-page');
        await nexterm.send({ type: E.USER_DOWNLOAD });
        assert.equal(nexterm.log.at(-1).actions[0], A.OPEN_DOWNLOAD_PAGE, kind);
        assert.equal(nexterm.counts().download, 0, kind);
      }
      // A build without a key: no check of its own in any mode, the user's still asked (and refused).
      for (const mode of UPDATE_MODES) {
        const unkeyed = await app({ mode, kind: 'app', configured: false });
        await unkeyed.run(48 * HOUR);
        assert.deepEqual(unkeyed.counts(), { check: 0, download: 0, install: 0, restarts: 0 }, mode);
        await unkeyed.send({ type: E.USER_CHECK });
        assert.deepEqual(unkeyed.log.at(-1), { at: unkeyed.clock.now(), event: E.CHECK_FAILED, byUser: true, actions: [A.NOTIFY_ERROR] }, mode);
      }
    });
  });
});

describe('Updates: no restart without Restart Now (AC5, Q2)', () => {
  const STATES = ['idle', 'checking', 'available', 'downloading', 'ready', 'installing'];
  const TYPES = Object.values(E);

  test('UM-06: every mode, kind, state and event — install-and-restart only for restart-confirmed, and only with a downloaded update NexTerm installs itself; the restart warning opens only for the user', () => {
    let decided = 0;
    for (const mode of [...UPDATE_MODES, 'bogus', undefined]) {
      for (const kind of Object.keys(KINDS)) {
        for (const configured of [true, false]) {
          for (const target of ['x-key', null]) {
            for (const state of STATES) {
              const status = { kind, in_app: KINDS[kind].inApp, configured, target, state, version: state === 'idle' ? null : '9.9.9' };
              for (const s of [status, null]) {
                for (const type of [...TYPES, 'nonsense', undefined]) {
                  for (const byUser of [true, false, undefined]) {
                    const actions = updateActions(mode, s, { type, byUser, status: s, code: 'busy' });
                    decided += 1;
                    assert.ok(Object.isFrozen(actions), 'the answer can be changed');
                    const restarts = actions.includes(A.INSTALL_AND_RESTART);
                    const may = type === E.RESTART_CONFIRMED && s?.state === 'ready' && s.in_app === true;
                    assert.equal(restarts, may, `${mode} ${kind} ${state} ${type}: restart ${restarts}`);
                    if (actions.includes(A.ASK_RESTART)) {
                      assert.ok([E.USER_RESTART, E.USER_DOWNLOAD].includes(type), `${type} opened the restart warning`);
                    }
                    if (actions.includes(A.DOWNLOAD) && !USER_EVENTS.has(type)) {
                      assert.equal(normalizeUpdateMode(mode), 'install', `${mode}: downloaded on its own after ${type}`);
                    }
                  }
                }
              }
            }
          }
        }
      }
    }
    assert.ok(decided > 20000, `only ${decided} decisions walked`);
  });

  test('UM-07: every sequence of up to 3 steps without Restart Now — checks, timers, downloads, Restart to finish updating, Later, mode changes — restarts nothing; Restart Now then restarts exactly when an update is ready', async () => {
    const STEPS = {
      'user-check': (n) => n.send({ type: E.USER_CHECK }),
      day: (n) => n.run(24 * HOUR + 30 * SECOND),
      'user-download': (n) => n.send({ type: E.USER_DOWNLOAD }),
      'user-restart': (n) => n.send({ type: E.USER_RESTART }),
      later: (n) => n.send({ type: E.RESTART_LATER }),
      'to-off': (n) => n.setMode('off'),
      'to-install': (n) => n.setMode('install'),
      'to-check': (n) => n.setMode('check'),
    };
    const names = Object.keys(STEPS);
    const sequences = [[]];
    for (let length = 1; length <= 3; length += 1) {
      for (const seq of sequences.filter((s) => s.length === length - 1)) for (const name of names) sequences.push([...seq, name]);
    }
    let walked = 0;
    let restartedAfterConfirm = 0;
    await keepingTheMock(async () => {
      for (const mode of UPDATE_MODES) {
        for (const kind of ['app', 'portable']) {
          for (const seq of sequences) {
            const nexterm = await app({ mode, kind });
            for (const name of seq) await STEPS[name](nexterm);
            walked += 1;
            const where = `${mode} ${kind} [${seq.join(', ')}]`;
            assert.equal(nexterm.counts().restarts, 0, `${where}: restarted`);
            assert.equal(nexterm.counts().install, 0, `${where}: installed`);
            assert.equal(nexterm.actions().includes(A.INSTALL_AND_RESTART), false, `${where}: decided to restart`);
            const ready = nexterm.status().state === 'ready';
            await nexterm.send({ type: E.RESTART_CONFIRMED });
            const expected = ready && KINDS[kind].inApp ? 1 : 0;
            assert.equal(nexterm.counts().restarts, expected, `${where}, then Restart Now`);
            restartedAfterConfirm += expected;
          }
        }
      }
    });
    assert.equal(walked, sequences.length * 6);
    assert.ok(restartedAfterConfirm > 0, 'no sequence reached a downloaded update, so Restart Now was never tried for real');
  });
});

describe('Updates: what each event decides (for P4 and P6)', () => {
  const ready = { kind: 'app', in_app: true, configured: true, target: 'darwin-aarch64-app', state: 'ready', version: '9.9.9' };
  const available = { ...ready, state: 'available' };
  const idle = { ...ready, state: 'idle', version: null };
  const manual = { ...available, kind: 'deb', in_app: false, target: 'linux-x86_64' };

  test('UM-08: the table — checks, results, failures, downloads, the restart warning and a mode change', () => {
    const cases = [
      // [mode, status, event, actions]
      ['off', idle, { type: E.SCHEDULED_CHECK }, []],
      ['check', idle, { type: E.SCHEDULED_CHECK }, [A.CHECK]],
      ['install', null, { type: E.SCHEDULED_CHECK }, [A.CHECK]],
      ['check', { ...idle, configured: false }, { type: E.SCHEDULED_CHECK }, []],
      ['check', { ...idle, target: null }, { type: E.SCHEDULED_CHECK }, []],
      ['check', { ...idle, state: 'checking' }, { type: E.SCHEDULED_CHECK }, []],
      ['install', ready, { type: E.SCHEDULED_CHECK }, []],
      ['off', idle, { type: E.USER_CHECK }, [A.CHECK]],
      ['off', { ...idle, configured: false }, { type: E.USER_CHECK }, [A.CHECK]],
      ['check', { ...idle, state: 'downloading' }, { type: E.USER_CHECK }, []],
      ['check', idle, { type: E.CHECKED, status: available, byUser: false }, [A.NOTIFY_AVAILABLE]],
      ['off', idle, { type: E.CHECKED, status: available, byUser: false }, [A.NOTIFY_AVAILABLE]],
      ['install', idle, { type: E.CHECKED, status: available, byUser: false }, [A.DOWNLOAD]],
      ['install', idle, { type: E.CHECKED, status: available, byUser: true }, [A.DOWNLOAD]],
      ['install', idle, { type: E.CHECKED, status: manual, byUser: false }, [A.NOTIFY_AVAILABLE]],
      ['check', idle, { type: E.CHECKED, status: idle, byUser: false }, []],
      ['check', idle, { type: E.CHECKED, status: idle, byUser: true }, [A.NOTIFY_UP_TO_DATE]],
      ['check', ready, { type: E.CHECKED, status: ready, byUser: false }, [A.NOTIFY_READY]],
      ['check', idle, { type: E.CHECK_FAILED, code: 'check-failed', byUser: false }, []],
      ['check', idle, { type: E.CHECK_FAILED, code: 'check-failed', byUser: true }, [A.NOTIFY_ERROR]],
      ['check', available, { type: E.USER_DOWNLOAD }, [A.DOWNLOAD]],
      ['off', manual, { type: E.USER_DOWNLOAD }, [A.OPEN_DOWNLOAD_PAGE]],
      ['check', ready, { type: E.USER_DOWNLOAD }, [A.ASK_RESTART]],
      ['check', idle, { type: E.USER_DOWNLOAD }, []],
      ['check', ready, { type: E.DOWNLOADED, status: ready, byUser: true }, [A.NOTIFY_READY]],
      ['install', ready, { type: E.DOWNLOADED, status: ready, byUser: false }, [A.NOTIFY_READY]],
      ['install', available, { type: E.DOWNLOAD_FAILED, code: 'bad-signature', byUser: false }, [A.NOTIFY_ERROR]],
      ['check', ready, { type: E.USER_RESTART }, [A.ASK_RESTART]],
      ['check', available, { type: E.USER_RESTART }, []],
      ['check', { ...ready, kind: 'deb', in_app: false }, { type: E.USER_RESTART }, []],
      ['check', ready, { type: E.RESTART_LATER }, [A.NOTIFY_READY]],
      ['check', idle, { type: E.RESTART_LATER }, []],
      ['off', ready, { type: E.RESTART_CONFIRMED }, [A.INSTALL_AND_RESTART]],
      ['install', { ...ready, state: 'installing' }, { type: E.RESTART_CONFIRMED }, []],
      ['install', available, { type: E.MODE_CHANGED }, [A.DOWNLOAD]],
      ['install', manual, { type: E.MODE_CHANGED }, []],
      ['check', available, { type: E.MODE_CHANGED }, []],
      ['check', idle, { type: 'nonsense' }, []],
    ];
    for (const [mode, status, event, expected] of cases) {
      assert.deepEqual([...updateActions(mode, status, event)], expected, `${mode} ${status?.state ?? 'unknown'} ${event.type}${event.byUser ? ' (user)' : ''}`);
    }
  });
});

describe('Updates: the scheduler (Q3)', () => {
  /** A scheduler on a manual clock, counting its checks with the time of each. */
  function scheduled(mode, options = {}) {
    const clock = options.clock ?? manualClock();
    const at = [];
    const scheduler = createUpdateScheduler({ mode, onCheck: () => at.push(clock.now()) });
    scheduler.start(clock);
    return { clock, scheduler, at, run: (ms) => clock.advanceTo(clock.now() + ms) };
  }

  test('UM-09: Check to Off takes every timer down at once; back to Check waits 30 s at the soonest, or until 24 h after the last check — never a burst; Check to Install keeps the timer', async () => {
    const s = scheduled('check');
    await s.run(HOUR);
    assert.deepEqual(s.at, [30 * SECOND]);
    s.scheduler.setMode('off');
    assert.equal(s.clock.pending(), 0, 'a timer is left with Off');
    assert.equal(s.scheduler.nextCheckAt(), null);
    await s.run(10 * HOUR);
    assert.equal(s.at.length, 1, 'a check in Off');
    // Back after 11 h: the day since the last check is not over yet.
    s.scheduler.setMode('check');
    assert.equal(s.scheduler.nextCheckAt(), 24 * HOUR + 30 * SECOND);
    assert.equal(s.clock.pending(), 1);
    s.scheduler.setMode('install');
    assert.equal(s.scheduler.nextCheckAt(), 24 * HOUR + 30 * SECOND, 'Check to Install moved the next check');
    assert.equal(s.clock.pending(), 1, 'Check to Install left two timers');
    await s.run(14 * HOUR);
    assert.deepEqual(s.at, [30 * SECOND, 24 * HOUR + 30 * SECOND]);
    // Off for three days, then back: 30 s after, not three checks at once.
    s.scheduler.setMode('off');
    await s.run(72 * HOUR);
    const back = s.clock.now();
    s.scheduler.setMode('check');
    await s.run(29 * SECOND);
    assert.equal(s.at.length, 2, 'checked at once on the way back');
    await s.run(SECOND);
    assert.deepEqual(s.at.slice(2), [back + 30 * SECOND]);
    // Turned on before the first check: 30 s from then.
    const fresh = scheduled('off');
    await fresh.run(10 * SECOND);
    fresh.scheduler.setMode('check');
    assert.equal(fresh.scheduler.nextCheckAt(), 40 * SECOND);
  });

  test('UM-10: start once, stop leaves nothing, a timer that fires early waits out the rest, a late one checks once, and a check that throws does not end the schedule', async () => {
    const s = scheduled('check');
    s.scheduler.start(s.clock);
    assert.equal(s.clock.pending(), 1, 'a second start set a second timer');
    s.scheduler.stop();
    assert.equal(s.clock.pending(), 0, 'stop left a timer');
    assert.equal(s.scheduler.nextCheckAt(), null);
    await s.run(48 * HOUR);
    assert.deepEqual(s.at, []);
    s.scheduler.setMode('install');
    s.scheduler.setMode('off');
    s.scheduler.setMode('check');
    assert.equal(s.clock.pending(), 0, 'a mode change while stopped set a timer');

    // Timers that fire a second before the time asked for.
    const base = manualClock();
    const hasty = { ...base, setTimeout: (fn, ms) => base.setTimeout(fn, ms > SECOND ? ms - SECOND : ms) };
    const h = scheduled('check', { clock: hasty });
    await base.advanceTo(48 * HOUR);
    assert.deepEqual(h.at, [30 * SECOND, 24 * HOUR + 30 * SECOND], 'an early timer checked early');

    // Asleep for three days after the first check: one check on waking, then a day on.
    const late = scheduled('check');
    await late.run(31 * SECOND);
    late.clock.jump(72 * HOUR);
    await late.run(0);
    assert.equal(late.at.length, 2, `${late.at.length - 1} checks for the time asleep`);
    assert.equal(late.scheduler.nextCheckAt(), late.at[1] + 24 * HOUR);

    // onCheck that throws, or rejects.
    for (const fail of [() => { throw new Error('boom'); }, () => Promise.reject(new Error('boom'))]) {
      const clock = manualClock();
      let calls = 0;
      const scheduler = createUpdateScheduler({ mode: 'check', onCheck: () => ((calls += 1), fail()) });
      scheduler.start(clock);
      await clock.advanceTo(48 * HOUR + 31 * SECOND);
      assert.equal(calls, 3);
      assert.equal(scheduler.nextCheckAt(), 72 * HOUR + 30 * SECOND);
    }

    // Not a mode: read as the default, Check.
    const odd = scheduled('sometimes');
    assert.equal(odd.scheduler.mode(), 'check');
    assert.equal(odd.scheduler.nextCheckAt(), 30 * SECOND);
    assert.equal(scheduled(undefined).scheduler.mode(), DEFAULT_UPDATE_MODE);
  });
});
