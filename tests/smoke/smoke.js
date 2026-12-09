#!/usr/bin/env node
/**
 * The smoke check (T-20261207-212239-e15b): start the built app, let its
 * performance mode run scenario S7, and fail unless a good report comes back.
 *
 *   node tests/smoke/smoke.js --app <executable, or a macOS .app> --out <dir>
 *        [--timeout <s>] [--tools <dir>] [--no-screenshot]
 *
 * In order:
 *  1. makes --out;
 *  2. starts the executable itself — on macOS the .app's Contents/MacOS
 *     program (given the .app, it reads which one from Info.plist), never
 *     `open`, which would not hand the environment on — with NEXTERM_PERF=1,
 *     NEXTERM_PERF_SCENARIOS=S7, NEXTERM_PERF_REPEAT=1, NEXTERM_PERF_TOOLS
 *     (--tools, this repository's tests/perf by default) and
 *     NEXTERM_PERF_OUT=<out> (src-tauri/src/perf.rs); its stdout and stderr
 *     go to <out>/app.log;
 *  3. waits up to --timeout seconds (240) for a new <out>/report-*.json,
 *     which the page writes when S7 is over (src/lib/perf/perfRunner.js), and
 *     fails at once when the app exits first;
 *  4. checks the report (checkReport.js) — a file still being written is
 *     read again for a few seconds before it counts as broken;
 *  5. on a failure, takes a best-effort screenshot into --out (macOS
 *     `screencapture -x`, X11 `import` or `xwd` when DISPLAY is set, Windows
 *     PowerShell CopyFromScreen); --no-screenshot leaves it out, which a run
 *     on someone's own desktop wants;
 *  6. stops the process it started and nothing else: on macOS and Linux the
 *     app is started as the leader of a process group of its own, which gets
 *     SIGTERM and, after 15 s, SIGKILL; on Windows `taskkill /PID <pid> /T`,
 *     then with /F. Nothing is signalled once the app has exited, so a reused
 *     process id is never hit;
 *  7. writes <out>/smoke-result.json and exits 0 only when the report was
 *     good and the app was still running when it was stopped.
 *
 * Exit codes: 0 good, 1 failed, 2 usage, 130 interrupted (the app is stopped
 * first).
 *
 * It does not start a display: on Linux run it under `xvfb-run -a`.
 *
 * Whose data. The app has no switch for a data folder of its own: its
 * settings, WebView storage and session files are kept under its bundle
 * identifier. A local run therefore needs a build with an identifier of its
 * own (TEST_INFRA.md, Performance mode: `--config '{"identifier": …}'`). On
 * macOS this script reads the identifier from the bundle's Info.plist and
 * refuses the real one, `com.nexterm.ide`, unless CI is set (a CI runner is
 * fresh). Elsewhere the identifier cannot be read from the executable, and
 * keeping a local run off real data is up to whoever starts it. Whatever
 * NEXTERM_PERF_*, NEXTERM_CONTROL, NEXTERM_CONTROL_TOKEN or NEXTERM_CLI the
 * caller's environment has is not handed on: started from a NexTerm
 * terminal, the app under test must not be given that NexTerm's address.
 *
 * Node's own modules only, and every outside effect (spawn, the clock, the
 * file system, signals, commands) comes in through `deps`, so
 * tests/adversarial/smoke_report.test.js runs each branch in milliseconds
 * without an app.
 */
import { execFile, spawn as nodeSpawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { checkReport, formatProblems } from './checkReport.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(HERE, '..', '..');
export const DEFAULT_TOOLS = path.join(REPO_ROOT, 'tests', 'perf');

export const DEFAULTS = Object.freeze({
  timeoutS: 240,
  /** How often --out is looked at. */
  pollMs: 1000,
  /** From SIGTERM (or taskkill without /F) to SIGKILL (or /F). */
  graceMs: 15_000,
  /** How long to wait for the exit after the forced stop. */
  killWaitMs: 5_000,
  /** How long a report that is not JSON yet may take to be written whole. */
  settleMs: 10_000,
  /** Each screenshot tool's limit. */
  screenshotMs: 20_000,
  /** A line in the log while waiting, this often. */
  noteMs: 30_000,
});

/** The identifier of a real install, whose data a local run must not touch. */
export const REAL_IDENTIFIER = 'com.nexterm.ide';
/** What perfRunner.js names its report: `report-<stamp>.json` (perf.rs report_name_ok). */
export const REPORT_FILE = /^report-[A-Za-z0-9._-]+\.json$/;
/** Never handed on from the caller's environment (see the top of this file). */
const DROPPED_ENV = /^(NEXTERM_PERF(_.*)?|NEXTERM_CONTROL|NEXTERM_CONTROL_TOKEN|NEXTERM_CLI)$/i;

export const USAGE =
  'usage: node tests/smoke/smoke.js --app <executable, or a macOS .app> --out <dir> [--timeout <s>] [--tools <dir>] [--no-screenshot]';

export class UsageError extends Error {}

const pathFor = (platform) => (platform === 'win32' ? path.win32 : path.posix);
const envFlag = (value) => typeof value === 'string' && value.trim() !== '' && value.trim() !== '0' && value.trim().toLowerCase() !== 'false';

/** The command line, or a UsageError saying what is wrong with it. */
export function parseArgs(argv) {
  const opts = { app: null, out: null, timeoutS: DEFAULTS.timeoutS, tools: DEFAULT_TOOLS, screenshot: true, help: false };
  for (let i = 0; i < argv.length; i += 1) {
    const key = argv[i];
    const value = () => {
      const next = argv[i + 1];
      if (next === undefined || next.startsWith('--')) throw new UsageError(`${key} needs a value`);
      i += 1;
      return next;
    };
    if (key === '--app') opts.app = value();
    else if (key === '--out') opts.out = value();
    else if (key === '--tools') opts.tools = value();
    else if (key === '--timeout') {
      const raw = value();
      const seconds = Number(raw);
      if (!Number.isFinite(seconds) || seconds <= 0) throw new UsageError(`--timeout takes seconds above 0, not ${raw}`);
      opts.timeoutS = seconds;
    } else if (key === '--no-screenshot') opts.screenshot = false;
    else if (key === '--help' || key === '-h') opts.help = true;
    else throw new UsageError(`unknown argument ${key}`);
  }
  if (opts.help) return opts;
  if (!opts.app) throw new UsageError('--app is required');
  if (!opts.out) throw new UsageError('--out is required');
  return opts;
}

/** The app's environment: the caller's, less what must not be handed on, plus performance mode's. */
export function perfEnv(base, { tools, out }) {
  const env = {};
  for (const [key, value] of Object.entries(base ?? {})) {
    if (!DROPPED_ENV.test(key)) env[key] = value;
  }
  return {
    ...env,
    NEXTERM_PERF: '1',
    NEXTERM_PERF_SCENARIOS: 'S7',
    NEXTERM_PERF_REPEAT: '1',
    NEXTERM_PERF_TOOLS: tools,
    NEXTERM_PERF_OUT: out,
  };
}

/** A `<string>` value of an XML property list, or null. */
export function plistString(xml, key) {
  const match = new RegExp(`<key>${key}</key>\\s*<string>([^<]*)</string>`).exec(xml ?? '');
  return match ? match[1].trim() : null;
}

/**
 * The program to start for `app` and, for a macOS bundle, its identifier:
 * `{ exe, identifier }`, or `{ error }`.
 */
export function resolveApp(app, { fs: files, platform }) {
  const p = pathFor(platform);
  const found = files.stat(app);
  if (!found) return { error: `${app} does not exist` };
  if (found.isDirectory) {
    if (!/\.app$/i.test(app)) return { error: `${app} is a folder, not the app's executable` };
    const plist = files.readText(p.join(app, 'Contents', 'Info.plist'));
    const name = plistString(plist, 'CFBundleExecutable');
    if (!name) return { error: `${app} has no CFBundleExecutable in Contents/Info.plist` };
    const exe = p.join(app, 'Contents', 'MacOS', name);
    if (!files.stat(exe)?.isFile) return { error: `${exe}, the bundle's executable, does not exist` };
    return { exe, identifier: plistString(plist, 'CFBundleIdentifier') };
  }
  // A bundle's own program, …/X.app/Contents/MacOS/x: the identifier is beside it.
  const bundle = /^(.*\.app)[\\/]Contents[\\/]MacOS[\\/][^\\/]+$/i.exec(app);
  const plist = bundle ? files.readText(p.join(bundle[1], 'Contents', 'Info.plist')) : null;
  return { exe: app, identifier: plist ? plistString(plist, 'CFBundleIdentifier') : null };
}

/** How a process ended, for a message. */
export function exitText({ code, signal }) {
  if (signal) return `signal ${signal}`;
  return `exit code ${code}`;
}

/** PowerShell that saves the whole virtual screen as a PNG at `file`. */
function copyFromScreen(file) {
  const quoted = `'${file.replace(/'/g, "''")}'`;
  return [
    'Add-Type -AssemblyName System.Windows.Forms, System.Drawing',
    '$b = [System.Windows.Forms.SystemInformation]::VirtualScreen',
    '$bmp = New-Object System.Drawing.Bitmap $b.Width, $b.Height',
    '$g = [System.Drawing.Graphics]::FromImage($bmp)',
    '$g.CopyFromScreen($b.Left, $b.Top, 0, 0, $bmp.Size)',
    `$bmp.Save(${quoted}, [System.Drawing.Imaging.ImageFormat]::Png)`,
  ].join('; ');
}

/** The screenshot tools to try on `platform`, in order: `[{ tool, cmd, args, file }]`. */
export function screenshotCommands(platform, out, env = {}) {
  const p = pathFor(platform);
  const png = p.join(out, 'screenshot.png');
  if (platform === 'darwin') return [{ tool: 'screencapture', cmd: 'screencapture', args: ['-x', png], file: png }];
  if (platform === 'win32') {
    return [{ tool: 'PowerShell CopyFromScreen', cmd: 'powershell.exe', args: ['-NoProfile', '-NonInteractive', '-Command', copyFromScreen(png)], file: png }];
  }
  if (!env.DISPLAY) return [];
  const xwd = p.join(out, 'screenshot.xwd');
  return [
    { tool: 'import', cmd: 'import', args: ['-window', 'root', png], file: png },
    { tool: 'xwd', cmd: 'xwd', args: ['-root', '-silent', '-out', xwd], file: xwd },
  ];
}

async function takeScreenshot(out, { platform, env, run }, limitMs) {
  const tried = [];
  const candidates = screenshotCommands(platform, out, env);
  if (candidates.length === 0) return { error: 'no screenshot: no DISPLAY to take it from' };
  for (const { tool, cmd, args, file } of candidates) {
    const ran = await run(cmd, args, { timeoutMs: limitMs });
    if (ran.code === 0) return { tool, file };
    tried.push(`${tool}: ${ran.error ?? `exit code ${ran.code}`}`);
  }
  return { error: `no screenshot (${tried.join('; ')})` };
}

/** Stop the started process (and its process group); how that went. */
async function stopApp(child, state, deps, timing) {
  const { platform, run, killGroup, now, sleep } = deps;
  const stop = { graceful: false, forced: false, exited: false, how: [] };
  const waitExit = async (ms) => {
    const until = now() + ms;
    while (!state.exited && now() < until) await sleep(Math.min(250, until - now()));
    return state.exited;
  };
  // Only while it has not exited: after that its id may belong to someone else.
  const signal = (name) => {
    if (state.exited) return;
    if (!killGroup(child.pid, name)) child.kill(name);
  };
  if (platform === 'win32') {
    stop.how.push('taskkill /T');
    if (!state.exited) await run('taskkill', ['/PID', String(child.pid), '/T'], { timeoutMs: 10_000 });
  } else {
    stop.how.push('SIGTERM to its process group');
    signal('SIGTERM');
  }
  stop.graceful = await waitExit(timing.graceMs);
  if (!stop.graceful) {
    stop.forced = true;
    if (platform === 'win32') {
      stop.how.push('taskkill /T /F');
      if (!state.exited) await run('taskkill', ['/PID', String(child.pid), '/T', '/F'], { timeoutMs: 10_000 });
      if (!(await waitExit(timing.killWaitMs)) && !state.exited) {
        stop.how.push('TerminateProcess');
        child.kill();
      }
    } else {
      stop.how.push('SIGKILL to its process group');
      signal('SIGKILL');
    }
    await waitExit(timing.killWaitMs);
  }
  stop.exited = state.exited;
  return stop;
}

/**
 * One smoke run. `opts`: app, out, tools (absolute), timeoutS, screenshot,
 * and for the suites `timing` (overrides of DEFAULTS) and `cwd`. `deps`: see
 * nodeDeps(). Resolves with what happened; `exitCode` is the script's.
 */
export async function runSmoke(opts, deps) {
  const { platform, fs: files, spawn, now, sleep, log, env: baseEnv = {}, signal: abort } = deps;
  const p = pathFor(platform);
  const timing = { ...DEFAULTS, ...(opts.timing ?? {}) };
  const out = opts.out;
  const result = {
    ok: false,
    exitCode: 1,
    reason: null,
    problems: [],
    app: opts.app,
    exe: null,
    identifier: null,
    out,
    timeoutS: opts.timeoutS,
    env: null,
    report: null,
    appExit: null,
    exitedOnItsOwn: false,
    stop: null,
    screenshot: null,
  };
  const finish = (exitCode, reason) => {
    result.exitCode = exitCode;
    result.ok = exitCode === 0;
    result.reason = reason;
    try {
      files.writeText(p.join(out, 'smoke-result.json'), `${JSON.stringify(result, null, 2)}\n`);
    } catch (err) {
      log(`smoke: could not write smoke-result.json (${err.message})`);
    }
    log(result.ok ? `smoke: PASS — ${result.report}: S7 made its nexterm-cli calls and none failed` : `smoke: FAIL — ${reason}`);
    return result;
  };

  try {
    files.mkdir(out);
  } catch (err) {
    log(`smoke: FAIL — cannot make ${out} (${err.message})`);
    result.reason = `cannot make ${out} (${err.message})`;
    return result;
  }

  const resolved = resolveApp(opts.app, { fs: files, platform });
  if (resolved.error) return finish(1, resolved.error);
  result.exe = resolved.exe;
  result.identifier = resolved.identifier ?? null;
  if (resolved.identifier === REAL_IDENTIFIER && !envFlag(baseEnv.CI)) {
    return finish(
      1,
      `${resolved.exe} is built with the real identifier ${REAL_IDENTIFIER}, so it would use a real user's settings and data; ` +
        'build it with an identifier of its own (TEST_INFRA.md, Performance mode), or run on CI'
    );
  }

  const reports = () => files.readdir(out).filter((name) => REPORT_FILE.test(name)).sort();
  const before = new Set(reports());
  const newest = () => reports().filter((name) => !before.has(name)).pop() ?? null;

  const env = perfEnv(baseEnv, { tools: opts.tools, out });
  result.env = Object.fromEntries(Object.entries(env).filter(([key]) => key.startsWith('NEXTERM_PERF')));
  const group = platform !== 'win32';
  let child;
  let started;
  const state = { exited: false, code: null, signal: null, error: null };
  const logFd = files.openLog(p.join(out, 'app.log'));
  try {
    child = spawn(resolved.exe, [], {
      cwd: opts.cwd ?? REPO_ROOT,
      env,
      stdio: ['ignore', logFd, logFd],
      // POSIX: a process group of its own, so the stop reaches what it started
      // in it too. Windows: no group (and no console of its own).
      detached: group,
      windowsHide: false,
    });
    child.on('exit', (code, sig) => {
      state.exited = true;
      state.code = code;
      state.signal = sig;
    });
    // A later error (a signal that could not be sent) must not throw: it is noted.
    child.on('error', (err) => {
      state.error = String(err?.message || err);
    });
    started = await new Promise((resolve) => {
      child.once('spawn', () => resolve(null));
      child.once('error', (err) => resolve(err));
    });
  } catch (err) {
    started = err;
  } finally {
    // The child has its own copy now.
    files.closeLog(logFd);
  }
  if (started) return finish(1, `could not start ${resolved.exe}: ${started.message}`);
  log(
    `smoke: started ${resolved.exe} (pid ${child.pid}${group ? ', its own process group' : ''}; identifier ${result.identifier ?? 'unknown'}); ` +
      `waiting up to ${opts.timeoutS} s for a report in ${out}`
  );

  const begun = now();
  const deadline = begun + opts.timeoutS * 1000;
  let nextNote = begun + timing.noteMs;
  let verdict = null;
  let brokenSince = null;
  let interrupted = false;
  for (;;) {
    if (abort?.aborted) {
      interrupted = true;
      break;
    }
    // Read before looking: whatever it wrote before it exited is there to be seen.
    const exitedBefore = state.exited;
    const name = newest();
    if (name) {
      const checked = checkReport(files.readText(p.join(out, name)) ?? '');
      const broken = checked.problems.some((problem) => problem.kind === 'unparseable');
      if (!broken || exitedBefore || now() >= deadline || (brokenSince !== null && now() - brokenSince >= timing.settleMs)) {
        verdict = { ...checked, name };
        break;
      }
      brokenSince ??= now();
    } else if (exitedBefore || now() >= deadline) break;
    if (now() >= nextNote) {
      log(`smoke: still waiting (${Math.round((now() - begun) / 1000)} s)`);
      nextNote += timing.noteMs;
    }
    await sleep(timing.pollMs);
  }

  result.exitedOnItsOwn = state.exited;
  if (state.exited) result.appExit = { code: state.code, signal: state.signal };
  let exitCode = 1;
  let reason = null;
  if (interrupted) {
    exitCode = 130;
    reason = 'interrupted';
  } else if (verdict) {
    result.report = verdict.name;
    result.problems = verdict.problems;
    if (!verdict.ok) reason = `${verdict.name} is not a good smoke report: ${formatProblems(verdict.problems)}`;
    else if (state.exited) reason = `the app exited on its own after writing ${verdict.name} (${exitText(state)}); it must keep running until it is stopped`;
    else exitCode = 0;
  } else if (state.exited) {
    reason = `the app exited before writing a report (${exitText(state)}); see app.log`;
  } else {
    reason = `no report-*.json in ${out} within ${opts.timeoutS} s; the app was still running (see app.log)`;
  }

  if (exitCode === 1 && opts.screenshot) {
    result.screenshot = await takeScreenshot(out, deps, timing.screenshotMs);
    log(`smoke: ${result.screenshot.file ? `screenshot ${result.screenshot.file}` : result.screenshot.error}`);
  }
  if (!state.exited) {
    result.stop = await stopApp(child, state, deps, timing);
    result.appExit = { code: state.code, signal: state.signal };
    log(
      `smoke: stopped the app (${result.stop.how.join(', then ')}): ` +
        (result.stop.graceful ? 'it exited within the grace time' : result.stop.exited ? 'it had to be killed' : 'it did not exit')
    );
    if (!result.stop.exited && exitCode === 0) {
      exitCode = 1;
      reason = `the app (pid ${child.pid}) did not exit when stopped`;
    }
  }
  return finish(exitCode, reason);
}

/** Run `cmd` with a time limit; never throws: `{ code, error? }`. */
function runCommand(cmd, args, { timeoutMs }) {
  return new Promise((resolve) => {
    execFile(cmd, args, { timeout: timeoutMs, windowsHide: true }, (err) => {
      if (!err) resolve({ code: 0 });
      else if (err.code === 'ENOENT') resolve({ code: null, error: 'not installed' });
      else if (err.killed) resolve({ code: null, error: 'timed out' });
      else resolve({ code: typeof err.code === 'number' ? err.code : null, error: String(err.message).split('\n')[0] });
    });
  });
}

/** SIGTERM or SIGKILL to the process group `pid` leads; to `pid` alone if it left the group. */
function killGroup(pid, name) {
  try {
    process.kill(-pid, name);
    return true;
  } catch (err) {
    if (err.code !== 'ESRCH') return false;
    try {
      process.kill(pid, name);
      return true;
    } catch {
      return false;
    }
  }
}

/** The real world, for the command line. */
export function nodeDeps() {
  return {
    platform: process.platform,
    env: process.env,
    spawn: nodeSpawn,
    run: runCommand,
    killGroup,
    now: () => Date.now(),
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    // Written straight to the descriptor, so nothing queued is lost at exit.
    log: (line) => fs.writeSync(1, `${line}\n`),
    fs: {
      mkdir: (dir) => fs.mkdirSync(dir, { recursive: true }),
      readdir: (dir) => {
        try {
          return fs.readdirSync(dir);
        } catch {
          return [];
        }
      },
      readText: (file) => {
        try {
          return fs.readFileSync(file, 'utf8');
        } catch {
          return null;
        }
      },
      writeText: (file, text) => fs.writeFileSync(file, text),
      stat: (file) => {
        try {
          const found = fs.statSync(file);
          return { isFile: found.isFile(), isDirectory: found.isDirectory() };
        } catch {
          return null;
        }
      },
      openLog: (file) => fs.openSync(file, 'w'),
      closeLog: (fd) => fs.closeSync(fd),
    },
  };
}

async function main(argv) {
  let opts;
  try {
    opts = parseArgs(argv);
  } catch (err) {
    if (!(err instanceof UsageError)) throw err;
    fs.writeSync(2, `smoke: ${err.message}\n${USAGE}\n`);
    return 2;
  }
  if (opts.help) {
    fs.writeSync(1, `${USAGE}\n`);
    return 0;
  }
  const controller = new AbortController();
  const interrupt = () => controller.abort();
  process.once('SIGINT', interrupt);
  process.once('SIGTERM', interrupt);
  const result = await runSmoke(
    { ...opts, app: path.resolve(opts.app), out: path.resolve(opts.out), tools: path.resolve(opts.tools) },
    { ...nodeDeps(), signal: controller.signal }
  );
  return result.exitCode;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  main(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (err) => {
      fs.writeSync(2, `smoke: ${err?.stack ?? err}\n`);
      process.exit(1);
    }
  );
}
