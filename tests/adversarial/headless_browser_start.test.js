/**
 * The headless-browser start (tests/adversarial/headless_browser.js), with
 * no browser: every *_headless suite skips where agent-browser is missing
 * (CI), so the logic that makes the start hold up under load is checked
 * here, against stand-ins for agent-browser, the clock and the process
 * table.
 *
 * Why it exists: RV-01 failed once on a loaded machine with
 * `agent-browser could not start: spawnSync agent-browser ETIMEDOUT` after
 * 40 s — the `open` and teardown's `close` each spent their 20 s — and that
 * session's daemon, with a Chrome stuck at launch, was still running half a
 * day later. A start now gets a bounded number of attempts, each in a fresh
 * session, a failed one torn down before the next, all within a budget that
 * fits the runner's per-case limit; a browser that never starts still fails
 * (`BrowserUnavailable`), naming every attempt.
 *
 *   - HBS-01..HBS-03: the retry — a fresh session, the failed one released,
 *     the first success kept as it was; a start that never works fails with
 *     every attempt's error.
 *   - HBS-04: the budget — no attempt begins without `minAttemptMs` left.
 *   - HBS-05: the session names — every one carries this process's pid.
 *   - HBS-06..HBS-08: teardown — `close`, else the daemon stopped, only when
 *     it is provably this session's agent-browser daemon, in a session this
 *     process named.
 *   - HBS-09: the `--version` probe — slow is installed, missing is not.
 *   - HBS-10: the limits fit inside the runner's 120 s per case, counted
 *     from the harness's own exported waits and the attempt's own calls.
 *   - HBS-11..HBS-13: `openHarness` itself, against a stand-in agent-browser
 *     and CDP socket (its `driver` option) and a page served on a real local
 *     port: it starts through the retries, cuts every call to the budget,
 *     closes a socket a failed attempt opened, and closes each session once.
 *     Without these, a harness that went back to a single try passed every
 *     case above (review, RB2).
 */
import http from 'node:http';
import path from 'node:path';
import { describe, test, assert } from '../e2e/harness/testFramework.js';
import {
  BrowserUnavailable,
  MIN_CALL_MS,
  PS_MS,
  READY_MS,
  START_LIMITS,
  VITE_MS,
  browserAttempt,
  installedFrom,
  namedByThisProcess,
  openHarness,
  releaseSession,
  sessionForAttempt,
  startWithRetries,
  stopSessionDaemon,
} from './headless_browser.js';

const LIMITS = { attempts: 3, budgetMs: 60000, minAttemptMs: 15000 };

/** A clock the attempts move on: `advance(ms)` is time an attempt took. */
function fakeClock(start = 1000000) {
  let t = start;
  return { now: () => t, advance: (ms) => (t += ms) };
}

/** What `execFileSync` throws when its timeout kills the child. */
const timedOut = () => Object.assign(new Error('spawnSync agent-browser ETIMEDOUT'), { code: 'ETIMEDOUT' });

describe('Headless browser start: bounded retries in fresh sessions, failed starts torn down (no browser)', () => {
  test('HBS-01: a first start that times out is released, and the second, in a fresh session, is the one handed back', async () => {
    const clock = fakeClock();
    const tried = [];
    const released = [];
    const notes = [];
    const out = await startWithRetries({
      sessionName: (k) => sessionForAttempt('reveal-links-headless-4242', 'reveal-links-headless', k, 4242),
      attempt: async (slot) => {
        tried.push(slot.name);
        if (tried.length === 1) {
          clock.advance(25000);
          throw timedOut();
        }
        clock.advance(1500);
        return { socket: 'ws', pageSessionId: 'page-2' };
      },
      release: (name, startedAt) => {
        released.push({ name, startedAt });
        return 'closed';
      },
      limits: LIMITS,
      now: clock.now,
      note: (line) => notes.push(line),
    });
    assert.deepEqual(tried, ['reveal-links-headless-4242', 'reveal-links-headless-4242-retry2'], 'the retry ran in a fresh session');
    assert.deepEqual(released, [{ name: 'reveal-links-headless-4242', startedAt: 1000000 }], 'the half-started session, and only it, was torn down');
    assert.equal(out.session, 'reveal-links-headless-4242-retry2');
    assert.equal(out.attempts, 2);
    assert.equal(out.startedAt, 1025000, 'started when the second attempt began');
    assert.equal(out.pageSessionId, 'page-2', 'what the attempt resolved to is handed back');
    assert.equal(notes.length, 1, 'a start that needed a retry says so once');
    assert.match(notes[0], /attempt 2, session reveal-links-headless-4242-retry2, after: attempt 1 of 3 \(session reveal-links-headless-4242\): spawnSync agent-browser ETIMEDOUT \[closed\]/);
  });

  test('HBS-02: a first start that works is kept as it always was — its session, no release, nothing said', async () => {
    const released = [];
    const notes = [];
    const out = await startWithRetries({
      sessionName: (k) => sessionForAttempt('bold-4242', 'bold', k, 4242),
      attempt: async () => ({ socket: 'ws' }),
      release: (name) => released.push(name),
      limits: LIMITS,
      note: (line) => notes.push(line),
    });
    assert.equal(out.session, 'bold-4242');
    assert.equal(out.attempts, 1);
    assert.deepEqual(released, []);
    assert.deepEqual(notes, []);
  });

  test('HBS-03: a browser that never starts still fails — BrowserUnavailable naming every attempt, each in its own session and each released', async () => {
    const tried = [];
    const released = [];
    let thrown = null;
    try {
      await startWithRetries({
        sessionName: (k) => sessionForAttempt(null, 'wheel', k, 77),
        attempt: async (slot) => {
          tried.push(slot.name);
          // As execFileSync words it: the command, then the program's stderr on a line of its own.
          throw new Error(`Command failed: agent-browser open\nChrome exited early (${tried.length})\n`);
        },
        release: (name) => {
          released.push(name);
          return 'closed';
        },
        limits: LIMITS,
        note: () => assert.fail('nothing started, so no retry is reported as one'),
      });
    } catch (err) {
      thrown = err;
    }
    assert.ok(thrown instanceof BrowserUnavailable, `not a BrowserUnavailable: ${thrown}`);
    assert.deepEqual(tried, ['wheel-77', 'wheel-77-retry2', 'wheel-77-retry3'], 'with no caller\'s session, attempt 1 is <prefix>-<pid> too');
    assert.deepEqual(released, tried, 'every failed start torn down');
    assert.match(thrown.message, /^agent-browser could not start: /);
    for (let k = 1; k <= 3; k += 1) {
      assert.ok(thrown.message.includes(`attempt ${k} of 3 (session ${tried[k - 1]}): Command failed: agent-browser open Chrome exited early (${k}) [closed]`), `attempt ${k} is not named: ${thrown.message}`);
    }
    assert.ok(!thrown.message.includes('\n'), 'one line per failure, all on one line');
  });

  test('HBS-04: no new attempt without minAttemptMs of the budget left — two hung starts end it, the reason said', async () => {
    const clock = fakeClock();
    const tried = [];
    let thrown = null;
    try {
      await startWithRetries({
        sessionName: (k) => sessionForAttempt('rv-1', 'rv', k, 1),
        attempt: async (slot, deadline) => {
          tried.push(slot.name);
          assert.equal(deadline, 1060000, 'one deadline for the whole start');
          clock.advance(25000);
          throw timedOut();
        },
        release: () => {
          clock.advance(10000);
          return 'close failed (spawnSync agent-browser ETIMEDOUT); its daemon (pid 9) was sent SIGTERM';
        },
        limits: LIMITS,
        now: clock.now,
      });
    } catch (err) {
      thrown = err;
    }
    assert.ok(thrown instanceof BrowserUnavailable);
    assert.deepEqual(tried, ['rv-1', 'rv-1-retry2'], '35 s per hung attempt: no room is left for a third');
    assert.match(thrown.message, /no attempt 3: under 15000 ms of the 60000 ms start budget left$/);
    assert.match(thrown.message, /its daemon \(pid 9\) was sent SIGTERM/, 'how each failed session was torn down is in the error');
  });

  test('HBS-05: session names — the caller\'s first (or none: <prefix>-<pid>), then fresh ones of this process, every one carrying its pid', () => {
    assert.equal(sessionForAttempt('reveal-links-headless-5', 'reveal-links-headless', 1, 5), 'reveal-links-headless-5');
    assert.equal(sessionForAttempt(null, 'wheel', 1, 5), 'wheel-5', 'never the name agent-browser gives the worktree, which two runs share');
    assert.equal(sessionForAttempt('reveal-links-headless-5', 'reveal-links-headless', 2, 5), 'reveal-links-headless-5-retry2');
    assert.equal(sessionForAttempt(null, 'wheel', 3, 5), 'wheel-5-retry3');
    const names = new Set([1, 2, 3].map((k) => sessionForAttempt('s', 'p', k, 5)));
    assert.equal(names.size, 3, 'no two attempts share a session');
    for (const k of [1, 2, 3]) {
      const name = sessionForAttempt(null, 'wheel', k, 5);
      assert.ok(namedByThisProcess(name, 5), `${name} is not taken for pid 5's own`);
      assert.ok(!namedByThisProcess(name, 6), `${name} is taken for pid 6's`);
      assert.ok(namedByThisProcess(sessionForAttempt(null, 'wheel', k), process.pid), 'the default pid is this process\'s');
    }
    assert.ok(!namedByThisProcess('wheel-15-retry2', 5) && !namedByThisProcess('wheel-51', 5), 'a pid inside another number is not this pid');
    assert.ok(!namedByThisProcess(null, 5) && !namedByThisProcess('', 5));
  });

  test('HBS-06: teardown closes the session; only when close fails is its daemon stopped', () => {
    const stopped = [];
    const ok = releaseSession('s1', 123, { close: () => '✓ Browser closed', stopDaemon: (...a) => stopped.push(a) });
    assert.equal(ok, 'closed');
    assert.deepEqual(stopped, [], 'a session that closed is not signalled');

    const hung = releaseSession('s2', 456, {
      close: () => {
        throw timedOut();
      },
      stopDaemon: (name, notBefore) => {
        stopped.push([name, notBefore]);
        return 'its daemon (pid 9) was sent SIGTERM';
      },
    });
    assert.deepEqual(stopped, [['s2', 456]]);
    assert.equal(hung, 'close failed (spawnSync agent-browser ETIMEDOUT); its daemon (pid 9) was sent SIGTERM');
  });

  test('HBS-07: the daemon is signalled only when its session is one this process named, and its pid file is this session\'s, fresh, and names a live agent-browser', () => {
    const OPENED = 5000000;
    const AB = '/usr/local/lib/node_modules/agent-browser/bin/agent-browser-darwin-arm64';
    const DIR = '/home/u/.agent-browser';
    const run = (over = {}, name = 'reveal-links-headless-9-retry2') => {
      const killed = [];
      const read = [];
      const said = stopSessionDaemon(name, OPENED, {
        dir: DIR,
        platform: 'darwin',
        pid: 9,
        mtimeOf: (file) => {
          read.push(file);
          return OPENED + 800;
        },
        read: () => '4321\n',
        commandOf: () => AB,
        kill: (pid) => killed.push(pid),
        ...over,
      });
      return { said, killed, read };
    };

    const good = run();
    assert.deepEqual(good.killed, [4321]);
    assert.equal(good.said, 'its daemon (pid 4321) was sent SIGTERM');
    // The file in DIR as this OS joins it: the literal on macOS and Linux, its
    // backslashed form on Windows (run 6: a POSIX literal failed there).
    assert.deepEqual(good.read, [path.join(DIR, 'reveal-links-headless-9-retry2.pid')], 'the session\'s own pid file');

    const refusals = [
      [{ mtimeOf: () => { throw new Error('ENOENT'); } }, 'no daemon pid file is left'],
      [{ read: () => 'not a pid' }, 'its daemon was not stopped: the pid file holds no pid'],
      [{ read: () => '1' }, 'its daemon was not stopped: the pid file holds no pid'],
      [{ mtimeOf: () => OPENED - 60000 }, 'its daemon was not stopped: the pid file is older than this session'],
      [{ commandOf: () => { throw new Error('ps: exit 1'); } }, 'its daemon (pid 4321) is not running'],
      [{ commandOf: () => '/bin/zsh -l' }, 'its daemon was not stopped: pid 4321 is not agent-browser'],
      [{ platform: 'win32' }, 'its daemon was not stopped: no process check on Windows'],
    ];
    for (const [over, said] of refusals) {
      const r = run(over);
      assert.deepEqual(r.killed, [], `signalled although: ${said}`);
      assert.equal(r.said, said);
    }
    // A pid file written within the second before the attempt (whole-second mtimes) still counts.
    assert.deepEqual(run({ mtimeOf: () => OPENED - 900 }).killed, [4321]);

    // A session this process did not name may be another run's: refused
    // before any file is read, whatever the file would have said (R2). The
    // stand-ins above would all have said yes.
    const notOurs = [
      [{ pid: 10 }, 'reveal-links-headless-9-retry2', 'pid 10'],
      [{}, 'reveal-links-headless-3f2a9c1d', 'pid 9'], // a worktree-scoped name, as agent-browser gives one
      [{}, 'reveal-links-headless-19-retry2', 'pid 9'], // 9 only inside another number
      [{}, 'reveal-links-headless-90', 'pid 9'],
    ];
    for (const [over, name, pid] of notOurs) {
      const r = run(over, name);
      assert.deepEqual(r.killed, [], `${name} signalled for ${pid}`);
      assert.deepEqual(r.read, [], `${name}: a pid file was read for a session this process did not name`);
      assert.equal(r.said, `its daemon was not stopped: session ${name} was not named by this process (${pid})`);
    }
    // Attempt 1's own name, <prefix>-<pid>, is this process's.
    assert.deepEqual(run({}, 'reveal-links-headless-9').killed, [4321]);
  });

  test('HBS-08: a refused signal is said, not thrown — teardown is best-effort and must not throw', () => {
    const r = stopSessionDaemon('s-5', 0, {
      platform: 'linux',
      pid: 5,
      mtimeOf: () => 10,
      read: () => '77',
      commandOf: () => 'agent-browser-linux-x64',
      kill: () => {
        throw Object.assign(new Error('kill EPERM'), { code: 'EPERM' });
      },
    });
    assert.equal(r, 'its daemon (pid 77) was not stopped: kill EPERM');
  });

  test('HBS-09: the --version probe — answered or merely slow is installed; missing or failing is not', () => {
    assert.equal(installedFrom({ status: 0 }), true);
    assert.equal(installedFrom({ status: null, error: timedOut() }), true, 'a probe slower than its budget found the program');
    assert.equal(installedFrom({ status: null, error: Object.assign(new Error('spawnSync agent-browser ENOENT'), { code: 'ENOENT' }) }), false);
    assert.equal(installedFrom({ status: 1 }), false);
    assert.equal(installedFrom(undefined), false);
  });

  test('HBS-10: the start\'s limits fit the runner\'s 120 s per case, with the vite server, the calls past the budget, a last teardown and the page\'s readiness', async () => {
    // The calls an attempt makes once its budget is spent each still get
    // MIN_CALL_MS (left()'s floor). Counted by running the attempt itself
    // with the deadline already behind it, so a call added to it is counted.
    const clock = fakeClock();
    const given = [];
    const url = 'http://127.0.0.1:9/fixture.html';
    const attempt = browserAttempt(url, {
      run: (_cmd, args, _env, ms) => {
        given.push([args[2], ms]);
        return args[2] === 'get' ? 'ws://stand-in/s-1' : '';
      },
      connect: async (_url, ms) => {
        given.push(['connect', ms]);
        return { close() {} };
      },
      makeSend: () => async (method, _params, _sessionId, ms) => {
        given.push([method, ms]);
        return method === 'Target.getTargets' ? { targetInfos: [{ type: 'page', url, targetId: 't' }] } : { sessionId: 'p' };
      },
      now: clock.now,
    });
    await attempt({ name: 's-1', startedAt: clock.now() }, clock.now() - 1);
    assert.ok(given.length >= 6, `the attempt made only ${given.length} calls: ${JSON.stringify(given)}`);
    for (const [call, ms] of given) assert.equal(ms, MIN_CALL_MS, `${call} past the deadline was given ${ms} ms`);
    const pastBudget = given.reduce((sum, [, ms]) => sum + ms, 0);
    // At most one attempt runs past the deadline: a new one needs
    // minAttemptMs left. Its release (a close and `ps`) comes after it.
    // Not counted (see TEST_INFRA): the vite poll's last request (2 s) and a
    // readiness evaluate that hangs to the CDP call's own 15 s.
    const worst = VITE_MS + START_LIMITS.budgetMs + pastBudget + START_LIMITS.closeMs + PS_MS + READY_MS;
    assert.ok(worst <= 120000, `worst case ${worst} ms is over the runner's 120000 ms per case`);
    assert.ok(START_LIMITS.attempts >= 2, 'a retry at all');
    assert.ok(START_LIMITS.openMs + START_LIMITS.closeMs + START_LIMITS.minAttemptMs <= START_LIMITS.budgetMs, 'a hung first start still leaves room for a second');
    assert.ok(START_LIMITS.openMs >= 20000 && START_LIMITS.callMs >= 20000, 'no call has less than the 20 s it had before');
  });
});

/** A page server on `port` that answers 200 to anything, as openHarness's `serve` wants; resolves to its stop. */
function servePage(stops) {
  return (port) => new Promise((resolve, reject) => {
    const server = http.createServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'text/html', connection: 'close' });
      res.end('<!doctype html><title>stand-in</title>');
    });
    server.on('error', reject);
    server.listen(port, '127.0.0.1', () => resolve(() => {
      stops.push(port);
      server.closeAllConnections?.();
      server.close();
    }));
  });
}

/**
 * A stand-in agent-browser and CDP socket for openHarness's `driver`, on a
 * fake clock. Attempt `a` is the a-th session that `open` was called in.
 * `openFails`: attempts whose `open` hangs to its timeout; `hungWaits`:
 * attempts whose `open` is slow (20 s) and whose `wait` hangs; `noPage`:
 * attempts whose CDP target list has no page of the harness's url. Every
 * call is logged with the timeout it was given and the clock when made.
 */
function standIn({ openFails = 0, hungWaits = 0, noPage = 0 } = {}) {
  const clock = fakeClock(2000000);
  const calls = [];
  const sockets = [];
  const opened = [];
  const urls = new Map();
  const attemptOf = (name) => opened.indexOf(name) + 1;
  const run = (cmd, args, _env, timeoutMs) => {
    assert.equal(cmd, 'agent-browser');
    const [flag, session, verb] = args;
    if (flag !== '--session') throw new Error(`unexpected agent-browser call: ${args.join(' ')}`);
    calls.push({ what: verb, session, timeoutMs, at: clock.now() });
    if (verb === 'open') {
      if (!opened.includes(session)) opened.push(session);
      urls.set(session, args[3]);
      const a = attemptOf(session);
      if (a <= openFails) {
        clock.advance(timeoutMs);
        throw timedOut();
      }
      clock.advance(a <= hungWaits ? 20000 : 800);
      return '';
    }
    if (verb === 'wait') {
      if (attemptOf(session) <= hungWaits) {
        clock.advance(timeoutMs);
        throw timedOut();
      }
      clock.advance(200);
      return '';
    }
    if (verb === 'get') return `ws://stand-in/${session}`;
    if (verb === 'close') {
      clock.advance(300);
      return '✓ Browser closed';
    }
    throw new Error(`unexpected agent-browser call: ${args.join(' ')}`);
  };
  const connect = async (url, timeoutMs) => {
    const session = url.slice('ws://stand-in/'.length);
    calls.push({ what: 'connect', session, timeoutMs, at: clock.now() });
    const socket = {
      session,
      closed: 0,
      close() {
        this.closed += 1;
      },
      addEventListener() {},
      removeEventListener() {},
    };
    sockets.push(socket);
    return socket;
  };
  const makeSend = (socket) => async (method, params, _sessionId, timeoutMs) => {
    calls.push({ what: method, session: socket.session, timeoutMs, at: clock.now() });
    if (method === 'Target.getTargets') {
      const url = attemptOf(socket.session) <= noPage ? 'about:blank' : urls.get(socket.session);
      return { targetInfos: [{ type: 'page', url, targetId: `t-${socket.session}` }] };
    }
    if (method === 'Target.attachToTarget') return { sessionId: `page-${params.targetId}` };
    if (method === 'Runtime.enable') return {};
    if (method === 'Runtime.evaluate') return { result: { value: true } };
    throw new Error(`unexpected CDP call ${method}`);
  };
  const notes = [];
  const driver = {
    run,
    connect,
    makeSend,
    now: clock.now,
    note: (line) => notes.push(line),
    stopDaemon: (name) => {
      calls.push({ what: 'stopDaemon', session: name });
      return 'the stand-in stops no daemon';
    },
  };
  return { clock, calls, sockets, notes, driver, closes: () => calls.filter((c) => c.what === 'close').map((c) => c.session) };
}

const LIMIT_OF = {
  open: START_LIMITS.openMs,
  wait: START_LIMITS.callMs,
  get: START_LIMITS.callMs,
  connect: 10000,
  'Target.getTargets': 15000,
  'Target.attachToTarget': 15000,
};

describe('Headless browser start: openHarness starts through the retries (stand-in agent-browser, no browser)', () => {
  test('HBS-11: openHarness retries a start that hung in a fresh session, cuts every call to what is left of the budget, and tears down the session it ended in once', async () => {
    const b = standIn({ hungWaits: 1 });
    const stops = [];
    const prefix = 'hbs-start';
    const first = `${prefix}-${process.pid}`;
    const second = `${first}-retry2`;
    const deadline = b.clock.now() + START_LIMITS.budgetMs;
    const harness = await openHarness('tests/adversarial/fixtures/stand-in.html', {
      prefix,
      readyExpression: 'true',
      serve: servePage(stops),
      driver: b.driver,
    });
    try {
      assert.equal(harness.startAttempts, 2, 'the hung first start was retried');
      assert.equal(harness.session, second, 'the page is in the fresh session');
      assert.equal(await harness.evalJs('true'), true, 'the harness works on the page it found');
      const startCalls = b.calls.filter((c) => c.what in LIMIT_OF || c.what === 'close').map((c) => `${c.what} ${c.session}`);
      assert.deepEqual(startCalls, [
        `open ${first}`, `wait ${first}`, `close ${first}`,
        `open ${second}`, `wait ${second}`, `get ${second}`, `connect ${second}`,
        `Target.getTargets ${second}`, `Target.attachToTarget ${second}`,
      ], 'attempt 1 in <prefix>-<pid> (never a worktree name), released, then attempt 2');
      const cut = [];
      for (const c of b.calls.filter((x) => x.what in LIMIT_OF)) {
        const want = Math.max(MIN_CALL_MS, Math.min(LIMIT_OF[c.what], deadline - c.at));
        assert.equal(c.timeoutMs, want, `${c.what} in ${c.session} at +${c.at - (deadline - START_LIMITS.budgetMs)} ms was given ${c.timeoutMs} ms`);
        if (want < LIMIT_OF[c.what]) cut.push(c.what);
      }
      assert.deepEqual(cut, ['open', 'wait', 'get'], 'the second attempt\'s agent-browser calls were cut to the budget left');
      assert.equal(b.notes.length, 1, 'the retry is said once');
      assert.match(b.notes[0], new RegExp(`attempt 2, session ${second}, after: attempt 1 of 3 \\(session ${first}\\): spawnSync agent-browser ETIMEDOUT \\[closed\\]`));
      assert.deepEqual(b.sockets.map((s) => s.closed), [0], 'one socket, still open');
    } finally {
      harness.teardown();
    }
    harness.teardown();
    assert.deepEqual(b.closes(), [first, second], 'each session closed once: the failed one by the start, the page\'s by teardown');
    assert.deepEqual(b.sockets.map((s) => s.closed), [1], 'teardown closed the socket');
    assert.equal(stops.length, 1, 'the page server was stopped');
    assert.ok(!b.calls.some((c) => c.what === 'stopDaemon'), 'every close answered: no daemon was signalled');
  });

  test('HBS-12: an attempt that fails after its CDP socket opened closes that socket, and the page is found in the next session', async () => {
    const b = standIn({ noPage: 1 });
    const stops = [];
    const prefix = 'hbs-socket';
    const harness = await openHarness('tests/adversarial/fixtures/stand-in.html', {
      prefix,
      readyExpression: 'true',
      serve: servePage(stops),
      driver: b.driver,
    });
    try {
      assert.equal(harness.startAttempts, 2);
      assert.deepEqual(b.sockets.map((s) => [s.session, s.closed]), [[`${prefix}-${process.pid}`, 1], [`${prefix}-${process.pid}-retry2`, 0]], 'the failed attempt\'s socket closed, the page\'s open');
      assert.match(b.notes[0] ?? '', /the harness page is not the active tab of its own agent-browser session \[closed\]/);
    } finally {
      harness.teardown();
    }
    assert.deepEqual(b.sockets.map((s) => s.closed), [1, 1], 'each socket closed once');
    assert.deepEqual(b.closes(), [`${prefix}-${process.pid}`, `${prefix}-${process.pid}-retry2`]);
  });

  test('HBS-13: a browser that never starts — openHarness rejects with BrowserUnavailable naming each attempt, each session closed once, none again by teardown', async () => {
    const b = standIn({ openFails: 3 });
    const stops = [];
    const prefix = 'hbs-never';
    const first = `${prefix}-${process.pid}`;
    let thrown = null;
    try {
      await openHarness('tests/adversarial/fixtures/stand-in.html', {
        prefix,
        readyExpression: 'true',
        serve: servePage(stops),
        driver: b.driver,
      });
    } catch (err) {
      thrown = err;
    }
    assert.ok(thrown instanceof BrowserUnavailable, `not a BrowserUnavailable: ${thrown?.stack ?? thrown}`);
    assert.ok(thrown.message.includes(`attempt 1 of 3 (session ${first}): spawnSync agent-browser ETIMEDOUT [closed]`), thrown.message);
    assert.ok(thrown.message.includes(`attempt 2 of 3 (session ${first}-retry2): spawnSync agent-browser ETIMEDOUT [closed]`), thrown.message);
    assert.match(thrown.message, /no attempt 3: under 15000 ms of the 60000 ms start budget left$/, 'two hung opens spend the budget');
    assert.deepEqual(b.closes(), [first, `${first}-retry2`], 'each failed session closed once, and teardown closed none again');
    assert.deepEqual(b.sockets, [], 'no socket was opened');
    assert.equal(stops.length, 1, 'the page server was stopped');
    assert.deepEqual(b.notes, [], 'no start, so no retry line');
  });
});
