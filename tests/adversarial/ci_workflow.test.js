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
 * - CW-90..: the checks themselves, run on the real file with one regression
 *   put in, in memory. Each must report it, so a reader that finds nothing
 *   cannot pass everything.
 *
 * The reader knows only what build.yml uses: top-level keys at column 0, jobs
 * at two spaces under `jobs:`, job keys at four, steps as `      - ` items,
 * their keys at eight and `with:` keys at ten, `key: value` scalars whose
 * trailing comment and quotes are dropped. Comment lines are skipped
 * everywhere, so a comment that mentions a key never counts as one.
 */
import { existsSync, readFileSync } from 'node:fs';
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
});
