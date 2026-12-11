/**
 * Every problem the backend prints goes through `diagnostics::report`
 * (T-20261207-212239-a374, Copy Diagnostics, F2 and AC4).
 *
 * Why: a release build on Windows has no console, and on macOS and Linux
 * stderr reaches a terminal only when the app was started from one, so a
 * bare `eprintln!` is a problem nobody can send. `report()` prints the same
 * `[NexTerm] <message>` line and also keeps it in the in-memory ring that
 * Copy Diagnostics reads. A new bare `eprintln!` in product code would bring
 * the silent kind back, so this scans src-tauri/src and fails on one.
 *
 * Allowed, and nothing else:
 * - `eprintln!` inside a test-only item: one under `#[cfg(test)]` (or any cfg
 *   that is false without `test`, such as `all(test, unix)`), or a `#[test]`
 *   function. Those print "skipping" notes for the person running cargo.
 * - diagnostics.rs's own, in `report()`, which prints through `stderr_line()`.
 * - pty/program_status.rs's, in `debug()`: the opt-in trace behind
 *   NEXTERM_DEBUG_PROGRAM_STATUS=1, with its own prefix, left as it was.
 *
 * The scan works on the source with comments and the insides of string and
 * char literals blanked, so braces and the macro's name inside them count
 * for nothing; test-only items are found by matching their braces. DBS-01
 * runs it on an invented file first, so a broken scanner fails loudly rather
 * than passing everything. CLI crate (src-tauri/cli) is out of scope: it is a
 * separate program whose stderr is the user's terminal.
 *
 * Run 9 (failure-2 §1, the Queen's ruling that free text is not kept where
 * it cannot be made safe): `report(level, area, summary, line)` prints `line`
 * as before and keeps only `summary`, a `&'static str`, in the ring. Rust's
 * types already refuse a formatted value there; DBS-07 also fails on a
 * summary that is not a string literal (a `const` or a variable could hide
 * where the words come from), outside the two log helpers, which forward a
 * `summary: &'static str` whose every caller passes a literal (DBS-05).
 * DBS-04 pins each site's summary exactly and still pins its stderr line,
 * and DBS-08 runs every pinned summary through the report builder.
 */
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, test, assert } from '../e2e/harness/testFramework.js';
import { buildDiagnosticsReport } from '../../src/lib/diagnosticsReport.js';

const SRC = fileURLToPath(new URL('../../src-tauri/src/', import.meta.url));

/** Every .rs file under src-tauri/src, as paths relative to it with `/`. */
function rustFiles(dir = SRC) {
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...rustFiles(full));
    else if (entry.name.endsWith('.rs')) out.push(path.relative(SRC, full).split(path.sep).join('/'));
  }
  return out.sort();
}

const isIdent = (ch) => ch !== undefined && /[A-Za-z0-9_]/.test(ch);

/**
 * `src` twice, each the same length with line breaks kept: `code` with
 * comments and whole string and char literals blanked, `kept` with only the
 * comments blanked (so a literal can still be read at a position `code`
 * found).
 */
export function lexRust(src) {
  const code = src.split('');
  const kept = src.split('');
  const blank = (arr, from, to) => {
    for (let k = from; k < to && k < arr.length; k++) if (arr[k] !== '\n' && arr[k] !== '\r') arr[k] = ' ';
  };
  const n = src.length;
  let i = 0;
  while (i < n) {
    const c = src[i];
    const next = src[i + 1];
    if (c === '/' && next === '/') {
      const nl = src.indexOf('\n', i);
      const end = nl < 0 ? n : nl;
      blank(code, i, end);
      blank(kept, i, end);
      i = end;
      continue;
    }
    if (c === '/' && next === '*') {
      let depth = 1;
      let j = i + 2;
      while (j < n && depth > 0) {
        if (src[j] === '/' && src[j + 1] === '*') { depth++; j += 2; }
        else if (src[j] === '*' && src[j + 1] === '/') { depth--; j += 2; }
        else j++;
      }
      blank(code, i, j);
      blank(kept, i, j);
      i = j;
      continue;
    }
    // Raw strings: r"…", r#"…"#, br"…", cr"…", starting a token.
    if ((c === 'r' || c === 'b' || c === 'c') && !isIdent(src[i - 1])) {
      const r = c === 'r' ? i : i + 1;
      if (src[r] === 'r') {
        let k = r + 1;
        while (src[k] === '#') k++;
        if (src[k] === '"') {
          const close = '"' + '#'.repeat(k - r - 1);
          const end = src.indexOf(close, k + 1);
          const stop = end < 0 ? n : end + close.length;
          blank(code, i, stop);
          i = stop;
          continue;
        }
      }
    }
    if (c === '"') {
      let j = i + 1;
      while (j < n && src[j] !== '"') j += src[j] === '\\' ? 2 : 1;
      blank(code, i, j + 1);
      i = j + 1;
      continue;
    }
    if (c === "'") {
      if (next === '\\') {
        let j = i + 3;
        while (j < n && src[j] !== "'") j++;
        blank(code, i, j + 1);
        i = j + 1;
        continue;
      }
      const cp = src.codePointAt(i + 1);
      const width = cp !== undefined && cp > 0xffff ? 2 : 1;
      if (cp !== undefined && src[i + 1 + width] === "'") {
        blank(code, i, i + 2 + width);
        i += 2 + width;
        continue;
      }
      // A lifetime or a loop label.
    }
    i++;
  }
  return { code: code.join(''), kept: kept.join('') };
}

const OPEN = { '(': ')', '[': ']', '{': '}' };
const CLOSE = new Set([')', ']', '}']);

/** The index of the bracket closing the one at `at` in `code`. */
function matching(code, at) {
  const stack = [];
  for (let k = at; k < code.length; k++) {
    const ch = code[k];
    if (OPEN[ch]) stack.push(OPEN[ch]);
    else if (CLOSE.has(ch)) {
      if (stack.pop() !== ch) throw new Error(`unbalanced ${ch} at ${k}`);
      if (stack.length === 0) return k;
    }
  }
  throw new Error(`no match for ${code[at]} at ${at}`);
}

/**
 * Whether a cfg predicate is false whenever `test` is: `test` counts as
 * false and every other name as unknown, so `all(test, unix)` is test-only
 * and `any(target_os = "linux", test)` is not.
 */
export function testOnlyCfg(predicate) {
  let pos = 0;
  const s = predicate;
  const ws = () => { while (/\s/.test(s[pos] ?? '')) pos++; };
  const parse = () => {
    ws();
    const name = /^[A-Za-z_][A-Za-z0-9_]*/.exec(s.slice(pos))?.[0];
    if (!name) throw new Error(`cannot read cfg(${predicate})`);
    pos += name.length;
    ws();
    if (s[pos] === '(') {
      pos++;
      const args = [];
      ws();
      while (s[pos] !== ')') {
        args.push(parse());
        ws();
        if (s[pos] === ',') pos++;
        ws();
      }
      pos++;
      // null is "unknown": true, false or unknown, as in three-valued logic.
      if (name === 'not') return args[0] === null || args[0] === undefined ? null : !args[0];
      if (name === 'all') return args.some((a) => a === false) ? false : args.every((a) => a === true) ? true : null;
      if (name === 'any') return args.some((a) => a === true) ? true : args.every((a) => a === false) ? false : null;
      return null;
    }
    if (s[pos] === '=') {
      pos++;
      ws();
      // The value was blanked with the literal; skip what is left of it.
      while (pos < s.length && s[pos] !== ',' && s[pos] !== ')') pos++;
      return null;
    }
    return name === 'test' ? false : null;
  };
  return parse() === false;
}

/**
 * [start, end] spans of `code` that are compiled only for tests: each item a
 * test-only cfg or `#[test]` stands on, to its closing brace (or to the `;`
 * or `,` ending an item without a body).
 */
export function testSpans(code, kept) {
  const spans = [];
  const attr = /#\[\s*(cfg\s*\(|(?:tokio::)?test\b)/g;
  let m;
  while ((m = attr.exec(code))) {
    const start = m.index;
    const close = matching(code, start + 1);
    let only;
    if (m[1].startsWith('cfg')) {
      const open = code.indexOf('(', start);
      only = testOnlyCfg(kept.slice(open + 1, matching(code, open)));
    } else {
      only = true;
    }
    if (!only) continue;
    let depth = 0;
    let end = code.length - 1;
    for (let k = close + 1; k < code.length; k++) {
      const ch = code[k];
      if (depth === 0 && ch === '{') { end = matching(code, k); break; }
      if (depth === 0 && (ch === ';' || ch === ',')) {
        if (/^\s*(pub(\([^)]*\))?\s+)?mod\s+\w+\s*$/.test(code.slice(close + 1, k))) {
          throw new Error('a test module in a file of its own: teach this scan to skip that file');
        }
        end = k;
        break;
      }
      if (OPEN[ch]) depth++;
      else if (CLOSE.has(ch)) {
        if (depth === 0) { end = k; break; }
        depth--;
      }
    }
    spans.push([start, end]);
  }
  return spans;
}

const lineOf = (text, at) => text.slice(0, at).split('\n').length;

/** The body span of the first `fn <name>(` in `code`, or null. */
function fnBody(code, name) {
  const m = new RegExp(`\\bfn\\s+${name}\\s*[(<]`).exec(code);
  if (!m) return null;
  const open = code.indexOf('{', m.index);
  return [open, matching(code, open)];
}

/**
 * The top-level arguments of the call whose `(` is at `open`, as `kept`
 * text: split at the commas `code` shows outside any bracket (so a comma in
 * a string literal or a nested call does not count), trimmed, a trailing
 * empty one dropped.
 */
function callArgs(code, kept, open) {
  const close = matching(code, open);
  const args = [];
  let depth = 0;
  let from = open + 1;
  for (let k = open + 1; k < close; k++) {
    const ch = code[k];
    if (OPEN[ch]) depth++;
    else if (CLOSE.has(ch)) depth--;
    else if (ch === ',' && depth === 0) {
      args.push(kept.slice(from, k).trim());
      from = k + 1;
    }
  }
  const last = kept.slice(from, close).trim();
  if (last) args.push(last);
  return args;
}

/** Whether `arg` is one plain string literal and nothing else: no `format!`, no variable, no `concat!`. */
export const isStringLiteral = (arg) => /^"(?:[^"\\]|\\.)*"$/s.test(arg ?? '');

/**
 * What one file holds: the `eprint!`/`eprintln!` calls in product code and
 * in test-only code, and each product `diagnostics::report(` call with its
 * level, area, summary and line arguments as written (run 9: the ring keeps
 * the summary, stderr prints the line).
 */
export function scanFile(src) {
  const { code, kept } = lexRust(src);
  const spans = testSpans(code, kept);
  const inTest = (at) => spans.some(([a, b]) => at >= a && at <= b);
  const prints = { product: [], test: [] };
  for (const m of code.matchAll(/\beprint(?:ln)?!/g)) {
    (inTest(m.index) ? prints.test : prints.product).push({ at: m.index, line: lineOf(src, m.index) });
  }
  const reports = [];
  for (const m of code.matchAll(/\bdiagnostics::report\s*\(/g)) {
    if (inTest(m.index)) {
      reports.push({ at: m.index, line: lineOf(src, m.index), test: true });
      continue;
    }
    const open = m.index + m[0].length - 1;
    const args = callArgs(code, kept, open);
    const level = /^(?:crate::)?(?:diagnostics::)?Level::(\w+)$/.exec(args[0] ?? '');
    const area = /^"([^"]*)"$/.exec(args[1] ?? '');
    reports.push({
      at: m.index,
      line: lineOf(src, m.index),
      test: false,
      args: args.length,
      level: level?.[1] ?? null,
      area: area?.[1] ?? null,
      summary: args[2] ?? null,
      message: args[3] ?? null,
    });
  }
  const logCalls = [];
  for (const m of code.matchAll(/(?<![\w.:])log\s*\(/g)) {
    if (inTest(m.index) || /\bfn\s+$/.test(code.slice(Math.max(0, m.index - 8), m.index))) continue;
    logCalls.push({ at: m.index, line: lineOf(src, m.index), args: callArgs(code, kept, m.index + m[0].length - 1) });
  }
  return { code, prints, reports, logCalls, fnBody: (name) => fnBody(code, name) };
}

/**
 * The product report() calls of one scanned file whose summary is not a
 * string literal, as `file:line summary`. The two log helpers may forward
 * their own `summary` parameter, and only when it is typed `&'static str`.
 */
export function summaryProblems(file, scan, src) {
  const helper = { 'scrollback.rs': 'log', 'agent_history.rs': 'log' }[file];
  const body = helper ? scan.fnBody(helper) : null;
  const typed = helper && new RegExp(`\\bfn\\s+${helper}\\s*\\([^)]*\\bsummary:\\s*&'static\\s+str\\b`).test(src);
  return scan.reports
    .filter((r) => !r.test)
    .filter((r) => {
      if (r.args === 4 && isStringLiteral(r.summary)) return false;
      const forwarded = body && r.at > body[0] && r.at < body[1] && r.args === 4 && r.summary === 'summary' && typed;
      return !forwarded;
    })
    .map((r) => `${file}:${r.line} ${r.summary}`);
}

/**
 * The 24 sites F2 lists, routed in plan task P2, with the level and area each
 * reports at, the fixed summary the ring keeps (run 9, exact) and a piece of
 * the line stderr prints (byte for byte as before; `report()` adds the
 * `[NexTerm] ` prefix back). The two log helpers forward their `summary` and
 * `line`; their callers are pinned in HELPER_CALLERS.
 *
 * Retargeted in run 9 (failure-2 §1): run 2 pinned the message piece alone,
 * because the ring kept the message. Now the ring keeps the summary, so the
 * summary is pinned whole and the message piece is still checked, as the
 * line argument: same strength, one more pin per site.
 */
const ROUTED = [
  ['main.rs', 'Error', 'startup', 'No config directory was found, so the open folder cannot be remembered', 'No config directory, so the open folder cannot be remembered: {e}'],
  ['main.rs', 'Error', 'startup', 'No local data directory was found, so the control API is not available', 'No local data directory, so the control API is not available: {e}'],
  ['power.rs', 'Error', 'power', 'The keep-awake thread could not be started', 'Could not start the keep-awake thread: {e}'],
  ['scrollback.rs', 'Warn', 'scrollback', 'summary', 'line'],
  ['scrollback.rs', 'Warn', 'scrollback', 'The saved scrollback could not be kept out of Time Machine backups', 'The saved scrollback could not be kept out of Time Machine: {why}'],
  ['scrollback.rs', 'Warn', 'scrollback', 'The saved scrollback could not be looked through to keep it under its size cap', 'Could not look through the saved scrollback to keep it under its cap: {e}'],
  ['scrollback.rs', 'Warn', 'scrollback', 'A saved scrollback file could not be deleted to keep the folder under its size cap', 'Could not delete {name} to keep the saved scrollback under its cap: {e}'],
  ['agent_history.rs', 'Warn', 'agent-history', 'summary', 'line'],
  ['commands/app.rs', 'Warn', 'window', 'The page did not answer about unsaved changes in time, so the window was closed anyway', 'The page did not answer about unsaved changes within {ACK_TIMEOUT:?}; closing the window anyway'],
  ['commands/app.rs', 'Warn', 'window', 'The page did not save the scrollback and close the window in time, so it was closed anyway', 'The page did not save the scrollback and close the window in time; closing it anyway'],
  ['commands/app.rs', 'Error', 'window', 'The window could not be closed', 'Could not close the window: {e}'],
  ['commands/app.rs', 'Error', 'window', 'The page could not be asked about unsaved changes', 'Could not ask about unsaved changes: {e}'],
  ['commands/app.rs', 'Warn', 'window', 'The page did not answer about unsaved changes in time, so the app quit anyway', 'The page did not answer about unsaved changes within {ACK_TIMEOUT:?}; quitting anyway'],
  ['commands/app.rs', 'Error', 'window', 'Unsaved changes cannot be checked on quit, because another app delegate answers or there is none', 'Could not ask about unsaved changes on quit: the app delegate already answers applicationShouldTerminate:, or there is none'],
  ['commands/fs.rs', 'Warn', 'folder', 'A folder watcher could not start, so changes made outside the app will not show until the folder is refreshed', '{} is open, but changes made outside the app will not show until it is refreshed: {e}'],
  ['commands/scrollback.rs', 'Warn', 'scrollback', 'No saved scrollback is restored, because the local data folder is not available', 'No saved scrollback is restored: {why}'],
  ['fs/mod.rs', 'Warn', 'folder', 'The open folder could not be written down for the next start', 'Could not remember the open folder: {e}'],
  ['control/cli.rs', 'Warn', 'control', 'The CLI could not be put on the PATH of the terminals', "The CLI is not put on the terminals' PATH ({why}); NEXTERM_CLI is {}"],
  ['control/mod.rs', 'Info', 'control', 'The control API is listening', 'The control API is listening at {}'],
  ['control/mod.rs', 'Error', 'control', 'The control API is not available', 'The control API is not available: {why}'],
  ['control/mod.rs', 'Info', 'control', 'The control API stopped listening', 'The control API stopped listening at {}'],
  ['control/server.rs', 'Error', 'control', 'The control API could not accept a connection', 'The control API could not accept a connection: {e}'],
  ['control/unix.rs', 'Warn', 'control', 'The control API closed a connection from another user', 'The control API closed a connection from another user'],
  ['control/windows.rs', 'Warn', 'control', 'The control API closed a connection from another user', 'The control API closed a connection from another user'],
];

/**
 * Run 9: every product call of the two log helpers, with the summary it
 * passes (exact) and a piece of its stderr line, which is unchanged.
 */
const HELPER_CALLERS = [
  ['scrollback.rs', 'The scrollback folder could not be claimed, so no scrollback is saved or restored until NexTerm is started again', 'No scrollback is saved or restored until NexTerm is started again: {why}'],
  ['scrollback.rs', 'The saved scrollback of a tab is not restored', 'The saved scrollback of {tab_id} is not restored: {why}'],
  ['agent_history.rs', 'A file of the agent session history could not be deleted', 'Could not delete {what} {}: {e}'],
  ['agent_history.rs', 'The agent session history was too large, so some pinned, renamed or grouped entries were dropped from it', 'The agent session history would not fit in {MAX_READ_BYTES} bytes'],
  ['agent_history.rs', 'The agent session history could not be read, so it was moved aside and a new one was started', '{unreadable}; it was moved aside to {aside}, and a new one was started'],
  ['agent_history.rs', 'The agent session history was written by a newer NexTerm, so this one reads it and changes nothing in it', '&why'],
  ['agent_history.rs', 'An unreadable copy of the agent session history could not be deleted', 'Could not delete an unreadable agent session history {}: {e}'],
];

/** Whether report `r` keeps `summary` and prints a line that says `text`. */
const says = (r, summary, text) =>
  text === 'line'
    ? r.summary === 'summary' && r.message === 'line'
    : r.summary === `"${summary}"` && r.message.includes(`"${text}"`);

const FIXTURE = `
fn product() {
    let s = "eprintln!(\\"in a string\\") { unbalanced";
    let c = '{';
    let q = '\\'';
    let r = r#"eprintln!("raw") }"#;
    let b = br"eprintln! }";
    let e = '\\u{1F600}';
    let wide = '😀';
    // eprintln!("a comment")
    /* eprintln!("a block /* nested */ comment") { */
    fn generic<'a>(x: &'a str) -> &'a str { x }
    eprintln!("[NexTerm] bare");
}
#[cfg(all(unix, any(target_os = "linux", test)))]
fn linux_product() { eprintln!("compiled on Linux without test"); }
#[cfg(all(test, unix))]
fn helper() { eprintln!("test-only fn"); }
struct S {
    #[cfg(test)]
    seen: u32,
    other: u32,
}
#[cfg(test)]
mod tests {
    #[test]
    fn t() { eprintln!("skipping"); let c = '}'; }
}
fn after_tests() {
    #[cfg(test)]
    if held() { return; }
    eprint!("after an in-function cfg(test)");
    crate::diagnostics::report(crate::diagnostics::Level::Warn, "area-x", "a fixed, summary", format_args!("said {}, {}", 1, f(2, 3)));
    crate::diagnostics::report(crate::diagnostics::Level::Warn, "area-y", &format!("said {}", 1), "line");
    crate::diagnostics::report(crate::diagnostics::Level::Warn, "area-z", SUMMARY_IN_A_CONST, "line");
    crate::diagnostics::report(crate::diagnostics::Level::Warn, "area-w", concat!("a", "b"), "line");
    crate::diagnostics::report(crate::diagnostics::Level::Warn, "area-v", "three arguments");
}
`;

describe('diagnostics: every backend problem goes through report() (AC4)', () => {
  test('DBS-01: the scan itself, on an invented file: literals, comments, lifetimes and cfg handled', () => {
    const scan = scanFile(FIXTURE);
    const lines = FIXTURE.split('\n');
    const at = (p) => lines[p.line - 1].trim();
    assert.deepEqual(scan.prints.product.map(at), [
      'eprintln!("[NexTerm] bare");',
      'fn linux_product() { eprintln!("compiled on Linux without test"); }',
      'eprint!("after an in-function cfg(test)");',
    ]);
    assert.deepEqual(scan.prints.test.map(at), [
      'fn helper() { eprintln!("test-only fn"); }',
      'fn t() { eprintln!("skipping"); let c = \'}\'; }',
    ]);
    // Run 9: the four arguments, a comma inside the summary literal and inside a nested call not splitting them.
    assert.deepEqual(
      scan.reports.map(({ level, area, summary, message, args, test: t }) => ({ level, area, summary, message, args, test: t })),
      [
        { level: 'Warn', area: 'area-x', summary: '"a fixed, summary"', message: 'format_args!("said {}, {}", 1, f(2, 3))', args: 4, test: false },
        { level: 'Warn', area: 'area-y', summary: '&format!("said {}", 1)', message: '"line"', args: 4, test: false },
        { level: 'Warn', area: 'area-z', summary: 'SUMMARY_IN_A_CONST', message: '"line"', args: 4, test: false },
        { level: 'Warn', area: 'area-w', summary: 'concat!("a", "b")', message: '"line"', args: 4, test: false },
        { level: 'Warn', area: 'area-v', summary: '"three arguments"', message: null, args: 3, test: false },
      ]
    );
    // DBS-07's rule on the invented file: a formatted value, a const, a macro or a missing argument fails.
    assert.deepEqual(
      summaryProblems('invented.rs', scan, FIXTURE).map((p) => p.replace(/^invented\.rs:\d+ /, '')),
      ['&format!("said {}", 1)', 'SUMMARY_IN_A_CONST', 'concat!("a", "b")', '"three arguments"']
    );
    assert.equal(testOnlyCfg('test'), true);
    assert.equal(testOnlyCfg('all(test, windows)'), true);
    assert.equal(testOnlyCfg('not(test)'), false);
    assert.equal(testOnlyCfg('any(windows, test)'), false);
    assert.equal(testOnlyCfg('all(unix, any(target_os = "linux", test))'), false);
    assert.equal(testOnlyCfg('all(not(windows), test)'), true);
  });

  // Read once, by the first case that needs it, so that a scanner that throws
  // fails those cases by name instead of the whole file at import.
  let cached = null;
  const tree = () => {
    if (!cached) {
      const files = rustFiles();
      cached = new Map(files.map((f) => [f, scanFile(readFileSync(path.join(SRC, f), 'utf8').replace(/\r\n/g, '\n'))]));
    }
    return cached;
  };

  test('DBS-02: no bare eprint!/eprintln! in product code outside report() and program_status debug()', () => {
    const scans = tree();
    const files = [...scans.keys()];
    assert.ok(files.length > 20 && files.includes('main.rs') && files.includes('control/mod.rs'), `src-tauri/src read: ${files.length} files`);
    const bare = [];
    for (const [file, scan] of scans) {
      for (const p of scan.prints.product) {
        const allowedIn = { 'diagnostics.rs': 'report', 'pty/program_status.rs': 'debug' }[file];
        const body = allowedIn && scan.fnBody(allowedIn);
        if (body && p.at > body[0] && p.at < body[1]) continue;
        bare.push(`src-tauri/src/${file}:${p.line}`);
      }
    }
    assert.deepEqual(
      bare,
      [],
      'product code prints a problem nobody can send: use crate::diagnostics::report(level, area, message), ' +
        'which prints the same "[NexTerm] <message>" line and keeps it for Copy Diagnostics'
    );
  });

  test('DBS-03: report() prints through stderr_line(); program_status debug() keeps its own opt-in trace', () => {
    const scans = tree();
    const diag = scans.get('diagnostics.rs');
    const [a, b] = diag.fnBody('report');
    const inReport = diag.prints.product.filter((p) => p.at > a && p.at < b);
    assert.equal(inReport.length, 1, 'one eprintln! in report()');
    assert.equal(diag.prints.product.length, 1, 'and none elsewhere in diagnostics.rs');
    // Retargeted in run 9 (failure-2 §1): stderr prints `line`, and the ring is pushed `summary` and nothing else. Still exact.
    const own = readFileSync(path.join(SRC, 'diagnostics.rs'), 'utf8').replace(/\r\n/g, '\n');
    const reportFn = own.slice(a, b);
    assert.ok(/eprintln!\("\{\}",\s*stderr_line\(line\)\);/.test(reportFn), reportFn);
    assert.ok(/RING\.lock\(\)\.push\(now_ms\(\), level, area, summary\);/.test(reportFn), reportFn);
    assert.ok(own.includes("pub fn report(level: Level, area: &'static str, summary: &'static str, line: impl Display) {"), 'the summary is typed &\'static str');
    assert.ok(/\n {4}fn push\(/.test(own) && !/pub(\([^)]*\))? fn push\(/.test(own), 'Ring::push is private: report() and the panic hook are the only ways in');

    const status = scans.get('pty/program_status.rs');
    const [c, d] = status.fnBody('debug');
    assert.deepEqual(status.prints.product.map((p) => p.at > c && p.at < d), [true], 'one eprintln!, in debug()');
    const source = readFileSync(path.join(SRC, 'pty/program_status.rs'), 'utf8');
    assert.ok(source.includes('eprintln!("[NexTerm program-status] {} {}", chrono::Utc::now()'), 'the trace line is as it was');
    assert.ok(source.includes('std::env::var_os("NEXTERM_DEBUG_PROGRAM_STATUS").is_some_and(|v| v == "1")'), 'and still opt-in');
  });

  test('DBS-04: the 24 sites of F2 report at their level and area, with their fixed summary and their stderr line', () => {
    const scans = tree();
    const product = [...scans].flatMap(([file, scan]) =>
      scan.reports.filter((r) => !r.test && file !== 'diagnostics.rs').map((r) => ({ file, ...r }))
    );
    const missing = [];
    const used = new Set();
    for (const [file, level, area, summary, text] of ROUTED) {
      const hit = product.find((r) => !used.has(r) && r.file === file && r.level === level && r.area === area && says(r, summary, text));
      if (hit) used.add(hit);
      else missing.push(`${file}: ${level} ${area} ${summary} | ${text}`);
    }
    assert.deepEqual(missing, [], 'a routed site was reverted, or its level, area, summary or line changed');
    assert.equal(used.size, 24);
    assert.equal(product.length, 24, 'and no report() site beyond them');
    for (const r of product) {
      assert.ok(['Error', 'Warn', 'Info'].includes(r.level), `${r.file}:${r.line} level ${r.level}`);
      assert.ok(/^[a-z][a-z-]*$/.test(r.area ?? ''), `${r.file}:${r.line} area is one lower-case word: ${r.area}`);
      assert.ok(r.message && !/"\[NexTerm\]/.test(r.message), `${r.file}:${r.line}: report() adds the [NexTerm] prefix itself`);
    }
  });

  test('DBS-05: the two log helpers report and the scrollback one still counts LOGGED; every caller passes a literal summary', () => {
    const scans = tree();
    const scroll = scans.get('scrollback.rs');
    const [a, b] = scroll.fnBody('log');
    const source = readFileSync(path.join(SRC, 'scrollback.rs'), 'utf8').replace(/\r\n/g, '\n');
    const body = source.slice(a, b);
    // Retargeted in run 9 (failure-2 §1): the helpers forward `summary` to the ring and `line` to stderr. Still exact.
    assert.ok(scroll.reports.some((r) => r.at > a && r.at < b && r.summary === 'summary' && r.message === 'line'), body);
    assert.ok(body.includes('LOGGED.lock()'), `the helper still counts its lines: ${body}`);
    assert.ok(source.includes("fn log(base: &Path, summary: &'static str, line: &str) {"), 'scrollback log() takes a static summary');
    const history = scans.get('agent_history.rs');
    const [c, d] = history.fnBody('log');
    assert.ok(history.reports.some((r) => r.at > c && r.at < d && r.summary === 'summary' && r.message === 'line'));
    const historySource = readFileSync(path.join(SRC, 'agent_history.rs'), 'utf8');
    assert.ok(historySource.includes("fn log(summary: &'static str, line: &str) {"), 'agent_history log() takes a static summary');

    // Run 9: every product caller passes a string literal as its summary (exact), and its stderr line is as it was.
    const calls = [
      ...scroll.logCalls.map((c) => ({ file: 'scrollback.rs', summary: c.args[1], line: c.args[2], n: c.args.length, at: c.line })),
      ...history.logCalls.map((c) => ({ file: 'agent_history.rs', summary: c.args[0], line: c.args[1], n: c.args.length, at: c.line })),
    ];
    const notLiteral = calls.filter((c) => !isStringLiteral(c.summary) || c.n !== (c.file === 'scrollback.rs' ? 3 : 2));
    assert.deepEqual(notLiteral.map((c) => `${c.file}:${c.at} ${c.summary}`), [], 'a log() caller passes a summary that is not a string literal');
    const missing = [];
    const used = new Set();
    for (const [file, summary, text] of HELPER_CALLERS) {
      const hit = calls.find((c) => !used.has(c) && c.file === file && c.summary === `"${summary}"` && c.line.includes(text));
      if (hit) used.add(hit);
      else missing.push(`${file}: ${summary} | ${text}`);
    }
    assert.deepEqual(missing, [], 'a log() caller changed its summary or its line');
    assert.equal(calls.length, HELPER_CALLERS.length, `every caller pinned: ${calls.map((c) => `${c.file}:${c.at}`).join(', ')}`);
  });

  test('DBS-06: the test-only eprintln! notes are left as they were, and seen by the scan', () => {
    const scans = tree();
    const testPrints = [...scans.values()].reduce((sum, s) => sum + s.prints.test.length, 0);
    // F2 counted 33 at the time; a floor, so that a scan that stopped seeing
    // test modules fails here instead of passing DBS-02 by accident.
    assert.ok(testPrints >= 33, `test-only eprintln! found: ${testPrints}`);
    const inTests = [...scans]
      .filter(([file]) => file !== 'diagnostics.rs')
      .flatMap(([file, s]) => s.reports.filter((r) => r.test).map((r) => `${file}:${r.line}`));
    assert.deepEqual(inTests, [], "a test's skip note is for the person running cargo, not for the app's ring");
  });

  test('DBS-07: every product report() passes a string literal as its summary; only the two log helpers forward a typed &\'static str (failure-2 §1)', () => {
    const scans = tree();
    const problems = [];
    let checked = 0;
    for (const [file, scan] of scans) {
      if (file === 'diagnostics.rs') continue;
      const src = readFileSync(path.join(SRC, file), 'utf8').replace(/\r\n/g, '\n');
      problems.push(...summaryProblems(file, scan, src));
      checked += scan.reports.filter((r) => !r.test).length;
      // A `use` of report under another name would hide a call from this scan.
      if (/\bdiagnostics::(?:\{[^}]*\breport\b|report\s*(?:;|as\b))/.test(scan.code)) problems.push(`${file}: imports report() under its own name`);
    }
    assert.equal(checked, 24, 'the 24 sites were read');
    assert.deepEqual(problems, [], 'a report() summary must be fixed words in a string literal: the ring keeps it, and only it');
  });

  test('DBS-08: every pinned summary reaches the report word for word, and no stderr line template does (the fs.rs folder site among them)', () => {
    const summaries = [...ROUTED.filter(([, , , summary]) => summary !== 'summary'), ...HELPER_CALLERS.map(([file, summary]) => [file, 'Warn', file === 'scrollback.rs' ? 'scrollback' : 'agent-history', summary])];
    const entries = summaries.map(([, level, area, summary], i) => ({ seq: i + 1, time_ms: 1_765_000_000_000 + i, level: level.toLowerCase(), area, message: summary, repeat: 1 }));
    const report = buildDiagnosticsReport({
      snapshot: { entries, dropped: 0, app_version: '0.41.0', debug_build: false, os: { name: 'macOS', version: '15.2', build: '24C101', arch: 'aarch64', kernel: null }, webview: null, mask: { home_dirs: ['/Users/example'], user_names: ['example'], host_name: 'example-host' } },
      mask: {},
    });
    const listed = report.split('== Backend problems')[1].split('== Page problems')[0];
    for (const [, level, area, summary] of summaries) {
      assert.ok(listed.includes(` ${level.toLowerCase()} [${area}] ${summary}\n`), `${area}: "${summary}" kept word for word:\n${listed}`);
    }
    assert.equal(new Set(summaries.map(([, , , summary]) => summary)).size, summaries.length - 1, 'one summary per site; the two "another user" sites (unix, windows) share theirs');
    for (const [, , , , text] of ROUTED) {
      const template = text.replace(/\{[^}]*\}/g, '').split(/[:;()]/).map((piece) => piece.trim()).filter((piece) => piece.length > 12);
      for (const piece of template) {
        if (summaries.some(([, , , summary]) => summary.includes(piece))) continue;
        assert.ok(!listed.includes(piece), `the stderr wording "${piece}" is not in the report`);
      }
    }
    assert.ok(!listed.includes(' is open, but changes made outside'), 'the folder site lists its summary, never its stderr line');
  });
});
