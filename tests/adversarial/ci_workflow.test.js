/**
 * The CI workflow's shape (T-20261207-212239-e15b), read line by line from
 * .github/workflows/build.yml. No YAML package: the project has none, and
 * this adds no dependency.
 *
 * Why: nothing checks a workflow until it runs on GitHub, and some of what it
 * promises breaks quietly there. A setup-node step with a version of its own
 * drifts away from .nvmrc and from the Node the suites are run with locally.
 * A clippy job without `-D warnings` passes with findings. An unpinned clippy
 * turns unrelated PRs red on the day a new toolchain ships. A release that
 * does not wait for clippy publishes a tag whose lint is red. Each case names
 * one such promise and fails when it is broken.
 *
 * - CW-01..03: Node comes from .nvmrc (one major version, 22 or later) in
 *   every setup-node step, and no step names a version of its own.
 * - CW-10..16: the clippy job runs on three platforms, pinned to the build
 *   job's toolchain and to the one README.md and TEST_INFRA.md name, with
 *   `-D warnings` in both crates; every platform blocks (no
 *   continue-on-error on the job or a step, no `report_only` switch); it has
 *   a read-only token and pinned actions; the release job needs it and still
 *   runs on tags only.
 * - CW-20..24: the smoke check (tests/smoke/smoke.js) runs in the build job
 *   on every platform of its matrix, after the bundles are built and before
 *   the installers are collected; it blocks on every platform (no
 *   continue-on-error on its step or on the job), Linux's under
 *   `xvfb-run -a`; its output is kept as
 *   `smoke-<platform>` whatever happened, and no artifact but the build's
 *   bundles matches the release job's `nexterm-*`, because the release
 *   publishes whatever matches.
 * - CW-25: the Windows portable zip carries docs/guide/, the pages README's
 *   stubs link to (T-20261211-174713-81b7, R-G8): one line of its packaging
 *   step, after the README copy and before Compress-Archive, copies the
 *   folder recursively into `$name/docs/guide`, with no SilentlyContinue, so
 *   a missing folder fails the build instead of shipping dead links.
 * - CW-30: the test job's two cargo test steps, "Cargo test" in src-tauri
 *   and "CLI test" in src-tauri/cli, run `cargo test --locked`, and no
 *   cargo test in the workflow runs without it (T-20261219-224308-3eaa,
 *   AC10). Unlocked, cargo rewrites a Cargo.lock that no longer matches
 *   Cargo.toml on the runner, and CI tests versions nobody committed.
 * - CW-40..48: signed updater artifacts and latest.json on version tags
 *   (T-20261219-224308-9456, B7, plan step P7; AC12). createUpdaterArtifacts
 *   only through src-tauri/tauri.updater.conf.json, which only the tag-only
 *   "Build bundles (tag, …)" step passes (CW-40); TAURI_SIGNING_* secrets
 *   only in steps gated on refs/tags/v (CW-41); a tag-only preflight that
 *   exits non-zero on an empty secret or an empty/undecodable pubkey and
 *   never prints the secret (CW-42); the four .sig files collected, and on a
 *   tag required (CW-43); the release job writes latest.json and re-checks
 *   the signatures after gathering and before the draft, the upload and
 *   Publish (CW-44); it expects exactly 13 assets, the allow-list extended to
 *   match (CW-45); the portable zip carries NexTerm.portable, the name
 *   src-tauri/src/updater/mod.rs looks for, and its check asserts it
 *   (CW-46); a branch or PR build runs the steps it ran before, with no
 *   secret, no overlay and no preflight (CW-47); and the preflight's, the
 *   collect step's and the asset check's bash, run as written on fixtures
 *   (CW-48, where bash runs: not on Windows).
 * - CW-90..: the checks themselves, run on the real file with one regression
 *   put in, in memory. Each must report it, so a reader that finds nothing
 *   cannot pass everything. CW-80..86 do the same for CW-40..46.
 *
 * The reader knows only what build.yml uses: top-level keys at column 0, jobs
 * at two spaces under `jobs:`, job keys at four, steps as `      - ` items,
 * their keys at eight and `with:` keys at ten, `key: value` scalars whose
 * trailing comment and quotes are dropped. Comment lines are skipped
 * everywhere, so a comment that mentions a key never counts as one.
 */
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, test, assert } from '../e2e/harness/testFramework.js';

const ROOT = new URL('../../', import.meta.url);
// LF only: a Windows checkout has CRLF, and the mutations below are written with \n.
const read = (rel) => readFileSync(new URL(rel, ROOT), 'utf8').replace(/\r\n/g, '\n');

const WORKFLOW = '.github/workflows/build.yml';
const DOCS = ['README.md', 'TEST_INFRA.md'];
const CLIPPY_PLATFORMS = ['macos-latest', 'ubuntu-latest', 'windows-latest'];
/** What a smoke step runs; it blocks on every build platform. */
const SMOKE_SCRIPT = 'node tests/smoke/smoke.js';
const SMOKE_PREFIX = 'smoke-';
const SMOKE_OUT = '${{ runner.temp }}/smoke';
/** What performance mode looks for in NEXTERM_PERF_TOOLS (src/lib/perf/perfRunner.js). */
const PERF_TOOLS = ['flood.js', 'control.js', 'cpu.js', 'summarize.js'];

// ---------------------------------------------------------------------------
// The reader

const linesOf = (text) => text.split(/\r?\n/);
const isComment = (line) => /^\s*#/.test(line);
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** A scalar with its trailing comment and surrounding quotes removed. */
function scalar(raw) {
  let v = raw.replace(/\s+#.*$/, '').trim();
  if (/^(["']).*\1$/.test(v)) v = v.slice(1, -1);
  return v;
}

/** A flow list (`[a, b]`) or a single scalar, as an array of scalars. */
function listOf(raw) {
  const v = scalar(raw);
  const m = /^\[(.*)\]$/.exec(v);
  return (m ? m[1].split(',') : [v]).map(scalar).filter(Boolean);
}

/** Every job under `jobs:` as `Map(name -> its lines)`, comment lines dropped. */
function jobsOf(text) {
  const jobs = new Map();
  let inJobs = false;
  let current = null;
  for (const line of linesOf(text)) {
    if (isComment(line)) continue;
    if (/^\S/.test(line)) {
      inJobs = /^jobs:\s*$/.test(line);
      current = null;
      continue;
    }
    if (!inJobs) continue;
    const m = /^ {2}([A-Za-z_][\w-]*):\s*$/.exec(line);
    if (m) {
      current = [];
      jobs.set(m[1], current);
    } else if (current) {
      current.push(line);
    }
  }
  return jobs;
}

/** The lines nested under a top-level key (`permissions:`), comment lines dropped. */
function topLevelBlock(text, key) {
  const out = [];
  let inside = false;
  for (const line of linesOf(text)) {
    if (isComment(line)) continue;
    if (/^\S/.test(line)) {
      inside = new RegExp(`^${escapeRe(key)}:\\s*$`).test(line);
      continue;
    }
    if (inside && line.trim()) out.push(line);
  }
  return out;
}

/** A job's own keys (four spaces in) as `{ key: scalar }`. */
function jobKeys(lines) {
  const keys = {};
  for (const line of lines) {
    const m = /^ {4}([\w-]+):\s*(.*)$/.exec(line);
    if (m) keys[m[1]] = scalar(m[2]);
  }
  return keys;
}

/** The non-blank lines nested under one of a job's keys (`permissions:`), trimmed. */
function jobBlock(lines, key) {
  const out = [];
  let inside = false;
  for (const line of lines) {
    if (/^ {4}\S/.test(line)) {
      inside = new RegExp(`^ {4}${escapeRe(key)}:\\s*$`).test(line);
      continue;
    }
    if (inside && line.trim()) out.push(line.trim());
  }
  return out;
}

/** A job's steps, each as its lines with the `      - ` line first. */
function stepsOf(lines) {
  const steps = [];
  let inSteps = false;
  let current = null;
  for (const line of lines) {
    if (/^ {4}\S/.test(line)) {
      inSteps = /^ {4}steps:\s*$/.test(line);
      current = null;
      continue;
    }
    if (!inSteps) continue;
    if (/^ {6}- /.test(line)) {
      current = [line];
      steps.push(current);
    } else if (current) {
      current.push(line);
    }
  }
  return steps;
}

/** A step's own key (`uses`, `name`, `if`, `working-directory`, …) as a scalar, or undefined. */
function stepField(step, key) {
  const re = new RegExp(`^ {6}(?:- | {2})${escapeRe(key)}:\\s*(.*)$`);
  for (const line of step) {
    const m = re.exec(line);
    if (m) return scalar(m[1]);
  }
  return undefined;
}

/** A key under the step's `with:` (ten spaces in) as a scalar, or undefined. */
function withField(step, key) {
  const re = new RegExp(`^ {10}${escapeRe(key)}:\\s*(.*)$`);
  for (const line of step) {
    const m = re.exec(line);
    if (m) return scalar(m[1]);
  }
  return undefined;
}

/** A step's `run:` text: the one-line value, or a `|` / `>` block's lines joined. */
function runOf(step) {
  const at = step.findIndex((line) => /^ {6}(?:- | {2})run:/.test(line));
  if (at < 0) return undefined;
  const value = step[at].replace(/^ {6}(?:- | {2})run:\s*/, '');
  if (!/^[|>][-+]?\s*$/.test(value)) return value.trim();
  return step.slice(at + 1).filter((line) => /^ {10}/.test(line)).map((line) => line.trim()).join('\n');
}

const usesOf = (step) => stepField(step, 'uses') ?? '';

/**
 * A job's matrix as one object per entry: `platform: [a, b]` becomes
 * `[{ platform: 'a' }, { platform: 'b' }]`; an `include:` list gives each
 * entry's keys as written.
 */
function matrixOf(lines) {
  const list = lines.map((line) => /^ {8}platform:\s*(\[.*\])\s*$/.exec(line)).find(Boolean);
  if (list) return listOf(list[1]).map((platform) => ({ platform }));
  const entries = [];
  let inInclude = false;
  for (const line of lines) {
    if (/^ {8}include:\s*$/.test(line)) {
      inInclude = true;
      continue;
    }
    if (!inInclude || !line.trim()) continue;
    const first = /^ {10}- ([\w-]+):\s*(.*)$/.exec(line);
    const more = /^ {12}([\w-]+):\s*(.*)$/.exec(line);
    if (first) entries.push({ [first[1]]: scalar(first[2]) });
    else if (more && entries.length) entries[entries.length - 1][more[1]] = scalar(more[2]);
    else inInclude = false;
  }
  return entries;
}

/** The `toolchain:` of a job's dtolnay/rust-toolchain step, or undefined. */
function toolchainOf(lines) {
  const step = stepsOf(lines ?? []).find((s) => usesOf(s).startsWith('dtolnay/rust-toolchain@'));
  return step ? withField(step, 'toolchain') : undefined;
}

// ---------------------------------------------------------------------------
// The checks: each returns the problems it finds, [] when there are none.

/** Node from .nvmrc everywhere (CW-01..03). */
function nodeProblems(workflow, nvmrc) {
  const problems = [];
  const version = nvmrc.trim();
  if (!/^\d+$/.test(version)) {
    problems.push(`.nvmrc holds ${JSON.stringify(version)}, not a single major version`);
  } else if (Number(version) < 22) {
    problems.push(`.nvmrc names Node ${version}; the suites need 22 or later (a global WebSocket)`);
  }

  const jobs = jobsOf(workflow);
  for (const job of ['test', 'build']) {
    const steps = stepsOf(jobs.get(job) ?? []).filter((s) => usesOf(s).startsWith('actions/setup-node@'));
    if (steps.length === 0) problems.push(`${job}: no actions/setup-node step`);
  }
  for (const [job, lines] of jobs) {
    for (const step of stepsOf(lines)) {
      if (!usesOf(step).startsWith('actions/setup-node@')) continue;
      const file = withField(step, 'node-version-file');
      if (file !== '.nvmrc') problems.push(`${job}: setup-node has node-version-file: ${file ?? '(none)'}, not .nvmrc`);
      if (withField(step, 'cache') !== 'npm') problems.push(`${job}: setup-node lost cache: npm`);
    }
  }
  // Anywhere in the file, at any depth: a version written into the workflow.
  linesOf(workflow).forEach((line, i) => {
    if (!isComment(line) && /(?:^|\s)node-version:/.test(line)) {
      problems.push(`${WORKFLOW}:${i + 1} names a Node version of its own: ${line.trim()}`);
    }
  });
  return problems;
}

/** The clippy job (CW-10..15). `docs` maps a file name to its text. */
function clippyProblems(workflow, docs) {
  const jobs = jobsOf(workflow);
  const lines = jobs.get('clippy');
  if (!lines) return ['no clippy job under jobs:'];
  const problems = [];
  const keys = jobKeys(lines);

  // Platforms, none hiding another, none waiting for another job.
  if ('needs' in keys) problems.push(`clippy waits for ${keys.needs}; it needs nothing`);
  if (!lines.some((line) => /^ {6}fail-fast:\s*false\s*$/.test(line))) problems.push('clippy: the matrix lacks fail-fast: false');
  const matrix = matrixOf(lines);
  const platforms = matrix.map((e) => e.platform).sort();
  if (platforms.join() !== CLIPPY_PLATFORMS.join()) {
    problems.push(`clippy runs on [${platforms.join(', ')}], not [${CLIPPY_PLATFORMS.join(', ')}]`);
  }
  if (keys['runs-on'] !== '${{ matrix.platform }}') problems.push(`clippy: runs-on is ${keys['runs-on']}`);

  // Blocking on every platform: nothing on the job, a matrix entry or a step
  // lets a red clippy through (it passed on all three in PR run 48311324328).
  if ('continue-on-error' in keys) {
    problems.push(`clippy: job-level continue-on-error (${keys['continue-on-error']}) lets a red clippy through; every platform must block`);
  }
  for (const entry of matrix) {
    if ('report_only' in entry) {
      problems.push(`clippy (${entry.platform}): report_only is ${entry.report_only}; no platform only reports`);
    }
  }
  const steps = stepsOf(lines);
  for (const step of steps) {
    if (stepField(step, 'continue-on-error') !== undefined) {
      problems.push(`clippy: step "${stepField(step, 'name') ?? usesOf(step)}" has continue-on-error, which no platform may block past`);
    }
  }

  // The pinned toolchain: a release, with clippy, the build job's, the documented one.
  const toolchains = steps.filter((s) => usesOf(s).startsWith('dtolnay/rust-toolchain@'));
  if (toolchains.length !== 1) problems.push(`clippy: ${toolchains.length} rust-toolchain steps, expected 1`);
  const pin = toolchains[0] ? withField(toolchains[0], 'toolchain') : undefined;
  if (!/^\d+\.\d+\.\d+$/.test(pin ?? '')) problems.push(`clippy: toolchain is ${pin ?? '(unset)'}, not a pinned x.y.z release`);
  const components = toolchains[0] ? (withField(toolchains[0], 'components') ?? '').split(/[\s,]+/) : [];
  if (!components.includes('clippy')) problems.push('clippy: the toolchain step does not install the clippy component');
  const buildPin = toolchainOf(jobs.get('build'));
  if (pin !== buildPin) problems.push(`clippy's toolchain ${pin} is not the build job's ${buildPin ?? '(none)'}`);
  for (const [name, text] of Object.entries(docs)) {
    const named = [...text.matchAll(/cargo \+(\d[\d.]*) clippy/g)].map((m) => m[1]);
    if (named.length === 0) problems.push(`${name} names no \`cargo +<version> clippy\` to run locally`);
    for (const version of new Set(named)) {
      if (version !== pin) problems.push(`${name} says \`cargo +${version} clippy\`; the clippy job pins ${pin}`);
    }
  }

  // The commands: both crates, locked, every target, warnings denied.
  const runs = steps.map((s) => ({ step: s, run: runOf(s) ?? '' })).filter(({ run }) => /\bcargo clippy\b/.test(run));
  const dirs = runs.map(({ step }) => stepField(step, 'working-directory') ?? '.').sort();
  if (dirs.join() !== 'src-tauri,src-tauri/cli') {
    problems.push(`clippy runs in [${dirs.join(', ')}], not in src-tauri and src-tauri/cli`);
  }
  for (const { step, run } of runs) {
    const where = stepField(step, 'working-directory') ?? '.';
    if (!/\s--locked\b/.test(run)) problems.push(`clippy in ${where} is not --locked`);
    if (!/\s--all-targets\b/.test(run)) problems.push(`clippy in ${where} skips targets (no --all-targets)`);
    if (!/\s--\s(?:.*\s)?-D warnings\b/.test(run)) problems.push(`clippy in ${where} does not deny warnings (-D warnings)`);
  }
  // Any clippy anywhere in the workflow denies warnings.
  linesOf(workflow).forEach((line, i) => {
    if (!isComment(line) && /\bcargo clippy\b/.test(line) && !/-D warnings\b/.test(line)) {
      problems.push(`${WORKFLOW}:${i + 1} runs clippy without -D warnings`);
    }
  });

  // A read-only token, no credentials left behind, actions other jobs already use.
  const permissions = jobBlock(lines, 'permissions');
  if (permissions.join('|') !== 'contents: read') {
    problems.push(`clippy: permissions are [${permissions.join(', ')}], not exactly contents: read`);
  }
  const checkout = steps.find((s) => usesOf(s).startsWith('actions/checkout@'));
  if (!checkout) problems.push('clippy: no checkout step');
  else if (withField(checkout, 'persist-credentials') !== 'false') problems.push('clippy: checkout keeps credentials (persist-credentials is not false)');
  const elsewhere = new Set(
    [...jobs].filter(([job]) => job !== 'clippy').flatMap(([, l]) => stepsOf(l).map(usesOf)).filter(Boolean)
  );
  for (const step of steps) {
    const uses = usesOf(step);
    if (uses && !elsewhere.has(uses)) problems.push(`clippy uses ${uses}, which no other job pins`);
  }
  return problems;
}

/** Every action pinned to a commit SHA with the version in a comment (CW-15). */
function pinProblems(workflow) {
  const problems = [];
  linesOf(workflow).forEach((line, i) => {
    const m = /^\s*(?:- )?uses:\s*(\S+)(.*)$/.exec(line);
    if (!m || isComment(line)) return;
    if (!/^[\w.-]+\/[\w./-]+@[0-9a-f]{40}$/.test(m[1])) problems.push(`${WORKFLOW}:${i + 1}: ${m[1]} is not pinned to a commit SHA`);
    if (!/^\s+#\s*\S/.test(m[2])) problems.push(`${WORKFLOW}:${i + 1}: ${m[1]} has no comment saying which version it is`);
  });
  return problems;
}

/** The release job and the workflow's token (CW-16). */
function releaseProblems(workflow) {
  const problems = [];
  const permissions = topLevelBlock(workflow, 'permissions').map((line) => line.trim());
  if (permissions.join('|') !== 'contents: read') {
    problems.push(`the workflow's permissions are [${permissions.join(', ')}], not exactly contents: read`);
  }
  const lines = jobsOf(workflow).get('release');
  if (!lines) return [...problems, 'no release job under jobs:'];
  const keys = jobKeys(lines);
  if (keys.if !== "startsWith(github.ref, 'refs/tags/v')") problems.push(`release: if is ${keys.if ?? '(unset)'}, not the tag-only condition`);
  const needs = listOf(keys.needs ?? '');
  for (const job of ['build', 'clippy']) {
    if (!needs.includes(job)) problems.push(`release does not need ${job} (needs: [${needs.join(', ')}])`);
  }
  return problems;
}

/** An artifact pattern (`*`, `?`) as a RegExp for a whole name. */
function globRe(glob) {
  const body = [...glob].map((c) => (c === '*' ? '.*' : c === '?' ? '.' : escapeRe(c))).join('');
  return new RegExp(`^${body}$`);
}

/** The platform a step's `if: matrix.platform == '<p>'` limits it to, or undefined. */
function stepPlatform(step) {
  const m = /^matrix\.platform == '([^']+)'$/.exec(stepField(step, 'if') ?? '');
  return m ? m[1] : undefined;
}

/** The release job's download patterns; `[]` when it downloads everything. */
function releasePatterns(workflow) {
  return stepsOf(jobsOf(workflow).get('release') ?? [])
    .filter((s) => usesOf(s).startsWith('actions/download-artifact@'))
    .map((s) => withField(s, 'pattern'));
}

/** The smoke steps of the build job (CW-20..23). */
function smokeProblems(workflow) {
  const lines = jobsOf(workflow).get('build');
  if (!lines) return ['no build job under jobs:'];
  const problems = [];
  const platforms = matrixOf(lines).map((e) => e.platform);
  if (platforms.length === 0) problems.push('build: no matrix platforms found');
  const keys = jobKeys(lines);
  if ('continue-on-error' in keys) {
    problems.push(`build: job-level continue-on-error (${keys['continue-on-error']}) lets a red smoke check through on every platform`);
  }
  const steps = stepsOf(lines);
  const names = steps.map((s) => stepField(s, 'name'));
  const built = names.indexOf('Build bundles');
  const collected = names.indexOf('Collect installers');
  if (built < 0 || collected < 0) problems.push('build: no "Build bundles" or no "Collect installers" step to place the smoke check between');
  const smoke = steps.map((step, at) => ({ step, at, run: runOf(step) ?? '' })).filter(({ run }) => run.includes(SMOKE_SCRIPT));

  for (const platform of platforms) {
    const mine = smoke.filter(({ step }) => stepPlatform(step) === platform);
    if (mine.length !== 1) {
      problems.push(`build (${platform}): ${mine.length} smoke steps running ${SMOKE_SCRIPT}, expected 1`);
      continue;
    }
    const { step, at, run } = mine[0];
    if (!(at > built && at < collected)) problems.push(`build (${platform}): the smoke step is not between "Build bundles" and "Collect installers"`);
    // Blocking on every platform (each passed in PR run 48311324328).
    const coe = stepField(step, 'continue-on-error');
    if (coe !== undefined) problems.push(`build (${platform}): the smoke step has continue-on-error: ${coe}; it must block`);
    if (!/--out\s/.test(run) || !/RUNNER_TEMP/.test(run)) problems.push(`build (${platform}): the smoke step does not write to the runner's temporary folder (--out …RUNNER_TEMP…)`);
    if (!/--tools\s/.test(run) || !/GITHUB_WORKSPACE/.test(run) || !/tests[\\/]perf/.test(run)) {
      problems.push(`build (${platform}): the smoke step does not point --tools at the checkout's tests/perf`);
    }
    if (platform.startsWith('ubuntu')) {
      if (!run.includes(`xvfb-run -a ${SMOKE_SCRIPT}`)) problems.push(`build (${platform}): the smoke step does not run under xvfb-run -a`);
      const xvfb = steps
        .slice(0, at)
        .some((s) => stepPlatform(s) === platform && /apt-get install/.test(runOf(s) ?? '') && /(?:^|\s)xvfb(?:\s|$)/m.test(runOf(s) ?? ''));
      if (!xvfb) problems.push(`build (${platform}): no earlier ${platform} step apt-installs xvfb`);
    }
  }
  for (const { step } of smoke) {
    const platform = stepPlatform(step);
    if (!platforms.includes(platform)) problems.push(`build: a smoke step for ${platform ?? '(no platform)'}, which the matrix does not have`);
  }

  // Its output, kept whatever happened, under a name the release never takes.
  const uploads = steps.map((step, at) => ({ step, at })).filter(({ step }) => usesOf(step).startsWith('actions/upload-artifact@'));
  const bundles = uploads.find(({ step }) => stepField(step, 'name') === 'Upload bundles');
  const kept = uploads.filter(({ step }) => /smoke/.test(withField(step, 'name') ?? '') || /smoke/.test(withField(step, 'path') ?? ''));
  if (kept.length !== 1) return [...problems, `build: ${kept.length} uploads of the smoke output, expected 1`];
  const { step, at } = kept[0];
  const name = withField(step, 'name') ?? '';
  if (!name.startsWith(SMOKE_PREFIX) || !name.includes('${{ matrix.platform }}')) {
    problems.push(`build: the smoke output is uploaded as ${name}, not ${SMOKE_PREFIX}\${{ matrix.platform }}`);
  }
  for (const pattern of releasePatterns(workflow)) {
    if (pattern && globRe(pattern).test(name)) problems.push(`build: the smoke artifact ${name} matches the release's pattern ${pattern}, so a tag would publish it`);
  }
  if (stepField(step, 'if') !== 'always()') problems.push(`build: the smoke upload has if: ${stepField(step, 'if') ?? '(unset)'}, not always(), so a failure's log is lost`);
  if (bundles && usesOf(step) !== usesOf(bundles.step)) problems.push(`build: the smoke upload uses ${usesOf(step)}, not the bundles' ${usesOf(bundles.step)}`);
  if (withField(step, 'path') !== SMOKE_OUT) problems.push(`build: the smoke upload takes ${withField(step, 'path') ?? '(no path)'}, not ${SMOKE_OUT}`);
  if (withField(step, 'retention-days') !== '7') problems.push(`build: the smoke upload keeps it ${withField(step, 'retention-days') ?? '(the default)'} days, not 7`);
  if (smoke.some((s) => s.at > at)) problems.push('build: the smoke upload comes before a smoke step');
  return problems;
}

/** Every artifact the release would publish is a build bundle (CW-24). */
function artifactProblems(workflow) {
  const patterns = releasePatterns(workflow);
  if (patterns.length === 0) return ['release: no download-artifact step'];
  const problems = [];
  if (patterns.some((p) => !p)) problems.push('release: a download-artifact step without a pattern takes every artifact');
  for (const [job, lines] of jobsOf(workflow)) {
    for (const step of stepsOf(lines)) {
      if (!usesOf(step).startsWith('actions/upload-artifact@')) continue;
      const name = withField(step, 'name') ?? '';
      const bundles = job === 'build' && stepField(step, 'name') === 'Upload bundles';
      for (const pattern of patterns.filter(Boolean)) {
        const taken = globRe(pattern).test(name);
        if (taken && !bundles) problems.push(`${job}: artifact ${name} matches the release's pattern ${pattern}, so a tag would publish it`);
        if (!taken && bundles) problems.push(`build: the bundles (${name}) do not match the release's pattern ${pattern}`);
      }
    }
  }
  return problems;
}

/** The step that builds NexTerm-windows-x64-portable.zip, and its README copy. */
const PORTABLE_STEP = 'Package Windows portable build';
const README_COPY = 'Copy-Item "README.md" "$name/" -ErrorAction SilentlyContinue';
/**
 * The guide pages go to `$name/docs/guide/`. `$name/docs` is made first:
 * Copy-Item puts a folder inside a destination folder that exists, and copies
 * it under the destination's name when that is missing. No -ErrorAction: a
 * pwsh step stops at an error, so a missing docs/guide fails the build.
 */
const GUIDE_COPY = 'New-Item -ItemType Directory -Force -Path "$name/docs" | Out-Null; Copy-Item "docs/guide" "$name/docs" -Recurse';

/** The portable zip's step copies docs/guide, loudly, between the README copy and the zip (CW-25). */
function portableZipProblems(workflow) {
  const lines = jobsOf(workflow).get('build');
  if (!lines) return ['no build job under jobs:'];
  const zip = stepsOf(lines).filter((s) => stepField(s, 'name') === PORTABLE_STEP);
  if (zip.length !== 1) return [`build: ${zip.length} steps named "${PORTABLE_STEP}", expected 1`];
  const step = zip[0];
  const problems = [];
  if (stepPlatform(step) !== 'windows-latest') problems.push(`build: "${PORTABLE_STEP}" is not limited to windows-latest`);
  if (stepField(step, 'shell') !== 'pwsh') problems.push(`build: "${PORTABLE_STEP}" does not run in pwsh, which stops at an error`);
  const run = (runOf(step) ?? '').split('\n');
  const readme = run.indexOf(README_COPY);
  const zipped = run.findIndex((line) => line.startsWith('Compress-Archive -Path "$name/*"'));
  if (readme < 0) problems.push(`build: "${PORTABLE_STEP}" has no README copy (${README_COPY})`);
  if (zipped < 0) problems.push(`build: "${PORTABLE_STEP}" does not zip $name/*`);
  const guide = run.map((line, at) => ({ line, at })).filter(({ line }) => !line.startsWith('#') && /docs[\\/]guide/.test(line));
  if (guide.length !== 1) return [...problems, `build: ${guide.length} lines of "${PORTABLE_STEP}" copy docs/guide, expected 1`];
  const { line, at } = guide[0];
  if (/-ErrorAction|SilentlyContinue/i.test(line)) problems.push('build: the docs/guide copy has -ErrorAction SilentlyContinue; a missing folder must fail the step');
  if (!/(?:^|\s)-Recurse(?:\s|$)/.test(line)) problems.push('build: the docs/guide copy is not -Recurse, so it copies no page');
  if (readme < 0 || at < readme) problems.push('build: the docs/guide copy does not come after the README copy');
  if (zipped < 0 || at > zipped) problems.push('build: the docs/guide copy comes after Compress-Archive, so the zip has no pages');
  if (line !== GUIDE_COPY) problems.push(`build: the docs/guide copy is ${JSON.stringify(line)}, not ${JSON.stringify(GUIDE_COPY)}, which lands the pages in $name/docs/guide`);
  return problems;
}

/** The test job's two cargo test steps: name, folder (CW-30). */
const CARGO_TEST_STEPS = [
  ['Cargo test', 'src-tauri'],
  ['CLI test', 'src-tauri/cli'],
];

/**
 * Whether a `cargo test` command line gives cargo `--locked`: before a bare
 * ` -- `, after which every word goes to the test binary, not to cargo.
 */
function cargoTestIsLocked(run) {
  const cargoArgs = run.split(/\s--(?:\s|$)/)[0];
  return /\s--locked\b/.test(cargoArgs);
}

/**
 * The test job's cargo test steps run `--locked`, as clippy does (CW-30,
 * T-20261219-224308-3eaa AC10): without it a Cargo.lock that no longer
 * matches Cargo.toml is quietly rewritten on the runner, and CI tests other
 * versions than the ones committed.
 */
function cargoTestProblems(workflow) {
  const lines = jobsOf(workflow).get('test');
  if (!lines) return ['no test job under jobs:'];
  const problems = [];
  const steps = stepsOf(lines);
  for (const [name, dir] of CARGO_TEST_STEPS) {
    const found = steps.filter((s) => stepField(s, 'name') === name);
    if (found.length !== 1) {
      problems.push(`test: ${found.length} steps named "${name}", expected 1`);
      continue;
    }
    const where = stepField(found[0], 'working-directory') ?? '.';
    if (where !== dir) problems.push(`test: "${name}" runs in ${where}, not in ${dir}`);
    const run = runOf(found[0]) ?? '';
    if (!/\bcargo test\b/.test(run)) problems.push(`test: "${name}" does not run cargo test (${JSON.stringify(run)})`);
    else if (!cargoTestIsLocked(run)) problems.push(`test: "${name}" runs cargo test without --locked (${JSON.stringify(run)})`);
  }
  // Any cargo test anywhere in the workflow is locked.
  linesOf(workflow).forEach((line, i) => {
    if (!isComment(line) && /\bcargo test\b/.test(line) && !cargoTestIsLocked(line)) {
      problems.push(`${WORKFLOW}:${i + 1} runs cargo test without --locked`);
    }
  });
  return problems;
}

// ---------------------------------------------------------------------------
// Signed updater artifacts and latest.json on version tags (CW-40..48, P7).

/** A step's `if:` that runs it on version tags only, and its opposite. */
const TAG_IF = "startsWith(github.ref, 'refs/tags/v')";
const NOT_TAG_IF = "${{ !startsWith(github.ref, 'refs/tags/v') }}";
const UPDATER_OVERLAY = 'src-tauri/tauri.updater.conf.json';
const SIDECAR_ARGS = '--config src-tauri/tauri.sidecar.conf.json';
const TAG_ARGS = `${SIDECAR_ARGS} --config ${UPDATER_OVERLAY}`;
const BUILD_STEP = 'Build bundles';
const TAG_BUILD_STEP = 'Build bundles (tag, signed updater artifacts)';
const PREFLIGHT_STEP = 'Updater signing preflight (tags)';
const COLLECT_STEP = 'Collect installers';
const MANIFEST_STEP = 'Write latest.json';
const SIGCHECK_STEP = 'Check the updater signatures';
const ASSETS_STEP = 'Verify every expected asset is present';
/** Which signing secret each tag-only step gets, and nothing more. */
const SIGNING_ENV = {
  [PREFLIGHT_STEP]: { TAURI_SIGNING_PRIVATE_KEY: '${{ secrets.TAURI_SIGNING_PRIVATE_KEY }}' },
  [TAG_BUILD_STEP]: {
    TAURI_SIGNING_PRIVATE_KEY: '${{ secrets.TAURI_SIGNING_PRIVATE_KEY }}',
    TAURI_SIGNING_PRIVATE_KEY_PASSWORD: '${{ secrets.TAURI_SIGNING_PRIVATE_KEY_PASSWORD }}',
  },
};
/** The preflight's two checks: the secret's emptiness, the app's public key. */
const SECRET_TEST = 'if [ -z "${TAURI_SIGNING_PRIVATE_KEY:-}" ]; then';
const PUBKEY_CHECK = 'node scripts/verify-updater-signatures.mjs --check-pubkey src-tauri/tauri.conf.json || fail=1';
const MANIFEST_RUN = 'node scripts/updater-manifest.mjs --assets installers --tag "$TAG" --out installers/latest.json';
const SIGCHECK_RUN = 'node scripts/verify-updater-signatures.mjs --assets installers --manifest installers/latest.json --config src-tauri/tauri.conf.json';
/** The release's installers, as before P7, and the updater's signatures. */
const INSTALLER_PATTERNS = ['*.dmg', '*.app.tar.gz', '*.msi', '*-setup.exe', '*.AppImage', '*.deb', '*.rpm'];
const SIG_PATTERNS = ['*.app.tar.gz.sig', '*-setup.exe.sig', '*.msi.sig', '*.AppImage.sig'];
/** Exactly what a release publishes: 8 installers, 4 signatures, latest.json. */
const RELEASE_ASSETS = [
  '*.dmg',
  '*.app.tar.gz',
  '*.app.tar.gz.sig',
  '*-setup.exe',
  '*-setup.exe.sig',
  '*.msi',
  '*.msi.sig',
  'NexTerm-windows-x64-portable.zip',
  '*.AppImage',
  '*.AppImage.sig',
  '*.deb',
  '*.rpm',
  'latest.json',
];
/** The release job's steps, in order, from gathering to publishing. */
const RELEASE_ORDER = ['Gather assets', MANIFEST_STEP, SIGCHECK_STEP, ASSETS_STEP, 'Create draft release', 'Upload assets', 'Verify the uploaded release', 'Publish'];
/** The build job's steps a branch or PR build runs: the ones it ran before P7 (e9637cc). */
const BRANCH_BUILD_STEPS = [
  'uses:actions/checkout',
  'Install Tauri Linux dependencies',
  'uses:actions/setup-node',
  'uses:dtolnay/rust-toolchain',
  'uses:Swatinem/rust-cache',
  'Install npm dependencies',
  'Build nexterm-cli',
  'Build bundles',
  'The app must not be a console application',
  'nexterm-cli must be a standalone console application',
  'Package Windows portable build',
  'nexterm-cli must be inside every bundle (macOS, Linux)',
  'nexterm-cli must be inside every bundle (Windows)',
  'The built app must start (smoke, macOS)',
  'The built app must start (smoke, Linux)',
  'The built app must start (smoke, Windows)',
  "Keep the smoke check's output",
  'Collect installers',
  'Upload bundles',
];
/** The marker file's line in the portable zip's step. */
const MARKER_WRITE = 'Set-Content -Path "$name/NexTerm.portable"';
const WINDOWS_CHECK_STEP = 'nexterm-cli must be inside every bundle (Windows)';

/** The `key: value` pairs under one of a step's keys (`env:`), as `{ key: scalar }`; null when absent. */
function stepBlock(step, key) {
  const at = step.findIndex((line) => new RegExp(`^ {6}(?:- | {2})${escapeRe(key)}:\\s*$`).test(line));
  if (at < 0) return null;
  const out = {};
  for (const line of step.slice(at + 1)) {
    if (!/^ {10}/.test(line)) break;
    const m = /^ {10}([\w-]+):\s*(.*)$/.exec(line);
    if (m) out[m[1]] = scalar(m[2]);
  }
  return out;
}

/** A step's label: its name, or `uses:<action>` for an unnamed one. */
const stepLabel = (step) => stepField(step, 'name') ?? `uses:${usesOf(step).split('@')[0]}`;

/** Every step of every job, as `{ job, step, label }`. */
function allSteps(workflow) {
  return [...jobsOf(workflow)].flatMap(([job, lines]) => stepsOf(lines).map((step) => ({ job, step, label: stepLabel(step) })));
}

/** The non-comment lines of the whole file that match `re`. */
const fileLines = (workflow, re) => linesOf(workflow).filter((line) => !isComment(line) && re.test(line));

/** createUpdaterArtifacts only through the tag-only overlay, passed only by the tag build (CW-40). */
function overlayProblems(workflow) {
  const lines = jobsOf(workflow).get('build');
  if (!lines) return ['no build job under jobs:'];
  const problems = [];
  const builds = stepsOf(lines).filter((s) => usesOf(s).startsWith('tauri-apps/tauri-action@'));
  const names = builds.map(stepLabel);
  if (names.join('|') !== [BUILD_STEP, TAG_BUILD_STEP].join('|')) {
    problems.push(`build: the tauri-action steps are [${names.join(', ')}], not "${BUILD_STEP}" then "${TAG_BUILD_STEP}"`);
  }
  const branch = builds.find((s) => stepLabel(s) === BUILD_STEP);
  const tag = builds.find((s) => stepLabel(s) === TAG_BUILD_STEP);
  if (branch) {
    if (stepField(branch, 'if') !== NOT_TAG_IF) problems.push(`build: "${BUILD_STEP}" has if: ${stepField(branch, 'if') ?? '(unset)'}, not ${NOT_TAG_IF}`);
    if (withField(branch, 'args') !== SIDECAR_ARGS) problems.push(`build: "${BUILD_STEP}" passes ${withField(branch, 'args') ?? '(no args)'}, not ${SIDECAR_ARGS}`);
    if (stepBlock(branch, 'env') !== null) problems.push(`build: "${BUILD_STEP}" has an env: block; a branch build gets nothing more than before`);
  }
  if (tag) {
    if (stepField(tag, 'if') !== TAG_IF) problems.push(`build: "${TAG_BUILD_STEP}" has if: ${stepField(tag, 'if') ?? '(unset)'}, not ${TAG_IF}`);
    if (withField(tag, 'args') !== TAG_ARGS) problems.push(`build: "${TAG_BUILD_STEP}" passes ${withField(tag, 'args') ?? '(no args)'}, not ${TAG_ARGS}`);
  }
  if (branch && tag && usesOf(branch) !== usesOf(tag)) problems.push(`build: "${TAG_BUILD_STEP}" uses ${usesOf(tag)}, not the branch build's ${usesOf(branch)}`);
  // The overlay is named once, by the tag build; the switch is never written into the workflow.
  const named = fileLines(workflow, /tauri\.updater\.conf\.json/);
  const inTag = tag ? tag.filter((line) => /tauri\.updater\.conf\.json/.test(line)).length : 0;
  if (named.length !== 1 || inTag !== 1) problems.push(`${UPDATER_OVERLAY} is named on ${named.length} line(s) of the workflow, ${inTag} of them in "${TAG_BUILD_STEP}"; expected exactly its args line`);
  for (const line of fileLines(workflow, /createUpdaterArtifacts/)) problems.push(`the workflow sets createUpdaterArtifacts itself: ${line.trim()}`);
  return problems;
}

/** TAURI_SIGNING_* secrets only in the steps gated on refs/tags/v (CW-41). */
function secretProblems(workflow) {
  const problems = [];
  const steps = allSteps(workflow);
  let inSteps = 0;
  const seen = {};
  for (const { job, step, label } of steps) {
    const mentions = step.filter((line) => /TAURI_SIGNING_/.test(line));
    inSteps += mentions.length;
    if (mentions.length === 0) continue;
    if (stepField(step, 'if') !== TAG_IF) problems.push(`${job}: "${label}" names a signing secret without if: ${TAG_IF} (it has ${stepField(step, 'if') ?? 'none'})`);
    seen[label] = stepBlock(step, 'env') ?? {};
  }
  const total = fileLines(workflow, /TAURI_SIGNING_/).length;
  if (total !== inSteps) problems.push(`${total - inSteps} line(s) name a signing secret outside any step (a job's or the workflow's env reaches every step)`);
  // Exactly the expected steps get exactly their secrets, as ${{ secrets.X }}.
  for (const [label, env] of Object.entries(SIGNING_ENV)) {
    const got = Object.fromEntries(Object.entries(seen[label] ?? {}).filter(([k]) => k.startsWith('TAURI_SIGNING_')));
    if (JSON.stringify(got) !== JSON.stringify(env)) problems.push(`"${label}" gets ${JSON.stringify(got)}, not ${JSON.stringify(env)}`);
  }
  for (const label of Object.keys(seen)) {
    if (!(label in SIGNING_ENV)) problems.push(`"${label}" names a signing secret; only ${Object.keys(SIGNING_ENV).join(' and ')} may`);
  }
  // No other repository secret outside a tag-only step or job.
  for (const { job, step, label } of steps) {
    if (job === 'release' || stepField(step, 'if') === TAG_IF) continue;
    for (const line of step.filter((l) => /\bsecrets\./.test(l))) problems.push(`${job}: "${label}" reads a secret on branch builds: ${line.trim()}`);
  }
  return problems;
}

/** The tag-only preflight: secret and pubkey checked, loudly, before the build (CW-42). */
function preflightProblems(workflow) {
  const lines = jobsOf(workflow).get('build');
  if (!lines) return ['no build job under jobs:'];
  const steps = stepsOf(lines);
  const found = steps.filter((s) => stepField(s, 'name') === PREFLIGHT_STEP);
  if (found.length !== 1) return [`build: ${found.length} steps named "${PREFLIGHT_STEP}", expected 1`];
  const step = found[0];
  const problems = [];
  if (stepField(step, 'if') !== TAG_IF) problems.push(`build: "${PREFLIGHT_STEP}" has if: ${stepField(step, 'if') ?? '(unset)'}, not ${TAG_IF}`);
  if (stepField(step, 'shell') !== 'bash') problems.push(`build: "${PREFLIGHT_STEP}" does not run in bash`);
  if (stepField(step, 'continue-on-error') !== undefined) problems.push(`build: "${PREFLIGHT_STEP}" has continue-on-error; it must stop the tag build`);
  const at = steps.indexOf(step);
  const node = steps.findIndex((s) => usesOf(s).startsWith('actions/setup-node@'));
  const tag = steps.findIndex((s) => stepField(s, 'name') === TAG_BUILD_STEP);
  if (!(at > node && node >= 0)) problems.push(`build: "${PREFLIGHT_STEP}" runs before setup-node, which its pubkey check needs`);
  if (!(tag > at)) problems.push(`build: "${PREFLIGHT_STEP}" does not come before "${TAG_BUILD_STEP}"`);
  const run = (runOf(step) ?? '').split('\n');
  const at0 = run.indexOf('fail=0');
  const secret = run.indexOf(SECRET_TEST);
  const pubkey = run.indexOf(PUBKEY_CHECK);
  if (!run.includes('set -euo pipefail')) problems.push(`build: "${PREFLIGHT_STEP}" lacks set -euo pipefail`);
  if (at0 < 0) problems.push(`build: "${PREFLIGHT_STEP}" does not start from fail=0`);
  if (secret < 0) problems.push(`build: "${PREFLIGHT_STEP}" does not test the secret for emptiness (${SECRET_TEST})`);
  else if (!/^echo "::error::.*TAURI_SIGNING_PRIVATE_KEY/.test(run[secret + 1] ?? '') || run[secret + 2] !== 'fail=1' || run[secret + 3] !== 'fi') {
    problems.push(`build: "${PREFLIGHT_STEP}": an empty secret does not say ::error:: and set fail=1`);
  }
  if (pubkey < 0) problems.push(`build: "${PREFLIGHT_STEP}" does not check the pubkey (${PUBKEY_CHECK})`);
  if (run[run.length - 1] !== 'exit "$fail"') problems.push(`build: "${PREFLIGHT_STEP}" does not end with exit "$fail"`);
  // The secret is tested, never shown.
  run.forEach((line, i) => {
    if (i !== secret && /\$\{?TAURI_SIGNING/.test(line)) problems.push(`build: "${PREFLIGHT_STEP}" expands the secret outside its emptiness test: ${line}`);
    if (/\bset\s+(?:-\w*x|-o\s+xtrace)|\bprintenv\b|^env\b|\bdeclare\s+-p\b/.test(line)) problems.push(`build: "${PREFLIGHT_STEP}" could print the secret: ${line}`);
  });
  if (!existsSync(new URL('scripts/verify-updater-signatures.mjs', ROOT))) problems.push('scripts/verify-updater-signatures.mjs is missing');
  // Only this step checks the pubkey, so a branch build never fails on the empty one.
  for (const { job, label, step: s } of allSteps(workflow)) {
    if (!(job === 'build' && label === PREFLIGHT_STEP) && s.some((line) => /--check-pubkey/.test(line))) problems.push(`"${label}" checks the pubkey too`);
  }
  return problems;
}

/** The four .sig files collected, and required on a tag (CW-43). */
function collectProblems(workflow) {
  const lines = jobsOf(workflow).get('build');
  if (!lines) return ['no build job under jobs:'];
  const found = stepsOf(lines).filter((s) => stepField(s, 'name') === COLLECT_STEP);
  if (found.length !== 1) return [`build: ${found.length} steps named "${COLLECT_STEP}", expected 1`];
  const run = runOf(found[0]) ?? '';
  const problems = [];
  const names = [...run.matchAll(/-name '([^']+)'/g)].map((m) => m[1]);
  const expected = [...INSTALLER_PATTERNS, ...SIG_PATTERNS];
  if (JSON.stringify([...names].sort()) !== JSON.stringify([...expected].sort())) {
    problems.push(`build: "${COLLECT_STEP}" collects [${names.join(', ')}], not [${expected.join(', ')}]`);
  }
  const lines_ = run.split('\n');
  const gate = lines_.indexOf('if [[ "$GITHUB_REF" == refs/tags/v* ]]; then');
  const loop = lines_.indexOf('for f in installers/*.app.tar.gz installers/*-setup.exe installers/*.msi installers/*.AppImage; do');
  const required = lines_.findIndex((l) => l.startsWith('[ -s "$f.sig" ] || { echo "::error::') && l.endsWith('exit 1; }'));
  if (gate < 0 || !(loop > gate) || !(required > loop)) problems.push(`build: "${COLLECT_STEP}" does not require each updater artifact's .sig on a tag`);
  return problems;
}

/** latest.json written and the signatures re-checked before anything is published (CW-44). */
function releaseUpdaterProblems(workflow) {
  const lines = jobsOf(workflow).get('release');
  if (!lines) return ['no release job under jobs:'];
  const problems = [];
  const steps = stepsOf(lines);
  const names = steps.map(stepLabel);
  const order = RELEASE_ORDER.map((name) => names.indexOf(name));
  RELEASE_ORDER.forEach((name, i) => {
    const count = names.filter((n) => n === name).length;
    if (count !== 1) problems.push(`release: ${count} steps named "${name}", expected 1`);
    else if (i > 0 && order[i - 1] >= 0 && !(order[i] > order[i - 1])) problems.push(`release: "${name}" does not come after "${RELEASE_ORDER[i - 1]}"`);
  });
  const manifest = steps.find((s) => stepLabel(s) === MANIFEST_STEP);
  const sigcheck = steps.find((s) => stepLabel(s) === SIGCHECK_STEP);
  if (manifest) {
    if (runOf(manifest) !== MANIFEST_RUN) problems.push(`release: "${MANIFEST_STEP}" runs ${JSON.stringify(runOf(manifest))}, not ${JSON.stringify(MANIFEST_RUN)}`);
    if (JSON.stringify(stepBlock(manifest, 'env')) !== JSON.stringify({ TAG: '${{ github.ref_name }}' })) problems.push(`release: "${MANIFEST_STEP}" does not get TAG from github.ref_name`);
  }
  if (sigcheck && runOf(sigcheck) !== SIGCHECK_RUN) problems.push(`release: "${SIGCHECK_STEP}" runs ${JSON.stringify(runOf(sigcheck))}, not ${JSON.stringify(SIGCHECK_RUN)}`);
  for (const step of [manifest, sigcheck].filter(Boolean)) {
    for (const key of ['if', 'continue-on-error']) {
      if (stepField(step, key) !== undefined) problems.push(`release: "${stepLabel(step)}" has ${key}: ${stepField(step, key)}; it must always run and always block`);
    }
  }
  for (const script of ['scripts/updater-manifest.mjs', 'scripts/verify-updater-signatures.mjs']) {
    if (!existsSync(new URL(script, ROOT))) problems.push(`${script} is missing`);
  }
  return problems;
}

/** The release expects exactly 13 assets; the allow-list is the same 13 (CW-45). */
function assetProblems(workflow) {
  const lines = jobsOf(workflow).get('release');
  if (!lines) return ['no release job under jobs:'];
  const found = stepsOf(lines).filter((s) => stepField(s, 'name') === ASSETS_STEP);
  if (found.length !== 1) return [`release: ${found.length} steps named "${ASSETS_STEP}", expected 1`];
  const run = (runOf(found[0]) ?? '').split('\n');
  const problems = [];
  const checks = run.map((line) => /^check "[^"]+"\s+"([^"]+)"$/.exec(line)).filter(Boolean).map((m) => m[1]);
  if (JSON.stringify(checks) !== JSON.stringify(RELEASE_ASSETS)) problems.push(`release: the asset checks are [${checks.join(', ')}], not the 13 [${RELEASE_ASSETS.join(', ')}]`);
  const at = run.indexOf('case "$(basename "$f")" in');
  const arm = /^(.*)\) ;;$/.exec(run[at + 1] ?? '');
  const allowed = arm ? arm[1].split('|') : [];
  if (JSON.stringify([...allowed].sort()) !== JSON.stringify([...RELEASE_ASSETS].sort())) {
    problems.push(`release: the allow-list is [${allowed.join(', ')}], not the 13 [${RELEASE_ASSETS.join(', ')}]`);
  }
  if (!run.includes('if [ "$found" -eq 1 ]; then')) problems.push('release: an asset check passes with more than one file matching its pattern');
  if (!run.includes("count=$(find installers -type f | wc -l | tr -d ' ')") || !run.some((l) => /^\[ "\$count" -eq 13 \] \|\| \{ echo "::error::.*exit 1; \}$/.test(l))) {
    problems.push('release: no check that exactly 13 assets are there');
  }
  return problems;
}

/** The portable zip carries NexTerm.portable and its check asserts it (CW-46). */
function portableMarkerProblems(workflow) {
  const lines = jobsOf(workflow).get('build');
  if (!lines) return ['no build job under jobs:'];
  const steps = stepsOf(lines);
  const problems = [];
  const rust = /pub const PORTABLE_MARKER: &str = "([^"]+)";/.exec(read('src-tauri/src/updater/mod.rs'));
  if (!rust || rust[1] !== 'NexTerm.portable') problems.push(`src-tauri/src/updater/mod.rs looks for ${rust ? rust[1] : '(no PORTABLE_MARKER)'}, not NexTerm.portable`);
  const zip = steps.find((s) => stepField(s, 'name') === PORTABLE_STEP);
  const run = (runOf(zip ?? []) ?? '').split('\n');
  const writes = run.map((line, at) => ({ line, at })).filter(({ line }) => line.includes('NexTerm.portable'));
  const zipped = run.findIndex((line) => line.startsWith('Compress-Archive -Path "$name/*"'));
  const guide = run.indexOf(GUIDE_COPY);
  if (writes.length !== 1 || !writes[0].line.startsWith(MARKER_WRITE)) problems.push(`build: "${PORTABLE_STEP}" does not write the marker once (${MARKER_WRITE} …)`);
  else {
    if (!(writes[0].at > guide && guide >= 0 && writes[0].at < zipped)) problems.push(`build: the marker is not written after the guide copy and before Compress-Archive`);
    if (/-ErrorAction|SilentlyContinue/i.test(writes[0].line)) problems.push('build: the marker is written with SilentlyContinue');
  }
  const check = steps.find((s) => stepField(s, 'name') === WINDOWS_CHECK_STEP);
  const checkRun = (runOf(check ?? []) ?? '').split('\n');
  const expand = checkRun.findIndex((line) => line.startsWith('Expand-Archive "NexTerm-windows-x64-portable.zip"'));
  const loop = checkRun.findIndex((line) => line.startsWith('foreach ($f in '));
  const listed = loop >= 0 ? [...checkRun[loop].matchAll(/'([^']+)'/g)].map((m) => m[1]) : [];
  if (!listed.includes('NexTerm.portable') || !listed.includes('NexTerm.exe') || !listed.includes('nexterm-cli.exe')) {
    problems.push(`build: "${WINDOWS_CHECK_STEP}" asserts [${listed.join(', ')}] in the portable zip, not NexTerm.exe, nexterm-cli.exe and NexTerm.portable`);
  }
  if (!(loop > expand && expand >= 0) || !/^if \(-not \(Test-Path \(Join-Path \$zip \$f\)\)\) \{ throw /.test(checkRun[loop + 1] ?? '')) {
    problems.push(`build: "${WINDOWS_CHECK_STEP}" does not throw for a file missing from the unpacked portable zip`);
  }
  return problems;
}

/** A branch or PR build runs what it ran before: no secret, no overlay, no preflight (CW-47). */
function branchBuildProblems(workflow) {
  const problems = [];
  const lines = jobsOf(workflow).get('build');
  if (!lines) return ['no build job under jobs:'];
  const onBranch = stepsOf(lines).filter((s) => stepField(s, 'if') !== TAG_IF);
  const labels = onBranch.map(stepLabel);
  if (JSON.stringify(labels) !== JSON.stringify(BRANCH_BUILD_STEPS)) {
    problems.push(`build: a branch build runs [${labels.join(', ')}], not the steps it ran before P7 [${BRANCH_BUILD_STEPS.join(', ')}]`);
  }
  for (const { job, step, label } of allSteps(workflow)) {
    if (job === 'release' || stepField(step, 'if') === TAG_IF) continue;
    for (const line of step.filter((l) => /TAURI_SIGNING_|tauri\.updater\.conf\.json|--check-pubkey|createUpdaterArtifacts/.test(l))) {
      problems.push(`${job}: "${label}" runs on branch builds and names ${line.trim()}`);
    }
  }
  return problems;
}

/** A bash step's run text, run as GitHub runs it (`bash --noprofile --norc -eo pipefail`) in `cwd`. */
function runBash(text, cwd, env) {
  const file = join(cwd, '.step.sh');
  writeFileSync(file, `${text}\n`);
  try {
    const r = spawnSync('bash', ['--noprofile', '--norc', '-eo', 'pipefail', file], { cwd, env: { PATH: process.env.PATH, ...env }, encoding: 'utf8' });
    return { code: r.status, out: `${r.stdout}${r.stderr}` };
  } finally {
    rmSync(file, { force: true });
  }
}

/** Whether CW-48 can run the steps' bash here (not on Windows: Git Bash is not the runner's Linux bash). */
const canRunBash = () => process.platform !== 'win32' && spawnSync('bash', ['--version']).status === 0;

/** `fn(dir)` with a temporary folder, always removed. */
function inTempDir(fn) {
  const dir = mkdtempSync(join(tmpdir(), 'nexterm-ci-steps-'));
  try {
    return fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** A step's run text by job and name. */
const runText = (workflow, job, name) => runOf(stepsOf(jobsOf(workflow).get(job)).find((s) => stepField(s, 'name') === name)) ?? '';

/**
 * A public key as tauri.conf.json holds one: minisign-verify 0.2.5's
 * published test-vector key (made by minisign itself). No key pair is made
 * here, and no key of ours is written anywhere.
 */
const VECTOR_PUBKEY = Buffer.from('untrusted comment: minisign public key E7620F1842B4E81F\nRWQf6LRCGA9i53mlYecO4IzT51TGPpvWucNSCh1CBM0QTaLn73Y7GFO3\n').toString('base64');

// ---------------------------------------------------------------------------

const workflow = () => read(WORKFLOW);
const nvmrc = () => read('.nvmrc');
const docs = () => Object.fromEntries(DOCS.map((name) => [name, read(name)]));

/** `text` with `from` replaced once; a mutation that no longer applies fails loudly. */
function mutate(text, from, to) {
  assert.ok(text.includes(from), `setup: ${JSON.stringify(from)} is no longer in the file, so this mutation tests nothing`);
  return text.replace(from, to);
}

const showProblems = (problems) => `problems:\n  ${problems.join('\n  ')}`;

describe('CI workflow: Node from .nvmrc, the pinned clippy job, the smoke check, the release gate', () => {
  test('CW-01: .nvmrc holds one major version, 22 or later', () => {
    const version = nvmrc().trim();
    assert.match(version, /^\d+$/, `.nvmrc is ${JSON.stringify(version)}`);
    assert.ok(Number(version) >= 22, `.nvmrc names Node ${version}`);
  });

  test('CW-02: every actions/setup-node step reads .nvmrc and keeps the npm cache; no step names a version', () => {
    const text = workflow();
    const setups = [...jobsOf(text)].flatMap(([job, lines]) =>
      stepsOf(lines).filter((s) => usesOf(s).startsWith('actions/setup-node@')).map(() => job)
    );
    assert.deepEqual(setups.sort(), ['build', 'test'], 'one setup-node step in each of the test and build jobs');
    const problems = nodeProblems(text, nvmrc());
    assert.deepEqual(problems, [], showProblems(problems));
  });

  test('CW-03: no line of the workflow has a node-version key (AC1)', () => {
    const lines = linesOf(workflow());
    const keyed = lines.filter((line) => /node-version/.test(line)).map((line) => line.trim());
    assert.deepEqual(keyed, ['node-version-file: .nvmrc', 'node-version-file: .nvmrc']);
  });

  test('CW-10: a clippy job on macOS, Linux and Windows, fail-fast off, needing no other job', () => {
    const lines = jobsOf(workflow()).get('clippy');
    assert.ok(lines, 'a clippy job');
    assert.deepEqual(matrixOf(lines).map((e) => e.platform).sort(), CLIPPY_PLATFORMS);
    assert.equal(jobKeys(lines).needs, undefined, 'it starts at once, beside the test job');
    assert.ok(lines.some((line) => /^ {6}fail-fast:\s*false\s*$/.test(line)), 'fail-fast: false');
  });

  test('CW-11: its toolchain is pinned, with clippy, to the build job\'s release and to the one README.md and TEST_INFRA.md name', () => {
    const text = workflow();
    const jobs = jobsOf(text);
    const pin = toolchainOf(jobs.get('clippy'));
    assert.match(pin ?? '', /^\d+\.\d+\.\d+$/, `pinned to a release, not ${pin}`);
    assert.equal(pin, toolchainOf(jobs.get('build')), "the build job's pin");
    for (const [name, doc] of Object.entries(docs())) {
      assert.ok(doc.includes(`cargo +${pin} clippy`), `${name} tells a developer to run cargo +${pin} clippy`);
    }
    const problems = clippyProblems(text, docs());
    assert.deepEqual(problems, [], showProblems(problems));
  });

  test('CW-12: clippy runs locked, on every target, with -D warnings, in src-tauri and in src-tauri/cli', () => {
    const steps = stepsOf(jobsOf(workflow()).get('clippy'));
    const runs = steps.filter((s) => /\bcargo clippy\b/.test(runOf(s) ?? ''));
    assert.deepEqual(
      runs.map((s) => [stepField(s, 'working-directory'), runOf(s)]),
      [
        ['src-tauri', 'cargo clippy --locked --all-targets -- -D warnings'],
        ['src-tauri/cli', 'cargo clippy --locked --all-targets -- -D warnings'],
      ]
    );
  });

  test('CW-13: every clippy platform blocks, Windows included: no continue-on-error on the job or a step, no report_only in the matrix', () => {
    const lines = jobsOf(workflow()).get('clippy');
    assert.equal(jobKeys(lines)['continue-on-error'], undefined, 'no job-level continue-on-error');
    const matrix = matrixOf(lines);
    assert.deepEqual(matrix.map((e) => e.platform).sort(), CLIPPY_PLATFORMS);
    assert.deepEqual(matrix.filter((e) => Object.keys(e).join() !== 'platform'), [], 'each matrix entry is a platform and nothing else');
    for (const step of stepsOf(lines)) {
      assert.equal(stepField(step, 'continue-on-error'), undefined, `no step of its own lets a platform pass: ${step[0].trim()}`);
    }
    // Whatever the reader's shape: no line of the job (comments are dropped) names either switch.
    assert.deepEqual(lines.filter((line) => /continue-on-error|report_only/.test(line)), []);
  });

  test('CW-14: the clippy job has a read-only token, keeps no credentials, and installs the Tauri crates\' Linux headers', () => {
    const lines = jobsOf(workflow()).get('clippy');
    assert.deepEqual(jobBlock(lines, 'permissions'), ['contents: read']);
    const steps = stepsOf(lines);
    const checkout = steps.find((s) => usesOf(s).startsWith('actions/checkout@'));
    assert.equal(withField(checkout, 'persist-credentials'), 'false');
    const linux = steps.find((s) => stepField(s, 'if') === "matrix.platform == 'ubuntu-latest'");
    assert.ok(linux, 'a Linux-only step');
    for (const pkg of ['libwebkit2gtk-4.1-dev', 'libgtk-3-dev', 'libayatana-appindicator3-dev', 'librsvg2-dev']) {
      assert.ok(linux.some((line) => line.includes(pkg)), `it installs ${pkg}`);
    }
  });

  test('CW-15: every action is pinned to a commit SHA with its version in a comment; clippy adds none of its own', () => {
    const text = workflow();
    const problems = [...pinProblems(text), ...clippyProblems(text, docs()).filter((p) => /no other job pins/.test(p))];
    assert.deepEqual(problems, [], showProblems(problems));
  });

  test('CW-16: the release job needs build and clippy and still runs on v* tags only; the workflow token stays read-only (AC8)', () => {
    const text = workflow();
    const keys = jobKeys(jobsOf(text).get('release'));
    assert.deepEqual(listOf(keys.needs), ['build', 'clippy']);
    assert.equal(keys.if, "startsWith(github.ref, 'refs/tags/v')");
    const problems = releaseProblems(text);
    assert.deepEqual(problems, [], showProblems(problems));
  });

  test('CW-20: every build platform has one smoke step running tests/smoke/smoke.js, after "Build bundles" and before "Collect installers"', () => {
    const text = workflow();
    const lines = jobsOf(text).get('build');
    const platforms = matrixOf(lines).map((e) => e.platform).sort();
    assert.deepEqual(platforms, ['macos-latest', 'ubuntu-22.04', 'windows-latest']);
    const steps = stepsOf(lines);
    const names = steps.map((s) => stepField(s, 'name'));
    const smoke = steps.filter((s) => (runOf(s) ?? '').includes(SMOKE_SCRIPT));
    assert.deepEqual(smoke.map(stepPlatform).sort(), platforms, 'one smoke step per platform, each limited to it');
    for (const step of smoke) {
      const at = steps.indexOf(step);
      assert.ok(at > names.indexOf('Build bundles') && at < names.indexOf('Collect installers'), `${stepField(step, 'name')} sits between the two`);
    }
    const problems = smokeProblems(text);
    assert.deepEqual(problems, [], showProblems(problems));
  });

  test('CW-21: the smoke step blocks on macOS, Linux and Windows: no continue-on-error on any smoke step, none on the job', () => {
    const lines = jobsOf(workflow()).get('build');
    assert.equal(jobKeys(lines)['continue-on-error'], undefined, 'no job-level continue-on-error');
    const smoke = stepsOf(lines).filter((s) => (runOf(s) ?? '').includes(SMOKE_SCRIPT));
    const byPlatform = Object.fromEntries(smoke.map((s) => [stepPlatform(s), stepField(s, 'continue-on-error') ?? '(unset)']));
    assert.deepEqual(byPlatform, { 'macos-latest': '(unset)', 'ubuntu-22.04': '(unset)', 'windows-latest': '(unset)' });
    // Whatever the reader's shape: no line of a smoke step names continue-on-error.
    assert.deepEqual(smoke.flat().filter((line) => /continue-on-error/.test(line)), []);
  });

  test('CW-22: Linux runs it under xvfb-run -a with xvfb installed first; every platform writes to the runner\'s temp folder and points --tools at tests/perf, which holds what perf mode needs', () => {
    const steps = stepsOf(jobsOf(workflow()).get('build'));
    const linux = steps.find((s) => stepPlatform(s) === 'ubuntu-22.04' && (runOf(s) ?? '').includes(SMOKE_SCRIPT));
    assert.ok(runOf(linux).includes(`xvfb-run -a ${SMOKE_SCRIPT} `), runOf(linux));
    const install = steps.find((s) => stepField(s, 'name') === 'Install Tauri Linux dependencies');
    assert.ok(steps.indexOf(install) < steps.indexOf(linux), 'the packages are installed before the smoke step');
    assert.ok(/(?:^|\s)xvfb(?:\s|$)/m.test(runOf(install)), 'xvfb is one of them');
    for (const step of steps.filter((s) => (runOf(s) ?? '').includes(SMOKE_SCRIPT))) {
      // An argument's value runs to the next ` --` (pwsh writes `(Join-Path … 'smoke')`).
      const arg = (flag) => new RegExp(`${flag} (.*?)(?= --|$)`, 'm').exec(runOf(step))?.[1] ?? '';
      assert.match(arg('--out'), /RUNNER_TEMP.*smoke/, `${stepField(step, 'name')} writes to the runner's temp folder`);
      assert.match(arg('--tools'), /GITHUB_WORKSPACE.*tests[\\/]perf/, `${stepField(step, 'name')} uses the checkout's tests/perf`);
    }
    for (const tool of PERF_TOOLS) {
      assert.ok(existsSync(new URL(`tests/perf/${tool}`, ROOT)), `tests/perf/${tool} is there for performance mode`);
    }
  });

  test('CW-23: the smoke output is kept as smoke-<platform> with if: always(), for 7 days, by the action the bundles already use', () => {
    const steps = stepsOf(jobsOf(workflow()).get('build'));
    const kept = steps.filter((s) => usesOf(s).startsWith('actions/upload-artifact@') && /smoke/.test(withField(s, 'path') ?? ''));
    assert.equal(kept.length, 1);
    const bundles = steps.find((s) => stepField(s, 'name') === 'Upload bundles');
    assert.deepEqual(
      [withField(kept[0], 'name'), stepField(kept[0], 'if'), withField(kept[0], 'path'), withField(kept[0], 'retention-days'), usesOf(kept[0])],
      ['smoke-${{ matrix.platform }}', 'always()', SMOKE_OUT, '7', usesOf(bundles)]
    );
  });

  test('CW-24: no artifact but the build\'s bundles matches the release\'s nexterm-* pattern, and the release still downloads by that pattern', () => {
    const text = workflow();
    assert.deepEqual(releasePatterns(text), ['nexterm-*']);
    const problems = artifactProblems(text);
    assert.deepEqual(problems, [], showProblems(problems));
    assert.ok(!globRe('nexterm-*').test('smoke-${{ matrix.platform }}'));
    assert.ok(globRe('nexterm-*').test('nexterm-smoke-${{ matrix.platform }}'), 'the pattern reader itself sees the clash');
  });

  test('CW-25: the Windows portable zip carries docs/guide: right after the README copy, one line copies it recursively into $name/docs/guide, with no SilentlyContinue, before Compress-Archive', () => {
    const text = workflow();
    const problems = portableZipProblems(text);
    assert.deepEqual(problems, [], showProblems(problems));
    const run = runOf(stepsOf(jobsOf(text).get('build')).find((s) => stepField(s, 'name') === PORTABLE_STEP)).split('\n');
    assert.equal(run[run.indexOf(README_COPY) + 1], GUIDE_COPY, 'the line right after the README copy');
    assert.ok(existsSync(new URL('docs/guide/', ROOT)), 'docs/guide is there to copy');
  });

  test('CW-30: the test job runs cargo test --locked, in src-tauri ("Cargo test") and in src-tauri/cli ("CLI test"), and no cargo test in the workflow runs unlocked', () => {
    const text = workflow();
    const runs = stepsOf(jobsOf(text).get('test')).filter((s) => /\bcargo test\b/.test(runOf(s) ?? ''));
    assert.deepEqual(
      runs.map((s) => [stepField(s, 'name'), stepField(s, 'working-directory'), runOf(s)]),
      [
        ['Cargo test', 'src-tauri', 'cargo test --locked'],
        ['CLI test', 'src-tauri/cli', 'cargo test --locked'],
      ]
    );
    const problems = cargoTestProblems(text);
    assert.deepEqual(problems, [], showProblems(problems));
  });

  test('CW-40: createUpdaterArtifacts only through the tag-only overlay: "Build bundles" on branches with the sidecar overlay alone, "Build bundles (tag, …)" on v* tags with tauri.updater.conf.json on top', () => {
    const text = workflow();
    const builds = stepsOf(jobsOf(text).get('build')).filter((s) => usesOf(s).startsWith('tauri-apps/tauri-action@'));
    assert.deepEqual(
      builds.map((s) => [stepField(s, 'name'), stepField(s, 'if'), withField(s, 'args')]),
      [
        [BUILD_STEP, NOT_TAG_IF, SIDECAR_ARGS],
        [TAG_BUILD_STEP, TAG_IF, TAG_ARGS],
      ]
    );
    assert.deepEqual(JSON.parse(read(UPDATER_OVERLAY)), { bundle: { createUpdaterArtifacts: true } }, 'the overlay is the switch and nothing else');
    const problems = overlayProblems(text);
    assert.deepEqual(problems, [], showProblems(problems));
  });

  test('CW-41: the TAURI_SIGNING_* secrets are named only in steps gated on refs/tags/v: the preflight (the key) and the tag build (key and password)', () => {
    const text = workflow();
    const named = allSteps(text).filter(({ step }) => step.some((line) => /TAURI_SIGNING_/.test(line)));
    assert.deepEqual(
      named.map(({ job, step, label }) => [job, label, stepField(step, 'if'), stepBlock(step, 'env')]),
      [
        ['build', PREFLIGHT_STEP, TAG_IF, SIGNING_ENV[PREFLIGHT_STEP]],
        ['build', TAG_BUILD_STEP, TAG_IF, SIGNING_ENV[TAG_BUILD_STEP]],
      ]
    );
    assert.equal(fileLines(text, /TAURI_SIGNING_/).length, named.flatMap(({ step }) => step).filter((l) => /TAURI_SIGNING_/.test(l)).length, 'no line outside those steps');
    const problems = secretProblems(text);
    assert.deepEqual(problems, [], showProblems(problems));
  });

  test('CW-42: a tag-only preflight, after setup-node and before the tag build, exits non-zero on an empty secret or an empty pubkey and never prints the secret', () => {
    const text = workflow();
    const steps = stepsOf(jobsOf(text).get('build'));
    const step = steps.find((s) => stepField(s, 'name') === PREFLIGHT_STEP);
    assert.ok(step, `a step named ${PREFLIGHT_STEP}`);
    assert.deepEqual([stepField(step, 'if'), stepField(step, 'shell'), stepBlock(step, 'env')], [TAG_IF, 'bash', SIGNING_ENV[PREFLIGHT_STEP]]);
    const run = runOf(step).split('\n');
    assert.deepEqual(
      [run[0], run[1], run[2], run[4], run[5], run[6], run[7], run[8]],
      ['set -euo pipefail', 'fail=0', SECRET_TEST, 'fail=1', 'fi', PUBKEY_CHECK, 'exit "$fail"', undefined]
    );
    assert.match(run[3], /^echo "::error::the repository secret TAURI_SIGNING_PRIVATE_KEY is empty or not set: /);
    const problems = preflightProblems(text);
    assert.deepEqual(problems, [], showProblems(problems));
  });

  test('CW-43: "Collect installers" collects the four updater signatures beside the installers, and on a tag requires one beside each updater artifact', () => {
    const text = workflow();
    const run = runText(text, 'build', COLLECT_STEP);
    assert.deepEqual([...run.matchAll(/-name '([^']+)'/g)].map((m) => m[1]), [...['*.dmg', '*.app.tar.gz', '*.msi', '*-setup.exe', '*.AppImage', '*.deb', '*.rpm'], ...SIG_PATTERNS]);
    const problems = collectProblems(text);
    assert.deepEqual(problems, [], showProblems(problems));
  });

  test('CW-44: the release job writes latest.json and re-checks every signature after gathering the assets and before the draft, the upload and Publish', () => {
    const text = workflow();
    const steps = stepsOf(jobsOf(text).get('release'));
    assert.deepEqual(steps.map(stepLabel), ['uses:actions/checkout', 'uses:actions/download-artifact', ...RELEASE_ORDER]);
    assert.equal(runText(text, 'release', MANIFEST_STEP), MANIFEST_RUN);
    assert.equal(runText(text, 'release', SIGCHECK_STEP), SIGCHECK_RUN);
    const problems = releaseUpdaterProblems(text);
    assert.deepEqual(problems, [], showProblems(problems));
  });

  test('CW-45: the release expects exactly 13 assets — the 8 installers, the 4 signatures, latest.json — each pattern once, and the allow-list is the same 13', () => {
    const text = workflow();
    const run = runText(text, 'release', ASSETS_STEP).split('\n');
    assert.deepEqual(run.map((line) => /^check "[^"]+"\s+"([^"]+)"$/.exec(line)?.[1]).filter(Boolean), RELEASE_ASSETS);
    assert.equal(RELEASE_ASSETS.length, 13);
    const problems = assetProblems(text);
    assert.deepEqual(problems, [], showProblems(problems));
  });

  test('CW-46: the portable zip carries NexTerm.portable, the marker src-tauri/src/updater/mod.rs looks for, and the Windows bundle check asserts it', () => {
    const text = workflow();
    const run = runText(text, 'build', PORTABLE_STEP).split('\n');
    assert.ok(run[run.indexOf(GUIDE_COPY) + 1].startsWith(MARKER_WRITE), 'right after the guide copy');
    assert.ok(run[run.indexOf(GUIDE_COPY) + 2].startsWith('Compress-Archive -Path "$name/*"'), 'and before the zip');
    assert.ok(runText(text, 'build', WINDOWS_CHECK_STEP).includes("foreach ($f in 'NexTerm.exe', 'nexterm-cli.exe', 'NexTerm.portable') {"));
    const problems = portableMarkerProblems(text);
    assert.deepEqual(problems, [], showProblems(problems));
  });

  test('CW-47: a branch or PR build runs the steps it ran before P7, with no secret, no updater overlay and no preflight', () => {
    const text = workflow();
    const problems = branchBuildProblems(text);
    assert.deepEqual(problems, [], showProblems(problems));
    // The test and clippy jobs never name the updater at all.
    for (const job of ['test', 'clippy']) {
      assert.deepEqual(jobsOf(text).get(job).filter((l) => /TAURI_SIGNING_|updater|--check-pubkey/.test(l)), [], job);
    }
  });

  test('CW-48: the preflight, the collect step and the asset check, run as written on fixtures, pass and fail as they should (bash, not on Windows)', () => {
    if (!canRunBash()) return; // Windows: CW-42/43/45 still pin the text.
    const text = workflow();
    const SECRET = 'fixture-secret-value-never-a-key';

    // The preflight, in a checkout-shaped folder: its scripts and a tauri.conf.json.
    inTempDir((dir) => {
      mkdirSync(join(dir, 'scripts'));
      mkdirSync(join(dir, 'src-tauri'));
      for (const script of ['verify-updater-signatures.mjs', 'updater-manifest.mjs']) copyFileSync(new URL(`scripts/${script}`, ROOT), join(dir, 'scripts', script));
      const preflight = runText(text, 'build', PREFLIGHT_STEP);
      const conf = (pubkey) => writeFileSync(join(dir, 'src-tauri', 'tauri.conf.json'), JSON.stringify({ version: '0.44.0', plugins: { updater: { pubkey } } }));
      const cases = [
        ['secret and pubkey empty', '', '', 1, 2],
        ['secret unset, pubkey empty', undefined, '', 1, 2],
        ['secret set, pubkey empty', SECRET, '', 1, 1],
        ['secret set, pubkey a placeholder', SECRET, 'PASTE THE KEY HERE', 1, 1],
        ['secret empty, pubkey set', '', VECTOR_PUBKEY, 1, 1],
        ['secret and pubkey set', SECRET, VECTOR_PUBKEY, 0, 0],
      ];
      for (const [what, secret, pubkey, code, errors] of cases) {
        conf(pubkey);
        const r = runBash(preflight, dir, secret === undefined ? {} : { TAURI_SIGNING_PRIVATE_KEY: secret });
        assert.equal(r.code, code, `${what}: ${r.out}`);
        assert.equal(r.out.split('\n').filter((l) => l.startsWith('::error::')).length, errors, `${what}: ${r.out}`);
        assert.equal(r.out.includes(SECRET), false, `${what}: the secret is never printed`);
      }
    });

    // Collecting: a tag needs a .sig beside each updater artifact; a branch does not.
    inTempDir((dir) => {
      const collect = runText(text, 'build', COLLECT_STEP);
      const bundle = join(dir, 'src-tauri', 'target', 'release', 'bundle');
      const put = (rel, body = 'x') => {
        mkdirSync(join(bundle, rel, '..'), { recursive: true });
        writeFileSync(join(bundle, rel), body);
      };
      put('macos/NexTerm.app.tar.gz');
      put('dmg/NexTerm_0.44.0_aarch64.dmg');
      let r = runBash(collect, dir, { GITHUB_REF: 'refs/heads/main' });
      assert.equal(r.code, 0, `a branch build without signatures: ${r.out}`);
      r = runBash(collect, dir, { GITHUB_REF: 'refs/tags/v0.44.0' });
      assert.equal(r.code, 1, `a tag build without signatures: ${r.out}`);
      assert.match(r.out, /::error::installers\/NexTerm\.app\.tar\.gz has no signature/);
      put('macos/NexTerm.app.tar.gz.sig', 'c2ln');
      r = runBash(collect, dir, { GITHUB_REF: 'refs/tags/v0.44.0' });
      assert.equal(r.code, 0, `a tag build with its signature: ${r.out}`);
      assert.match(r.out, /NexTerm\.app\.tar\.gz\.sig/, 'the .sig was collected');
    });

    // The asset check: exactly the 13, each once, nothing else.
    inTempDir((dir) => {
      const check = runText(text, 'release', ASSETS_STEP);
      const NAMES = [
        'NexTerm_0.44.0_aarch64.dmg', 'NexTerm.app.tar.gz', 'NexTerm.app.tar.gz.sig', 'NexTerm_0.44.0_x64-setup.exe', 'NexTerm_0.44.0_x64-setup.exe.sig',
        'NexTerm_0.44.0_x64_en-US.msi', 'NexTerm_0.44.0_x64_en-US.msi.sig', 'NexTerm-windows-x64-portable.zip', 'NexTerm_0.44.0_amd64.AppImage',
        'NexTerm_0.44.0_amd64.AppImage.sig', 'NexTerm_0.44.0_amd64.deb', 'NexTerm-0.44.0-1.x86_64.rpm', 'latest.json',
      ];
      const release = (names, empty = []) => {
        rmSync(join(dir, 'installers'), { recursive: true, force: true });
        mkdirSync(join(dir, 'installers'));
        for (const name of names) writeFileSync(join(dir, 'installers', name), empty.includes(name) ? '' : 'x');
        return runBash(check, dir, {});
      };
      assert.equal(NAMES.length, 13);
      let r = release(NAMES);
      assert.equal(r.code, 0, `the 13: ${r.out}`);
      const failing = [
        ['the 8 of before P7', NAMES.filter((n) => !n.endsWith('.sig') && n !== 'latest.json'), /missing release asset: macOS app archive signature/],
        ['no latest.json', NAMES.filter((n) => n !== 'latest.json'), /missing release asset: Updater manifest/],
        ['no MSI signature', NAMES.filter((n) => n !== 'NexTerm_0.44.0_x64_en-US.msi.sig'), /missing release asset: Windows MSI signature/],
        ['a second MSI', [...NAMES, 'NexTerm_0.44.0_x64_ko-KR.msi'], /2 files match installers\/\*\.msi \(Windows MSI\), expected exactly 1/],
        ['a .sig beside the .dmg', [...NAMES, 'NexTerm_0.44.0_aarch64.dmg.sig'], /not a release asset, refusing to publish it: installers\/NexTerm_0\.44\.0_aarch64\.dmg\.sig/],
        ['an empty signature', NAMES, /empty asset: installers\/NexTerm\.app\.tar\.gz\.sig/, ['NexTerm.app.tar.gz.sig']],
      ];
      for (const [what, names, why, empty] of failing) {
        r = release(names, empty);
        assert.equal(r.code, 1, `${what}: ${r.out}`);
        assert.match(r.out, why, what);
      }
    });
  });

  // The checks against the real file with one regression each (AC3 and its kin).

  test('CW-90: a setup-node step back on node-version: 20 is caught', () => {
    const broken = mutate(workflow(), 'node-version-file: .nvmrc', 'node-version: 20');
    const problems = nodeProblems(broken, nvmrc());
    assert.ok(problems.some((p) => /node-version-file: \(none\)/.test(p)), showProblems(problems));
    assert.ok(problems.some((p) => /names a Node version of its own: node-version: 20/.test(p)), showProblems(problems));
  });

  test('CW-91: .nvmrc that is below 22, not one major version, or a codename is caught; 22 itself passes', () => {
    for (const [content, why] of [['21\n', /names Node 21;/], ['24.1.0\n', /not a single major version/], ['lts/*\n', /not a single major version/], ['\n', /not a single major version/]]) {
      const problems = nodeProblems(workflow(), content);
      assert.ok(problems.some((p) => why.test(p)), `${JSON.stringify(content)}: ${showProblems(problems)}`);
    }
    const atMinimum = nodeProblems(workflow(), '22\r\n');
    assert.deepEqual(atMinimum, [], showProblems(atMinimum));
  });

  test('CW-92: clippy without -D warnings, without --all-targets, or in one crate only is caught', () => {
    const run = 'run: cargo clippy --locked --all-targets -- -D warnings';
    let problems = clippyProblems(mutate(workflow(), run, 'run: cargo clippy --locked --all-targets'), docs());
    assert.ok(problems.some((p) => /clippy in src-tauri does not deny warnings/.test(p)), showProblems(problems));
    problems = clippyProblems(mutate(workflow(), run, 'run: cargo clippy --locked -- -D warnings'), docs());
    assert.ok(problems.some((p) => /clippy in src-tauri skips targets/.test(p)), showProblems(problems));
    problems = clippyProblems(mutate(workflow(), 'working-directory: src-tauri/cli\n        run: cargo clippy', 'working-directory: src-tauri/cli\n        run: cargo test'), docs());
    assert.ok(problems.some((p) => /clippy runs in \[src-tauri\], not in src-tauri and src-tauri\/cli/.test(p)), showProblems(problems));
  });

  test('CW-93: an unpinned toolchain, one apart from the build job\'s, a missing clippy component, or docs naming another version is caught', () => {
    const text = workflow();
    const pin = toolchainOf(jobsOf(text).get('clippy'));
    const clippyPin = `toolchain: "${pin}"\n          components: clippy`;
    let problems = clippyProblems(mutate(text, clippyPin, 'toolchain: stable\n          components: clippy'), docs());
    assert.ok(problems.some((p) => /toolchain is stable, not a pinned/.test(p)), showProblems(problems));
    assert.ok(problems.some((p) => /is not the build job's/.test(p)), showProblems(problems));
    problems = clippyProblems(mutate(text, clippyPin, `toolchain: "${pin}"`), docs());
    assert.ok(problems.some((p) => /does not install the clippy component/.test(p)), showProblems(problems));
    const otherDocs = { ...docs(), 'README.md': docs()['README.md'].replaceAll(`cargo +${pin} clippy`, 'cargo +1.98.0 clippy') };
    problems = clippyProblems(text, otherDocs);
    assert.ok(problems.some((p) => /README\.md says `cargo \+1\.98\.0 clippy`/.test(p)), showProblems(problems));
  });

  test('CW-94: continue-on-error put back on the clippy job (blanket, Windows only, or through report_only) or on either clippy step is caught', () => {
    const text = workflow();
    const job = '    name: clippy (${{ matrix.platform }})\n';
    let problems = clippyProblems(mutate(text, job, `${job}    continue-on-error: true\n`), docs());
    assert.ok(problems.some((p) => /^clippy: job-level continue-on-error \(true\) lets a red clippy through/.test(p)), showProblems(problems));
    const windowsOnly = "continue-on-error: ${{ matrix.platform == 'windows-latest' }}";
    problems = clippyProblems(mutate(text, job, `${job}    ${windowsOnly}\n`), docs());
    assert.ok(problems.some((p) => p.startsWith(`clippy: job-level continue-on-error (${windowsOnly.replace('continue-on-error: ', '')})`)), showProblems(problems));
    // The switch this job had until PR run 48311324328: Windows report-only through the matrix.
    const matrix = '        platform: [ubuntu-latest, macos-latest, windows-latest]\n    runs-on: ${{ matrix.platform }}\n';
    const reportOnly =
      '        include:\n' +
      '          - platform: ubuntu-latest\n            report_only: false\n' +
      '          - platform: macos-latest\n            report_only: false\n' +
      '          - platform: windows-latest\n            report_only: true\n' +
      '    runs-on: ${{ matrix.platform }}\n    continue-on-error: ${{ matrix.report_only }}\n';
    problems = clippyProblems(mutate(text, matrix, reportOnly), docs());
    assert.ok(problems.some((p) => /^clippy: job-level continue-on-error \(\$\{\{ matrix\.report_only \}\}\)/.test(p)), showProblems(problems));
    assert.ok(problems.some((p) => /^clippy \(windows-latest\): report_only is true; no platform only reports/.test(p)), showProblems(problems));
    assert.ok(!problems.some((p) => /^clippy runs on/.test(p)), `the reader still sees the three platforms: ${showProblems(problems)}`);
    for (const [name, dir] of [['Clippy (app)', 'src-tauri'], ['Clippy (nexterm-cli)', 'src-tauri/cli']]) {
      const step = `- name: ${name}\n        working-directory: ${dir}\n`;
      problems = clippyProblems(mutate(text, step, `${step}        continue-on-error: true\n`), docs());
      assert.ok(problems.some((p) => p === `clippy: step "${name}" has continue-on-error, which no platform may block past`), `${name}: ${showProblems(problems)}`);
    }
  });

  test('CW-95: a release that does not wait for clippy, no clippy job, or a floating action tag is caught', () => {
    const text = workflow();
    let problems = releaseProblems(mutate(text, 'needs: [build, clippy]', 'needs: build'));
    assert.ok(problems.some((p) => /release does not need clippy/.test(p)), showProblems(problems));
    problems = clippyProblems(mutate(text, '\n  clippy:\n', '\n  lint:\n'), docs());
    assert.deepEqual(problems, ['no clippy job under jobs:']);
    problems = pinProblems(mutate(text, 'uses: dtolnay/rust-toolchain@6bed0761d98439e5a578e2877258200ad565ba87 # toolchain pinned below\n        with:\n          toolchain: "', 'uses: dtolnay/rust-toolchain@master # floating\n        with:\n          toolchain: "'));
    assert.ok(problems.some((p) => /dtolnay\/rust-toolchain@master is not pinned/.test(p)), showProblems(problems));
  });

  test('CW-96: the smoke artifact renamed to nexterm-smoke-…, or kept only on success, is caught (AC3)', () => {
    const text = workflow();
    const renamed = mutate(text, 'name: smoke-${{ matrix.platform }}', 'name: nexterm-smoke-${{ matrix.platform }}');
    let problems = smokeProblems(renamed);
    assert.ok(problems.some((p) => /uploaded as nexterm-smoke-\$\{\{ matrix\.platform \}\}, not smoke-/.test(p)), showProblems(problems));
    assert.ok(problems.some((p) => /matches the release's pattern nexterm-\*/.test(p)), showProblems(problems));
    problems = artifactProblems(renamed);
    assert.ok(problems.some((p) => /build: artifact nexterm-smoke-\$\{\{ matrix\.platform \}\} matches the release's pattern/.test(p)), showProblems(problems));
    problems = smokeProblems(mutate(text, '- name: Keep the smoke check\'s output\n        if: always()', '- name: Keep the smoke check\'s output\n        if: success()'));
    assert.ok(problems.some((p) => /the smoke upload has if: success\(\), not always\(\)/.test(p)), showProblems(problems));
    problems = artifactProblems(mutate(text, 'pattern: nexterm-*', 'merge-multiple: false'));
    assert.ok(problems.some((p) => /without a pattern takes every artifact/.test(p)), showProblems(problems));
  });

  test('CW-97: continue-on-error put back on the macOS, Linux or Windows smoke step or on the build job, a platform without a smoke step, or Linux without xvfb-run is caught', () => {
    const text = workflow();
    let problems;
    for (const [label, platform] of [['macOS', 'macos-latest'], ['Linux', 'ubuntu-22.04'], ['Windows', 'windows-latest']]) {
      const step = `- name: The built app must start (smoke, ${label})\n        if: matrix.platform == '${platform}'\n`;
      problems = smokeProblems(mutate(text, step, `${step}        continue-on-error: true\n`));
      // That platform's step, and no other, is named.
      assert.deepEqual(
        problems.filter((p) => /the smoke step has continue-on-error/.test(p)),
        [`build (${platform}): the smoke step has continue-on-error: true; it must block`],
        `${label}: ${showProblems(problems)}`
      );
    }
    problems = smokeProblems(mutate(text, "(smoke, Windows)\n        if: matrix.platform == 'windows-latest'", "(smoke, Windows)\n        if: matrix.platform == 'windows-2019'"));
    assert.ok(problems.some((p) => /build \(windows-latest\): 0 smoke steps/.test(p)), showProblems(problems));
    assert.ok(problems.some((p) => /a smoke step for windows-2019, which the matrix does not have/.test(p)), showProblems(problems));
    problems = smokeProblems(mutate(text, `xvfb-run -a ${SMOKE_SCRIPT}`, SMOKE_SCRIPT));
    assert.ok(problems.some((p) => /build \(ubuntu-22\.04\): the smoke step does not run under xvfb-run -a/.test(p)), showProblems(problems));
    problems = smokeProblems(mutate(text, '            rpm \\\n            xvfb\n', '            rpm\n'));
    assert.ok(problems.some((p) => /no earlier ubuntu-22\.04 step apt-installs xvfb/.test(p)), showProblems(problems));
    problems = smokeProblems(mutate(text, '    needs: test\n', '    needs: test\n    continue-on-error: true\n'));
    assert.ok(problems.some((p) => /build: job-level continue-on-error \(true\)/.test(p)), showProblems(problems));
    // The old Linux-and-Windows exception, written once on the job instead of on two steps.
    const notMac = "continue-on-error: ${{ matrix.platform != 'macos-latest' }}";
    problems = smokeProblems(mutate(text, '    needs: test\n', `    needs: test\n    ${notMac}\n`));
    assert.ok(problems.some((p) => p.startsWith("build: job-level continue-on-error (${{ matrix.platform != 'macos-latest' }})")), showProblems(problems));
  });

  test('CW-98: the Cargo test or the CLI test step back on a plain cargo test, or --locked handed to the test binary after --, is caught (AC10)', () => {
    const text = workflow();
    for (const [name, dir] of CARGO_TEST_STEPS) {
      const step = `- name: ${name}\n        working-directory: ${dir}\n        run: cargo test`;
      const problems = cargoTestProblems(mutate(text, `${step} --locked\n`, `${step}\n`));
      // That step, and no other, is named; the line check sees it too.
      assert.deepEqual(
        problems.filter((p) => p.startsWith('test: ')),
        [`test: "${name}" runs cargo test without --locked ("cargo test")`],
        `${name}: ${showProblems(problems)}`
      );
      assert.equal(problems.filter((p) => /^\.github\/workflows\/build\.yml:\d+ runs cargo test without --locked$/.test(p)).length, 1, `${name}: ${showProblems(problems)}`);
    }
    const cli = '- name: CLI test\n        working-directory: src-tauri/cli\n        run: cargo test --locked\n';
    const problems = cargoTestProblems(mutate(text, cli, cli.replace('cargo test --locked', 'cargo test -- --locked')));
    assert.ok(problems.includes('test: "CLI test" runs cargo test without --locked ("cargo test -- --locked")'), showProblems(problems));
  });

  // The P7 checks against the real file with one regression each (AC12).

  /** `check(text)` on each `[what, from, to, expected problem]`: every one reported. */
  const caught = (check, cases) => {
    const text = workflow();
    for (const [what, from, to, why] of cases) {
      const problems = check(mutate(text, from, to));
      assert.ok(problems.some((p) => why.test(p)), `${what}: ${showProblems(problems)}`);
    }
  };
  const BRANCH_IF = `- name: ${BUILD_STEP}\n        if: ${NOT_TAG_IF}\n`;
  const TAG_STEP_IF = `- name: ${TAG_BUILD_STEP}\n        if: ${TAG_IF}\n`;
  const PREFLIGHT_IF = `- name: ${PREFLIGHT_STEP}\n        if: ${TAG_IF}\n`;

  test('CW-80: the overlay on a branch build, the tag build run always, the switch written inline, or the overlay dropped from the tag build is caught', () => {
    caught(overlayProblems, [
      ['the overlay on branches', `if: ${NOT_TAG_IF}\n        uses: tauri-apps/tauri-action@84b9d35b5fc46c1e45415bdb6144030364f7ebc5 # v0\n        with:\n          args: ${SIDECAR_ARGS}\n`, `if: ${NOT_TAG_IF}\n        uses: tauri-apps/tauri-action@84b9d35b5fc46c1e45415bdb6144030364f7ebc5 # v0\n        with:\n          args: ${TAG_ARGS}\n`, /"Build bundles" passes .*tauri\.updater\.conf\.json, not --config src-tauri\/tauri\.sidecar\.conf\.json$/],
      ['the branch build on tags too', BRANCH_IF, `- name: ${BUILD_STEP}\n`, /"Build bundles" has if: \(unset\)/],
      ['the tag build always', TAG_STEP_IF, `- name: ${TAG_BUILD_STEP}\n        if: always()\n`, /"Build bundles \(tag, signed updater artifacts\)" has if: always\(\), not startsWith/],
      ['the overlay dropped', `args: ${TAG_ARGS}`, `args: ${SIDECAR_ARGS}`, /tauri\.updater\.conf\.json is named on 0 line/],
      ['the switch inline', `args: ${TAG_ARGS}`, `args: ${SIDECAR_ARGS} --config '{"bundle":{"createUpdaterArtifacts":true}}'`, /the workflow sets createUpdaterArtifacts itself/],
      ['a third tauri-action step', TAG_STEP_IF, `- name: Build bundles (extra)\n        uses: tauri-apps/tauri-action@84b9d35b5fc46c1e45415bdb6144030364f7ebc5 # v0\n      ${TAG_STEP_IF}`, /the tauri-action steps are \[Build bundles, Build bundles \(extra\), Build bundles \(tag/],
    ]);
  });

  test('CW-81: a signing secret on a step without the tag gate, in a job’s or the workflow’s env, in the test job, or a secret added to a branch step is caught', () => {
    caught(secretProblems, [
      ['the tag build ungated', TAG_STEP_IF, `- name: ${TAG_BUILD_STEP}\n`, /"Build bundles \(tag, signed updater artifacts\)" names a signing secret without if: startsWith/],
      ['the preflight ungated', PREFLIGHT_IF, `- name: ${PREFLIGHT_STEP}\n`, /"Updater signing preflight \(tags\)" names a signing secret without if/],
      ['the workflow env', 'env:\n  CARGO_TERM_COLOR: always\n', 'env:\n  CARGO_TERM_COLOR: always\n  TAURI_SIGNING_PRIVATE_KEY: ${{ secrets.TAURI_SIGNING_PRIVATE_KEY }}\n', /1 line\(s\) name a signing secret outside any step/],
      ['the build job env', '    needs: test\n', '    needs: test\n    env:\n      TAURI_SIGNING_PRIVATE_KEY: ${{ secrets.TAURI_SIGNING_PRIVATE_KEY }}\n', /outside any step/],
      ['on the branch build', BRANCH_IF, `${BRANCH_IF}        env:\n          TAURI_SIGNING_PRIVATE_KEY: \${{ secrets.TAURI_SIGNING_PRIVATE_KEY }}\n`, /"Build bundles" names a signing secret without if/],
      ['the password to the preflight', `          TAURI_SIGNING_PRIVATE_KEY: \${{ secrets.TAURI_SIGNING_PRIVATE_KEY }}\n        run: |\n          set -euo pipefail\n          fail=0\n`, `          TAURI_SIGNING_PRIVATE_KEY: \${{ secrets.TAURI_SIGNING_PRIVATE_KEY }}\n          TAURI_SIGNING_PRIVATE_KEY_PASSWORD: \${{ secrets.TAURI_SIGNING_PRIVATE_KEY_PASSWORD }}\n        run: |\n          set -euo pipefail\n          fail=0\n`, /"Updater signing preflight \(tags\)" gets .*PASSWORD.*, not/],
      ['the wrong secret', 'TAURI_SIGNING_PRIVATE_KEY_PASSWORD: ${{ secrets.TAURI_SIGNING_PRIVATE_KEY_PASSWORD }}', 'TAURI_SIGNING_PRIVATE_KEY_PASSWORD: ${{ secrets.TAURI_SIGNING_PRIVATE_KEY }}', /"Build bundles \(tag, signed updater artifacts\)" gets/],
      ['in the test job', '      - name: E2E tests\n', '      - name: E2E tests\n        env:\n          TAURI_SIGNING_PRIVATE_KEY: ${{ secrets.TAURI_SIGNING_PRIVATE_KEY }}\n', /test: "E2E tests" names a signing secret without if/],
      ['another secret on a branch step', '      - name: Build nexterm-cli\n', '      - name: Build nexterm-cli\n        env:\n          TOKEN: ${{ secrets.SOMETHING }}\n', /build: "Build nexterm-cli" reads a secret on branch builds/],
    ]);
  });

  test('CW-82: a preflight that is not tag-only, comes after the tag build, no longer tests the secret or the pubkey, swallows its failure, or prints the secret is caught', () => {
    const run = runText(workflow(), 'build', PREFLIGHT_STEP);
    assert.ok(run.includes(SECRET_TEST), 'setup');
    const preflightBlock = (s) => s.slice(s.indexOf(`      - name: ${PREFLIGHT_STEP}`), s.indexOf('      # Pinned, unlike the test job.'));
    caught(preflightProblems, [
      ['on every build', PREFLIGHT_IF, `- name: ${PREFLIGHT_STEP}\n`, /"Updater signing preflight \(tags\)" has if: \(unset\)/],
      ['no secret test', `          ${SECRET_TEST}\n`, '          if false; then\n', /does not test the secret for emptiness/],
      ['an empty secret not failing', '            fail=1\n          fi\n          node scripts/verify', '            true\n          fi\n          node scripts/verify', /an empty secret does not say ::error:: and set fail=1/],
      ['no pubkey check', `          ${PUBKEY_CHECK}\n`, '', /does not check the pubkey/],
      ['always exit 0', '          exit "$fail"\n', '          exit 0\n', /does not end with exit "\$fail"/],
      ['the secret echoed', '          fail=0\n', '          fail=0\n          echo "key: $TAURI_SIGNING_PRIVATE_KEY"\n', /expands the secret outside its emptiness test/],
      ['xtrace on', '          set -euo pipefail\n          fail=0\n', '          set -euxo pipefail\n          fail=0\n', /could print the secret: set -euxo pipefail/],
      ['continue-on-error', PREFLIGHT_IF, `${PREFLIGHT_IF}        continue-on-error: true\n`, /has continue-on-error/],
    ]);
    // Moved after the tag build.
    const text = workflow();
    const block = preflightBlock(text);
    assert.ok(block.length > 100, 'setup: the preflight block');
    const moved = mutate(text, block, '').replace(`      - name: ${COLLECT_STEP}`, `${block}      - name: ${COLLECT_STEP}`);
    const problems = preflightProblems(moved);
    assert.ok(problems.some((p) => /does not come before "Build bundles \(tag/.test(p)), showProblems(problems));
    // A second pubkey check on branch builds.
    const twice = mutate(text, '      - name: Build nexterm-cli\n        run: npm run build:cli\n', '      - name: Build nexterm-cli\n        run: npm run build:cli && node scripts/verify-updater-signatures.mjs --check-pubkey src-tauri/tauri.conf.json\n');
    assert.ok(preflightProblems(twice).some((p) => p === '"Build nexterm-cli" checks the pubkey too'), showProblems(preflightProblems(twice)));
  });

  test('CW-83: a signature pattern dropped from "Collect installers", or the tag-only requirement gone, is caught', () => {
    caught(collectProblems, [
      ['no .msi.sig', "               -o -name '*.msi.sig' -o -name '*.AppImage.sig' \\) \\\n", "               -o -name '*.AppImage.sig' \\) \\\n", /collects \[.*\], not \[/],
      ['a .sig for the .dmg', "-o -name '*.AppImage.sig' \\)", "-o -name '*.AppImage.sig' -o -name '*.dmg.sig' \\)", /collects \[.*\*\.dmg\.sig.*\], not/],
      ['no tag requirement', '              [ -s "$f.sig" ] || { echo "::error::$f has no signature ($f.sig) on a tag build"; exit 1; }\n', '', /does not require each updater artifact's \.sig on a tag/],
      ['on branches too', '          if [[ "$GITHUB_REF" == refs/tags/v* ]]; then\n', '          if true; then\n', /does not require each updater artifact's \.sig on a tag/],
    ]);
  });

  test('CW-84: latest.json not written, the signature re-check dropped, moved after Publish or the upload, softened, or pointed elsewhere is caught', () => {
    const text = workflow();
    const sigStep = text.slice(text.indexOf(`      - name: ${SIGCHECK_STEP}`), text.indexOf('      # The release is only worth publishing'));
    assert.ok(sigStep.startsWith('      - name: Check the updater signatures') && sigStep.length < 400, 'setup: the re-check step');
    let problems = releaseUpdaterProblems(mutate(text, sigStep, ''));
    assert.ok(problems.some((p) => p === 'release: 0 steps named "Check the updater signatures", expected 1'), showProblems(problems));
    problems = releaseUpdaterProblems(`${mutate(text, sigStep, '')}${sigStep.replace(/\n+$/, '\n')}`);
    assert.ok(problems.some((p) => p === 'release: "Verify every expected asset is present" does not come after "Check the updater signatures"'), showProblems(problems));
    caught(releaseUpdaterProblems, [
      ['no manifest', `      - name: ${MANIFEST_STEP}\n`, '      - name: Write something else\n', /0 steps named "Write latest\.json"/],
      ['the manifest elsewhere', MANIFEST_RUN, MANIFEST_RUN.replace('--out installers/latest.json', '--out latest.json'), /"Write latest\.json" runs .*, not/],
      ['the tag from elsewhere', '          TAG: ${{ github.ref_name }}\n        run: node scripts/updater-manifest.mjs', '          TAG: v0.0.0\n        run: node scripts/updater-manifest.mjs', /does not get TAG from github\.ref_name/],
      ['the re-check without the manifest', SIGCHECK_RUN, SIGCHECK_RUN.replace(' --manifest installers/latest.json', ''), /"Check the updater signatures" runs .*, not/],
      ['the re-check soft', `      - name: ${SIGCHECK_STEP}\n`, `      - name: ${SIGCHECK_STEP}\n        continue-on-error: true\n`, /"Check the updater signatures" has continue-on-error: true/],
      ['the re-check skippable', `      - name: ${SIGCHECK_STEP}\n`, `      - name: ${SIGCHECK_STEP}\n        if: success() && false\n`, /"Check the updater signatures" has if: success\(\) && false/],
    ]);
  });

  test('CW-85: the asset check back on 8, missing a signature or latest.json, the allow-list without them, the count gone, or patterns allowed twice is caught', () => {
    caught(assetProblems, [
      ['no latest.json check', '          check "Updater manifest"      "latest.json"\n', '', /the asset checks are \[.*\], not the 13/],
      ['no .sig check', '          check "Windows MSI signature" "*.msi.sig"\n', '', /the asset checks are/],
      ['the allow-list of before', '|*.app.tar.gz.sig|*-setup.exe.sig|*.msi.sig|*.AppImage.sig|latest.json) ;;', ') ;;', /the allow-list is \[.*\], not the 13/],
      ['the allow-list without latest.json', '|*.AppImage.sig|latest.json) ;;', '|*.AppImage.sig) ;;', /the allow-list is/],
      ['no count', '          [ "$count" -eq 13 ] || { echo "::error::$count release assets, expected exactly 13"; exit 1; }\n', '', /no check that exactly 13 assets are there/],
      ['count 8', '[ "$count" -eq 13 ]', '[ "$count" -eq 8 ]', /no check that exactly 13 assets are there/],
      ['more than one allowed', 'if [ "$found" -eq 1 ]; then', 'if [ "$found" -ge 1 ]; then', /passes with more than one file matching its pattern/],
    ]);
  });

  test('CW-86: the marker not written, written after the zip or quietly, under another name than mod.rs looks for, or no longer checked is caught', () => {
    const text = workflow();
    const marker = run0(text, MARKER_WRITE);
    caught(portableMarkerProblems, [
      ['not written', `${marker}\n`, '', /does not write the marker once/],
      ['quietly', marker, `${marker} -ErrorAction SilentlyContinue`, /the marker is written with SilentlyContinue/],
      ['after the zip', `${marker}\n          Compress-Archive -Path "$name/*" -DestinationPath "$name.zip" -Force\n`, `Compress-Archive -Path "$name/*" -DestinationPath "$name.zip" -Force\n          ${marker}\n`, /the marker is not written after the guide copy and before Compress-Archive/],
      ['another name', marker, marker.replace('NexTerm.portable', 'portable.txt'), /does not write the marker once/],
      ['not checked', "foreach ($f in 'NexTerm.exe', 'nexterm-cli.exe', 'NexTerm.portable') {", "foreach ($f in 'NexTerm.exe', 'nexterm-cli.exe') {", /asserts \[NexTerm\.exe, nexterm-cli\.exe\] in the portable zip/],
      ['checked without failing', '            if (-not (Test-Path (Join-Path $zip $f))) { throw "the portable zip has no $f" }\n', '            if (-not (Test-Path (Join-Path $zip $f))) { Write-Warning "the portable zip has no $f" }\n', /does not throw for a file missing from the unpacked portable zip/],
    ]);
    // And branch builds: a step added or one lost is caught (CW-47).
    let problems = branchBuildProblems(mutate(text, '      - name: Build nexterm-cli\n', '      - name: Sign something\n        run: echo hi\n\n      - name: Build nexterm-cli\n'));
    assert.ok(problems.some((p) => /a branch build runs \[.*Sign something.*\], not the steps it ran before P7/.test(p)), showProblems(problems));
    problems = branchBuildProblems(mutate(text, BRANCH_IF, `- name: ${BUILD_STEP}\n        if: ${TAG_IF}\n`));
    assert.ok(problems.some((p) => /a branch build runs \[.*\], not the steps/.test(p)), showProblems(problems));
  });
});

/** The full line of `text` that starts (after indentation) with `start`, trimmed. */
function run0(text, start) {
  const line = linesOf(text).find((l) => l.trim().startsWith(start));
  assert.ok(line, `setup: a line starting ${start}`);
  return line.trim();
}
