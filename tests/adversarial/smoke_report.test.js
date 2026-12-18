/**
 * The smoke check (T-20261207-212239-e15b): tests/smoke/checkReport.js, which
 * decides whether a performance-mode report shows a good S7 run, and
 * tests/smoke/smoke.js, which starts the built app, waits for that report
 * and stops what it started.
 *
 * Why: CI's smoke step is the only thing that starts the built app, and a
 * checker that passes a broken report, or a launcher that waits for ever,
 * reports an app that does not start as green. Each case names one way the
 * verdict could go wrong and fails when it does.
 *
 * - SR-01..14: checkReport on in-memory reports. The good one is built the
 *   way the app builds it: control.js's own summary line, read back by
 *   perfStats.js's parseControlSummary. Every failure kind fails with a
 *   reason of its own; timings and cpuError do not count.
 * - SR-20..39: smoke.js's runSmoke with spawn, the clock, the file system,
 *   signals and commands injected, so the timeout and the early exit run in
 *   milliseconds and no app, screenshot or kill ever reaches this machine.
 *   SR-32 is the screenshot (on CI only by default, the PowerShell path in a
 *   variable); SR-33 and SR-37..39 are the off-CI refusals (the real
 *   identifier, a bare macOS binary, an unknown identifier) and the opt-in.
 * - SR-40..43: both command lines (usage, a missing app, a report file, an
 *   app refused off CI). Nothing is started: the app path does not exist, or
 *   is an empty file the script refuses before starting anything.
 * - SR-90..91: the report's shape as perfRunner.js writes it, and the
 *   variables as perf.rs reads them, so a rename there fails here.
 */
import { EventEmitter } from 'node:events';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, test, assert } from '../e2e/harness/testFramework.js';
import { checkReport, formatProblems, CONTROL_CALLS, KINDS, REPORT_VERSION } from '../smoke/checkReport.js';
import {
  DEFAULTS,
  REAL_IDENTIFIER,
  SCREENSHOT_PATH_VAR,
  UsageError,
  localRefusal,
  macBundleOf,
  parseArgs,
  perfEnv,
  plistString,
  resolveApp,
  runSmoke,
  screenshotCommands,
} from '../smoke/smoke.js';
import { summaryLine } from '../perf/control.js';
import { parseControlSummary } from '../../src/lib/perf/perfStats.js';

const ROOT = new URL('../../', import.meta.url);
const read = (rel) => readFileSync(new URL(rel, ROOT), 'utf8').replace(/\r\n/g, '\n');
const CHECK_CLI = fileURLToPath(new URL('tests/smoke/checkReport.js', ROOT));
const SMOKE_CLI = fileURLToPath(new URL('tests/smoke/smoke.js', ROOT));

// ---------------------------------------------------------------------------
// Reports, as perfRunner.js writes them

const times = (n) => Array.from({ length: n }, (_, i) => 3 + (i % 7) * 0.5);

/** control.js's summary, read back as the runner reads it. */
function control({ ok = CONTROL_CALLS, failed = 0, firstError = null } = {}) {
  let text = summaryLine(times(ok), failed);
  if (firstError) text += `\n[nexterm-perf-control] first-error exit=${firstError}`;
  return parseControlSummary(text);
}

function s7Run(overrides = {}) {
  return {
    scenario: 'S7',
    title: 'nexterm-cli set-status from a terminal, 200 times',
    terminals: [],
    startedAtEpoch: 1765180000000,
    endedAtEpoch: 1765180012600,
    durationMs: 12600,
    page: { frames: { count: 700, p50: 16.7, p95: 18.1, max: 40 } },
    backend: { reads: 300, emits: 120 },
    timedOut: false,
    control: control(),
    repeat: 1,
    ...overrides,
  };
}

function goodReport(overrides = {}) {
  return {
    version: 1,
    startedAt: '2026-12-08T10:15:00.000Z',
    tools: '/repo/tests/perf',
    environment: { appVersion: '0.40.0', os: 'macos', repeat: 1, scenarios: ['S7'] },
    runs: [s7Run()],
    cpuFile: '/out/cpu-20261208-101500.jsonl',
    endedAt: '2026-12-08T10:15:20.000Z',
    ...overrides,
  };
}

const kindsOf = (verdict) => verdict.problems.map((p) => p.kind);

/** The verdict on `report` fails with exactly `kind`, and its message says `says`. */
function expectOnly(report, kind, says) {
  const verdict = checkReport(report);
  assert.strictEqual(verdict.ok, false, `${kind}: the report passed`);
  assert.deepStrictEqual(kindsOf(verdict), [kind], `${kind}: ${formatProblems(verdict.problems)}`);
  assert.ok(KINDS.includes(kind), `${kind} is a kind the checker documents`);
  for (const text of [].concat(says ?? [])) {
    assert.ok(verdict.problems[0].message.includes(text), `${kind}: "${verdict.problems[0].message}" does not say "${text}"`);
  }
  return verdict;
}

// ---------------------------------------------------------------------------
// A world for runSmoke: a file system in memory, a clock that moves when slept
// on, a child process that does what the case says.

class FakeChild extends EventEmitter {
  constructor(pid) {
    super();
    this.pid = pid;
    this.signals = [];
    this.exited = false;
  }
  kill(name = 'SIGTERM') {
    this.signals.push(`kill:${name}`);
    this.onSignal?.(name);
    return true;
  }
  exit(code, signal = null) {
    if (this.exited) return;
    this.exited = true;
    this.emit('exit', code, signal);
  }
}

const MAC_APP = '/build/NexTerm.app';
const MAC_EXE = '/build/NexTerm.app/Contents/MacOS/nexterm';
const OUT = '/work/smoke-out';
const TOOLS = '/repo/tests/perf';
/** An Info.plist; `identifier` null leaves CFBundleIdentifier out. */
const plist = (identifier) =>
  `<?xml version="1.0"?><plist version="1.0"><dict>\n<key>CFBundleExecutable</key>\n<string>nexterm</string>\n` +
  (identifier === null ? '' : `<key>CFBundleIdentifier</key>\n<string>${identifier}</string>\n`) +
  '</dict></plist>';
/** A macOS executable outside a bundle, as cargo leaves it. */
const BARE_MAC_EXE = '/repo/src-tauri/target/release/nexterm';

/**
 * `world({ platform, env, onTick, onSignal, spawnError, run })`:
 *   onTick(t, w)       each time the script sleeps, with the clock already moved
 *   onSignal(name, w)  a signal reached the app (killGroup or child.kill); default: it exits
 *   run(cmd, args)     a command (taskkill, a screenshot tool); default: exit 0
 */
function world({ platform = 'darwin', env = {}, identifier = 'com.nexterm.ide.smoke', onTick, onSignal, spawnError = null, run } = {}) {
  const p = platform === 'win32' ? path.win32 : path.posix;
  const files = new Map();
  const dirs = new Set();
  const w = {
    platform,
    clock: 0,
    files,
    spawned: null,
    child: null,
    groupSignals: [],
    commands: [],
    /** What each command in `commands` was given besides its arguments (timeoutMs, env). */
    commandOptions: [],
    logs: [],
    put: (name, text) => files.set(p.join(OUT, name), text),
  };
  if (platform === 'darwin') {
    files.set(MAC_EXE, '');
    files.set(`${MAC_APP}/Contents/Info.plist`, plist(identifier));
    dirs.add(MAC_APP);
  }
  const deliver = (name) => (onSignal ? onSignal(name, w) : w.child.exit(null, name === 'SIGKILL' ? 'SIGKILL' : 'SIGTERM'));
  w.deps = {
    platform,
    env,
    now: () => w.clock,
    sleep: async (ms) => {
      w.clock += ms;
      onTick?.(w.clock, w);
      await null;
    },
    log: (line) => w.logs.push(line),
    spawn: (cmd, args, options) => {
      w.spawned = { cmd, args, options };
      const child = new FakeChild(spawnError ? undefined : 4242);
      child.onSignal = deliver;
      w.child = child;
      queueMicrotask(() => (spawnError ? child.emit('error', spawnError) : child.emit('spawn')));
      return child;
    },
    killGroup: (pid, name) => {
      w.groupSignals.push(`${pid}:${name}`);
      deliver(name);
      return true;
    },
    run: async (cmd, args, options) => {
      w.commands.push([cmd, ...args].join(' '));
      w.commandOptions.push(options);
      if (cmd === 'taskkill' && !run) {
        deliver(args.includes('/F') ? 'SIGKILL' : 'SIGTERM');
        return { code: 0 };
      }
      return run ? run(cmd, args, w) : { code: 0 };
    },
    fs: {
      mkdir: (dir) => dirs.add(dir),
      readdir: (dir) => [...files.keys()].filter((f) => p.dirname(f) === dir).map((f) => p.basename(f)),
      readText: (file) => (files.has(file) ? files.get(file) : null),
      writeText: (file, text) => files.set(file, text),
      stat: (file) => (files.has(file) ? { isFile: true, isDirectory: false } : dirs.has(file) ? { isFile: false, isDirectory: true } : null),
      openLog: (file) => {
        files.set(file, '');
        return 77;
      },
      closeLog: () => {},
    },
  };
  return w;
}

const smoke = (w, opts = {}) =>
  runSmoke({ app: MAC_APP, out: OUT, tools: TOOLS, timeoutS: 240, screenshot: true, cwd: '/repo', ...opts }, w.deps);

const resultFile = (w, out = OUT) => JSON.parse(w.files.get((w.platform === 'win32' ? path.win32 : path.posix).join(out, 'smoke-result.json')));

// ---------------------------------------------------------------------------

describe('Smoke check: checkReport.js and smoke.js (T-20261207-212239-e15b)', () => {
  // ---- checkReport ---------------------------------------------------------

  test('SR-01: a good S7 report passes, as an object and as its JSON text', () => {
    const report = goodReport();
    assert.strictEqual(report.runs[0].control.calls, CONTROL_CALLS, 'the fixture is built from control.js\'s own summary');
    assert.deepStrictEqual(checkReport(report), { ok: true, problems: [] });
    assert.deepStrictEqual(checkReport(JSON.stringify(report, null, 2)), { ok: true, problems: [] });
  });

  test('SR-02: timings and cpuError are not a gate', () => {
    const slow = s7Run({ durationMs: 119_000, control: { ...control(), p50: 900, p95: 4000, max: 9000 }, page: { frames: { max: 5000 } } });
    assert.deepStrictEqual(checkReport(goodReport({ runs: [slow], cpuError: 'the CPU sampler could not be started' })), { ok: true, problems: [] });
  });

  test('SR-03: a file that is not JSON, or JSON that is not a report object, fails', () => {
    expectOnly('{"version": 1, "runs": [', 'unparseable', 'not JSON');
    expectOnly('', 'unparseable', 'not JSON');
    expectOnly(null, 'not-an-object', 'not an object');
    expectOnly('[1, 2]', 'not-an-object', 'an array');
  });

  test('SR-04: report.version other than 1 fails (the shape may have changed)', () => {
    expectOnly(goodReport({ version: 2 }), 'version', ['report.version is 2', `version ${REPORT_VERSION}`]);
    expectOnly(goodReport({ version: undefined }), 'version', 'report.version is undefined');
  });

  test('SR-05: report.error fails with the app\'s own words (tools not found)', () => {
    // perfRunner.js runScenarios: the report it writes when tests/perf is not where it looked.
    const error = 'tests/perf/flood.js not found in /empty — open the NexTerm repository, or set NEXTERM_PERF_TOOLS';
    expectOnly(goodReport({ error, runs: [], endedAt: undefined }), 'report-error', ['could not run the scenarios', error]);
  });

  test('SR-06: no S7 run fails, naming what did run; so does a report without runs', () => {
    expectOnly(goodReport({ runs: [{ scenario: 'S1', title: 'x', timedOut: false, repeat: 1 }] }), 'no-run', ['no S7 run', 'runs: S1']);
    expectOnly(goodReport({ runs: [] }), 'no-run', 'runs: none');
    expectOnly(goodReport({ runs: undefined }), 'no-run', 'report.runs is missing');
  });

  test('SR-07: an S7 run with an error fails with it (the prompt never showed, Control off)', () => {
    // runControl's error leaves no timedOut and no control behind.
    const run = { scenario: 'S7', title: 'nexterm-cli set-status from a terminal, 200 times', terminals: [], error: 'the terminal never showed its prompt', repeat: 1 };
    expectOnly(goodReport({ runs: [run] }), 'run-error', ['S7 failed in the app', 'the terminal never showed its prompt']);
    expectOnly(goodReport({ runs: [{ ...run, error: 'Settings ▸ Automation ▸ Control is off: nothing would answer nexterm-cli' }] }), 'run-error', 'Control is off');
  });

  test('SR-08: timedOut fails: control.js\'s summary never reached the screen', () => {
    expectOnly(goodReport({ runs: [s7Run({ timedOut: true, control: null })] }), 'timed-out', ['S7 timed out', 'never appeared']);
  });

  test('SR-09: an S7 run without a timedOut flag fails (the shape has changed)', () => {
    const run = s7Run();
    delete run.timedOut;
    expectOnly(goodReport({ runs: [run] }), 'no-timed-out', 'no timedOut flag');
  });

  test('SR-10: no control summary although it did not time out fails', () => {
    expectOnly(goodReport({ runs: [s7Run({ control: null })] }), 'no-control', 'no control summary');
    expectOnly(goodReport({ runs: [s7Run({ control: undefined })] }), 'no-control', 'no control summary');
  });

  test('SR-11: control.failed > 0 fails with the count and the first failure', () => {
    const failing = control({ ok: 197, failed: 3, firstError: '4 refused: the token is not this instance\'s' });
    assert.strictEqual(failing.calls, 200);
    expectOnly(goodReport({ runs: [s7Run({ control: failing })] }), 'control-failed', ['3 of 200', 'exit=4 refused']);
    expectOnly(goodReport({ runs: [s7Run({ control: { ...control(), failed: '0' } })] }), 'control-failed', 'not a number');
  });

  test('SR-12: control.calls other than 200 fails', () => {
    expectOnly(goodReport({ runs: [s7Run({ control: control({ ok: 199 }) })] }), 'control-calls', ['control.calls is 199', 'expected 200']);
    expectOnly(goodReport({ runs: [s7Run({ control: { ...control(), calls: undefined } })] }), 'control-calls', 'control.calls is undefined');
  });

  test('SR-13: every failure kind has a reason of its own, and each run of several is named', () => {
    const fixtures = {
      unparseable: '{',
      'not-an-object': 'null',
      version: goodReport({ version: 0 }),
      'report-error': goodReport({ error: 'x', runs: [] }),
      'no-run': goodReport({ runs: [] }),
      'run-error': goodReport({ runs: [s7Run({ error: 'x' })] }),
      'timed-out': goodReport({ runs: [s7Run({ timedOut: true, control: null })] }),
      'no-timed-out': goodReport({ runs: [s7Run({ timedOut: null })] }),
      'no-control': goodReport({ runs: [s7Run({ control: null })] }),
      'control-failed': goodReport({ runs: [s7Run({ control: control({ ok: 199, failed: 1 }) })] }),
      'control-calls': goodReport({ runs: [s7Run({ control: control({ ok: 150 }) })] }),
    };
    assert.deepStrictEqual(Object.keys(fixtures).sort(), [...KINDS].sort(), 'one fixture per documented kind');
    const messages = new Set();
    for (const [kind, report] of Object.entries(fixtures)) messages.add(expectOnly(report, kind).problems[0].message);
    assert.strictEqual(messages.size, KINDS.length, 'no two kinds read the same');

    const two = checkReport(goodReport({ runs: [s7Run({ repeat: 1 }), s7Run({ repeat: 2, timedOut: true, control: null })] }));
    assert.deepStrictEqual(kindsOf(two), ['timed-out']);
    assert.ok(two.problems[0].message.startsWith('S7 (repeat 2)'), two.problems[0].message);
  });

  test('SR-14: problems print on one line, joined', () => {
    const verdict = checkReport(goodReport({ version: 3, runs: [s7Run({ control: control({ ok: 10, failed: 2 }) })] }));
    assert.deepStrictEqual(kindsOf(verdict), ['version', 'control-failed', 'control-calls']);
    const line = formatProblems(verdict.problems);
    assert.ok(!line.includes('\n') && line.split('; ').length === 3, line);
  });

  // ---- smoke.js: the command line and the environment ---------------------

  test('SR-20: arguments: --app and --out required, --timeout in seconds above 0, defaults, the screenshot switches and the opt-in', () => {
    const opts = parseArgs(['--app', 'A', '--out', 'O']);
    assert.strictEqual(opts.timeoutS, 240);
    assert.strictEqual(opts.screenshot, null, 'no switch: runSmoke decides (on CI only)');
    assert.strictEqual(opts.allowUnknownIdentifier, false, 'the opt-in is off unless given');
    assert.ok(opts.tools.replace(/\\/g, '/').endsWith('/tests/perf'), opts.tools);
    assert.strictEqual(parseArgs(['--app', 'A', '--out', 'O', '--timeout', '30', '--no-screenshot', '--tools', 'T']).timeoutS, 30);
    assert.strictEqual(parseArgs(['--app', 'A', '--out', 'O', '--screenshot']).screenshot, true);
    assert.strictEqual(parseArgs(['--app', 'A', '--out', 'O', '--no-screenshot']).screenshot, false);
    assert.strictEqual(parseArgs(['--app', 'A', '--out', 'O', '--screenshot', '--no-screenshot']).screenshot, false, 'the last one wins');
    assert.strictEqual(parseArgs(['--app', 'A', '--out', 'O', '--no-screenshot', '--screenshot']).screenshot, true, 'the last one wins');
    assert.strictEqual(parseArgs(['--app', 'A', '--out', 'O', '--allow-unknown-identifier']).allowUnknownIdentifier, true);
    for (const bad of [
      [],
      ['--app', 'A'],
      ['--out', 'O'],
      ['--app', 'A', '--out', 'O', '--timeout', '0'],
      ['--app', 'A', '--out', 'O', '--timeout', 'x'],
      ['--app', '--out', 'O'],
      ['--app', 'A', '--out', 'O', '--bogus'],
      ['--app', 'A', '--out', 'O', '--allow-unknown'],
    ]) {
      assert.throws(() => parseArgs(bad), UsageError, bad.join(' '));
    }
  });

  test('SR-21: the app gets performance mode for S7, once, and none of the caller\'s NexTerm address or perf settings', () => {
    const env = perfEnv(
      { PATH: '/bin', HOME: '/h', NEXTERM_CONTROL: '/x.sock', NEXTERM_CONTROL_TOKEN: 'placeholder', nexterm_cli: '/x/nexterm-cli', NEXTERM_PERF_BATCH_MS: '0', NEXTERM_ZDOTDIR: '/z' },
      { tools: TOOLS, out: OUT }
    );
    assert.deepStrictEqual(env, {
      PATH: '/bin',
      HOME: '/h',
      NEXTERM_ZDOTDIR: '/z',
      NEXTERM_PERF: '1',
      NEXTERM_PERF_SCENARIOS: 'S7',
      NEXTERM_PERF_REPEAT: '1',
      NEXTERM_PERF_TOOLS: TOOLS,
      NEXTERM_PERF_OUT: OUT,
    });
  });

  test('SR-22: a macOS .app resolves to its Contents/MacOS program and its identifier; a folder that is not one is refused', () => {
    const w = world();
    assert.strictEqual(plistString(plist('a.b'), 'CFBundleIdentifier'), 'a.b');
    assert.deepStrictEqual(resolveApp(MAC_APP, w.deps), { exe: MAC_EXE, identifier: 'com.nexterm.ide.smoke' });
    assert.deepStrictEqual(resolveApp(MAC_EXE, w.deps), { exe: MAC_EXE, identifier: 'com.nexterm.ide.smoke' });
    assert.ok(resolveApp('/nope', w.deps).error.includes('does not exist'));
    w.deps.fs.mkdir('/build');
    assert.ok(resolveApp('/build', w.deps).error.includes('not the app\'s executable'));
  });

  // ---- smoke.js: runs -----------------------------------------------------

  test('SR-23: a good report: exit 0, the app started directly with the env and app.log, then stopped through its process group', async () => {
    const w = world({ onTick: (t, x) => t === 20_000 && x.put('report-20261208-101500.json', JSON.stringify(goodReport())) });
    const result = await smoke(w);
    assert.strictEqual(result.exitCode, 0, result.reason);
    assert.strictEqual(result.report, 'report-20261208-101500.json');
    assert.strictEqual(w.spawned.cmd, MAC_EXE, 'the program itself, not `open`');
    assert.deepStrictEqual(w.spawned.args, []);
    assert.strictEqual(w.spawned.options.detached, true, 'a process group of its own');
    assert.deepStrictEqual(w.spawned.options.stdio, ['ignore', 77, 77], 'stdout and stderr to app.log');
    assert.ok(w.files.has(`${OUT}/app.log`));
    assert.strictEqual(w.spawned.options.env.NEXTERM_PERF_OUT, OUT);
    assert.strictEqual(w.spawned.options.env.NEXTERM_PERF_SCENARIOS, 'S7');
    assert.deepStrictEqual(w.groupSignals, ['4242:SIGTERM'], 'SIGTERM to its group, nothing else');
    assert.deepStrictEqual(w.child.signals, []);
    assert.strictEqual(result.stop.graceful, true);
    assert.strictEqual(result.exitedOnItsOwn, false);
    assert.strictEqual(result.screenshot, null, 'no screenshot when it passed');
    assert.deepStrictEqual(w.commands, []);
    const saved = resultFile(w);
    assert.strictEqual(saved.ok, true);
    assert.strictEqual(saved.env.NEXTERM_PERF_TOOLS, TOOLS);
    assert.ok(w.logs.at(-1).startsWith('smoke: PASS'), w.logs.at(-1));
  });

  test('SR-24: the timeout: no report within --timeout fails with a readable reason, a screenshot, and the app stopped', async () => {
    const w = world();
    const result = await smoke(w, { timeoutS: 240 });
    assert.strictEqual(result.exitCode, 1);
    assert.ok(result.reason.includes('no report-*.json') && result.reason.includes('within 240 s') && result.reason.includes('still running'), result.reason);
    assert.ok(w.clock >= 240_000 && w.clock < 240_000 + DEFAULTS.pollMs + DEFAULTS.graceMs, `gave up at ${w.clock} ms`);
    assert.deepStrictEqual(w.commands, [`screencapture -x ${OUT}/screenshot.png`], 'a screenshot, taken before the stop');
    assert.deepStrictEqual(result.screenshot, { tool: 'screencapture', file: `${OUT}/screenshot.png` });
    assert.deepStrictEqual(w.groupSignals, ['4242:SIGTERM']);
    assert.strictEqual(resultFile(w).reason, result.reason);
    assert.ok(w.logs.some((l) => l.startsWith('smoke: still waiting')), 'it says it is still waiting');
    assert.ok(w.logs.at(-1).startsWith('smoke: FAIL — no report-*.json'), w.logs.at(-1));
  });

  test('SR-25: the app exits early: fails at once with its exit code or signal, nothing is signalled', async () => {
    for (const [code, signal, says] of [[3, null, 'exit code 3'], [null, 'SIGSEGV', 'signal SIGSEGV']]) {
      const w = world({ onTick: (t, x) => t === 5000 && x.child.exit(code, signal) });
      const result = await smoke(w);
      assert.strictEqual(result.exitCode, 1);
      assert.ok(result.reason.includes('exited before writing a report') && result.reason.includes(says), result.reason);
      assert.ok(w.clock <= 5000 + DEFAULTS.pollMs, `noticed at ${w.clock} ms, not at the timeout`);
      assert.deepStrictEqual(w.groupSignals, [], 'no signal to a process that is gone');
      assert.deepStrictEqual(w.child.signals, []);
      assert.strictEqual(result.stop, null);
      assert.strictEqual(result.exitedOnItsOwn, true);
      assert.deepStrictEqual(result.appExit, { code, signal });
    }
  });

  test('SR-26: a report the checker rejects fails with the checker\'s reason', async () => {
    const bad = goodReport({ runs: [s7Run({ control: control({ ok: 190, failed: 10, firstError: '5 not_responding' }) })] });
    const w = world({ onTick: (t, x) => t === 3000 && x.put('report-1.json', JSON.stringify(bad)) });
    const result = await smoke(w, { screenshot: false });
    assert.strictEqual(result.exitCode, 1);
    assert.ok(result.reason.startsWith('report-1.json is not a good smoke report') && result.reason.includes('10 of 200'), result.reason);
    assert.deepStrictEqual(result.problems.map((p) => p.kind), ['control-failed']);
    assert.strictEqual(result.screenshot, null, '--no-screenshot is honoured');
    assert.deepStrictEqual(w.commands, []);
    assert.deepStrictEqual(w.groupSignals, ['4242:SIGTERM']);
  });

  test('SR-27: a report still being written is read again; one that never becomes JSON fails after the settle time', async () => {
    const whole = JSON.stringify(goodReport());
    const later = world({
      onTick: (t, x) => {
        if (t === 3000) x.put('report-2.json', whole.slice(0, 40));
        if (t === 6000) x.put('report-2.json', whole);
      },
    });
    assert.strictEqual((await smoke(later)).exitCode, 0);

    const never = world({ onTick: (t, x) => t === 3000 && x.put('report-3.json', whole.slice(0, 40)) });
    const result = await smoke(never, { screenshot: false });
    assert.strictEqual(result.exitCode, 1);
    assert.ok(result.reason.includes('not JSON'), result.reason);
    assert.ok(never.clock >= 3000 + DEFAULTS.settleMs && never.clock < 60_000, `gave up at ${never.clock} ms`);
  });

  test('SR-28: the app exiting on its own after a good report still fails', async () => {
    const w = world({
      onTick: (t, x) => {
        if (t === 3000) {
          x.put('report-4.json', JSON.stringify(goodReport()));
          x.child.exit(0);
        }
      },
    });
    const result = await smoke(w, { screenshot: false });
    assert.strictEqual(result.exitCode, 1);
    assert.ok(result.reason.includes('exited on its own after writing report-4.json') && result.reason.includes('exit code 0'), result.reason);
    assert.deepStrictEqual(w.groupSignals, []);
  });

  test('SR-29: an app that ignores SIGTERM gets SIGKILL after the grace time; a good run still passes and says so', async () => {
    const w = world({
      onTick: (t, x) => t === 3000 && x.put('report-5.json', JSON.stringify(goodReport())),
      onSignal: (name, x) => name === 'SIGKILL' && x.child.exit(null, 'SIGKILL'),
    });
    const result = await smoke(w);
    assert.strictEqual(result.exitCode, 0, result.reason);
    assert.deepStrictEqual(w.groupSignals, ['4242:SIGTERM', '4242:SIGKILL']);
    assert.deepStrictEqual({ graceful: result.stop.graceful, forced: result.stop.forced, exited: result.stop.exited }, { graceful: false, forced: true, exited: true });
    assert.ok(w.logs.some((l) => l.includes('it had to be killed')));
  });

  test('SR-30: an app that cannot be stopped turns a pass into a failure', async () => {
    const w = world({ onTick: (t, x) => t === 3000 && x.put('report-6.json', JSON.stringify(goodReport())), onSignal: () => {} });
    const result = await smoke(w);
    assert.strictEqual(result.exitCode, 1);
    assert.ok(result.reason.includes('did not exit when stopped'), result.reason);
  });

  test('SR-31: Windows: no process group, taskkill /PID /T then /F, never a POSIX signal; Windows paths', async () => {
    const exe = 'C:\\a b\\NexTerm\\nexterm.exe';
    const out = 'C:\\work\\smoke out';
    const w = world({
      platform: 'win32',
      // As on the CI runner: off CI a Windows executable is refused (SR-38).
      env: { CI: 'true' },
      onTick: (t, x) => t === 3000 && x.files.set(path.win32.join(out, 'report-7.json'), JSON.stringify(goodReport())),
      // WM_CLOSE held by the app's quit question; /F works.
      run: (cmd, args, x) => {
        if (cmd === 'taskkill' && args.includes('/F')) x.child.exit(1);
        return { code: 0 };
      },
    });
    w.files.set(exe, '');
    const result = await runSmoke({ app: exe, out, tools: 'C:\\repo\\tests\\perf', timeoutS: 240, screenshot: true, cwd: 'C:\\repo' }, w.deps);
    assert.strictEqual(result.exitCode, 0, result.reason);
    assert.strictEqual(w.spawned.cmd, exe);
    assert.strictEqual(w.spawned.options.detached, false);
    assert.deepStrictEqual(w.commands, ['taskkill /PID 4242 /T', 'taskkill /PID 4242 /T /F']);
    assert.deepStrictEqual(w.groupSignals, [], 'no process group on Windows');
    assert.deepStrictEqual(w.child.signals, []);
    assert.strictEqual(result.stop.forced, true);
    assert.ok(w.files.has(path.win32.join(out, 'smoke-result.json')) && w.files.has(path.win32.join(out, 'app.log')));
  });

  test('SR-32: screenshots: on CI only by default, --screenshot / --no-screenshot force it; one tool per platform, X11 only with a DISPLAY; PowerShell gets the path in a variable, not in its command', async () => {
    // The default follows CI, through the real command line's option.
    const cases = [
      { env: {}, args: [], taken: false, says: 'no screenshot (off CI one is taken only with --screenshot)' },
      { env: { CI: 'false' }, args: [], taken: false, says: 'no screenshot (off CI one is taken only with --screenshot)' },
      { env: { CI: 'true' }, args: [], taken: true },
      { env: {}, args: ['--screenshot'], taken: true },
      { env: { CI: 'true' }, args: ['--no-screenshot'], taken: false, says: 'no screenshot (--no-screenshot)' },
    ];
    for (const { env, args, taken, says } of cases) {
      const label = `CI=${env.CI ?? '(unset)'} ${args.join(' ') || '(no switch)'}`;
      const w = world({ env });
      const result = await smoke(w, { timeoutS: 5, screenshot: parseArgs(['--app', MAC_APP, '--out', OUT, ...args]).screenshot });
      assert.strictEqual(result.exitCode, 1, label);
      assert.deepStrictEqual(w.commands, taken ? [`screencapture -x ${OUT}/screenshot.png`] : [], `${label}: a screenshot should ${taken ? '' : 'not '}be taken`);
      assert.deepStrictEqual(result.screenshot, taken ? { tool: 'screencapture', file: `${OUT}/screenshot.png` } : null, label);
      if (says) assert.ok(w.logs.includes(`smoke: ${says}`), `${label}: ${w.logs.join(' | ')}`);
    }

    assert.deepStrictEqual(screenshotCommands('darwin', '/o').map((c) => c.cmd), ['screencapture']);
    assert.deepStrictEqual(screenshotCommands('linux', '/o', { DISPLAY: ':99' }).map((c) => c.cmd), ['import', 'xwd']);
    assert.deepStrictEqual(screenshotCommands('linux', '/o', {}), []);
    // ' and PowerShell's other single quotes (U+2018..U+201B) in the folder name.
    const tricky = "C:\\it's \u2018a\u2019 \u201Ab\u201B";
    const png = path.win32.join(tricky, 'screenshot.png');
    const [win] = screenshotCommands('win32', tricky);
    assert.strictEqual(win.cmd, 'powershell.exe');
    assert.deepStrictEqual(win.env, { [SCREENSHOT_PATH_VAR]: png }, 'the path goes in through the environment');
    const command = win.args.at(-1);
    for (const piece of [tricky, 'screenshot.png', "it''s", '\u2018', '\u2019', '\u201A', '\u201B']) {
      assert.ok(!command.includes(piece), `the -Command text holds "${piece}": ${command}`);
    }
    assert.ok(command.includes(`$bmp.Save($env:${SCREENSHOT_PATH_VAR}, `), command);
    assert.strictEqual(screenshotCommands('win32', 'D:\\other')[0].args.at(-1), command, 'the same command text whatever the path');

    // A run on Windows hands PowerShell its own environment plus the path.
    const ww = world({
      platform: 'win32',
      env: { CI: 'true', SystemRoot: 'C:\\Windows' },
      run: (cmd, args, x) => {
        if (cmd !== 'taskkill') return { code: 1, error: 'exit code 1' };
        x.child.exit(1);
        return { code: 0 };
      },
    });
    const exe = 'C:\\b\\nexterm.exe';
    ww.files.set(exe, '');
    await runSmoke({ app: exe, out: tricky, tools: TOOLS, timeoutS: 5, cwd: 'C:\\repo' }, ww.deps);
    const shot = ww.commands.findIndex((c) => c.startsWith('powershell.exe'));
    assert.ok(shot >= 0, ww.commands.join(' | '));
    assert.ok(!ww.commands[shot].includes(png), 'no path in the PowerShell command line');
    assert.strictEqual(ww.commandOptions[shot].env[SCREENSHOT_PATH_VAR], png);
    assert.strictEqual(ww.commandOptions[shot].env.SystemRoot, 'C:\\Windows', 'and the script\'s own environment');
    assert.strictEqual(ww.commandOptions[shot].env.CI, 'true');

    const w = world({ platform: 'linux', env: { CI: 'true', DISPLAY: ':99' }, run: () => ({ code: null, error: 'not installed' }) });
    w.files.set('/build/nexterm', '');
    const result = await runSmoke({ app: '/build/nexterm', out: OUT, tools: TOOLS, timeoutS: 5, screenshot: true, cwd: '/repo' }, w.deps);
    assert.strictEqual(result.exitCode, 1);
    assert.ok(result.reason.includes('within 5 s'), result.reason);
    assert.deepStrictEqual(w.commands.map((c) => c.split(' ')[0]), ['import', 'xwd']);
    assert.ok(result.screenshot.error.includes('import: not installed') && result.screenshot.error.includes('xwd: not installed'), result.screenshot.error);
    assert.strictEqual(result.identifier, null, 'no identifier outside a macOS bundle');
  });

  test('SR-33: the real identifier is refused off CI (any letter case, opt-in or not), before anything starts; on CI it runs; com.nexterm.ide.smoke runs off CI', async () => {
    const local = world({ identifier: REAL_IDENTIFIER });
    const refused = await smoke(local);
    assert.strictEqual(refused.exitCode, 1);
    assert.ok(refused.reason.includes(`real identifier ${REAL_IDENTIFIER}`), refused.reason);
    assert.strictEqual(local.spawned, null, 'nothing was started');
    assert.ok(!local.files.has(`${OUT}/app.log`), 'not even app.log was opened');
    assert.strictEqual(resultFile(local).reason, refused.reason);

    // The opt-in is for an identifier that cannot be read, never for the real one; macOS's
    // default file system does not tell letter cases apart, so neither does the check.
    for (const [identifier, allowUnknownIdentifier] of [[REAL_IDENTIFIER, true], ['COM.NEXTERM.IDE', false], ['com.NexTerm.ide', true]]) {
      const w = world({ identifier });
      const result = await smoke(w, { allowUnknownIdentifier });
      assert.strictEqual(result.exitCode, 1, `${identifier} ${allowUnknownIdentifier}`);
      assert.ok(result.reason.includes(`real identifier ${REAL_IDENTIFIER}`) && result.reason.includes('--allow-unknown-identifier does not change this'), result.reason);
      assert.strictEqual(w.spawned, null, `${identifier}: nothing was started`);
    }

    const ci = world({ identifier: REAL_IDENTIFIER, env: { CI: 'true' }, onTick: (t, x) => t === 3000 && x.put('report-8.json', JSON.stringify(goodReport())) });
    const onCi = await smoke(ci);
    assert.strictEqual(onCi.exitCode, 0, onCi.reason);
    assert.strictEqual(onCi.ci, true);
    const falseCi = world({ identifier: REAL_IDENTIFIER, env: { CI: 'false' } });
    assert.strictEqual((await smoke(falseCi)).exitCode, 1);
    assert.strictEqual(falseCi.spawned, null);

    const own = world({ identifier: 'com.nexterm.ide.smoke', onTick: (t, x) => t === 3000 && x.put('report-9.json', JSON.stringify(goodReport())) });
    const ran = await smoke(own);
    assert.strictEqual(ran.exitCode, 0, ran.reason);
    assert.deepStrictEqual({ ci: ran.ci, identifier: ran.identifier, optIn: ran.allowUnknownIdentifier }, { ci: false, identifier: 'com.nexterm.ide.smoke', optIn: false });
    assert.strictEqual(own.spawned.cmd, MAC_EXE);
    assert.strictEqual(localRefusal({ exe: MAC_EXE, identifier: 'com.nexterm.ide.smoke' }, { platform: 'darwin' }), null);
  });

  test('SR-34: an app that cannot be started fails with why, and nothing is signalled or captured', async () => {
    const err = Object.assign(new Error('spawn /build/NexTerm.app/Contents/MacOS/nexterm EACCES'), { code: 'EACCES' });
    const w = world({ spawnError: err });
    const result = await smoke(w);
    assert.strictEqual(result.exitCode, 1);
    assert.ok(result.reason.startsWith(`could not start ${MAC_EXE}`) && result.reason.includes('EACCES'), result.reason);
    assert.deepStrictEqual(w.commands, []);
    assert.deepStrictEqual(w.groupSignals, []);
  });

  test('SR-35: a report already in --out is not taken for this run\'s', async () => {
    const w = world();
    w.put('report-20200101-000000.json', JSON.stringify(goodReport()));
    const result = await smoke(w, { timeoutS: 10, screenshot: false });
    assert.strictEqual(result.exitCode, 1);
    assert.ok(result.reason.includes('no report-*.json'), result.reason);
  });

  test('SR-36: interrupted (Ctrl+C): the app is stopped and the exit code is 130', async () => {
    const signal = { aborted: false };
    const w = world({ onTick: (t) => t === 4000 && (signal.aborted = true) });
    w.deps.signal = signal;
    const result = await smoke(w);
    assert.strictEqual(result.exitCode, 130);
    assert.strictEqual(result.reason, 'interrupted');
    assert.deepStrictEqual(w.groupSignals, ['4242:SIGTERM']);
    assert.deepStrictEqual(w.commands, [], 'no screenshot for an interruption');
  });

  /** runSmoke on `app` with nothing to answer; the result and the world. */
  const runOn = async ({ platform, app, env = {}, identifier, allowUnknownIdentifier, report = false }) => {
    const out = platform === 'win32' ? 'C:\\work\\smoke-out' : OUT;
    const p = platform === 'win32' ? path.win32 : path.posix;
    const w = world({ platform, env, identifier, onTick: (t, x) => report && t === 3000 && x.files.set(p.join(out, 'report-10.json'), JSON.stringify(goodReport())) });
    w.files.set(app, '');
    const result = await smoke(w, { app, out, allowUnknownIdentifier, screenshot: false });
    return { w, result, out };
  };
  /** Refused off CI: exit 1, the reason on one line in smoke-result.json, nothing started, no app.log. */
  const assertRefused = ({ w, result, out = OUT }, says) => {
    assert.strictEqual(result.exitCode, 1, result.reason);
    for (const text of says) assert.ok(result.reason.includes(text), `"${result.reason}" does not say "${text}"`);
    assert.ok(!result.reason.includes('\n'), 'one line');
    assert.strictEqual(w.spawned, null, 'nothing was started');
    assert.ok(![...w.files.keys()].some((f) => f.endsWith('app.log')), 'not even app.log was opened');
    assert.deepStrictEqual(w.groupSignals, []);
    assert.deepStrictEqual(w.commands, []);
    const saved = resultFile(w, out);
    assert.deepStrictEqual({ ok: saved.ok, exitCode: saved.exitCode, reason: saved.reason, ci: saved.ci }, { ok: false, exitCode: 1, reason: result.reason, ci: false });
  };

  test('SR-37: macOS off CI: an executable outside a .app bundle (the bare target/release/nexterm) is refused before anything starts; on CI it runs', async () => {
    assert.strictEqual(macBundleOf(MAC_EXE), MAC_APP);
    assert.strictEqual(macBundleOf(BARE_MAC_EXE), null);
    assert.strictEqual(macBundleOf('/build/NexTerm.app/nexterm'), null, 'beside a bundle is not inside one');
    for (const env of [{}, { CI: '' }, { CI: '0' }, { CI: 'false' }]) {
      const refused = await runOn({ platform: 'darwin', app: BARE_MAC_EXE, env });
      assertRefused(refused, [`${BARE_MAC_EXE} is not inside a .app bundle`, 'identifier cannot be read', `real ${REAL_IDENTIFIER}`, 'pass the .app', '--allow-unknown-identifier']);
      assert.strictEqual(refused.result.identifier, null);
    }
    const beside = await runOn({ platform: 'darwin', app: '/build/NexTerm.app/nexterm' });
    assertRefused(beside, ['is not inside a .app bundle']);

    const ci = await runOn({ platform: 'darwin', app: BARE_MAC_EXE, env: { CI: 'true' }, report: true });
    assert.strictEqual(ci.result.exitCode, 0, ci.result.reason);
    assert.strictEqual(ci.w.spawned.cmd, BARE_MAC_EXE, 'CI is unchanged: it starts');
  });

  test('SR-38: off CI an app whose identifier cannot be read is refused: Linux, Windows, a bundle without CFBundleIdentifier; on CI each runs', async () => {
    const cases = [
      { platform: 'linux', app: '/repo/src-tauri/target/release/nexterm', says: ['a Linux or Windows executable names none'] },
      { platform: 'win32', app: 'C:\\repo\\src-tauri\\target\\release\\nexterm.exe', says: ['a Linux or Windows executable names none'] },
      { platform: 'darwin', app: MAC_EXE, identifier: null, says: ['Contents/Info.plist names no CFBundleIdentifier'] },
    ];
    for (const { platform, app, identifier, says } of cases) {
      const refused = await runOn({ platform, app, identifier });
      assertRefused(refused, [`the identifier of ${app} cannot be read`, `real ${REAL_IDENTIFIER}`, '--allow-unknown-identifier', 'run on CI', ...says]);
      const ci = await runOn({ platform, app, identifier, env: { CI: 'true' }, report: true });
      assert.strictEqual(ci.result.exitCode, 0, `${platform} on CI: ${ci.result.reason}`);
      assert.strictEqual(ci.w.spawned.cmd, app);
      assert.ok(!ci.w.logs.some((l) => l.includes('--allow-unknown-identifier')), 'CI needs no opt-in and logs none');
    }
    // The .app given as a folder, its plist without the key: the same refusal.
    const folder = world({ identifier: null });
    assertRefused({ w: folder, result: await smoke(folder) }, [`the identifier of ${MAC_EXE} cannot be read`]);
  });

  test('SR-39: --allow-unknown-identifier lets an unknown identifier through off CI, says so, and is recorded', async () => {
    const cases = [
      { platform: 'darwin', app: BARE_MAC_EXE },
      { platform: 'darwin', app: MAC_EXE, identifier: null },
      { platform: 'linux', app: '/repo/src-tauri/target/release/nexterm' },
      { platform: 'win32', app: 'C:\\repo\\src-tauri\\target\\release\\nexterm.exe' },
    ];
    for (const { platform, app, identifier } of cases) {
      const { w, result } = await runOn({ platform, app, identifier, allowUnknownIdentifier: true, report: true });
      assert.strictEqual(result.exitCode, 0, `${platform} ${app}: ${result.reason}`);
      assert.strictEqual(w.spawned.cmd, app);
      assert.deepStrictEqual({ ci: result.ci, identifier: result.identifier, optIn: result.allowUnknownIdentifier }, { ci: false, identifier: null, optIn: true });
      assert.strictEqual(resultFile(w, platform === 'win32' ? 'C:\\work\\smoke-out' : OUT).allowUnknownIdentifier, true, 'smoke-result.json shows the opt-in was used');
      assert.ok(w.logs.some((l) => l.startsWith('smoke: --allow-unknown-identifier: starting') && l.includes(`must not be a build of ${REAL_IDENTIFIER}`)), w.logs.join(' | '));
    }
    // A known identifier of its own needs no opt-in and logs none.
    const own = await runOn({ platform: 'darwin', app: MAC_EXE, report: true });
    assert.strictEqual(own.result.exitCode, 0, own.result.reason);
    assert.ok(!own.w.logs.some((l) => l.includes('--allow-unknown-identifier')));
  });

  // ---- the command lines ---------------------------------------------------

  test('SR-40: smoke.js: usage errors exit 2 with the usage line; --help exits 0', () => {
    const none = spawnSync(process.execPath, [SMOKE_CLI], { encoding: 'utf8' });
    assert.strictEqual(none.status, 2, none.stderr);
    assert.ok(none.stderr.includes('--app is required') && none.stderr.includes('usage: node tests/smoke/smoke.js'), none.stderr);
    const zero = spawnSync(process.execPath, [SMOKE_CLI, '--app', 'x', '--out', 'y', '--timeout', '0'], { encoding: 'utf8' });
    assert.strictEqual(zero.status, 2, zero.stderr);
    const help = spawnSync(process.execPath, [SMOKE_CLI, '--help'], { encoding: 'utf8' });
    assert.strictEqual(help.status, 0, help.stderr);
  });

  test('SR-41: smoke.js: an --app that does not exist fails with exit 1, a readable line and smoke-result.json', () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'nexterm-smoke-test-'));
    try {
      const out = path.join(dir, 'out');
      const ran = spawnSync(process.execPath, [SMOKE_CLI, '--app', path.join(dir, 'missing-app'), '--out', out, '--no-screenshot'], { encoding: 'utf8' });
      assert.strictEqual(ran.status, 1, ran.stdout + ran.stderr);
      assert.ok(ran.stdout.includes('smoke: FAIL') && ran.stdout.includes('does not exist'), ran.stdout);
      const saved = JSON.parse(readFileSync(path.join(out, 'smoke-result.json'), 'utf8'));
      assert.strictEqual(saved.ok, false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('SR-42: checkReport.js: OK and exit 0 for a good file, FAIL with the reason and exit 1 for a bad one, exit 2 without one', () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'nexterm-smoke-test-'));
    try {
      const good = path.join(dir, 'report-good.json');
      const bad = path.join(dir, 'report-bad.json');
      writeFileSync(good, JSON.stringify(goodReport()));
      writeFileSync(bad, JSON.stringify(goodReport({ runs: [s7Run({ timedOut: true, control: null })] })));
      const ok = spawnSync(process.execPath, [CHECK_CLI, good], { encoding: 'utf8' });
      assert.strictEqual(ok.status, 0, ok.stdout);
      assert.ok(ok.stdout.startsWith('OK '), ok.stdout);
      const fail = spawnSync(process.execPath, [CHECK_CLI, bad], { encoding: 'utf8' });
      assert.strictEqual(fail.status, 1, fail.stdout);
      assert.ok(fail.stdout.startsWith('FAIL ') && fail.stdout.includes('S7 timed out'), fail.stdout);
      const missing = spawnSync(process.execPath, [CHECK_CLI, path.join(dir, 'nope.json')], { encoding: 'utf8' });
      assert.strictEqual(missing.status, 1);
      assert.ok(missing.stdout.includes('cannot read it'), missing.stdout);
      assert.strictEqual(spawnSync(process.execPath, [CHECK_CLI], { encoding: 'utf8' }).status, 2);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('SR-43: smoke.js off CI: an executable whose identifier cannot be read is refused with exit 1 and one line in smoke-result.json; nothing is started', () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'nexterm-smoke-test-'));
    try {
      // An empty file, not an app: on macOS it is outside a bundle, elsewhere no identifier can be read.
      const app = path.join(dir, process.platform === 'win32' ? 'nexterm.exe' : 'nexterm');
      writeFileSync(app, '');
      const out = path.join(dir, 'out');
      const env = { ...process.env };
      for (const key of Object.keys(env)) if (key.toUpperCase() === 'CI') delete env[key];
      const ran = spawnSync(process.execPath, [SMOKE_CLI, '--app', app, '--out', out], { encoding: 'utf8', env });
      assert.strictEqual(ran.status, 1, ran.stdout + ran.stderr);
      assert.ok(ran.stdout.includes('smoke: FAIL') && ran.stdout.includes('--allow-unknown-identifier'), ran.stdout);
      const saved = JSON.parse(readFileSync(path.join(out, 'smoke-result.json'), 'utf8'));
      assert.deepStrictEqual({ ok: saved.ok, exitCode: saved.exitCode, ci: saved.ci, optIn: saved.allowUnknownIdentifier }, { ok: false, exitCode: 1, ci: false, optIn: false });
      assert.ok(!saved.reason.includes('\n'), 'one line');
      assert.ok(saved.reason.includes(process.platform === 'darwin' ? 'is not inside a .app bundle' : 'cannot be read'), saved.reason);
      assert.ok(!existsSync(path.join(out, 'app.log')), 'nothing was started: no app.log');
      assert.strictEqual(saved.env, null, 'no environment was put together for an app');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  // ---- what the checker and the launcher rely on ---------------------------

  test('SR-90: the report\'s shape as perfRunner.js writes it: version 1, report.error, S7\'s count, run.error, timedOut, control', () => {
    const runner = read('src/lib/perf/perfRunner.js');
    const calls = /^export const CONTROL_CALLS = (\d+);$/m.exec(runner);
    assert.ok(calls, 'perfRunner.js exports CONTROL_CALLS');
    assert.strictEqual(Number(calls[1]), CONTROL_CALLS, 'checkReport.js expects perfRunner.js\'s count');
    assert.ok(/^ {2}S7: \{\n[^}]*control: \{ count: CONTROL_CALLS, interval: CONTROL_INTERVAL_MS \}/m.test(runner), 'S7 is the control scenario');
    for (const piece of [
      "const report = { version: 1,",
      'report.error = `tests/perf/flood.js not found',
      'return write(`report-${stamp}.json`',
      'const reportPath = await write(`report-${stamp}.json`',
      'const run = { scenario: id, title: scenario.title, terminals: [] };',
      'run.timedOut = !summary;',
      'run.control = summary ? read() : null;',
      'run.error = String(err?.message || err);',
      "throw new Error('the terminal never showed its prompt')",
      'report.runs.push({ ...run, repeat });',
    ]) {
      assert.ok(runner.includes(piece), `perfRunner.js no longer has: ${piece}`);
    }
    const stats = read('src/lib/perf/perfStats.js');
    assert.ok(stats.includes('calls: Number(calls),') && stats.includes('failed: Number(failed),') && stats.includes('firstError: error ?'), 'parseControlSummary\'s fields');
  });

  test('SR-91: the variables smoke.js sets are the ones the backend reads, and the report name is one it writes', () => {
    const perf = read('src-tauri/src/perf.rs');
    const env = perfEnv({}, { tools: TOOLS, out: OUT });
    for (const key of Object.keys(env)) assert.ok(perf.includes(`"${key}"`), `src-tauri/src/perf.rs does not read ${key}`);
    assert.ok(perf.includes('Some(v) if !v.is_empty() && v != "0"'), 'NEXTERM_PERF=1 switches it on');
    assert.ok(read('src-tauri/src/commands/perf.rs').includes('let dir = perf::out_dir();'), 'the report goes to NEXTERM_PERF_OUT');
    assert.ok(read('src/App.jsx').includes('startPerfMode();'), 'the page starts performance mode');
  });
});
