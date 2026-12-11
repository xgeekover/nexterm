#!/usr/bin/env node
/**
 * The smoke check's verdict on a performance-mode report (T-20261207-212239-e15b).
 *
 * CI starts the built app with NEXTERM_PERF=1 and NEXTERM_PERF_SCENARIOS=S7
 * (tests/smoke/smoke.js). The app then opens a terminal, types `echo ready`
 * into a real shell and waits for `ready` on the xterm screen, types
 * `node tests/perf/control.js --count 200 --interval 60`, which calls
 * `$NEXTERM_CLI set-status` through the socket or pipe, the backend, the page
 * and the store, reads the script's summary back from the screen and writes
 * `report-<stamp>.json` (src/lib/perf/perfRunner.js, runControl and
 * runScenarios). A report like that proves the app came up, a shell answered
 * a typed command and nexterm-cli got through; this decides whether it does.
 *
 * Only what can fail is checked. Timings are not: a CI machine's are noise
 * (TEST_INFRA.md, Performance mode), and `cpuError` only means the CPU
 * sampler did not start, which says nothing about the app.
 *
 * Each problem has a kind of its own, so a log names what broke:
 *
 *   unparseable     the file is not JSON (written half, or not a report)
 *   not-an-object   JSON, but not a report object
 *   version         report.version is not the one this checker reads (1)
 *   report-error    report.error: the run could not start, e.g. tests/perf not found
 *   no-run          no S7 run in report.runs
 *   run-error       an S7 run's error, e.g. 'the terminal never showed its prompt'
 *   timed-out       control.js's summary never appeared on the screen
 *   no-timed-out    an S7 run without its timedOut flag: the shape has changed
 *   no-control      no control summary although the run did not time out
 *   control-failed  a set-status call failed (or control.failed is not a number)
 *   control-calls   control.calls is not the scenario's count (200)
 *
 * Plain Node, no package: it runs from a clone with nothing installed.
 *
 *   node tests/smoke/checkReport.js path/to/report-20261208-101500.json
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

/** The scenario the smoke check runs. */
export const SMOKE_SCENARIO = 'S7';
/** perfRunner.js writes `version: 1`; another shape needs this file changed with it. */
export const REPORT_VERSION = 1;
/**
 * perfRunner.js's CONTROL_CALLS. smoke_report.test.js reads that file, so a
 * change there fails the suite until this one follows.
 */
export const CONTROL_CALLS = 200;

export const KINDS = Object.freeze([
  'unparseable',
  'not-an-object',
  'version',
  'report-error',
  'no-run',
  'run-error',
  'timed-out',
  'no-timed-out',
  'no-control',
  'control-failed',
  'control-calls',
]);

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

/** One run's name in a message: `S7` or, when there are several, `S7 (repeat 2)`. */
function runName(run, several) {
  return several && run.repeat != null ? `${run.scenario} (repeat ${run.repeat})` : String(run.scenario);
}

/**
 * Whether `input` — a report object, or its JSON text — shows a good smoke
 * run: `{ ok, problems: [{ kind, message }] }`. `scenario` and `calls` are
 * only for the suites.
 */
export function checkReport(input, { scenario = SMOKE_SCENARIO, calls = CONTROL_CALLS } = {}) {
  const problems = [];
  const add = (kind, message) => problems.push({ kind, message });
  const done = () => ({ ok: problems.length === 0, problems });

  let report = input;
  if (typeof input === 'string') {
    try {
      report = JSON.parse(input);
    } catch (err) {
      add('unparseable', `the report is not JSON (${err.message})`);
      return done();
    }
  }
  if (!isObject(report)) {
    add('not-an-object', `the report is not an object (got ${Array.isArray(report) ? 'an array' : JSON.stringify(report)})`);
    return done();
  }

  if (report.version !== REPORT_VERSION) {
    add('version', `report.version is ${JSON.stringify(report.version)}, but this checker reads version ${REPORT_VERSION} (src/lib/perf/perfRunner.js)`);
  }
  if (report.error) {
    add('report-error', `the app could not run the scenarios: ${report.error}`);
  }

  const runs = Array.isArray(report.runs) ? report.runs.filter((run) => isObject(run) && run.scenario === scenario) : [];
  if (runs.length === 0) {
    // A report with an error has no runs by design; the error is the reason.
    if (!report.error) {
      const ran = Array.isArray(report.runs) ? report.runs.map((run) => run?.scenario).filter(Boolean) : [];
      add('no-run', `no ${scenario} run in the report (${Array.isArray(report.runs) ? `runs: ${ran.join(', ') || 'none'}` : 'report.runs is missing'})`);
    }
    return done();
  }

  const several = runs.length > 1;
  for (const run of runs) {
    const name = runName(run, several);
    if (run.error) {
      add('run-error', `${name} failed in the app: ${run.error}`);
      continue;
    }
    if (run.timedOut === true) {
      add('timed-out', `${name} timed out: tests/perf/control.js's summary never appeared on the terminal screen`);
      continue;
    }
    if (run.timedOut !== false) {
      add('no-timed-out', `${name} has no timedOut flag (got ${JSON.stringify(run.timedOut)}): the report's shape has changed`);
      continue;
    }
    const control = run.control;
    if (!isObject(control)) {
      add('no-control', `${name} has no control summary (control is ${JSON.stringify(control)})`);
      continue;
    }
    if (typeof control.failed !== 'number' || !Number.isFinite(control.failed)) {
      add('control-failed', `${name}: control.failed is not a number (got ${JSON.stringify(control.failed)})`);
    } else if (control.failed > 0) {
      const first = isObject(control.firstError) ? `, the first with exit=${control.firstError.exit} ${control.firstError.said ?? ''}`.trimEnd() : '';
      add('control-failed', `${name}: ${control.failed} of ${control.calls} nexterm-cli set-status calls failed${first}`);
    }
    if (control.calls !== calls) {
      add('control-calls', `${name}: control.calls is ${JSON.stringify(control.calls)}, expected ${calls}`);
    }
  }
  return done();
}

/** The problems on one line, for a log. */
export function formatProblems(problems) {
  return problems.map((p) => p.message).join('; ');
}

function main(argv) {
  const file = argv[0];
  if (!file || argv.length > 1 || file === '--help' || file === '-h') {
    process.stderr.write('usage: node tests/smoke/checkReport.js <report-*.json>\n');
    return 2;
  }
  let text;
  try {
    text = readFileSync(file, 'utf8');
  } catch (err) {
    process.stdout.write(`FAIL ${file}: cannot read it (${err.code || err.message})\n`);
    return 1;
  }
  const { ok, problems } = checkReport(text);
  process.stdout.write(ok ? `OK ${file}\n` : `FAIL ${file}: ${formatProblems(problems)}\n`);
  return ok ? 0 : 1;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  process.exitCode = main(process.argv.slice(2));
}
