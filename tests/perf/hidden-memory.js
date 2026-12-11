#!/usr/bin/env node
/**
 * What a hidden terminal costs in memory (B10): the numbers that decide
 * whether NexTerm should free anything of a terminal nobody is looking at,
 * and what. It measures; it changes nothing in the app.
 *
 *   node tests/perf/hidden-memory.js --help
 *   node --expose-gc tests/perf/hidden-memory.js node [--cols 120,200] [--lines 0,5000,20000]
 *                                   [--content plain,sgr,agent] [--rows 40] [--count 4] [--out DIR]
 *       xterm's buffer alone: @xterm/headless (the same xterm as the app's),
 *       JS heap plus ArrayBuffers per terminal after a forced GC, for every
 *       cell of columns × filled lines × content
 *   node tests/perf/hidden-memory.js browser [--terminals 1,8,20] [--lines 5000] [--cols 160]
 *                                   [--rows 40] [--dpr 2] [--worst 100000] [--gl auto] [--age lab]
 *                                   [--out DIR]
 *       the real app: the BUILT dist/, served from 127.0.0.1 and opened with
 *       `?debug` in agent-browser's headless Chromium over raw CDP
 *       (tests/adversarial/headless_browser.js). Through window.__nexterm —
 *       its stores, the browser mock backend and the debug-only `lab` — it
 *       makes N terminals in groups of their own, fills each with S lines
 *       of agent-like output (numbered lines, SGR colour, Hangul, emoji,
 *       OSC 133 prompts, each prompt reported as the backend would), and
 *       measures seven states:
 *
 *         baseline       the app as loaded, with the one terminal on screen
 *         hidden-empty   N empty terminals in groups not shown (renderer kept)
 *         visible        the N filled, the last one's group on screen
 *         hidden-webgl   every one of them hidden, renderers kept (under 5 min)
 *         hidden-aged    the same once hidden past the 5-minute limit (B10-A):
 *                        the app's own rule has given every hidden renderer
 *                        back. `--age lab` (the default) moves only the clock
 *                        (lab.ageHidden, the real rule in the real pass);
 *                        `--age real` waits the limit plus 10 s with no lab
 *                        call, so the app's own timer does it (about 5 min more
 *                        per run). A build without the rule skips this state.
 *         hidden-no-gl   the same, every hidden renderer still held given
 *                        back by the lab (none once the rule has run)
 *         closed         the N closed (disposeTerminal)
 *
 *       Every run has a browser session of its own (a fresh Chromium, so no
 *       run inherits another's freed pages). Each state is read after
 *       HeapProfiler.collectGarbage and 3 s to settle: JSHeapUsedSize, the
 *       heap and its ArrayBuffer backing store (Runtime.getHeapUsage), DOM
 *       counters, the app's GPU stats, and for the page's renderer process
 *       and the GPU process of this run's browser their macOS `footprint`
 *       (the median of three readings, with their spread) and their RSS
 *       (ps). SystemInfo lists the browser's renderers but not which tab
 *       each serves, so the page's is the one whose CPU time rises while
 *       the page spins for 1.5 s — a probe that allocates nothing.
 *
 *       footprint is the metric (gate G of decisions-2026-11-29 rests on
 *       it): it counts a process's dirty memory, compressed pages and the
 *       GPU's Metal (IOAccelerator) memory. RSS is printed beside it,
 *       marked unreliable on macOS: it counts only pages resident now, so
 *       pages the allocator freed stay in it and are reused, compressed
 *       pages drop out of it, and Metal memory is never in it. From them:
 *
 *         B    buffer cost of one full hidden terminal without its renderer:
 *              heap + ArrayBuffers (hidden-no-gl − baseline) / N
 *         R    what a hidden terminal's renderer holds: page renderer + GPU
 *              process footprint (hidden-webgl − hidden-no-gl) / renderers
 *              released
 *         T20  extra page renderer + GPU process footprint of 20 full hidden
 *              terminals over 20 empty ones: (hidden-webgl − hidden-empty)
 *              × 20 / N
 *
 *       "after A", the saving of the 5-minute rule: footprint (hidden-webgl −
 *       hidden-aged), in total and per renderer the rule released, printed
 *       beside R. A run fails when the rule did not release every hidden
 *       renderer held in hidden-webgl, or the lab still found one after it.
 *
 *       and the gate of decisions-2026-11-29 by footprint (D: T20 < 200 MB
 *       and R < 3 MB; A: R ≥ 3 MB; B-idle a candidate: B ≥ 10 MB), with every
 *       figure within 20 % of its threshold flagged; the same gate from RSS
 *       follows as a secondary, unreliable reading. A run fails when a
 *       hidden state shows more than the one terminal on screen or a filled
 *       terminal is not --cols × --rows. `--worst` adds one terminal of that
 *       many lines (scrollback raised to match). WebGL is live only when the
 *       app's GPU stats say a renderer was made (`live` > 0); otherwise the
 *       WebGL states print "WebGL unavailable" instead of numbers. `--gl auto`
 *       tries Chromium's own GL first and then software GL (SwiftShader).
 *       Before/after comparisons use the reference workload decided for the
 *       gate (20 terminals × 5000 lines at 160 × 40, DPR 2: the defaults with
 *       --terminals 20); any other run prints "indicative only: not the
 *       reference workload" under the gate and its JSON says
 *       `gate.referenceWorkload: false` (with few renderers released, GPU
 *       drift of about 50 MB can flip the figures).
 *
 * A table is printed and the whole run is written as JSON to --out (the OS
 * temporary folder's nexterm-hidden-memory by default) — never inside the
 * repository. Wired into no runner: it is a measurement, not a test.
 *
 * What it cannot show: WKWebView and JavaScriptCore (Chromium is not the
 * engine NexTerm ships on macOS; xterm's buffer is typed arrays, so its size
 * should not depend much on the engine, which is not verified), and memory
 * shared by the renderer and the GPU process, which is counted in each.
 *
 * Needs, for the browser mode, a build in dist/ (`npm run build`),
 * agent-browser and a Node with a global WebSocket: without agent-browser it
 * says so and exits 0. Everything it starts — the static server, the
 * browser sessions and their processes — is stopped on exit, on error and
 * on SIGINT, SIGTERM or SIGHUP. Then it checks that no process of its
 * browsers is left; one that is gets SIGTERM, but only when its start time
 * and command (`ps -o lstart=,comm=`, always under LC_ALL=C: lstart follows
 * the locale) are still the ones recorded when its browser first reported
 * it, so a reused pid is never signalled. A live pid ps cannot identify is
 * reported as such, never as "nothing left". Only a browser this tool
 * started is used: its agent-browser calls run without the variables that
 * attach a session to a running browser (AGENT_BROWSER_CONFIG among them,
 * since a config file can hold the same settings), with AGENT_BROWSER_CONFIG
 * pointing at an empty config file of the tool's own so that neither default
 * config file (~/.agent-browser/config.json, ./agent-browser.json) is read;
 * the tool also refuses to start while either default file has an
 * autoConnect, provider or cdp key (it checks that the key exists and never
 * reads out or prints a value). A session whose `browser` process started
 * before the session was opened is refused before anything of it is
 * recorded.
 *
 *   node tests/perf/hidden-memory.js selftest
 *       checks that safety logic without a browser (see --help).
 */
import { spawn, spawnSync, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { lineFor } from './flood.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, '..', '..');
const DIST = path.join(REPO_ROOT, 'dist');
const MB = 1024 * 1024;

/** The human's thresholds (decisions-2026-11-29), in MB. */
const THRESHOLDS = { t20: 200, r: 3, b: 10 };
/** A figure this close to its threshold, relatively, is flagged. */
const NEAR = 0.2;
/** The app's default scrollback (settingsStore.js). */
const APP_SCROLLBACK = 5000;
/** An OSC 133 prompt every this many lines, in agent-like output. */
const PROMPT_EVERY = 50;
/** Chromium's software GL, for a browser without a GPU it can use. */
const SWIFTSHADER_ARGS = ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'];

const DEFAULTS = {
  cols: [80, 120, 160, 200],
  lines: [0, 1000, 5000, 20000, 100000],
  content: ['plain', 'sgr', 'agent'],
  rows: 40,
  count: 4,
  terminals: [1, 8, 20],
  browserLines: 5000,
  browserCols: 160,
  dpr: 2,
  worst: 100000,
  gl: 'auto',
  age: 'lab',
};

const HELP = `usage: node tests/perf/hidden-memory.js <mode> [options]

What a hidden terminal costs in memory (B10). Prints a table and writes JSON
to --out (default: ${path.join(os.tmpdir(), 'nexterm-hidden-memory')}), never into the repository.

modes
  node      xterm's buffer alone (@xterm/headless), per terminal after a forced GC.
            Run with node --expose-gc (it restarts itself with it otherwise).
  browser   the built app (dist/, ?debug) in agent-browser's headless Chromium,
            a fresh session per run: baseline, hidden-empty, visible,
            hidden-webgl, hidden-aged, hidden-no-gl, closed; derives B, R and
            T20 and fills the gate (D / A / B-idle).
            hidden-aged: every terminal hidden past the 5-minute limit, so the
            app's own rule (B10-A) has given its renderer back; --age picks how.
            "after A" = footprint (hidden-webgl - hidden-aged), in total and
            per renderer the rule released, printed beside R. The run fails if
            the rule did not release every hidden renderer, or the lab release
            after it still finds one. A build without the rule prints "this
            build has no hidden-release rule" and skips the state.
            Before/after comparisons use the reference workload: 20 terminals
            x 5000 lines at 160 x 40, DPR 2 (the defaults with --terminals 20).
            Any other run prints "indicative only: not the reference workload"
            and its JSON has gate.referenceWorkload false.
            R and T20 are footprint (macOS \`footprint\`, the median of 3
            readings: dirty and compressed memory plus the GPU's Metal memory),
            and the gate is decided by footprint. RSS is shown as well, marked
            unreliable on macOS (freed pages stay resident; no Metal memory).
            Needs npm run build first; without agent-browser it skips (exit 0).
            Uses only a browser it started: agent-browser runs without
            AGENT_BROWSER_AUTO_CONNECT, AGENT_BROWSER_PROVIDER,
            AGENT_BROWSER_CONFIG or any AGENT_BROWSER_*CDP* variable, with
            AGENT_BROWSER_CONFIG set to an empty config file of the tool's own
            (so ~/.agent-browser/config.json and ./agent-browser.json are not
            read), and refuses to start while either of those files has an
            autoConnect, provider or cdp key (key names only; no value is read
            out or printed). A session whose browser process started before
            the session was opened is refused.
  selftest  checks the tool's safety logic, with no browser and no options:
            process identity (start time and command, read under LC_ALL=C
            whatever the locale, ko_KR included), a dead pid, session
            ownership, the --out guard (..cache, a symlink, a case variant),
            the argument refusals, the agent-browser config handling (attach
            keys found by name in fixture files, no value printed), the
            reference-workload flag and the "after A" figures. It signals only sleep processes it
            starts itself and stops them all. Exits 1 if any check fails.
            Wired into no runner.

node options
  --cols LIST       columns           (default ${DEFAULTS.cols.join(',')})
  --lines LIST      lines written     (default ${DEFAULTS.lines.join(',')})
  --content LIST    plain, sgr, agent (default ${DEFAULTS.content.join(',')})
  --rows N          rows              (default ${DEFAULTS.rows})
  --count N         terminals per cell, fewer for the longest (default ${DEFAULTS.count})

browser options
  --terminals LIST  hidden terminals per run         (default ${DEFAULTS.terminals.join(',')})
  --lines N         lines written into each           (default ${DEFAULTS.browserLines})
  --cols N --rows N the terminal size, set through the viewport (default ${DEFAULTS.browserCols} x ${DEFAULTS.rows})
  --dpr N           device pixel ratio                (default ${DEFAULTS.dpr})
  --worst N         one more run: 1 terminal of N lines, scrollback N; 0 = none (default ${DEFAULTS.worst})
  --gl MODE         auto (Chromium's GL, then SwiftShader), default, swiftshader (default ${DEFAULTS.gl})
  --age HOW         how hidden-aged ages the hidden terminals: lab (lab.ageHidden moves the clock,
                    the real rule runs) or real (waits the limit + 10 s, the app's timer alone;
                    about 5 min more per run)    (default ${DEFAULTS.age})

both
  --out DIR         where the JSON goes (outside the repository)
  --help            this text

thresholds (decisions-2026-11-29), by footprint: D if T20 < ${THRESHOLDS.t20} MB and R < ${THRESHOLDS.r} MB;
A if R >= ${THRESHOLDS.r} MB; B-idle a candidate if B >= ${THRESHOLDS.b} MB. Figures within ${NEAR * 100}% of a
threshold are flagged.
`;

const LIST_KEYS = new Set(['cols', 'lines', 'content', 'terminals']);
/** Each number option and what it accepts: `dpr` above 0, the rest whole numbers from `min`. */
const NUMBER_KEYS = new Map([
  ['rows', { min: 1, whole: true }],
  ['count', { min: 1, whole: true }],
  ['dpr', { above: 0, whole: false }],
  ['worst', { min: 0, whole: true }],
]);
/** List options whose items must be at least 1 (`lines` may be 0). */
const LIST_MIN_ONE = new Set(['cols', 'terminals']);

/** `<mode> --name value …`: lists split on commas, numbers checked. */
function parseArgs(argv) {
  const out = { mode: null, options: {}, errors: [], help: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') {
      out.help = true;
      continue;
    }
    if (!arg.startsWith('--')) {
      if (out.mode === null) out.mode = arg;
      else out.errors.push(`unexpected argument: ${arg}`);
      continue;
    }
    const key = arg.slice(2);
    const value = argv[i + 1];
    if (value === undefined || value.startsWith('--')) {
      out.errors.push(`${arg} needs a value`);
      continue;
    }
    i += 1;
    if (LIST_KEYS.has(key)) {
      const items = value.split(',').map((s) => s.trim()).filter(Boolean);
      if (key === 'content') out.options.content = items;
      else if (items.length === 0 || !items.every((s) => /^\d+$/.test(s))) out.errors.push(`${arg} takes whole numbers: ${value}`);
      else if (LIST_MIN_ONE.has(key) && items.some((s) => Number(s) < 1)) out.errors.push(`${arg} takes whole numbers of at least 1: ${value}`);
      else out.options[key] = items.map(Number);
    } else if (NUMBER_KEYS.has(key)) {
      const rule = NUMBER_KEYS.get(key);
      const n = Number(value);
      const ok =
        value.trim() !== '' &&
        Number.isFinite(n) &&
        (!rule.whole || Number.isInteger(n)) &&
        (rule.above === undefined || n > rule.above) &&
        (rule.min === undefined || n >= rule.min);
      if (ok) out.options[key] = n;
      else out.errors.push(`${arg} takes ${rule.above !== undefined ? `a number above ${rule.above}` : `a whole number of at least ${rule.min}`}: ${value}`);
    } else if (key === 'gl') {
      if (['auto', 'default', 'swiftshader'].includes(value)) out.options.gl = value;
      else out.errors.push(`--gl is auto, default or swiftshader: ${value}`);
    } else if (key === 'age') {
      if (['lab', 'real'].includes(value)) out.options.age = value;
      else out.errors.push(`--age is lab or real: ${value}`);
    } else if (key === 'out') {
      out.options.out = value;
    } else {
      out.errors.push(`unknown option: ${arg}`);
    }
  }
  for (const kind of out.options.content ?? []) {
    if (!['plain', 'sgr', 'agent'].includes(kind)) out.errors.push(`unknown --content: ${kind}`);
  }
  return out;
}

/** `p` with every symlink in its nearest existing ancestor resolved (the rest need not exist yet). */
function realPath(p) {
  let head = p;
  const tail = [];
  while (!fs.existsSync(head)) {
    const parent = path.dirname(head);
    if (parent === head) return p;
    tail.unshift(path.basename(head));
    head = parent;
  }
  // .native: the file system's own spelling, so a case variant of the
  // repository's path (case-insensitive APFS) resolves to the same path.
  return path.join(fs.realpathSync.native(head), ...tail);
}

/** Whether `dir` is `root` or inside it: `rel` is '' or does not climb out ('..' or '../…'). */
function isInside(root, dir) {
  const rel = path.relative(root, dir);
  if (rel === '') return true;
  if (path.isAbsolute(rel)) return false;
  return !(rel === '..' || rel.startsWith(`..${path.sep}`));
}

/** The --out folder, refused when it is inside the repository (symlinks resolved). */
function outDir(asked, root = REPO_ROOT) {
  const dir = path.resolve(asked || path.join(os.tmpdir(), 'nexterm-hidden-memory'));
  if (isInside(root, dir) || isInside(realPath(root), realPath(dir))) {
    throw new Error(`--out must be outside the repository: ${dir}`);
  }
  return dir;
}

/** Why the browser options go past what one run may take on this machine (a message), or null. */
function browserBoundsProblem(options) {
  const terminals = options.terminals ?? DEFAULTS.terminals;
  const lines = options.lines?.[0] ?? DEFAULTS.browserLines;
  const worst = options.worst ?? DEFAULTS.worst;
  if (terminals.some((n) => n < 1 || n > 20) || lines > 5000 || worst > 100000) {
    return 'bounded to 1–20 terminals of at most 5000 lines, plus one of at most 100000 (--worst)';
  }
  return null;
}

// ---- Output to fill terminals with ---------------------------------------

const AGENT_FRAGMENTS = [
  '\x1b[1;35m⏺\x1b[0m Read(\x1b[1msrc/components/terminal/terminalRegistry.js\x1b[0m)',
  '  \x1b[2m⎿  Read 2412 lines (ctrl+o to expand)\x1b[0m',
  '\x1b[32m+    const plan = planGpuReconcile(states, { now: clock() });\x1b[0m',
  '\x1b[31m-    for (const entry of instances.values()) releaseGpu(entry);\x1b[0m',
  '\x1b[1;35m⏺\x1b[0m 한글 설명: 숨겨진 터미널의 메모리를 측정합니다 — 버퍼와 렌더러를 나눠서 봅니다',
  '  \x1b[33m⚠\x1b[0m emoji 🙂 👍🏽 🇰🇷 and a ZWJ 👨‍💻 in an agent reply',
  '\x1b[38;5;246m╭──────────────────────────────────────────────╮\x1b[0m',
  '\x1b[38;2;137;180;250m│ ✻ Thinking… (esc to interrupt · 12s · ↓ 1.2k tokens)\x1b[0m',
  `\x1b[36minfo\x1b[0m a long line the terminal wraps: ${'lorem ipsum dolor sit amet '.repeat(8)}`,
  '\x1b[1;32m✔\x1b[0m 42 tests passed \x1b[2m(1.8 s)\x1b[0m',
];

/** One line of `kind` output, numbered first, CR LF at the end (no line discipline in between). */
function contentLine(kind, n) {
  const number = `#${String(n).padStart(8, '0')}`;
  if (kind === 'plain') return `${number} plain output for the memory lab ${'.'.repeat(n % 23)}\r\n`;
  if (kind === 'sgr') return lineFor(n).replace(/\n$/, '\r\n');
  return `${number} ${AGENT_FRAGMENTS[n % AGENT_FRAGMENTS.length]} ${'.'.repeat(n % 17)}\r\n`;
}

/** The end of one command and the next prompt, in OSC 133 (D, A, B, then C once it runs). */
function promptSequence(n) {
  return `\x1b]133;D;0\x07\x1b]133;A\x07\x1b[1;32m❯\x1b[0m \x1b]133;B\x07claude --continue  \x1b[2m# turn ${n}\x1b[0m\r\n\x1b]133;C\x07`;
}

/**
 * `count` lines of `kind` from line `first`, cut where a prompt falls: a list
 * of `{ text, prompt }`, `prompt` true when the part ends in one (agent only).
 */
function outputParts(kind, first, count, maxLines = 2000) {
  const parts = [];
  let text = '';
  let inPart = 0;
  for (let n = first; n < first + count; n += 1) {
    text += contentLine(kind, n);
    inPart += 1;
    const prompt = kind === 'agent' && (n + 1) % PROMPT_EVERY === 0;
    if (prompt) text += promptSequence(n);
    if (prompt || inPart >= maxLines) {
      parts.push({ text, prompt });
      text = '';
      inPart = 0;
    }
  }
  if (text) parts.push({ text, prompt: false });
  return parts;
}

// ---- Figures ---------------------------------------------------------------

const mb = (bytes) => (bytes === null || bytes === undefined || Number.isNaN(bytes) ? null : bytes / MB);
const fmt = (v, digits = 1) => (v === null || v === undefined || Number.isNaN(v) ? '—' : v.toFixed(digits));

/** Whether `value` is within NEAR of `threshold`, relatively. */
function nearThreshold(value, threshold) {
  if (value === null || value === undefined) return false;
  return Math.abs(value - threshold) <= NEAR * threshold;
}

/**
 * The gate (decisions-2026-11-29) for B, R and T20 in MB; R or T20 null
 * when WebGL was not live or the metric could not be read (`unknown` says
 * which), which leaves D and A undecided.
 */
function evaluateGate({ b, r, t20 }, unknown = 'WebGL unavailable') {
  const rules = [];
  if (r === null || r === undefined || t20 === null || t20 === undefined) {
    rules.push({ rule: 'D', fires: null, why: `R or T20 unknown: ${unknown}` });
    rules.push({ rule: 'A', fires: null, why: `R unknown: ${unknown}` });
  } else {
    rules.push({
      rule: 'D',
      fires: t20 < THRESHOLDS.t20 && r < THRESHOLDS.r,
      why: `T20 ${fmt(t20)} ${t20 < THRESHOLDS.t20 ? '<' : '>='} ${THRESHOLDS.t20} MB and R ${fmt(r, 2)} ${r < THRESHOLDS.r ? '<' : '>='} ${THRESHOLDS.r} MB`,
    });
    rules.push({ rule: 'A', fires: r >= THRESHOLDS.r, why: `R ${fmt(r, 2)} ${r >= THRESHOLDS.r ? '>=' : '<'} ${THRESHOLDS.r} MB` });
  }
  rules.push({
    rule: 'B-idle',
    fires: b === null ? null : b >= THRESHOLDS.b,
    why: b === null ? 'B unknown' : `B ${fmt(b, 2)} ${b >= THRESHOLDS.b ? '>=' : '<'} ${THRESHOLDS.b} MB (candidate only)`,
  });
  const near = [];
  if (nearThreshold(t20, THRESHOLDS.t20)) near.push(`T20 ${fmt(t20)} MB is within ${NEAR * 100}% of ${THRESHOLDS.t20} MB`);
  if (nearThreshold(r, THRESHOLDS.r)) near.push(`R ${fmt(r, 2)} MB is within ${NEAR * 100}% of ${THRESHOLDS.r} MB`);
  if (nearThreshold(b, THRESHOLDS.b)) near.push(`B ${fmt(b, 2)} MB is within ${NEAR * 100}% of ${THRESHOLDS.b} MB`);
  return { rules, near };
}

function printTable(headers, rows) {
  const widths = headers.map((h, i) => Math.max(String(h).length, ...rows.map((r) => String(r[i]).length)));
  const line = (cells) => `| ${cells.map((c, i) => String(c).padEnd(widths[i])).join(' | ')} |`;
  process.stdout.write(`${line(headers)}\n|${widths.map((w) => '-'.repeat(w + 2)).join('|')}|\n`);
  for (const r of rows) process.stdout.write(`${line(r)}\n`);
}

function writeJson(dir, mode, data) {
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `hidden-memory-${mode}-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
  fs.writeFileSync(file, `${JSON.stringify(data, null, 2)}\n`, 'utf8');
  process.stdout.write(`\n[nexterm-hidden-memory] JSON: ${file}\n`);
  return file;
}

// ---- Node mode -------------------------------------------------------------

/**
 * A full GC, then a turn of the event loop, three times: V8 frees an
 * ArrayBuffer's memory after the GC that found it dead, not in it, so a
 * reading straight after `gc()` still counts what was just let go.
 */
async function collect() {
  for (let i = 0; i < 3; i += 1) {
    globalThis.gc();
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  globalThis.gc();
}

function usage() {
  const u = process.memoryUsage();
  return { heap: u.heapUsed, arrayBuffers: u.arrayBuffers, total: u.heapUsed + u.arrayBuffers };
}

function writeInto(term, text) {
  return new Promise((resolve) => term.write(text, resolve));
}

/** A terminal given `lines` lines of `kind` — made in a frame of its own, so nothing here keeps it. */
async function filledTerminal(Terminal, { cols, rows, scrollback, lines, kind, first }) {
  const term = new Terminal({ cols, rows, scrollback, allowProposedApi: true });
  for (const part of outputParts(kind, first, lines, 1000)) await writeInto(term, part.text);
  return term;
}

/** One cell: `count` terminals of `cols` × `rows`, each given `lines` lines of `kind`. */
async function measureNodeCell(Terminal, { cols, rows, lines, kind, count }) {
  const scrollback = Math.max(lines, APP_SCROLLBACK);
  await collect();
  const before = usage();
  let terms = [];
  for (let i = 0; i < count; i += 1) {
    terms.push(await filledTerminal(Terminal, { cols, rows, scrollback, lines, kind, first: i * 1_000_000 }));
  }
  await collect();
  const after = usage();
  const bufferLines = terms[0].buffer.normal.length;
  for (const term of terms) term.dispose();
  terms = [];
  await collect();
  const disposed = usage();
  return {
    cols,
    rows,
    lines,
    kind,
    count,
    scrollback,
    bufferLines,
    perTerminalMB: mb((after.total - before.total) / count),
    heapMB: mb((after.heap - before.heap) / count),
    arrayBuffersMB: mb((after.arrayBuffers - before.arrayBuffers) / count),
    residueMB: mb((disposed.total - before.total) / count),
  };
}

async function runNode(options) {
  if (typeof globalThis.gc !== 'function') {
    // Restart with a GC to force; the numbers mean nothing without one.
    const child = spawnSync(process.execPath, ['--expose-gc', fileURLToPath(import.meta.url), ...process.argv.slice(2)], {
      stdio: 'inherit',
    });
    return child.status ?? 1;
  }
  const { default: headless } = await import('@xterm/headless');
  const cols = options.cols ?? DEFAULTS.cols;
  const lines = options.lines ?? DEFAULTS.lines;
  const kinds = options.content ?? DEFAULTS.content;
  const rows = options.rows ?? DEFAULTS.rows;
  const maxCount = Math.max(1, Math.floor(options.count ?? DEFAULTS.count));
  const dir = outDir(options.out);
  const started = Date.now();
  const cells = [];
  process.stdout.write(`[nexterm-hidden-memory] node ${process.version}, @xterm/headless, ${rows} rows, after forced GC\n`);
  for (const kind of kinds) {
    for (const c of cols) {
      for (const l of lines) {
        // At most 100000 lines a cell, so the longest does not take the machine.
        const count = Math.max(1, Math.min(maxCount, Math.floor(100000 / Math.max(l, 1))));
        cells.push(await measureNodeCell(headless.Terminal, { cols: c, rows, lines: l, kind, count }));
      }
    }
  }
  process.stdout.write('\nMB per terminal (JS heap + ArrayBuffers), after forced GC:\n\n');
  for (const kind of kinds) {
    process.stdout.write(`content: ${kind}\n`);
    printTable(
      ['cols \\ lines', ...lines.map(String)],
      cols.map((c) => [c, ...lines.map((l) => fmt(cells.find((x) => x.kind === kind && x.cols === c && x.lines === l)?.perTerminalMB, 2))])
    );
    process.stdout.write('\n');
  }
  process.stdout.write('every cell:\n');
  printTable(
    ['content', 'cols', 'lines', 'terms', 'buffer rows', 'MB/term', 'heap MB', 'ArrayBuffer MB', 'left after dispose MB'],
    cells.map((x) => [x.kind, x.cols, x.lines, x.count, x.bufferLines, fmt(x.perTerminalMB, 2), fmt(x.heapMB, 2), fmt(x.arrayBuffersMB, 2), fmt(x.residueMB, 2)])
  );
  writeJson(dir, 'node', {
    mode: 'node',
    node: process.version,
    platform: `${process.platform} ${process.arch}`,
    rows,
    seconds: (Date.now() - started) / 1000,
    cells,
  });
  return 0;
}

// ---- Browser mode ----------------------------------------------------------

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** The static server, a child process of its own (openHarness blocks this one's event loop while agent-browser runs). */
const SERVER_SOURCE = `
import http from 'node:http';
import { existsSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
const DIST = process.env.HM_DIST;
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.woff': 'font/woff',
  '.ttf': 'font/ttf', '.wasm': 'application/wasm' };
http.createServer((req, res) => {
  let pathname;
  try {
    const url = new URL(req.url, 'http://127.0.0.1');
    pathname = url.pathname === '/' ? '/index.html' : decodeURIComponent(url.pathname);
  } catch {
    // A malformed URL or percent escape: answer it, do not let it end the server.
    res.writeHead(400);
    res.end();
    return;
  }
  const file = path.join(DIST, pathname);
  if (!file.startsWith(DIST + path.sep) || !existsSync(file) || !statSync(file).isFile()) {
    res.writeHead(404);
    res.end();
    return;
  }
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
  res.end(readFileSync(file));
}).listen(Number(process.env.HM_PORT), '127.0.0.1');
`;

function serveDist(children) {
  return async (port) => {
    const child = spawn(process.execPath, ['--input-type=module', '-e', SERVER_SOURCE], {
      env: { ...process.env, HM_DIST: DIST, HM_PORT: String(port) },
      stdio: 'ignore',
    });
    children.push(child);
    return () => child.kill();
  };
}

/** A browser-level CDP session (SystemInfo lives there, not on the page). */
async function connectBrowser(url, timeoutMs = 10000) {
  const socket = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`timed out opening ${url}`)), timeoutMs);
    const ws = new WebSocket(url);
    ws.addEventListener('open', () => {
      clearTimeout(timer);
      resolve(ws);
    });
    ws.addEventListener('error', () => {
      clearTimeout(timer);
      reject(new Error(`could not open ${url}`));
    });
  });
  let id = 0;
  const pending = new Map();
  socket.addEventListener('message', (ev) => {
    const msg = JSON.parse(ev.data);
    const waiting = msg.id && pending.get(msg.id);
    if (!waiting) return;
    clearTimeout(waiting.timer);
    pending.delete(msg.id);
    if (msg.error) waiting.reject(new Error(JSON.stringify(msg.error)));
    else waiting.resolve(msg.result);
  });
  const send = (method, params = {}, ms = 15000) =>
    new Promise((resolve, reject) => {
      const thisId = ++id;
      const timer = setTimeout(() => {
        pending.delete(thisId);
        reject(new Error(`CDP ${method} timed out after ${ms}ms`));
      }, ms);
      pending.set(thisId, { resolve, reject, timer });
      socket.send(JSON.stringify({ id: thisId, method, params }));
    });
  return { send, close: () => socket.close() };
}

/**
 * `footprint` (macOS): the process's footprint and its graphics share
 * (IOAccelerator, IOSurface), in bytes. It is read with `-f bytes`
 * ("Footprint: 1032432 B"), so nothing is rounded to whole KB or MB; the
 * other units are still understood.
 */
function parseFootprint(text) {
  const unit = { B: 1, KB: 1024, MB: MB, GB: 1024 * MB };
  const total = /Footprint:\s*([\d.]+)\s*(B|KB|MB|GB)/.exec(text);
  let graphics = 0;
  for (const line of text.split('\n')) {
    const m = /^\s*([\d.]+)\s*(B|KB|MB|GB)\s+.*\s(IOAccelerator|IOSurface)\b/.exec(line);
    if (m) graphics += Number(m[1]) * unit[m[2]];
  }
  return total ? { footprint: Number(total[1]) * unit[total[2]], graphics } : null;
}

function footprintOf(pid) {
  if (process.platform !== 'darwin') return null;
  try {
    return parseFootprint(execFileSync('footprint', ['-f', 'bytes', '-p', String(pid)], { encoding: 'utf8', timeout: 15000, stdio: ['ignore', 'pipe', 'ignore'] }));
  } catch {
    return null;
  }
}

/**
 * The environment of every `ps` call: the caller's, with LC_ALL=C. ps
 * prints lstart in the locale's own format (strftime %c): under
 * ko_KR.UTF-8 it is "2026년 12월  5일 토요일 06시 14분 14초", which nothing
 * here reads, so no process would be identified and the leftover check
 * would be off. Built at each call, so it holds whatever the locale is.
 */
const psEnv = () => ({ ...process.env, LC_ALL: 'C' });

/** RSS in bytes of each pid still alive. */
function rssOf(pids) {
  if (pids.length === 0) return new Map();
  const r = spawnSync('ps', ['-o', 'pid=,rss=', '-p', pids.join(',')], { encoding: 'utf8', timeout: 10000, env: psEnv() });
  const out = new Map();
  for (const line of (r.stdout || '').split('\n')) {
    const [pid, rss] = line.trim().split(/\s+/).map(Number);
    if (Number.isFinite(pid) && Number.isFinite(rss)) out.set(pid, rss * 1024);
  }
  return out;
}

/** The pids of `pids` that ps reports alive; null when ps itself could not run (then none is known dead). */
function alivePids(pids) {
  const out = new Set();
  if (pids.length === 0) return out;
  const r = spawnSync('ps', ['-o', 'pid=', '-p', pids.join(',')], { encoding: 'utf8', timeout: 10000, env: psEnv() });
  if (r.error) return null;
  for (const line of (r.stdout || '').split('\n')) {
    if (/^\s*\d+\s*$/.test(line)) out.add(Number(line));
  }
  return out;
}

/**
 * Who each live pid is: `{ lstart, comm }` from `ps -o pid=,lstart=,comm=`
 * under LC_ALL=C (start time and command), the pair that tells a process
 * from a later one given the same pid. Pids no longer alive are absent.
 */
function processIdentities(pids) {
  const out = new Map();
  if (pids.length === 0) return out;
  const r = spawnSync('ps', ['-o', 'pid=,lstart=,comm=', '-p', pids.join(',')], { encoding: 'utf8', timeout: 10000, env: psEnv() });
  for (const line of (r.stdout || '').split('\n')) {
    // "62344 Sun Nov 29 18:41:07 2026     /bin/sleep": lstart is five fields, comm may hold spaces.
    const m = /^\s*(\d+)\s+(\S+\s+\S+\s+\d+\s+\d+:\d+:\d+\s+\d+)\s+(.+?)\s*$/.exec(line);
    if (m) out.set(Number(m[1]), { lstart: m[2].replace(/\s+/g, ' '), comm: m[3] });
  }
  return out;
}

const MONTHS = 'JanFebMarAprMayJunJulAugSepOctNovDec';

/** A recorded lstart ("Sat Dec 5 06:14:14 2026": C locale, local time) in ms since the epoch; null when it does not read. */
function lstartMs(lstart) {
  const m = /^[A-Za-z]{3} ([A-Za-z]{3}) (\d{1,2}) (\d{1,2}):(\d{2}):(\d{2}) (\d{4})$/.exec(lstart ?? '');
  const month = m ? MONTHS.indexOf(m[1]) : -1;
  if (!m || month < 0 || month % 3 !== 0) return null;
  const t = new Date(Number(m[6]), month / 3, Number(m[2]), Number(m[3]), Number(m[4]), Number(m[5])).getTime();
  // Never NaN: a NaN start would compare as "not before" and pass the ownership check.
  return Number.isFinite(t) ? t : null;
}

/**
 * lstart is cut down to whole seconds, so a process started just after a
 * moment noted in ms can show a start up to a second before it. 2 s is
 * allowed; a browser someone else started is older by far.
 */
const START_SLACK_MS = 2000;

/**
 * Record the identity of every pid in `pids` not yet in `identities` (a pid
 * first seen now), but only of a process that started at or after
 * `notBefore` (ms: when its session was opened, START_SLACK_MS allowed),
 * which every process of a browser that session started does. Returns what
 * it could not record: `unidentified`, pids ps reports alive (or cannot
 * tell) with no identity read, which the leftover check therefore cannot
 * cover; `older`, processes that started before `notBefore`, not this
 * session's, never recorded and so never signalled. `identify` is
 * processIdentities everywhere but in the self-test.
 */
function recordIdentities(identities, pids, { notBefore = null, identify = processIdentities } = {}) {
  const fresh = pids.filter((pid) => !identities.has(pid));
  const found = identify(fresh);
  const unidentified = [];
  const older = [];
  for (const pid of fresh) {
    const who = found.get(pid);
    if (!who) continue;
    const started = lstartMs(who.lstart);
    if (notBefore !== null && started === null) unidentified.push(pid);
    else if (notBefore !== null && started < notBefore - START_SLACK_MS) older.push(pid);
    else identities.set(pid, who);
  }
  const missing = fresh.filter((pid) => !found.has(pid));
  if (missing.length > 0) {
    const alive = alivePids(missing);
    unidentified.push(...missing.filter((pid) => alive === null || alive.has(pid)));
  }
  return { unidentified, older };
}

const sameIdentity = (a, b) => Boolean(a && b) && a.lstart === b.lstart && a.comm === b.comm;
const sleepSync = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

/**
 * After a session closed: wait up to `waitMs` for every recorded process to
 * go, then SIGTERM those still alive whose identity is still the recorded
 * one. A pid alive under another identity was reused by a process this tool
 * did not start: it is reported and never signalled. A recorded pid ps
 * reports alive but cannot identify is reported as `unidentified` and not
 * signalled. Synchronous, so a signal handler can run it before exiting.
 */
function sweepLeftovers(identities, { waitMs = 8000, signal = 'SIGTERM' } = {}) {
  const pids = [...identities.keys()];
  const deadline = Date.now() + waitMs;
  let current = processIdentities(pids);
  const ours = () => pids.filter((pid) => sameIdentity(identities.get(pid), current.get(pid)));
  while (ours().length > 0 && Date.now() < deadline) {
    sleepSync(250);
    current = processIdentities(pids);
  }
  const left = ours();
  const reused = pids.filter((pid) => current.has(pid) && !sameIdentity(identities.get(pid), current.get(pid)));
  const absent = pids.filter((pid) => !current.has(pid));
  const alive = alivePids(absent);
  const unidentified = absent.filter((pid) => alive === null || alive.has(pid));
  for (const pid of left) {
    try {
      process.kill(pid, signal);
    } catch {
      // gone meanwhile
    }
  }
  return { left, reused, unidentified };
}

/**
 * Whether a session's browser is one this tool started: SystemInfo's
 * `processInfo` lists exactly one `browser` process, and ps (LC_ALL=C) says
 * it started at or after `openedAt`, noted just before the session was
 * opened (START_SLACK_MS allowed). A browser that started earlier is
 * someone else's, such as the user's Chrome attached to through
 * agent-browser's auto-connect or a cdp setting: nothing of it may be
 * recorded or signalled. `{ ok, why, pid, lstart }`.
 */
function sessionOwnership(processInfo, openedAt) {
  const browsers = processInfo.filter((p) => p.type === 'browser').map((p) => p.id);
  if (browsers.length !== 1) return { ok: false, why: `SystemInfo lists ${browsers.length} browser processes, not 1`, pid: null, lstart: null };
  const [pid] = browsers;
  const lstart = processIdentities([pid]).get(pid)?.lstart ?? null;
  const started = lstartMs(lstart);
  if (started === null) return { ok: false, why: `ps cannot tell when browser process ${pid} started`, pid, lstart };
  if (started < openedAt - START_SLACK_MS) {
    return { ok: false, why: `browser process ${pid} started ${((openedAt - started) / 1000).toFixed(1)} s before the session was opened (${lstart})`, pid, lstart };
  }
  return { ok: true, why: `browser process ${pid} started with the session (${lstart})`, pid, lstart };
}

/**
 * This browser's processes by kind, from SystemInfo: { browser, renderer:
 * [pid], gpu: [pid], other: [pid], cpu: Map(pid → CPU seconds) }. Every pid
 * it lists is handed to `track` (the session's recordIdentities), if given.
 */
async function browserProcesses(browser, track) {
  const { processInfo } = await browser.send('SystemInfo.getProcessInfo');
  const kinds = { browser: [], renderer: [], gpu: [], other: [] };
  const cpu = new Map();
  for (const p of processInfo) {
    if (p.type === 'browser') kinds.browser.push(p.id);
    else if (p.type === 'renderer') kinds.renderer.push(p.id);
    else if (p.type === 'GPU') kinds.gpu.push(p.id);
    else kinds.other.push(p.id);
    cpu.set(p.id, p.cpuTime);
  }
  if (track) track(processInfo.map((p) => p.id));
  return { ...kinds, cpu };
}

const T = 'window.__nexterm.useTerminalStore.getState()';

/** One state's readings, after a forced GC and a moment for the GPU process to let go. */
async function measureState(ctx, state, settleMs = 3000) {
  const { harness, browser } = ctx;
  await harness.send('HeapProfiler.collectGarbage');
  await sleep(300);
  await harness.send('HeapProfiler.collectGarbage');
  await sleep(settleMs);
  await harness.send('HeapProfiler.collectGarbage');
  const metrics = Object.fromEntries((await harness.send('Performance.getMetrics')).metrics.map((m) => [m.name, m.value]));
  const heap = await harness.send('Runtime.getHeapUsage');
  const dom = await harness.send('Memory.getDOMCounters');
  const gpu = await harness.evalJs('window.__nexterm.lab.gpuStats()');
  const { cpu, ...procs } = await browserProcesses(browser, ctx.track);
  const page = [ctx.pageRenderer];
  const others = procs.renderer.filter((pid) => pid !== ctx.pageRenderer);
  const rss = rssOf([...procs.renderer, ...procs.gpu]);
  const sumRss = (pids) => pids.reduce((t, p) => t + (rss.get(p) ?? 0), 0);
  const fp = footprintReadings([...page, ...procs.gpu]);
  return {
    state,
    jsHeapUsed: metrics.JSHeapUsedSize,
    heapUsed: heap.usedSize,
    arrayBuffers: heap.backingStorageSize ?? null,
    embedderHeap: heap.embedderHeapUsedSize ?? null,
    domNodes: dom.nodes,
    documents: dom.documents,
    listeners: dom.jsEventListeners,
    // footprint, the metric: medians of FOOTPRINT_READINGS readings; `footprint` is the
    // median of their page renderer + GPU sums, `footprintSpread` the sums' max − min.
    footprint: fp.total(page, procs.gpu),
    footprintSpread: fp.spread(page, procs.gpu),
    footprintReadings: fp.sums(page, procs.gpu),
    rendererFootprint: fp.median(page, 'footprint'),
    gpuFootprint: fp.median(procs.gpu, 'footprint'),
    gpuGraphics: fp.median(procs.gpu, 'graphics'),
    // RSS: secondary, unreliable on macOS (see the header).
    rendererRss: sumRss(page),
    otherRenderersRss: sumRss(others),
    gpuRss: sumRss(procs.gpu),
    pids: procs,
    each: [
      ...procs.renderer.map((pid) => ({ pid, type: pid === ctx.pageRenderer ? 'page renderer' : 'renderer', rss: rss.get(pid) ?? null, footprints: fp.of(pid) })),
      ...procs.gpu.map((pid) => ({ pid, type: 'GPU', rss: rss.get(pid) ?? null, footprints: fp.of(pid) })),
    ],
    gpuStats: gpu,
  };
}

/** footprint readings a state takes per process, and the wait between them. */
const FOOTPRINT_READINGS = 3;
const FOOTPRINT_GAP_MS = 300;

/** The median of numbers (the mean of the middle two for an even count); null for none. */
function median(values) {
  if (values.length === 0) return null;
  const v = [...values].sort((a, b) => a - b);
  const mid = Math.floor(v.length / 2);
  return v.length % 2 ? v[mid] : (v[mid - 1] + v[mid]) / 2;
}

/**
 * FOOTPRINT_READINGS footprint readings of every pid, FOOTPRINT_GAP_MS apart,
 * and what a state keeps of them: per-reading sums over pids, their median
 * and spread, and per-pid medians. Null wherever a reading failed (not macOS).
 */
function footprintReadings(pids) {
  const readings = [];
  for (let i = 0; i < FOOTPRINT_READINGS; i += 1) {
    if (i > 0) sleepSync(FOOTPRINT_GAP_MS);
    readings.push(new Map(pids.map((pid) => [pid, footprintOf(pid)])));
  }
  const sumOf = (reading, group, key) => {
    const vals = group.map((pid) => reading.get(pid)?.[key]);
    return vals.some((v) => v === undefined || v === null) ? null : vals.reduce((t, v) => t + v, 0);
  };
  const sums = (...groups) => {
    const all = readings.map((reading) => sumOf(reading, groups.flat(), 'footprint'));
    return all.some((v) => v === null) ? null : all;
  };
  return {
    sums,
    total: (...groups) => (sums(...groups) ? median(sums(...groups)) : null),
    spread: (...groups) => (sums(...groups) ? Math.max(...sums(...groups)) - Math.min(...sums(...groups)) : null),
    median: (group, key) => {
      const all = readings.map((reading) => sumOf(reading, group, key));
      return all.some((v) => v === null) ? null : median(all);
    },
    of: (pid) => readings.map((reading) => reading.get(pid) ?? null),
  };
}

/** The JS side of a state: heap plus ArrayBuffer backing store (JSHeapUsedSize when that is not reported). */
const jsOf = (m) => (m.arrayBuffers === null ? m.jsHeapUsed : m.heapUsed + m.arrayBuffers);
const rssOfState = (m) => m.rendererRss + m.gpuRss;
const footprintOfState = (m) => m.footprint ?? null;

/**
 * B, R and T20 from a run's states, in MB. `b` is heap + ArrayBuffers; R and
 * T20 come by footprint (`footprint`, the metric; null when WebGL was not
 * live or footprint could not be read) and by RSS (`rss`, unreliable on
 * macOS, kept for comparison only).
 */
function deriveRun(states, { terminals, released, webglLive, releasedByRule = 0 }) {
  const s = Object.fromEntries(states.map((m) => [m.state, m]));
  const n = terminals;
  const live = webglLive && released > 0;
  // "after A": what the 5-minute rule saves, hidden-webgl − hidden-aged, in
  // total and per renderer it released; null without the state or WebGL.
  const aged = s['hidden-aged'];
  const agedLive = Boolean(aged) && webglLive && releasedByRule > 0;
  const afterAOf = (of) => (agedLive && of(s['hidden-webgl']) !== null && of(aged) !== null ? mb(of(s['hidden-webgl']) - of(aged)) : null);
  const afterA = (of, spreadOf = null) => {
    const total = afterAOf(of);
    return {
      total,
      perRenderer: total === null ? null : total / releasedByRule,
      spread: total === null || !spreadOf ? null : mb(spreadOf(s['hidden-webgl']) + spreadOf(aged)),
    };
  };
  /**
   * R, T20 and the rest from one way of reading process memory (`of(state)`
   * in bytes). The spreads are null without `spreadOf`: RSS is read once a
   * state, so it has no spread to show.
   */
  const by = (of, gpuOf, spreadOf = null) => {
    const r = live ? mb((of(s['hidden-webgl']) - of(s['hidden-no-gl'])) / released) : null;
    const tN = live ? mb(of(s['hidden-webgl']) - of(s['hidden-empty'])) : null;
    const spread = Boolean(live && spreadOf);
    return {
      r,
      rGpu: live ? mb((gpuOf(s['hidden-webgl']) - gpuOf(s['hidden-no-gl'])) / released) : null,
      rSpread: spread ? mb((spreadOf(s['hidden-webgl']) + spreadOf(s['hidden-no-gl'])) / released) : null,
      tN,
      t20: tN === null ? null : (tN * 20) / n,
      t20Spread: spread ? (mb(spreadOf(s['hidden-webgl']) + spreadOf(s['hidden-empty'])) * 20) / n : null,
      t20OverBaseline: (mb(of(s['hidden-webgl']) - of(s.baseline)) * 20) / n,
      t20WithoutRenderers: (mb(of(s['hidden-no-gl']) - of(s['hidden-empty'])) * 20) / n,
      closedResidue: mb(of(s.closed) - of(s.baseline)),
    };
  };
  const fpKnown = states.every((m) => footprintOfState(m) !== null && m.gpuFootprint !== null && m.rendererFootprint !== null);
  return {
    metric: 'footprint',
    b: mb((jsOf(s['hidden-no-gl']) - jsOf(s.baseline)) / n),
    rJs: live ? mb((jsOf(s['hidden-webgl']) - jsOf(s['hidden-no-gl'])) / released) : null,
    afterA: aged
      ? {
          releasedByRule,
          footprint: afterA(footprintOfState, (m) => m.footprintSpread ?? 0),
          gpuFootprint: afterA((m) => m.gpuFootprint),
          rendererFootprint: afterA((m) => m.rendererFootprint),
          js: afterA(jsOf),
          rss: afterA(rssOfState),
        }
      : null,
    closedJsResidue: mb(jsOf(s.closed) - jsOf(s.baseline)),
    footprint: fpKnown
      ? {
          bRenderer: mb((s['hidden-no-gl'].rendererFootprint - s.baseline.rendererFootprint) / n),
          ...by(footprintOfState, (m) => m.gpuFootprint, (m) => m.footprintSpread ?? 0),
        }
      : null,
    rss: {
      reliable: false,
      bRenderer: mb((s['hidden-no-gl'].rendererRss - s.baseline.rendererRss) / n),
      ...by(rssOfState, (m) => m.gpuRss),
    },
  };
}

/** How long the page spins to show which renderer is its own, and how much CPU that must show. */
const PROBE_SPIN_MS = 1500;

/**
 * Which renderer process holds the page: the one whose CPU time (SystemInfo)
 * rises while the page spins for PROBE_SPIN_MS — far more than any other.
 * SystemInfo lists every renderer of the browser but not which tab each
 * serves. The spin allocates nothing, so it leaves no freed memory behind
 * to sit in the renderer before the baseline is read.
 */
async function pageRenderer(ctx) {
  const { harness, browser } = ctx;
  const before = await browserProcesses(browser, ctx.track);
  await harness.evalJs(`(() => { const t = performance.now(); while (performance.now() - t < ${PROBE_SPIN_MS}) {} return true; })()`);
  const after = await browserProcesses(browser, ctx.track);
  const grown = before.renderer
    .filter((pid) => after.cpu.has(pid))
    .map((pid) => [pid, after.cpu.get(pid) - before.cpu.get(pid)])
    .sort((a, b) => b[1] - a[1]);
  const [first, second = [0, 0]] = grown;
  const needed = (PROBE_SPIN_MS / 1000) * 0.5;
  if (!first || first[1] < needed || first[1] < 4 * Math.max(second[1], 0.01)) {
    throw new Error(`could not tell which renderer holds the page (CPU seconds while it spun): ${JSON.stringify(grown)}`);
  }
  return first[0];
}

/** The tab on screen, made if the app opened with none. */
async function anchorTab(harness) {
  const got = await harness.evalJs(`(async () => {
    let s = ${T};
    if (!s.activeTabId) { await s.createTab(); s = ${T}; }
    return JSON.stringify({ tab: s.activeTabId, group: s.activeGroupId });
  })()`);
  return JSON.parse(got);
}

/** The xterm of `tabId` once it exists: `{ cols, rows, lines, settled }`. */
async function terminalInfo(harness, tabId, { settled = true, timeoutMs = 60000 } = {}) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const info = await harness.evalJs(`window.__nexterm.lab.terminalInfo(${JSON.stringify(tabId)}, 5000)`);
    if (info && (!settled || info.settled)) return info;
    if (Date.now() > deadline) throw new Error(`terminal ${tabId} ${info ? 'never finished reading its output' : 'never got an xterm'}`);
    await sleep(100);
  }
}

/** Size the viewport until the terminal on screen is `cols` × `rows`. */
async function fitViewport(harness, tabId, { cols, rows, dpr }) {
  let width = 1700;
  let height = 1100;
  let info = null;
  for (let attempt = 0; attempt < 10; attempt += 1) {
    await harness.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: dpr, mobile: false });
    // The pane refits after a resize settles: two equal readings 300 ms apart.
    await sleep(600);
    info = await terminalInfo(harness, tabId, { settled: false });
    for (let k = 0; k < 10; k += 1) {
      await sleep(300);
      const again = await terminalInfo(harness, tabId, { settled: false });
      const same = again.cols === info.cols && again.rows === info.rows;
      info = again;
      if (same) break;
    }
    if (info.cols === cols && info.rows === rows) return { width, height, ...info };
    const rect = JSON.parse(
      await harness.evalJs(`JSON.stringify([...document.querySelectorAll('.xterm-screen')].map((e) => e.getBoundingClientRect()).filter((r) => r.width > 0).sort((a, b) => b.width - a.width)[0] ?? null)`)
    );
    if (!rect) break;
    // In proportion first; then a cell's half at a time, for the last one.
    const cellW = rect.width / info.cols;
    const cellH = rect.height / info.rows;
    const step = (off, cell) => (Math.abs(off) > 1 ? Math.round(off * cell) : Math.sign(off) * Math.ceil(cell / 2));
    process.stdout.write(`  fit ${width}x${height}: ${info.cols}x${info.rows}, cell ${cellW.toFixed(2)}x${cellH.toFixed(2)}\n`);
    width = Math.min(8000, Math.max(600, width + step(cols - info.cols, cellW)));
    height = Math.min(4000, Math.max(400, height + step(rows - info.rows, cellH)));
  }
  return { width, height, ...info };
}

/** Fill `tab` with `lines` lines of agent output; each prompt reported as the backend would (pty-command-done). */
async function fillTerminal(harness, tab, lines, first) {
  // At most ~2000 lines an evaluation: each CDP call has its own 15 s budget.
  const parts = outputParts('agent', first, lines, 400);
  for (let i = 0; i < parts.length; i += 5) {
    const batch = parts.slice(i, i + 5);
    await harness.evalJs(`(async () => {
      const mb = window.__nexterm.mockBridge;
      for (const part of ${JSON.stringify(batch)}) {
        await mb.emit('pty-output', { session_id: ${JSON.stringify(tab.session)}, data: part.text });
        if (part.prompt) await mb.emit('pty-command-done', { session_id: ${JSON.stringify(tab.session)}, exit_code: 0 });
      }
      return true;
    })()`);
  }
  return terminalInfo(harness, tab.tab);
}

/** States in which only the anchor terminal is on a pane: anything else would skew R and B. */
const HIDDEN_STATES = new Set(['hidden-empty', 'hidden-webgl', 'hidden-aged', 'hidden-no-gl']);

/**
 * What makes a run's figures wrong, as messages: a hidden state with other
 * than the one terminal on screen (`gpuStats.shown`), or a filled terminal
 * not `cols` × `rows`. Empty when the run is sound.
 */
function runProblems(states, terminalSizes, { cols, rows }, aging = null) {
  const problems = [];
  // The 5-minute rule (hidden-aged): every hidden renderer of hidden-webgl
  // released by it, none left hidden, and none left for the lab after it.
  if (aging && !aging.skipped) {
    if (aging.releasedByRule !== aging.held) problems.push(`hidden-aged: the rule released ${aging.releasedByRule} of the ${aging.held} hidden renderers held in hidden-webgl`);
    if (aging.hiddenAfter !== 0) problems.push(`hidden-aged: ${aging.hiddenAfter} hidden renderer(s) still held after aging`);
    if (aging.labAfter !== 0) problems.push(`hidden-no-gl: the lab released ${aging.labAfter} renderer(s) the rule had left, not 0`);
  }
  for (const m of states) {
    if (HIDDEN_STATES.has(m.state) && m.gpuStats?.shown !== 1) {
      problems.push(`${m.state}: ${m.gpuStats?.shown} terminals on screen, not 1 — a lab terminal stayed on a pane`);
    }
  }
  for (const t of terminalSizes) {
    if (t.cols !== cols || t.rows !== rows) problems.push(`terminal ${t.index} is ${t.cols}×${t.rows}, not ${cols}×${rows}`);
  }
  return problems;
}

/** How long `--age real` waits past the limit for the app's own timer. */
const REAL_AGE_MARGIN_MS = 10000;

/**
 * Age every hidden terminal past the 5-minute limit (B10-A), `age` lab or
 * real, after hidden-webgl (`kept`). `{ skipped }` on a build without the
 * rule; else `{ mode, held, labReturned, waitedMs }`, completed by the caller
 * once hidden-aged is read.
 */
async function ageHidden(ctx, kept, age) {
  const { harness } = ctx;
  const lab = 'window.__nexterm.lab';
  if ((await harness.evalJs(`typeof ${lab}.ageHidden === 'function' && Number.isFinite(${lab}.hiddenReleaseMs)`)) !== true) {
    process.stdout.write('  hidden-aged   skipped: this build has no hidden-release rule (no lab.ageHidden)\n');
    return { skipped: 'this build has no hidden-release rule' };
  }
  const limitMs = await harness.evalJs(`${lab}.hiddenReleaseMs`);
  const held = kept.gpuStats.hidden;
  const started = Date.now();
  let labReturned = null;
  if (age === 'real') {
    // No lab call: the app's own wake timer has to release them.
    const until = started + limitMs + REAL_AGE_MARGIN_MS;
    process.stdout.write(`  aging for real: waiting ${((limitMs + REAL_AGE_MARGIN_MS) / 1000).toFixed(0)} s for the app's own timer\n`);
    while (Date.now() < until) {
      await sleep(Math.min(60000, until - Date.now()));
      const g = await harness.evalJs(`${lab}.gpuStats()`);
      process.stdout.write(`    ${((Date.now() - started) / 1000).toFixed(0)} s: hidden renderers ${g.hidden}, released by the rule ${g.releasedHidden - kept.gpuStats.releasedHidden}\n`);
    }
  } else {
    labReturned = await harness.evalJs(`${lab}.ageHidden(${lab}.hiddenReleaseMs)`);
  }
  return { mode: age, limitMs, held, labReturned, waitedMs: Date.now() - started };
}

/** One run, in a fresh session: `terminals` terminals of `lines` lines, through the seven states. */
async function runScenario(ctx, { terminals, lines, scrollback, cols, rows, dpr, age = DEFAULTS.age }) {
  const { harness } = ctx;
  const started = Date.now();
  await harness.evalJs(`(window.__nexterm.useSettingsStore.getState().setSetting('terminalScrollback', ${scrollback}), true)`);
  const anchor = await anchorTab(harness);
  ctx.pageRenderer = await pageRenderer(ctx);
  const fit = await fitViewport(harness, anchor.tab, { cols, rows, dpr });
  if (fit.cols !== cols || fit.rows !== rows) {
    throw new Error(`could not size the terminal on screen to ${cols}×${rows}: it is ${fit.cols}×${fit.rows} at ${fit.width}×${fit.height}`);
  }
  const states = [];
  const log = (m) =>
    process.stdout.write(
      `  ${m.state.padEnd(13)} js ${fmt(mb(jsOf(m)))} MB, footprint page renderer ${fmt(mb(m.rendererFootprint))} + gpu ${fmt(mb(m.gpuFootprint))} = ${fmt(mb(m.footprint))} MB (spread ${fmt(mb(m.footprintSpread))}), RSS renderer ${fmt(mb(m.rendererRss))} gpu ${fmt(mb(m.gpuRss))} MB, live/hidden/shown ${m.gpuStats.live}/${m.gpuStats.hidden}/${m.gpuStats.shown}\n`
    );
  const take = async (state) => {
    const m = await measureState(ctx, state);
    states.push(m);
    log(m);
    return m;
  };
  process.stdout.write(`\n[run] ${terminals} × ${lines} lines, ${fit.cols}×${fit.rows} at DPR ${dpr} (viewport ${fit.width}×${fit.height}), scrollback ${scrollback}\n`);
  await take('baseline');

  const tabs = [];
  for (let i = 0; i < terminals; i += 1) {
    const made = JSON.parse(
      await harness.evalJs(`(async () => {
        const g = await ${T}.createGroup({ name: 'lab ${i + 1}' });
        const s = ${T};
        const tab = s.tabs.find((t) => t.id === s.activeTabId);
        return JSON.stringify({ group: g.id, tab: tab.id, session: tab.sessionId });
      })()`)
    );
    await terminalInfo(harness, made.tab, { settled: false });
    tabs.push(made);
  }
  await harness.evalJs(`(${T}.setActiveGroup(${JSON.stringify(anchor.group)}), true)`);
  await take('hidden-empty');

  const terminalSizes = [];
  for (let i = 0; i < tabs.length; i += 1) {
    await harness.evalJs(`(${T}.setActiveGroup(${JSON.stringify(tabs[i].group)}), true)`);
    await terminalInfo(harness, tabs[i].tab, { settled: false });
    const filled = await fillTerminal(harness, tabs[i], lines, (i + 1) * 1_000_000);
    terminalSizes.push({ index: i + 1, tab: tabs[i].tab, cols: filled.cols, rows: filled.rows, lines: filled.lines });
  }
  const visible = await take('visible');
  const webglLive = visible.gpuStats.live > 0;

  await harness.evalJs(`(${T}.setActiveGroup(${JSON.stringify(anchor.group)}), true)`);
  const kept = await take('hidden-webgl');
  const aging = await ageHidden(ctx, kept, age);
  if (!aging.skipped) {
    const m = await take('hidden-aged');
    aging.hiddenAfter = m.gpuStats.hidden;
    aging.releasedByRule = m.gpuStats.releasedHidden - kept.gpuStats.releasedHidden;
  }
  const releasedByLab = await harness.evalJs('window.__nexterm.lab.releaseHiddenRenderers()');
  if (!aging.skipped) aging.labAfter = releasedByLab;
  const releasedByRule = aging.skipped ? 0 : aging.releasedByRule;
  // Renderers given back between hidden-webgl and hidden-no-gl: R's divisor.
  const released = releasedByRule + releasedByLab;
  await take('hidden-no-gl');

  for (const t of tabs) await harness.evalJs(`(async () => { await ${T}.closeTab(${JSON.stringify(t.tab)}); return true; })()`);
  await take('closed');

  // The renderer read in every state must still be the page's.
  const pageRendererAtEnd = await pageRenderer(ctx);
  const problems = runProblems(states, terminalSizes, { cols, rows }, aging);
  if (pageRendererAtEnd !== ctx.pageRenderer) problems.push(`the page's renderer changed during the run: ${ctx.pageRenderer} → ${pageRendererAtEnd}`);
  if (problems.length > 0) throw new Error(`the run of ${terminals} × ${lines} lines is not sound:\n  ${problems.join('\n  ')}`);

  const derived = deriveRun(states, { terminals, released, webglLive, releasedByRule });
  return {
    terminals,
    lines,
    scrollback,
    size: { cols: fit.cols, rows: fit.rows, dpr, viewport: [fit.width, fit.height] },
    terminalSizes,
    bufferLines: terminalSizes.at(-1)?.lines ?? null,
    webglLive,
    released,
    releasedByRule,
    releasedByLab,
    aging,
    pageRenderer: ctx.pageRenderer,
    seconds: (Date.now() - started) / 1000,
    states,
    derived,
  };
}

/** Why RSS is printed but not used for the gate. */
const RSS_CAVEAT =
  'RSS is unreliable on macOS: it counts only pages resident now, so pages the allocator freed stay in it and are reused ' +
  '(a rise or fall lags what was allocated or freed), compressed pages drop out of it, and the GPU\'s Metal (IOAccelerator) ' +
  'memory is never in it. Shown for comparison only; the gate is decided by footprint.';

function printRun(run) {
  process.stdout.write(
    `\n${run.terminals} terminal(s) × ${run.lines} lines (${run.bufferLines} buffer rows), ${run.size.cols}×${run.size.rows} @ DPR ${run.size.dpr}, WebGL live: ${run.webglLive ? 'yes' : 'NO'}, renderers released: ${run.released} (by the 5-minute rule ${run.releasedByRule}, by the lab ${run.releasedByLab}), session ${run.session}\n`
  );
  const glState = (state) => state === 'hidden-webgl' || state === 'hidden-aged' || state === 'hidden-no-gl';
  printTable(
    ['state', 'fp total MB', 'fp spread MB', 'renderer fp MB', 'GPU fp MB', 'JSHeapUsed MB', 'heap+AB MB', 'DOM nodes', 'renderer RSS* MB', 'GPU RSS* MB', 'GPU live/hidden/shown'],
    run.states.map((m) =>
      !run.webglLive && glState(m.state)
        ? [m.state, 'WebGL unavailable', '', '', '', '', '', '', '', '', `${m.gpuStats.live}/${m.gpuStats.hidden}/${m.gpuStats.shown}`]
        : [
            m.state,
            fmt(mb(m.footprint)),
            fmt(mb(m.footprintSpread)),
            fmt(mb(m.rendererFootprint)),
            fmt(mb(m.gpuFootprint)),
            fmt(mb(m.jsHeapUsed)),
            fmt(mb(jsOf(m))),
            m.domNodes,
            fmt(mb(m.rendererRss)),
            fmt(mb(m.gpuRss)),
            `${m.gpuStats.live}/${m.gpuStats.hidden}/${m.gpuStats.shown}`,
          ]
    )
  );
  process.stdout.write(`  * RSS: unreliable on macOS (freed pages stay resident and are reused; no Metal memory).\n`);
  const d = run.derived;
  const f = d.footprint;
  const unavailable = 'WebGL unavailable';
  const fpNone = 'footprint unavailable (macOS only)';
  const tWhat = run.terminals === 20 ? 'measured' : `T(${run.terminals}) × 20/${run.terminals}`;
  process.stdout.write(
    `  B   ${fmt(d.b, 2)} MB per terminal (heap+ArrayBuffers; page renderer footprint gives ${f ? fmt(f.bRenderer, 2) : '—'})\n` +
      `  R   ${!run.webglLive ? unavailable : !f ? fpNone : `${fmt(f.r, 2)} MB per renderer by footprint (GPU process ${fmt(f.rGpu, 2)}; JS ${fmt(d.rJs, 2)}; readings' spread ${fmt(f.rSpread, 2)})`}\n` +
      `  T20 ${!run.webglLive ? unavailable : !f ? fpNone : `${fmt(f.t20)} MB by footprint (${tWhat}; readings' spread ${fmt(f.t20Spread)}); over the baseline ${fmt(f.t20OverBaseline)} MB; without renderers ${fmt(f.t20WithoutRenderers)} MB`}\n` +
      `  RSS instead (unreliable on macOS): renderer RSS per terminal ${fmt(d.rss.bRenderer, 2)} MB, R ${run.webglLive ? `${fmt(d.rss.r, 2)} MB` : unavailable}, T20 ${run.webglLive ? `${fmt(d.rss.t20)} MB` : unavailable}\n` +
      `  closed: ${f ? fmt(f.closedResidue) : '—'} MB of footprint, ${fmt(d.closedJsResidue)} MB of JS above the baseline\n`
  );
  process.stdout.write(`  ${afterALine(run)}\n`);
}

/** The "after A" line: what the 5-minute rule saved in this run, beside R. */
function afterALine(run) {
  const a = run.derived.afterA;
  if (!a) return `after A: ${run.aging?.skipped ?? 'not measured'}`;
  if (!run.webglLive) return 'after A: WebGL unavailable';
  const f = a.footprint;
  if (f.total === null) return `after A: footprint unavailable (macOS only); ${a.releasedByRule} renderer(s) released by the rule (--age ${run.aging.mode})`;
  return (
    `after A (--age ${run.aging.mode}): footprint hidden-webgl − hidden-aged ${fmt(f.total)} MB, ${fmt(f.perRenderer, 2)} MB per renderer the rule released ` +
    `(${a.releasedByRule}; GPU process ${fmt(a.gpuFootprint.perRenderer, 2)}, JS ${fmt(a.js.perRenderer, 2)}; readings' spread ${fmt(f.spread)} MB); ` +
    `R ${fmt(run.derived.footprint?.r, 2)} MB beside it`
  );
}

/**
 * agent-browser settings that attach a session to a browser this tool did
 * not start (the user's Chrome, a provider's): AGENT_BROWSER_AUTO_CONNECT,
 * AGENT_BROWSER_PROVIDER, any AGENT_BROWSER_*CDP* variable, and
 * AGENT_BROWSER_CONFIG, a config file that can hold the same settings.
 */
const attachesToBrowser = (name) =>
  name === 'AGENT_BROWSER_AUTO_CONNECT' || name === 'AGENT_BROWSER_PROVIDER' || name === 'AGENT_BROWSER_CONFIG' || /^AGENT_BROWSER_.*CDP/.test(name);

/** The config files agent-browser reads by default (its --help): user-level, then the project's in the working directory. */
const defaultAgentBrowserConfigs = (home = os.homedir(), cwd = process.cwd()) => [
  path.join(home, '.agent-browser', 'config.json'),
  path.join(cwd, 'agent-browser.json'),
];
/** A config key that attaches a session to a running browser: autoConnect, provider, or any key naming cdp. */
const attachKey = (key) => key === 'autoConnect' || key === 'provider' || /cdp/i.test(key);

/**
 * Why `file`, an agent-browser config, could attach a session to a browser
 * this tool did not start: the attach keys it has (names only: no value is
 * ever read out or printed), or that it cannot be read as a JSON object.
 * Null for a missing file or one without such a key.
 */
function configAttachProblem(file) {
  if (!fs.existsSync(file)) return null;
  let parsed;
  try {
    parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return `${file} is not valid JSON, so it cannot be checked for attach settings`;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return `${file} is not a JSON object, so it cannot be checked for attach settings`;
  const keys = Object.keys(parsed).filter(attachKey);
  return keys.length > 0 ? `${file} has the attach key(s) ${keys.join(', ')}` : null;
}

/**
 * An empty agent-browser config of the tool's own in a new temporary folder:
 * AGENT_BROWSER_CONFIG points at it so agent-browser loads it "instead of the
 * defaults" (its --help; probed for ./agent-browser.json). `{ file, remove }`.
 */
function toolOwnedConfig() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexterm-hidden-memory-agent-browser-'));
  const file = path.join(dir, 'config.json');
  fs.writeFileSync(file, '{}\n', 'utf8');
  return { file, remove: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

/** The workload the gate's before/after comparison is decided on (decisions-2026-11-29): 20 × 5000 lines at 160 × 40, DPR 2. */
const REFERENCE_WORKLOAD = { terminals: 20, lines: 5000, cols: 160, rows: 40, dpr: 2 };
const isReferenceWorkload = (run) =>
  run.terminals === REFERENCE_WORKLOAD.terminals &&
  run.lines === REFERENCE_WORKLOAD.lines &&
  run.size?.cols === REFERENCE_WORKLOAD.cols &&
  run.size?.rows === REFERENCE_WORKLOAD.rows &&
  run.size?.dpr === REFERENCE_WORKLOAD.dpr;
const INDICATIVE = 'indicative only: not the reference workload';

/**
 * The closing line on what was left running: never "nothing" while a live
 * pid could not be identified or no process was recorded to check.
 */
function leftoverSummary({ leftoverPids, reusedPids, unidentifiedPids = [], notOursPids = [], recordedPids = [] }) {
  const checked = `${recordedPids.length} recorded process(es) checked`;
  const left =
    unidentifiedPids.length > 0
      ? `UNKNOWN: ps could not identify live pid(s) ${unidentifiedPids.join(', ')}, so the check could not cover them (not signalled)${leftoverPids.length > 0 ? `; sent SIGTERM: ${leftoverPids.join(', ')}` : ''}`
      : recordedPids.length === 0
        ? 'UNKNOWN: no process of its browsers was recorded, so there was nothing to check'
        : leftoverPids.length === 0
          ? `nothing (${checked})`
          : `${leftoverPids.join(', ')} (sent SIGTERM; ${checked})`;
  const older = notOursPids.length > 0 ? `; pids older than their session, never recorded or signalled: ${notOursPids.join(', ')}` : '';
  return `left running after teardown: ${left}; pids reused by other processes, left alone: ${reusedPids.length === 0 ? 'none' : reusedPids.join(', ')}${older}`;
}

async function runBrowser(options) {
  // Unset in this process only, before any agent-browser call: the tool's own
  // calls and the harness's (which inherit this environment) then start a
  // browser of their own. headless_browser.js and its other callers are unchanged.
  const unsetVariables = Object.keys(process.env).filter(attachesToBrowser);
  for (const name of unsetVariables) delete process.env[name];
  if (unsetVariables.length > 0) process.stdout.write(`[nexterm-hidden-memory] unset for this tool's agent-browser calls: ${unsetVariables.join(', ')}\n`);
  // Attach settings in a default config file: refused (key names only).
  const configProblems = defaultAgentBrowserConfigs().map(configAttachProblem).filter(Boolean);
  if (configProblems.length > 0) {
    process.stderr.write(
      `[nexterm-hidden-memory] refusing to start: ${configProblems.join('; ')}. It could attach agent-browser to a browser this tool did not start; ` +
        'move the key out of the file (or the file away) for this run\n'
    );
    return 2;
  }
  // And neither default file is read: the tool's own empty config instead.
  const ownConfig = toolOwnedConfig();
  process.env.AGENT_BROWSER_CONFIG = ownConfig.file;
  try {
    return await measureInBrowser(options, unsetVariables);
  } finally {
    delete process.env.AGENT_BROWSER_CONFIG;
    ownConfig.remove();
  }
}

async function measureInBrowser(options, unsetVariables) {
  const { HEADLESS_AVAILABLE, BrowserUnavailable, openHarness } = await import('../adversarial/headless_browser.js');
  if (!HEADLESS_AVAILABLE) {
    process.stdout.write('[nexterm-hidden-memory] skipped: agent-browser is not installed (or NEXTERM_SKIP_HEADLESS is set)\n');
    return 0;
  }
  if (typeof WebSocket === 'undefined') {
    process.stdout.write('[nexterm-hidden-memory] skipped: this Node has no global WebSocket (Node 22 and later have one)\n');
    return 0;
  }
  if (!fs.existsSync(path.join(DIST, 'index.html'))) {
    process.stderr.write('[nexterm-hidden-memory] there is no build in dist/: run `npm run build` first\n');
    return 2;
  }
  const dir = outDir(options.out);
  const terminalsList = options.terminals ?? DEFAULTS.terminals;
  const lines = options.lines?.[0] ?? DEFAULTS.browserLines;
  const cols = options.cols?.[0] ?? DEFAULTS.browserCols;
  const rows = options.rows ?? DEFAULTS.rows;
  const dpr = options.dpr ?? DEFAULTS.dpr;
  const worst = options.worst ?? DEFAULTS.worst;
  const gl = options.gl ?? DEFAULTS.gl;
  const age = options.age ?? DEFAULTS.age;
  // The bounds (browserBoundsProblem) were checked in main, before anything started.
  const attempts = gl === 'auto' ? [[], SWIFTSHADER_ARGS] : gl === 'swiftshader' ? [SWIFTSHADER_ARGS] : [[]];
  const userArgs = process.env.AGENT_BROWSER_ARGS;
  const children = [];
  const glAttempts = [];
  // Every pid any of this run's browsers reported, with who it was when first
  // reported: the only processes the sweep may ever signal.
  const identities = new Map();
  const sweeps = [];
  let session = null;
  let sessionCount = 0;
  const restoreArgs = () => {
    if (userArgs === undefined) delete process.env.AGENT_BROWSER_ARGS;
    else process.env.AGENT_BROWSER_ARGS = userArgs;
  };
  const closeSession = () => {
    const closing = session;
    session = null;
    if (!closing) return;
    try {
      closing.browser?.close();
    } catch {
      // best-effort
    }
    closing.harness.teardown();
    restoreArgs();
  };
  const stopAll = () => {
    closeSession();
    for (const child of children) {
      try {
        child.kill();
      } catch {
        // best-effort
      }
    }
    restoreArgs();
  };
  // Pids that could not be recorded: alive by ps but not identified (the
  // leftover check cannot cover them), or older than their session (not
  // this tool's). Neither is ever signalled; both are reported.
  const unidentifiedPids = new Set();
  const notOursPids = new Set();
  const warnPids = (set, pids, what) => {
    const added = pids.filter((pid) => !set.has(pid));
    for (const pid of added) set.add(pid);
    if (added.length > 0) process.stdout.write(`[nexterm-hidden-memory] warning: ${what}: ${added.join(', ')}\n`);
  };
  /** The `track` of a session opened at `openedAt`: records its pids' identities, and warns of those it cannot. */
  const trackerFor = (openedAt) => (pids) => {
    const { unidentified, older } = recordIdentities(identities, pids, { notBefore: openedAt });
    for (const pid of pids) if (identities.has(pid)) unidentifiedPids.delete(pid);
    warnPids(unidentifiedPids, unidentified, 'ps reports these pids alive but could not identify them, so the leftover check cannot cover them');
    warnPids(notOursPids, older, 'these pids started before their session was opened: not recorded, never signalled');
  };
  const sweep = (after) => {
    const result = sweepLeftovers(identities);
    sweeps.push({ after, ...result });
    if (result.left.length > 0) process.stdout.write(`[nexterm-hidden-memory] after ${after}: still running, sent SIGTERM: ${result.left.join(', ')}\n`);
    if (result.reused.length > 0) process.stdout.write(`[nexterm-hidden-memory] after ${after}: pid(s) now another process's, left alone: ${result.reused.join(', ')}\n`);
    warnPids(unidentifiedPids, result.unidentified, `after ${after}: ps reports these recorded pids alive but could not identify them; not signalled`);
    return result;
  };
  const onSignal = (signal) => {
    stopAll();
    sweep(signal);
    process.exit(128 + (os.constants.signals[signal] ?? 1));
  };
  const SIGNALS = ['SIGINT', 'SIGTERM', 'SIGHUP'];
  for (const signal of SIGNALS) process.on(signal, onSignal);

  /** A fresh agent-browser session (its own Chromium) with `args`, its page loaded: `{ probe, info, version }`. */
  const openSession = async (args) => {
    if (args.length > 0) process.env.AGENT_BROWSER_ARGS = [userArgs, ...args].filter(Boolean).join(',');
    else restoreArgs();
    const name = `nexterm-hidden-memory-${process.pid}-${sessionCount}`;
    sessionCount += 1;
    // Noted before anything starts: a browser this session starts is younger.
    const openedAt = Date.now();
    const harness = await openHarness('?debug', {
      prefix: 'hidden-memory',
      session: name,
      readyExpression: 'window.__nexterm?.useTerminalStore?.getState().isInitialized === true && Boolean(window.__nexterm.lab)',
      serve: serveDist(children),
    });
    // The session the page is in: `name`, or a fresh one when its start needed a retry.
    session = { name: harness.session, harness, identities, track: null };
    const cdpUrl = execFileSync('agent-browser', ['--session', session.name, 'get', 'cdp-url'], { encoding: 'utf8', timeout: 20000 }).trim();
    session.browser = await connectBrowser(cdpUrl);
    // Whose browser is it? Asked before anything of it is recorded, so a
    // refused one leaves the sweep nothing of its own to signal.
    const owner = sessionOwnership((await session.browser.send('SystemInfo.getProcessInfo')).processInfo, openedAt);
    if (!owner.ok) {
      throw new Error(
        `refusing agent-browser session ${session.name}: ${owner.why}. It may be a browser this tool did not start ` +
          '(agent-browser auto-connect or a cdp setting in an agent-browser.json), so none of its processes was recorded and none will be signalled'
      );
    }
    report.sessions.push({ name: session.name, openedAt: new Date(openedAt).toISOString(), browserPid: owner.pid, browserStarted: owner.lstart });
    session.track = trackerFor(openedAt);
    await browserProcesses(session.browser, session.track);
    await harness.send('Performance.enable');
    const probe = await harness.evalJs(`(() => {
      const gl = document.createElement('canvas').getContext('webgl2');
      if (!gl) return null;
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      const name = ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
      gl.getExtension('WEBGL_lose_context')?.loseContext();
      return String(name);
    })()`);
    const info = await session.browser.send('SystemInfo.getInfo').catch(() => null);
    const version = await session.browser.send('Browser.getVersion').catch(() => null);
    return { probe, info, version };
  };

  const started = Date.now();
  const report = {
    mode: 'browser',
    node: process.version,
    platform: `${process.platform} ${process.arch}`,
    thresholds: THRESHOLDS,
    metric: 'footprint',
    rssCaveat: RSS_CAVEAT,
    footprintReadings: FOOTPRINT_READINGS,
    unsetVariables,
    agentBrowserConfig: 'an empty config of the tool\'s own (AGENT_BROWSER_CONFIG); no default config file had an attach key',
    age,
    sessions: [],
    glAttempts,
    runs: [],
    pageErrors: [],
  };
  try {
    const plan = terminalsList.map((n) => ({ terminals: n, lines, scrollback: APP_SCROLLBACK }));
    if (worst > 0) plan.push({ terminals: 1, lines: worst, scrollback: worst });
    let launchArgs = null;
    for (let i = 0; i < plan.length; i += 1) {
      // A fresh session per run, so no run reads memory another one freed.
      let opened = null;
      if (launchArgs === null) {
        for (let k = 0; k < attempts.length; k += 1) {
          try {
            opened = await openSession(attempts[k]);
          } catch (err) {
            if (err instanceof BrowserUnavailable) {
              process.stdout.write(`[nexterm-hidden-memory] skipped: ${err.message}\n`);
              return 0;
            }
            throw err;
          }
          glAttempts.push({
            args: [userArgs, ...attempts[k]].filter(Boolean).join(',') || '(none: Chromium as agent-browser starts it)',
            webgl2: opened.probe,
            featureWebgl: opened.info?.gpu?.featureStatus?.webgl ?? null,
            gpuDevice: opened.info?.gpu?.devices?.[0]?.deviceString ?? null,
            browser: opened.version?.product ?? null,
          });
          process.stdout.write(`[nexterm-hidden-memory] ${opened.version?.product ?? 'Chromium'}, launch args: ${glAttempts.at(-1).args}; WebGL2: ${opened.probe ?? 'none'}\n`);
          if (opened.probe || k === attempts.length - 1) {
            launchArgs = attempts[k];
            break;
          }
          process.stdout.write('[nexterm-hidden-memory] no WebGL here; trying the next launch options\n');
          closeSession();
          sweep(`launch attempt ${k + 1}`);
        }
      } else {
        opened = await openSession(launchArgs);
      }
      const run = await runScenario(session, { ...plan[i], cols, rows, dpr, age });
      run.session = session.name;
      run.webgl2 = opened.probe;
      report.runs.push(run);
      // The last list of this browser's processes before it goes.
      await browserProcesses(session.browser, session.track);
      report.pageErrors.push(...session.harness.pageErrors().map((e) => ({ run: i + 1, error: e })));
      await session.harness.evalJs(`(window.__nexterm.useSettingsStore.getState().setSetting('terminalScrollback', ${APP_SCROLLBACK}), true)`);
      closeSession();
      run.leftAfterTeardown = sweep(`run ${i + 1}`);
    }
  } finally {
    stopAll();
    const last = sweep('the end');
    for (const signal of SIGNALS) process.off(signal, onSignal);
    report.sweeps = sweeps;
    report.leftoverPids = [...new Set(sweeps.flatMap((s) => s.left))];
    report.reusedPids = [...new Set(sweeps.flatMap((s) => s.reused))];
    report.leftAtEnd = last.left;
    report.recordedPids = [...identities.keys()];
    report.unidentifiedPids = [...unidentifiedPids];
    report.notOursPids = [...notOursPids];
    report.leftoverCheck =
      unidentifiedPids.size > 0
        ? 'incomplete: ps could not identify every live pid (unidentifiedPids)'
        : identities.size === 0
          ? 'incomplete: no process was recorded'
          : `complete: ${identities.size} recorded process(es) checked`;
  }
  report.seconds = (Date.now() - started) / 1000;

  process.stdout.write('\n==== results ====\n');
  for (const run of report.runs) printRun(run);
  const reference = report.runs.find((r) => r.terminals === 20 && r.lines === lines) ?? report.runs.filter((r) => r.lines === lines).at(-1);
  const worstRun = worst > 0 ? report.runs.find((r) => r.lines === worst && r.scrollback === worst) : null;
  if (reference) {
    const d = reference.derived;
    const f = d.footprint;
    const why = !reference.webglLive ? 'WebGL unavailable' : 'footprint unavailable (macOS only)';
    report.gate = {
      from: `${reference.terminals} × ${reference.lines} lines`,
      metric: 'footprint',
      ...evaluateGate({ b: d.b, r: f?.r ?? null, t20: f?.t20 ?? null }, why),
      rSpread: f?.rSpread ?? null,
      t20Spread: f?.t20Spread ?? null,
      rss: { reliable: false, caveat: RSS_CAVEAT, ...evaluateGate({ b: d.b, r: d.rss.r, t20: d.rss.t20 }) },
      referenceWorkload: isReferenceWorkload(reference),
      afterA: d.afterA
        ? { age: reference.aging.mode, releasedByRule: d.afterA.releasedByRule, footprintMB: d.afterA.footprint.total, perRendererMB: d.afterA.footprint.perRenderer, spreadMB: d.afterA.footprint.spread }
        : null,
    };
    const show = (title, gate) => {
      process.stdout.write(`\n${title}, from the run of ${report.gate.from}:\n`);
      printTable(['rule', 'fires', 'because'], gate.rules.map((g) => [g.rule, g.fires === null ? 'undecided' : g.fires ? 'YES' : 'no', g.why]));
      for (const n of gate.near) process.stdout.write(`  near: ${n}\n`);
    };
    show('gate (decisions-2026-11-29) by footprint — the metric gate G rests on', report.gate);
    if (!report.gate.referenceWorkload) {
      const ref = REFERENCE_WORKLOAD;
      process.stdout.write(`  ${INDICATIVE} (${ref.terminals} × ${ref.lines} lines at ${ref.cols}×${ref.rows}, DPR ${ref.dpr}); before/after comparisons use that run\n`);
    }
    process.stdout.write(`  ${afterALine(reference)}\n`);
    if (f) process.stdout.write(`  spread of the 3 readings within each state: R ${fmt(f.rSpread, 2)} MB, T20 ${fmt(f.t20Spread)} MB (the GPU process also drifts between states, which this does not show)\n`);
    show('secondary, NOT the gate: the same rules by RSS, unreliable on macOS', report.gate.rss);
    process.stdout.write(`  ${RSS_CAVEAT}\n`);
    if (worstRun) process.stdout.write(`\nworst case: B ${fmt(worstRun.derived.b, 2)} MB for one terminal of ${worstRun.lines} lines\n`);
  }
  if (report.pageErrors.length) process.stdout.write(`\npage errors: ${report.pageErrors.length} (in the JSON)\n`);
  process.stdout.write(`\n${leftoverSummary(report)}; ${report.seconds.toFixed(0)} s\n`);
  writeJson(dir, 'browser', report);
  return 0;
}

// ---- Self-test -------------------------------------------------------------

/**
 * `selftest`: the safety logic above, checked without a browser. The only
 * processes it signals are `sleep`s it spawns itself, and it stops every one
 * of them before it returns; the only files it writes are in a temporary
 * folder it removes. 0 when every check passes, 1 otherwise.
 */
async function selftest() {
  let failures = 0;
  const check = (name, ok, detail = '') => {
    if (!ok) failures += 1;
    process.stdout.write(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}\n`);
  };
  const note = (text) => process.stdout.write(`     ${text}\n`);
  const sleeps = [];
  const gone = (child) => (child.exitCode !== null || child.signalCode !== null ? Promise.resolve() : new Promise((resolve) => child.once('exit', resolve)));
  const within = (promise, ms) => Promise.race([promise.then(() => true), sleep(ms).then(() => false)]);
  const alive = (child) => child.exitCode === null && child.signalCode === null;
  const spawnSleep = async () => {
    const child = spawn('sleep', ['120'], { stdio: 'ignore' });
    sleeps.push(child);
    await new Promise((resolve, reject) => {
      child.once('spawn', resolve);
      child.once('error', reject);
    });
    return child;
  };
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'nexterm-hidden-memory-selftest-'));
  const savedLocale = { LC_ALL: process.env.LC_ALL, LANG: process.env.LANG };
  const restoreLocale = () => {
    for (const [key, value] of Object.entries(savedLocale)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  };
  process.stdout.write(`[nexterm-hidden-memory] selftest, node ${process.version}, ${process.platform}; no browser is started\n\n`);
  try {
    // -- identity under a Korean locale (N1)
    const spawnedAt = Date.now();
    const a = await spawnSleep();
    const raw = spawnSync('ps', ['-o', 'lstart=', '-p', String(a.pid)], { encoding: 'utf8', env: { ...process.env, LC_ALL: 'ko_KR.UTF-8' } });
    note(`control: plain ps under LC_ALL=ko_KR.UTF-8 prints lstart as "${(raw.stdout || '').trim()}"`);
    process.env.LC_ALL = 'ko_KR.UTF-8';
    process.env.LANG = 'ko_KR.UTF-8';
    let ko;
    let koRss;
    let koRecord;
    const koMap = new Map();
    try {
      ko = processIdentities([a.pid]).get(a.pid);
      koRss = rssOf([a.pid]).get(a.pid);
      koRecord = recordIdentities(koMap, [a.pid], { notBefore: spawnedAt });
    } finally {
      restoreLocale();
    }
    const koStart = lstartMs(ko?.lstart);
    check(
      'processIdentities under LC_ALL=ko_KR.UTF-8 still identifies a live sleep',
      Boolean(ko) && /sleep$/.test(ko.comm) && koStart !== null && koStart >= spawnedAt - START_SLACK_MS && koStart <= Date.now(),
      ko ? `${ko.lstart}, ${ko.comm}` : 'nothing recorded'
    );
    check('rssOf under LC_ALL=ko_KR.UTF-8 reads the RSS', Number.isFinite(koRss) && koRss > 0, `${koRss} bytes`);
    check('recordIdentities under LC_ALL=ko_KR.UTF-8 records it', koMap.has(a.pid) && koRecord.unidentified.length === 0 && koRecord.older.length === 0);
    const real = processIdentities([a.pid]).get(a.pid);

    // -- a live pid ps cannot identify is reported, never taken for gone (N1)
    const blind = new Map();
    const blindRecord = recordIdentities(blind, [a.pid], { identify: () => new Map() });
    check('a live pid that cannot be identified is reported as unidentified, not recorded', blind.size === 0 && blindRecord.unidentified.length === 1 && blindRecord.unidentified[0] === a.pid);
    const unknownLine = leftoverSummary({ leftoverPids: [], reusedPids: [], unidentifiedPids: [a.pid] });
    check('the closing line says UNKNOWN, not "nothing", when a pid could not be identified', unknownLine.includes('UNKNOWN') && !unknownLine.includes('nothing'), unknownLine);
    check('the closing line says UNKNOWN when no process was recorded to check', leftoverSummary({ leftoverPids: [], reusedPids: [], recordedPids: [] }).includes('UNKNOWN'));
    check(
      'the closing line says "nothing" only when processes were recorded and every one was identified',
      leftoverSummary({ leftoverPids: [], reusedPids: [], recordedPids: [101, 102] }).startsWith('left running after teardown: nothing (2 recorded process(es) checked);')
    );

    // -- identity mismatch: start time, then command (never signalled)
    const byStart = sweepLeftovers(new Map([[a.pid, { ...real, lstart: 'Thu Jan 1 00:00:00 1970' }]]), { waitMs: 300 });
    await sleep(200);
    check('another start time: reported as reused, not signalled', byStart.left.length === 0 && byStart.reused.includes(a.pid) && alive(a), JSON.stringify(byStart));
    const byComm = sweepLeftovers(new Map([[a.pid, { ...real, comm: '/bin/not-the-recorded-command' }]]), { waitMs: 300 });
    await sleep(200);
    check('another command: reported as reused, not signalled', byComm.left.length === 0 && byComm.reused.includes(a.pid) && alive(a), JSON.stringify(byComm));

    // -- the same identity: still running after the wait, so SIGTERM (our own sleep)
    const same = sweepLeftovers(new Map([[a.pid, real]]), { waitMs: 300 });
    const stopped = await within(gone(a), 5000);
    check('the recorded identity: SIGTERM, and the sleep ends', same.left.length === 1 && same.left[0] === a.pid && stopped && a.signalCode === 'SIGTERM', JSON.stringify(same));

    // -- a dead pid: nothing to signal, nothing reported
    const b = await spawnSleep();
    const bWho = processIdentities([b.pid]).get(b.pid);
    b.kill('SIGTERM');
    await within(gone(b), 5000);
    const dead = sweepLeftovers(new Map([[b.pid, bWho]]), { waitMs: 300 });
    check('a dead pid: not identified, not signalled, not reported', !processIdentities([b.pid]).has(b.pid) && dead.left.length === 0 && dead.reused.length === 0 && dead.unidentified.length === 0, JSON.stringify(dead));

    // -- session ownership (N2)
    const openedAt = Date.now();
    const c = await spawnSleep();
    const fresh = sessionOwnership([{ id: c.pid, type: 'browser' }, { id: b.pid, type: 'renderer' }], openedAt);
    check('a browser started after the session was opened is accepted', fresh.ok, fresh.why);
    await sleep(3000);
    const late = Date.now();
    const old = sessionOwnership([{ id: c.pid, type: 'browser' }], late);
    check('a browser started before the session was opened is refused', !old.ok, old.why);
    const oldRecord = new Map();
    const oldResult = recordIdentities(oldRecord, [c.pid], { notBefore: late });
    check('a process older than its session is not recorded (so never signalled)', oldRecord.size === 0 && oldResult.older.includes(c.pid));
    check('no browser process listed: refused', !sessionOwnership([{ id: c.pid, type: 'renderer' }], openedAt).ok);
    check('two browser processes listed: refused', !sessionOwnership([{ id: c.pid, type: 'browser' }, { id: a.pid, type: 'browser' }], openedAt).ok);
    check('a browser pid that is gone: refused', !sessionOwnership([{ id: b.pid, type: 'browser' }], openedAt).ok);
    check('lstart reads as local time to the second', lstartMs('Sat Dec 5 06:14:14 2026') === new Date(2026, 11, 5, 6, 14, 14).getTime() && lstartMs('2026년 12월 5일') === null);

    // -- the --out guard (N3)
    const refused = (dir, root = REPO_ROOT) => {
      try {
        outDir(dir, root);
        return false;
      } catch {
        return true;
      }
    };
    check('--out: the repository itself is refused', refused(REPO_ROOT));
    check('--out: a folder inside the repository, not yet made, is refused', refused(path.join(REPO_ROOT, 'out', 'deeper')));
    check('--out: <repo>/..cache is inside, and refused', refused(path.join(REPO_ROOT, '..cache')));
    check('--out: the temporary folder is accepted', !refused(path.join(os.tmpdir(), 'nexterm-hidden-memory')));
    check('--out: a sibling of the repository is accepted', !refused(path.join(path.dirname(REPO_ROOT), 'not-the-repo-out')));
    const root = path.join(temp, 'Repo');
    fs.mkdirSync(path.join(root, 'sub'), { recursive: true });
    fs.symlinkSync(root, path.join(temp, 'link-to-repo'));
    fs.symlinkSync(path.join(root, 'sub'), path.join(temp, 'link-to-sub'));
    check('--out: a symlink to the repository is refused', refused(path.join(temp, 'link-to-repo', 'out'), root));
    check('--out: a symlink into the repository is refused', refused(path.join(temp, 'link-to-sub'), root));
    check('--out: a repository reached through a symlinked root is refused', refused(path.join(root, 'out'), path.join(temp, 'link-to-repo')));
    const caseVariant = path.join(temp, 'REPO');
    if (fs.existsSync(caseVariant)) {
      check('--out: a case variant of the repository path is refused (case-insensitive file system)', refused(path.join(caseVariant, 'out'), root));
      const repoLower = REPO_ROOT.toLowerCase();
      if (repoLower !== REPO_ROOT && fs.existsSync(repoLower)) check('--out: the real repository path in lower case is refused', refused(path.join(repoLower, 'case-out')));
      else note('the real repository path in lower case does not exist here: that case is skipped');
    } else {
      note('the temporary folder is case-sensitive: the case-variant checks are skipped');
    }

    // -- argument refusals
    const errorsOf = (...argv) => parseArgs(argv).errors;
    const refusals = [
      ['browser', '--terminals', '0'],
      ['browser', '--terminals', '1,x'],
      ['browser', '--lines', '-5'],
      ['node', '--rows', '1.5'],
      ['node', '--count', '0'],
      ['browser', '--dpr', '0'],
      ['browser', '--worst', 'many'],
      ['browser', '--gl', 'metal'],
      ['node', '--content', 'plain,html'],
      ['browser', '--bogus', '1'],
      ['browser', '--out'],
      ['browser', 'extra'],
      ['browser', '--age', 'soon'],
      ['browser', '--age'],
    ];
    for (const argv of refusals) check(`refused: ${argv.join(' ')}`, errorsOf(...argv).length > 0, errorsOf(...argv).join('; '));
    check('accepted: browser --terminals 2 --lines 500 --worst 0', errorsOf('browser', '--terminals', '2', '--lines', '500', '--worst', '0').length === 0);
    check('accepted: --age lab and --age real', parseArgs(['browser', '--age', 'lab']).options.age === 'lab' && parseArgs(['browser', '--age', 'real']).options.age === 'real');
    check('bounds: 21 terminals refused', browserBoundsProblem({ terminals: [21] }) !== null);
    check('bounds: 5001 lines refused', browserBoundsProblem({ lines: [5001] }) !== null);
    check('bounds: --worst 100001 refused', browserBoundsProblem({ worst: 100001 }) !== null);
    check('bounds: 20 × 5000 plus 100000 accepted', browserBoundsProblem({ terminals: [1, 8, 20], lines: [5000], worst: 100000 }) === null);
    // The tool itself, end to end: each of these exits 2 before anything starts.
    const self = fileURLToPath(import.meta.url);
    const exits = [
      [],
      ['nonsense'],
      ['selftest', '--rows', '2'],
      ['browser', '--terminals', '21'],
      ['browser', '--worst', '100001'],
      ['node', '--out', path.join(REPO_ROOT, 'out')],
      ['browser', '--out', path.join(REPO_ROOT, '..cache')],
      ['browser', '--age', 'soon'],
    ];
    for (const argv of exits) {
      const r = spawnSync(process.execPath, [self, ...argv], { encoding: 'utf8', timeout: 30000 });
      check(`the tool exits 2: ${argv.join(' ') || '(no arguments)'}`, r.status === 2, `exit ${r.status}: ${(r.stderr || '').split('\n')[0]}`);
    }
    check('agent-browser attach settings are recognised', ['AGENT_BROWSER_AUTO_CONNECT', 'AGENT_BROWSER_PROVIDER', 'AGENT_BROWSER_CDP', 'AGENT_BROWSER_CDP_URL'].every(attachesToBrowser) && !attachesToBrowser('AGENT_BROWSER_ARGS') && !attachesToBrowser('AGENT_BROWSER_SESSION'));
    check('AGENT_BROWSER_CONFIG is an attach setting (R2)', attachesToBrowser('AGENT_BROWSER_CONFIG'));

    // -- agent-browser config files (R2): attach keys found by name, no value printed
    const VALUE = 'selftest-value-that-must-never-be-printed';
    const fixture = (name, text) => {
      const file = path.join(temp, name);
      fs.writeFileSync(file, text, 'utf8');
      return file;
    };
    const flagged = [
      ['autoConnect', fixture('auto.json', JSON.stringify({ autoConnect: VALUE }))],
      ['cdp', fixture('cdp.json', JSON.stringify({ headed: false, cdp: VALUE }))],
      ['provider', fixture('provider.json', JSON.stringify({ provider: VALUE }))],
      ['cdpUrl', fixture('cdpurl.json', JSON.stringify({ cdpUrl: VALUE }))],
    ];
    for (const [key, file] of flagged) {
      const why = configAttachProblem(file);
      check(`config: a "${key}" key is found, by name, and its value never printed`, Boolean(why) && why.includes(key) && !why.includes(VALUE), why ?? 'not found');
    }
    check('config: a file without an attach key passes', configAttachProblem(fixture('plain.json', JSON.stringify({ headed: false, hideScrollbars: VALUE }))) === null);
    check('config: a missing file passes', configAttachProblem(path.join(temp, 'missing.json')) === null);
    const bad = configAttachProblem(fixture('bad.json', `{ "cdp": "${VALUE}"`));
    check('config: an unreadable file is refused, without printing its text', Boolean(bad) && !bad.includes(VALUE), bad ?? 'passed');
    const notObject = configAttachProblem(fixture('array.json', JSON.stringify([VALUE])));
    check('config: a JSON value that is not an object is refused', Boolean(notObject) && !notObject.includes(VALUE), notObject ?? 'passed');
    const defaults = defaultAgentBrowserConfigs('/home/someone', '/work/dir');
    check('config: the default files are ~/.agent-browser/config.json and ./agent-browser.json', defaults[0] === path.join('/home/someone', '.agent-browser', 'config.json') && defaults[1] === path.join('/work/dir', 'agent-browser.json'));
    const own = toolOwnedConfig();
    const ownText = fs.readFileSync(own.file, 'utf8');
    own.remove();
    check('config: the tool-owned config is an empty object, outside the repository, and removed after', ownText.trim() === '{}' && !isInside(REPO_ROOT, path.dirname(own.file)) && !fs.existsSync(own.file));
    // End to end: a project config with an attach key in the working directory makes the tool refuse (exit 2) before any browser starts.
    const project = path.join(temp, 'project');
    fs.mkdirSync(project);
    fs.writeFileSync(path.join(project, 'agent-browser.json'), JSON.stringify({ autoConnect: VALUE }), 'utf8');
    const refusedRun = spawnSync(process.execPath, [self, 'browser', '--terminals', '1', '--lines', '10', '--worst', '0', '--out', path.join(temp, 'out')], { cwd: project, encoding: 'utf8', timeout: 30000 });
    check(
      'the tool refuses (exit 2) with an autoConnect key in ./agent-browser.json, naming the key, not the value',
      refusedRun.status === 2 && /autoConnect/.test(refusedRun.stderr) && !`${refusedRun.stdout}${refusedRun.stderr}`.includes(VALUE),
      `exit ${refusedRun.status}: ${(refusedRun.stderr || '').split('\n')[0]}`
    );

    // -- the reference workload (R1)
    const ref = { terminals: 20, lines: 5000, size: { cols: 160, rows: 40, dpr: 2 } };
    check('R1: 20 × 5000 at 160×40, DPR 2 is the reference workload', isReferenceWorkload(ref));
    check(
      'R1: 2 × 500, 20 × 5000 at DPR 1, and 20 × 5000 at 120 columns are not',
      !isReferenceWorkload({ terminals: 2, lines: 500, size: ref.size }) && !isReferenceWorkload({ ...ref, size: { ...ref.size, dpr: 1 } }) && !isReferenceWorkload({ ...ref, size: { ...ref.size, cols: 120 } })
    );
    check('R1: the line says "indicative only: not the reference workload"', INDICATIVE === 'indicative only: not the reference workload');

    // -- "after A" and the hidden-aged soundness checks, from made-up states
    const state = (name, footprintMB, extra = {}) => ({
      state: name, footprint: footprintMB * MB, footprintSpread: MB, rendererFootprint: footprintMB * MB * 0.25, gpuFootprint: footprintMB * MB * 0.75,
      jsHeapUsed: 10 * MB, heapUsed: 10 * MB, arrayBuffers: 0, rendererRss: MB, gpuRss: MB, gpuStats: { shown: 1, hidden: 0, releasedHidden: 0 }, ...extra,
    });
    const made = [state('baseline', 100), state('hidden-empty', 110), state('visible', 400), state('hidden-webgl', 300), state('hidden-aged', 200), state('hidden-no-gl', 200), state('closed', 105)];
    const dA = deriveRun(made, { terminals: 20, released: 20, webglLive: true, releasedByRule: 20 }).afterA;
    check('after A: footprint hidden-webgl − hidden-aged, in total and per renderer the rule released', dA?.footprint.total === 100 && dA.footprint.perRenderer === 5 && dA.footprint.spread === 2, JSON.stringify(dA?.footprint));
    check('after A: null without the hidden-aged state', deriveRun(made.filter((m) => m.state !== 'hidden-aged'), { terminals: 20, released: 20, webglLive: true }).afterA === null);
    check('after A: no figure when the rule released nothing', deriveRun(made, { terminals: 20, released: 20, webglLive: true, releasedByRule: 0 }).afterA.footprint.total === null);
    const sound = { held: 20, releasedByRule: 20, hiddenAfter: 0, labAfter: 0 };
    check('hidden-aged: a sound aging is no problem', runProblems(made, [], { cols: 160, rows: 40 }, sound).length === 0);
    check('hidden-aged: fewer released by the rule than held is a problem', runProblems(made, [], { cols: 160, rows: 40 }, { ...sound, releasedByRule: 19 }).some((p) => p.includes('released 19 of the 20')));
    check('hidden-aged: a renderer the lab still finds after the rule is a problem', runProblems(made, [], { cols: 160, rows: 40 }, { ...sound, labAfter: 1 }).some((p) => p.includes('hidden-no-gl')));
    check('hidden-aged: a build without the rule is no problem (skipped)', runProblems(made, [], { cols: 160, rows: 40 }, { skipped: 'no rule' }).length === 0);
    check('hidden-aged: another terminal on screen while aged is a problem', runProblems([state('hidden-aged', 1, { gpuStats: { shown: 2 } })], [], { cols: 160, rows: 40 }).length === 1);

    // -- footprint in bytes (N4)
    const fp = parseFootprint('sleep [1]: 64-bit    Footprint: 1032432 B (16384 bytes per page)\n   2097152 B   0 B   0 B   3    IOAccelerator\n');
    check('footprint -f bytes output is read to the byte', fp?.footprint === 1032432 && fp?.graphics === 2097152, JSON.stringify(fp));
    if (process.platform === 'darwin') {
      const d = await spawnSleep();
      const live = footprintOf(d.pid);
      check('footprint -f bytes of a live sleep reads', Number.isInteger(live?.footprint) && live.footprint > 0, `${live?.footprint} bytes`);
    }
  } catch (err) {
    check('the self-test ran to the end', false, err?.stack || String(err));
  } finally {
    restoreLocale();
    for (const child of sleeps) if (alive(child)) child.kill('SIGKILL');
    await Promise.all(sleeps.map((child) => within(gone(child), 5000)));
    fs.rmSync(temp, { recursive: true, force: true });
  }
  const left = sleeps.filter(alive).map((child) => child.pid);
  check('every sleep it started has ended', left.length === 0, left.join(', '));
  process.stdout.write(`\n${failures === 0 ? 'selftest passed' : `selftest FAILED: ${failures} check(s)`}\n`);
  return failures === 0 ? 0 : 1;
}

// ---- Entry -----------------------------------------------------------------

const MODES = ['node', 'browser', 'selftest'];

async function main() {
  const { mode, options, errors, help } = parseArgs(process.argv.slice(2));
  if (help || mode === 'help') {
    process.stdout.write(HELP);
    return 0;
  }
  if (mode === 'selftest' && Object.keys(options).length > 0) errors.push('selftest takes no options');
  if (errors.length > 0 || !MODES.includes(mode)) {
    process.stderr.write(`${[...errors, ...(mode && !MODES.includes(mode) ? [`unknown mode: ${mode}`] : []), ...(mode ? [] : ['no mode given'])].join('\n')}\n\n${HELP}`);
    return 2;
  }
  if (mode === 'selftest') return selftest();
  try {
    outDir(options.out);
  } catch (err) {
    process.stderr.write(`[nexterm-hidden-memory] ${err.message}\n`);
    return 2;
  }
  const bounds = mode === 'browser' ? browserBoundsProblem(options) : null;
  if (bounds) {
    process.stderr.write(`[nexterm-hidden-memory] ${bounds}\n`);
    return 2;
  }
  return mode === 'node' ? runNode(options) : runBrowser(options);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  main().then(
    (code) => process.exit(code),
    (err) => {
      process.stderr.write(`${err?.stack || err}\n`);
      process.exit(1);
    }
  );
}
