/**
 * The 1.0 compatibility contract, pinned to the code (T-20261219-224308-3eaa,
 * plan step P7; CC-*).
 *
 * docs/guide/compatibility.md tells the authors of scripts, hooks and other
 * programs what stays the same in every 1.x release (human decisions Q1 and
 * Q2 of that task): nexterm-cli's commands, flags and exit codes; the control
 * API's version, variables, keys and error codes; OSC 7501's answer, keys,
 * values and body limit; the settings' SCHEMA_VERSION; and the format of
 * .nexterm/commands.json. A promise written on a page drifts from the code
 * quietly. This file reads both and fails when they disagree, so neither side
 * changes without someone looking at the other.
 *
 * Values are found in the code by pattern, never by line number: the page's
 * `path:line` citations move with the code, and are only checked to name
 * files that exist. A pattern that no longer matches is a failure of its own
 * ("found 0 times"), never a pass.
 *
 * - CC-01: nexterm-cli's commands (args.rs COMMANDS, then guide and help),
 *   in order, are the rows of the page's command table, and each command's
 *   long flags in its usage (usage.rs) are the flags of its row.
 * - CC-02: the exit codes: usage.rs's "Exit status:" list, main.rs's `exit`
 *   module and the page's table are the same codes, 0 to 8 among them; each
 *   row says what usage.rs says (its first words), and 6 to 8 are `wait`'s.
 * - CC-03: the control API: the protocol version in both crates, in the
 *   page's heading and in its examples; the request's keys (KEYS) and the
 *   answers' (Answered, Refused, ErrorBody) as the examples have them, in
 *   order; the commands (Command::name) as the page lists them; the two
 *   variables (control/mod.rs, and what the CLI's main.rs reads) as the
 *   page's table.
 * - CC-04: the error codes (Code::as_str), in order, and what nexterm-cli
 *   exits for each (cli/src/protocol.rs exit_code_for, main.rs exit) as the
 *   page's table.
 * - CC-05: OSC 7501: QUERY_REPLY byte for byte as the page writes it, its
 *   states and kinds STATES and KINDS; the keys parse_body reads and the
 *   state (clear too) and kind values as the page's key table;
 *   MAX_BODY_BYTES as the page says it.
 * - CC-06: SCHEMA_VERSION (persistence.js) as the page says it, and the page
 *   keeps Q2's promise that an upgrade within 1.x keeps the settings — a
 *   change of the number must ship a migration, and fails here until the
 *   page is looked at; FORMAT_VERSION and the three key sets
 *   (projectCommands.js) as the page's commands.json section.
 * - CC-07: the page's shape: "From 1.0 on" said up front, the five stable
 *   sections, the unstable list naming what Q1 made unstable, no storage key
 *   name in the stable part, every cited path a file of the repository, and
 *   README.md and control-nexterm-from-a-terminal.md linking the page. Also
 *   (T-20261220-192319-d037, F-A6..F-A8): the OSC 7501 sizes and how often
 *   `wait` asks for `list` are said to be today's values, and the unstable
 *   limits name both; the control API says that an earlier 1.x refuses a key
 *   a later 1.x adds; Saved settings says that a renamed key or a changed
 *   type needs a migration and names CC-08. And (T-20261223-114647-7593,
 *   F-C5, F-C6): a request refused before its args' keys are checked gets
 *   that refusal's code; the stable part has the format of
 *   `wait --timeout` but not its longest value, which is among the unstable
 *   limits and is args.rs's MAX_WAIT_TIMEOUT.
 * - CC-08: SETTINGS_DEFAULTS (settingsStore.js), imported: every key and the
 *   kind of its value (boolean, number, string, array, object) are the
 *   pinned 1.0 shape, SETTINGS_SHAPE. loadSettings reads a saved value only
 *   under a key it knows and of the default's type, so a renamed or removed
 *   key, or a changed type, loses what users saved unless a migration ships
 *   in the same release; a new key only has to be pinned. The comparison is
 *   run on changed copies too, each change with its own message.
 * - CC-90: the checks on the real page and code with one value changed in
 *   memory, on the page's side or the code's: each change is reported, under
 *   the area it belongs to.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, test, assert } from '../e2e/harness/testFramework.js';
import { SETTINGS_DEFAULTS } from '../../src/stores/settingsStore.js';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));

/** The page and the code it promises about, repository-relative. */
export const FILES = Object.freeze({
  page: 'docs/guide/compatibility.md',
  args: 'src-tauri/cli/src/args.rs',
  usage: 'src-tauri/cli/src/usage.rs',
  cliMain: 'src-tauri/cli/src/main.rs',
  cliProtocol: 'src-tauri/cli/src/protocol.rs',
  protocol: 'src-tauri/src/control/protocol.rs',
  control: 'src-tauri/src/control/mod.rs',
  programStatus: 'src-tauri/src/pty/program_status.rs',
  persistence: 'src/lib/persistence.js',
  projectCommands: 'src/lib/projectCommands.js',
});

/** A file of the repository as text, CRLF made LF (a Windows checkout has CRLF). */
const disk = (rel) => readFileSync(join(ROOT, ...rel.split('/')), 'utf8').replace(/\r\n/g, '\n');

// ---------------------------------------------------------------------------
// Readers

/** The one match of `re` in `text`; throws, naming `what`, when there is none or more. */
function one(text, re, what) {
  const flags = re.flags.includes('g') ? re.flags : `${re.flags}g`;
  const all = [...text.matchAll(new RegExp(re.source, flags))];
  if (all.length !== 1) throw new Error(`${what}: found ${all.length} times, expected once`);
  return all[0];
}

/** The quoted strings of a Rust or JavaScript list: "a", 'b'. */
function strings(list) {
  return [...list.matchAll(/"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)'/g)].map((m) => m[1] ?? m[2]);
}

/** `list`, or a throw when it is empty: a reader that finds nothing checks nothing. */
function some(list, what) {
  if (list.length === 0) throw new Error(`${what}: none found`);
  return list;
}

/** A Rust byte string's content, its escapes read. */
function rustBytes(literal) {
  const named = { '\\': '\\', '"': '"', n: '\n', r: '\r', t: '\t', 0: '\0' };
  return literal.replace(/\\(x[0-9a-fA-F]{2}|[\\"nrt0])/g, (_, e) => (e[0] === 'x' ? String.fromCharCode(parseInt(e.slice(1), 16)) : named[e]));
}

/** What the page writes as printf does: \e is ESC, \a is BEL, \\ is \. */
function printfBytes(text) {
  return text.replace(/\\(e|a|\\)/g, (_, c) => ({ e: '\x1b', a: '\x07', '\\': '\\' })[c]);
}

/** Line breaks and runs of spaces made one space, so a phrase may wrap. */
const flat = (text) => text.replace(/\s+/g, ' ');

/** The backticked words of a table cell or a sentence. */
const ticks = (text) => [...text.matchAll(/`([^`]+)`/g)].map((m) => m[1]);

/**
 * The text under `heading` (a whole line such as '## Stable from 1.0') up
 * to the next heading of its level or higher; lines in fenced blocks are no
 * headings. Throws when the heading is not there exactly once.
 */
function section(text, heading) {
  const lines = text.split('\n');
  const level = /^#+/.exec(heading)[0].length;
  const at = lines.flatMap((line, i) => (line === heading ? [i] : []));
  if (at.length !== 1) throw new Error(`the page has ${at.length} "${heading}", expected 1`);
  let fence = false;
  let end = lines.length;
  for (let i = at[0] + 1; i < lines.length; i += 1) {
    if (/^\s*(```|~~~)/.test(lines[i])) fence = !fence;
    const m = fence ? null : /^(#{1,6}) /.exec(lines[i]);
    if (m && m[1].length <= level) {
      end = i;
      break;
    }
  }
  return lines.slice(at[0] + 1, end).join('\n');
}

/** The rows of the one table whose header line starts with `header`, each a list of trimmed cells. */
function tableRows(text, header) {
  const lines = text.split('\n');
  const at = lines.flatMap((line, i) => (line.startsWith(header) ? [i] : []));
  if (at.length !== 1) throw new Error(`the page has ${at.length} tables headed "${header}", expected 1`);
  const rows = [];
  for (let i = at[0] + 2; i < lines.length && lines[i].startsWith('|'); i += 1) {
    rows.push(lines[i].replace(/^\||\|$/g, '').split('|').map((cell) => cell.trim()));
  }
  return some(rows, `the table headed "${header}"`);
}

/** [] when `page` and `code` are the same, else the one line that says how they differ. */
function differ(what, page, code) {
  return JSON.stringify(page) === JSON.stringify(code)
    ? []
    : [`${what}: the page has ${JSON.stringify(page)}, the code ${JSON.stringify(code)}`];
}

const sorted = (list) => [...list].sort();

/** The page's stable part: everything under "## Stable from 1.0". */
const stableOf = (read) => section(read(FILES.page), '## Stable from 1.0');

// ---------------------------------------------------------------------------
// The code's side

/** nexterm-cli's commands: COMMANDS in order, then guide and help, which parse() answers before it. */
function cliCommands(args) {
  const listed = some(strings(one(args, /pub const COMMANDS: &\[&str\] = &\[([^\]]*)\];/, 'args.rs: COMMANDS')[1]), 'args.rs: COMMANDS');
  return [...listed, ...['guide', 'help'].filter((name) => args.includes(`if name == "${name}" {`))];
}

/** The long flags in a command's usage (usage.rs, `command`), sorted. */
function usageFlags(usage, cmd) {
  const literal = one(usage, new RegExp(`\\n\\s*"${cmd}" => \\(\\s*"((?:[^"\\\\]|\\\\[\\s\\S])*)"`), `usage.rs: the usage of ${cmd}`)[1];
  return sorted(new Set(literal.match(/--[a-z][a-z-]*/g) ?? []));
}

/** usage.rs's "Exit status:" list: [{ code, meaning }], a meaning's continued lines joined. */
function usageExits(usage) {
  const start = usage.indexOf('Exit status:\n');
  if (start < 0) throw new Error('usage.rs: no "Exit status:" list');
  const block = usage.slice(start + 'Exit status:\n'.length, usage.indexOf('";', start));
  const rows = [];
  for (const line of block.split('\n')) {
    const entry = /^ {2}(\d+) {2}(.*)$/.exec(line);
    if (entry) rows.push({ code: Number(entry[1]), meaning: entry[2] });
    else if (/^ {5}\S/.test(line) && rows.length > 0) rows[rows.length - 1].meaning += ` ${line.trim()}`;
  }
  return some(rows, 'usage.rs: the "Exit status:" list');
}

/** main.rs's `exit` module: { NAME: code }. */
function exitConsts(main) {
  const body = one(main, /pub mod exit \{([\s\S]*?)\n\}/, 'cli/src/main.rs: the exit module')[1];
  const pairs = some([...body.matchAll(/pub const ([A-Z_]+): u8 = (\d+);/g)], 'cli/src/main.rs: the exit codes');
  return Object.fromEntries(pairs.map((m) => [m[1], Number(m[2])]));
}

/** What usage.rs's meaning starts with: `wait: ` taken off, up to the first , ; ( or :, lower case. */
function gist(meaning) {
  return meaning.replace(/^wait: /, '').split(/[,;(:]/)[0].trim().toLowerCase();
}

/** The strings a `match self` arm list maps to, in the body of `pub fn <name>(self) -> &'static str`. */
function arms(protocol, name, arm) {
  const body = one(protocol, new RegExp(`pub fn ${name}\\(self\\) -> &'static str \\{([\\s\\S]*?)\\n {4}\\}`), `control/protocol.rs: ${name}`)[1];
  return some([...body.matchAll(arm)].map((m) => m[1]), `control/protocol.rs: the arms of ${name}`);
}

/** A serialised struct's field names, in order. */
function fieldsOf(protocol, name) {
  const body = one(protocol, new RegExp(`struct ${name}<'a> \\{([^}]*)\\}`), `control/protocol.rs: struct ${name}`)[1];
  return some([...body.matchAll(/^\s*(\w+):/gm)].map((m) => m[1]), `control/protocol.rs: the fields of ${name}`);
}

/** cli/src/protocol.rs exit_code_for, as a function of the code, with main.rs's numbers. */
function exitFor(cliProtocol, exits) {
  const body = one(cliProtocol, /pub fn exit_code_for\(code: &str\) -> u8 \{([\s\S]*?)\n\}/, 'cli/src/protocol.rs: exit_code_for')[1];
  const number = (name) => {
    if (!(name in exits)) throw new Error(`cli/src/protocol.rs: exit::${name} is not in main.rs's exit module`);
    return exits[name];
  };
  const map = new Map();
  for (const m of body.matchAll(/^\s*((?:"[a-z_]+"\s*\|\s*)*"[a-z_]+")\s*=>\s*exit::([A-Z_]+),/gm)) {
    for (const code of strings(m[1])) map.set(code, number(m[2]));
  }
  const fallback = number(one(body, /\b_ => exit::([A-Z_]+)/, 'cli/src/protocol.rs: exit_code_for\'s fallback')[1]);
  return (code) => (map.has(code) ? map.get(code) : fallback);
}

// ---------------------------------------------------------------------------
// The checks, one area each: each returns the disagreements it found.

/** CC-01: nexterm-cli's commands and their flags. */
function commandsArea(read) {
  const cli = section(stableOf(read), '### nexterm-cli');
  const rows = tableRows(cli, '| Command | Flags and arguments |');
  const pageCommands = rows.map((row) => ticks(row[0])[0] ?? row[0]);
  const codeCommands = cliCommands(read(FILES.args));
  const out = differ('the commands, in order', pageCommands, codeCommands);
  const usage = read(FILES.usage);
  for (const cmd of codeCommands) {
    const row = rows.find((r) => ticks(r[0])[0] === cmd);
    if (!row) continue;
    const pageFlags = sorted(new Set(row[1].match(/--[a-z][a-z-]*/g) ?? []));
    // guide and help take a word, no flag; usage.rs has no usage for them.
    const codeFlags = cmd === 'guide' || cmd === 'help' ? [] : usageFlags(usage, cmd);
    out.push(...differ(`the flags of ${cmd}`, pageFlags, codeFlags));
  }
  return out;
}

/** CC-02: the exit codes. */
function exitCodesArea(read) {
  const cli = section(stableOf(read), '### nexterm-cli');
  const pageRows = tableRows(cli, '| Exit code | Meaning |').map(([code, meaning]) => ({ code: Number(code), meaning }));
  const usageRows = usageExits(read(FILES.usage));
  const codes = usageRows.map((r) => r.code);
  const out = differ('the exit codes, in order', pageRows.map((r) => r.code), codes);
  const consts = Object.values(exitConsts(read(FILES.cliMain))).sort((a, b) => a - b);
  if (JSON.stringify(consts) !== JSON.stringify(codes)) {
    out.push(`main.rs's exit module has ${JSON.stringify(consts)}, usage.rs's list ${JSON.stringify(codes)}`);
  }
  for (let code = 0; code <= 8; code += 1) {
    if (!codes.includes(code)) out.push(`exit ${code} is gone from usage.rs: exit codes 0 to 8 are stable from 1.0`);
  }
  for (const u of usageRows) {
    const p = pageRows.find((r) => r.code === u.code);
    if (!p) continue;
    if (!p.meaning.replace(/`/g, '').toLowerCase().includes(gist(u.meaning))) {
      out.push(`exit ${u.code}: usage.rs says "${u.meaning}", the page "${p.meaning}"`);
    }
    const forWait = u.meaning.startsWith('wait: ');
    if (forWait !== p.meaning.includes('`wait`')) {
      out.push(`exit ${u.code}: ${forWait ? 'usage.rs gives it to wait alone and the page does not' : 'the page gives it to wait alone and usage.rs does not'}`);
    }
  }
  return out;
}

/** CC-03: the control API's version, keys, commands and variables. */
function controlApiArea(read) {
  const stable = stableOf(read);
  const protocol = read(FILES.protocol);
  const version = Number(one(protocol, /pub const VERSION: u64 = (\d+);/, 'control/protocol.rs: VERSION')[1]);
  const cliVersion = Number(one(read(FILES.cliProtocol), /pub const VERSION: u64 = (\d+);/, 'cli/src/protocol.rs: VERSION')[1]);
  const pageVersion = Number(one(stable, /^### Control API v(\d+)$/m, 'the page: the "### Control API v<N>" heading')[1]);
  const out = [
    ...differ('the protocol version in the heading', pageVersion, version),
    ...differ('the protocol version nexterm-cli speaks', cliVersion, version),
  ];
  const api = section(stable, `### Control API v${pageVersion}`);

  // The request, an answer that worked and one that did not.
  const block = one(api, /```json\n([\s\S]*?)\n```/, 'the page: the request and answer examples')[1];
  const lines = block.split('\n');
  if (lines.length !== 3) return [...out, `the examples are ${lines.length} lines, expected 3: a request, an answer, a failure`];
  const [request, answer, failure] = lines.map((line) => JSON.parse(line));
  const keys = some(strings(one(protocol, /const KEYS: \[&str; \d+\] = \[([^\]]*)\];/, 'control/protocol.rs: KEYS')[1]), 'control/protocol.rs: KEYS');
  out.push(
    ...differ('the request\'s keys', Object.keys(request), keys),
    ...differ('the answer\'s keys', Object.keys(answer), fieldsOf(protocol, 'Answered')),
    ...differ('the failure\'s keys', Object.keys(failure), fieldsOf(protocol, 'Refused')),
    ...differ('the failure\'s error keys', Object.keys(failure.error ?? {}), fieldsOf(protocol, 'ErrorBody')),
    ...differ('the examples\' v', [request.v, answer.v, failure.v], [version, version, version]),
    ...differ('the examples\' ok', [answer.ok, failure.ok], [true, false]),
  );

  // The commands.
  const commands = arms(protocol, 'name', /Command::\w+ => "([a-z-]+)"/g);
  const listed = ticks(one(flat(api), /\*\*Commands\.\*\* `cmd` is one of (.*?) \(`/, 'the page: "**Commands.** `cmd` is one of … (`<source>`)"')[1]);
  out.push(...differ('the control API\'s commands, in order', listed, commands));

  // The variables.
  const control = read(FILES.control);
  const address = one(control, /pub const ENV_ADDRESS: &str = "([A-Z_]+)";/, 'control/mod.rs: ENV_ADDRESS')[1];
  const token = one(control, /pub const ENV_TOKEN: &str = "([A-Z_]+)";/, 'control/mod.rs: ENV_TOKEN')[1];
  const vars = tableRows(api, '| Variable | What it holds |').map((row) => ticks(row[0])[0] ?? row[0]);
  const cliReads = [...read(FILES.cliMain).matchAll(/std::env::var_os\("([A-Z_]+)"\)/g)].map((m) => m[1]);
  out.push(
    ...differ('the variables', vars, [address, token]),
    ...differ('the variables nexterm-cli reads (cli/src/main.rs)', cliReads, [address, token]),
  );
  return out;
}

/** CC-04: the error codes and nexterm-cli's exit for each. */
function errorCodesArea(read) {
  const api = section(stableOf(read), `### Control API v${Number(one(stableOf(read), /^### Control API v(\d+)$/m, 'the page: the "### Control API v<N>" heading')[1])}`);
  const rows = tableRows(api, '| `error.code` |');
  const codes = arms(read(FILES.protocol), 'as_str', /Code::\w+ => "([a-z_]+)"/g);
  const exitOf = exitFor(read(FILES.cliProtocol), exitConsts(read(FILES.cliMain)));
  return [
    ...differ('the error codes, in order', rows.map((row) => ticks(row[0])[0] ?? row[0]), codes),
    ...differ(
      'nexterm-cli\'s exit for each error code',
      rows.map((row) => [ticks(row[0])[0], Number(row[row.length - 1])]),
      codes.map((code) => [code, exitOf(code)]),
    ),
  ];
}

/** CC-05: OSC 7501. */
function osc7501Area(read) {
  const osc = section(stableOf(read), '### OSC 7501');
  const ps = read(FILES.programStatus);
  const reply = rustBytes(one(ps, /pub const QUERY_REPLY: &\[u8\] = b"((?:[^"\\]|\\.)*)";/, 'program_status.rs: QUERY_REPLY')[1]);
  const states = some(strings(one(ps, /const STATES: \[&str; \d+\] = \[([^\]]*)\];/, 'program_status.rs: STATES')[1]), 'program_status.rs: STATES');
  const kinds = some(strings(one(ps, /const KINDS: \[&str; \d+\] = \[([^\]]*)\];/, 'program_status.rs: KINDS')[1]), 'program_status.rs: KINDS');
  const maxBody = Number(one(ps, /pub const MAX_BODY_BYTES: usize = (\d+);/, 'program_status.rs: MAX_BODY_BYTES')[1]);
  const parseBody = one(ps, /pub fn parse_body\(body: &\[u8\]\) -> Option<Message> \{([\s\S]*?)\n\}/, 'program_status.rs: parse_body')[1];
  const reportKeys = some([...parseBody.matchAll(/"([a-z]+)" => \w+ = Some\(/g)].map((m) => m[1]), 'program_status.rs: the keys parse_body reads');
  const reportStates = /"clear" => "clear"/.test(parseBody) ? [...states, 'clear'] : states;

  const listOf = (text, key) => (new RegExp(`${key}=([a-z,]*)`).exec(text)?.[1] ?? '').split(',').filter(Boolean);
  const pageReply = printfBytes(one(osc, /`(\\e\]7501;\?:[^`]*)`/, 'the page: the answer to the probe (`\\e]7501;?:…`)')[1]);
  const out = [
    ...differ('the answer to the probe, byte for byte', pageReply, reply),
    ...differ('the states the answer names', listOf(pageReply, 'states'), states),
    ...differ('the kinds the answer names', listOf(pageReply, 'kinds'), kinds),
  ];
  // The code against itself: the answer names what parse_body takes.
  if (JSON.stringify(listOf(reply, 'states')) !== JSON.stringify(states) || JSON.stringify(listOf(reply, 'kinds')) !== JSON.stringify(kinds)) {
    out.push(`program_status.rs: QUERY_REPLY names ${JSON.stringify([listOf(reply, 'states'), listOf(reply, 'kinds')])}, STATES and KINDS are ${JSON.stringify([states, kinds])}`);
  }

  const rows = tableRows(osc, '| Key | Values |');
  const keyOf = (row) => ticks(row[0])[0] ?? row[0];
  // The values follow the cell's colon ("with `blocked` only: `permission`, …").
  const valuesOf = (key) => ticks((rows.find((row) => keyOf(row) === key)?.[1] ?? '').split(': ').slice(1).join(': '));
  out.push(
    ...differ('the report\'s keys, sorted', sorted(rows.map(keyOf)), sorted(reportKeys)),
    ...differ('the values of state', valuesOf('state'), reportStates),
    ...differ('the values of kind', valuesOf('kind'), kinds),
    ...differ('the body limit', Number(one(flat(osc), /at most (\d+) bytes \(`MAX_BODY_BYTES`\)/, 'the page: "at most <N> bytes (`MAX_BODY_BYTES`)"')[1]), maxBody),
  );
  return out;
}

/** CC-06, settings: SCHEMA_VERSION and Q2's promise. */
function savedSettingsArea(read) {
  const settings = flat(section(stableOf(read), '### Saved settings'));
  const schema = Number(one(read(FILES.persistence), /export const SCHEMA_VERSION = (\d+);/, 'persistence.js: SCHEMA_VERSION')[1]);
  const page = Number(one(settings, /`SCHEMA_VERSION = (\d+)`/, 'the page: "`SCHEMA_VERSION = <N>`"')[1]);
  const out = [];
  if (page !== schema) {
    out.push(
      `SCHEMA_VERSION is ${schema} in src/lib/persistence.js and ${page} on the page. Settings saved under another version are not read, ` +
        'and the page promises that an upgrade within 1.x keeps them (Q2): a release that changes the number must carry the saved settings over ' +
        '(a migration) in the same release. Check that it does, then put the new number on the page.'
    );
  }
  if (!/an upgrade to a later 1\.x release keeps your settings/.test(settings)) {
    out.push('the page no longer promises that an upgrade to a later 1.x release keeps your settings (Q2)');
  }
  if (!/must, in the same release, carry the settings saved under the old version over to the new one/.test(settings)) {
    out.push('the page no longer says that a change of SCHEMA_VERSION must carry the saved settings over in the same release (Q2)');
  }
  return out;
}

/** CC-06, .nexterm/commands.json: FORMAT_VERSION and its keys. */
function commandsJsonArea(read) {
  const text = section(stableOf(read), '### .nexterm/commands.json');
  const source = read(FILES.projectCommands);
  const format = Number(one(source, /export const FORMAT_VERSION = (\d+);/, 'projectCommands.js: FORMAT_VERSION')[1]);
  const keySet = (name) => sorted(some(strings(one(source, new RegExp(`const ${name} = new Set\\(\\[([^\\]]*)\\]\\);`), `projectCommands.js: ${name}`)[1]), `projectCommands.js: ${name}`));
  const rows = tableRows(text, '| Where | Keys |');
  const pageKeys = (i) => sorted(ticks(rows[i]?.[1] ?? ''));
  return [
    ...differ('the format version', Number(one(flat(text), /`FORMAT_VERSION = (\d+)`/, 'the page: "`FORMAT_VERSION = <N>`"')[1]), format),
    ...differ('the version a file says', Number(one(flat(text), /`"version": (\d+)`/, 'the page: "`"version": <N>`"')[1]), format),
    ...differ('the rows of the key table', rows.length, 3),
    ...differ('the top level\'s keys', pageKeys(0), keySet('TOP_KEYS')),
    ...differ('a command\'s keys', pageKeys(1), keySet('COMMAND_KEYS')),
    ...differ('a blank\'s keys', pageKeys(2), keySet('PLACEHOLDER_KEYS')),
  ];
}

/** Every area, by the name its problems carry. */
export const AREAS = Object.freeze({
  commands: commandsArea,
  'exit codes': exitCodesArea,
  'control API': controlApiArea,
  'error codes': errorCodesArea,
  'OSC 7501': osc7501Area,
  'saved settings': savedSettingsArea,
  'commands.json': commandsJsonArea,
});

/** Every disagreement between the page and the code, each line starting with its area; a reader's throw is one too. */
export function contractProblems(read) {
  const problems = [];
  for (const [area, check] of Object.entries(AREAS)) {
    try {
      for (const problem of check(read)) problems.push(`${area}: ${problem}`);
    } catch (err) {
      problems.push(`${area}: ${err.message}`);
    }
  }
  return problems;
}

// ---------------------------------------------------------------------------
// CC-08: the saved settings' keys and the kinds of their values.

/**
 * Every setting of 1.0 and the kind of its value, in SETTINGS_DEFAULTS'
 * order (src/stores/settingsStore.js). Saved settings are read by key and
 * by type, so this is what an upgrade within 1.x has to keep (Q2). Change it
 * only with the release that carries the saved values over.
 */
export const SETTINGS_SHAPE = Object.freeze({
  terminalFontFamily: 'string',
  terminalFontSize: 'number',
  terminalLineHeight: 'number',
  terminalCursorStyle: 'string',
  terminalCursorBlink: 'boolean',
  terminalScrollback: 'number',
  terminalRestoreScrollback: 'boolean',
  terminalCopyContextLines: 'number',
  terminalTheme: 'string',
  terminalCustomThemes: 'array',
  terminalSuggestions: 'boolean',
  terminalStickyHeader: 'boolean',
  terminalPromptMarks: 'boolean',
  terminalClaudeNormalScreen: 'boolean',
  terminalCopyOnSelect: 'boolean',
  terminalMouseReporting: 'boolean',
  terminalMacEditingKeys: 'boolean',
  terminalOptionAsMeta: 'boolean',
  terminalBoldBrightColors: 'boolean',
  terminalKittyKeyboard: 'boolean',
  terminalOsc52Write: 'boolean',
  terminalRightClick: 'string',
  terminalMultiLinePasteWarning: 'string',
  terminalPasteFilesAsPaths: 'boolean',
  terminalAutoReplyBatchJob: 'boolean',
  terminalUserCommands: 'string',
  terminalDefaultShell: 'string',
  terminalDefaultCwd: 'string',
  terminalDefaultCwdPath: 'string',
  terminalSplitCwd: 'string',
  terminalHideSingleTabStrip: 'boolean',
  terminalEqualizeOnSplit: 'boolean',
  terminalNotifyAfterSeconds: 'number',
  terminalAgentDoneAfterSeconds: 'number',
  terminalProgramStatus: 'boolean',
  terminalProgramNotifications: 'boolean',
  terminalAttentionFlashFocused: 'boolean',
  terminalBellAttention: 'boolean',
  terminalProgress: 'boolean',
  terminalKeepAwakeWhileAgentsWork: 'boolean',
  terminalControl: 'boolean',
  terminalControlTypeAndRead: 'boolean',
  terminalControlOtherTerminals: 'boolean',
  terminalsPanelFolder: 'boolean',
  terminalsPanelBranch: 'boolean',
  terminalsPanelAgent: 'boolean',
  terminalsPanelLastNote: 'boolean',
  terminalsPanelSortAttention: 'boolean',
  terminalShowResources: 'boolean',
  editorFontSize: 'number',
  editorTabSize: 'number',
  editorWordWrap: 'boolean',
  editorMinimap: 'boolean',
  editorRestoreTabs: 'boolean',
  filesEnableTrash: 'boolean',
  externalEditorCommand: 'string',
  reducedMotion: 'boolean',
  updateMode: 'string',
  keybindings: 'object',
});

/** A value's kind: 'array' for a list, 'null', or its typeof. */
const kindOf = (value) => (Array.isArray(value) ? 'array' : value === null ? 'null' : typeof value);

/**
 * How `defaults` differs from `shape`, one message per key naming it and
 * what has to be done; [] when they agree. A pinned key that is gone is a
 * rename when a new key of the same kind came with it, else a removal.
 */
export function settingsShapeProblems(defaults, shape = SETTINGS_SHAPE) {
  const added = Object.keys(defaults).filter((key) => !Object.hasOwn(shape, key));
  const out = [];
  for (const [key, was] of Object.entries(shape)) {
    if (!Object.hasOwn(defaults, key)) {
      const to = added.filter((other) => kindOf(defaults[other]) === was);
      out.push(
        `${key} (${was}) is pinned but not in SETTINGS_DEFAULTS: ${to.length > 0 ? `renamed (to ${to.join(' or ')}?)` : 'removed'}. ` +
          `loadSettings (src/stores/settingsStore.js) reads only the keys SETTINGS_DEFAULTS has, so what users saved under ${key} is dropped on load: ` +
          `carry it over with a migration in the same release, then take ${key} out of SETTINGS_SHAPE.`
      );
      continue;
    }
    const now = kindOf(defaults[key]);
    if (now !== was) {
      out.push(
        `${key} changed from ${was} to ${now}: loadSettings (src/stores/settingsStore.js) keeps a saved value only of the default's type, ` +
          `so the ${was} users saved under ${key} is dropped on load: convert it with a migration in the same release, then pin ${key} as ${now} in SETTINGS_SHAPE.`
      );
    }
  }
  for (const key of added) {
    out.push(
      `${key} (${kindOf(defaults[key])}) is new in SETTINGS_DEFAULTS and not pinned: add it to SETTINGS_SHAPE. ` +
        'A new setting needs no SCHEMA_VERSION change and no migration: settings saved without it load with its default.'
    );
  }
  return out;
}

/** `read` with one file changed: its one occurrence of `from` made `to`. */
function edited(rel, from, to) {
  const text = disk(rel);
  const count = text.split(from).length - 1;
  if (count !== 1) throw new Error(`the edit for ${rel} expects ${JSON.stringify(from)} once, found ${count} times`);
  const changed = text.replace(from, to);
  return (path) => (path === rel ? changed : disk(path));
}

// ---------------------------------------------------------------------------

describe('The 1.0 compatibility contract: docs/guide/compatibility.md against the code (CC-*)', () => {
  const area = (name) => {
    const problems = AREAS[name](disk);
    assert.deepEqual(problems, [], `${name}: ${problems.length} disagreement(s) between the page and the code:\n  ${problems.join('\n  ')}`);
  };

  test('CC-01: nexterm-cli\'s commands, in order, and each one\'s flags are the page\'s command table', () => {
    assert.equal(cliCommands(disk(FILES.args)).length >= 12, true, 'fewer than the 12 commands of 1.0 read from args.rs');
    area('commands');
  });

  test('CC-02: the exit codes of usage.rs, main.rs and the page are the same, 0 to 8 among them, each row saying what usage.rs says', () => {
    assert.equal(usageExits(disk(FILES.usage)).length >= 9, true, 'fewer than the 9 exit codes of 1.0 read from usage.rs');
    area('exit codes');
  });

  test('CC-03: the control API: the version, the request and answer keys, the commands and the two variables are the page\'s', () => {
    area('control API');
  });

  test('CC-04: the error codes and nexterm-cli\'s exit for each are the page\'s table', () => {
    area('error codes');
  });

  test('CC-05: OSC 7501: the answer to the probe byte for byte, the report\'s keys, states and kinds, and the body limit are the page\'s', () => {
    area('OSC 7501');
  });

  test('CC-06: SCHEMA_VERSION with the promise that 1.x upgrades keep the settings (Q2), and .nexterm/commands.json format 1 with its keys, are the page\'s', () => {
    area('saved settings');
    area('commands.json');
  });

  test('CC-07: the page: 1.0 on said first, the stable and unstable sections of Q1, no storage key in the stable part, every cited file there, linked from README and the control page', () => {
    const page = disk(FILES.page);
    const intro = flat(page.slice(0, page.indexOf('\n## ')));
    assert.match(intro, /These promises start with version 1\.0\. Builds before it \(0\.x\) make none/, 'the page does not say first that its promises start with 1.0');

    const stable = stableOf(disk);
    for (const heading of ['### nexterm-cli', '### Control API v1', '### OSC 7501', '### Saved settings', '### .nexterm/commands.json']) {
      assert.equal(stable.split('\n').filter((line) => line === heading).length, 1, `the stable part has no "${heading}"`);
    }
    // Q1: the storage's key names are not a contract, so the stable part never names one.
    assert.deepEqual(ticks(stable).filter((word) => /^nexterm\.[a-z]/i.test(word)), [], 'the stable part names a storage key');

    const unstable = flat(section(page, '## Not stable'));
    for (const [what, said] of [
      ['the text nexterm-cli prints for people', /What `nexterm-cli` prints for people\./],
      ['the internal Tauri IPC commands', /internal commands\*\* between its window and its own backend, the Tauri IPC/],
      ['the storage, its key names and its layout', /the storage, its key names .* and the layout of what is stored/],
      ['perf mode and the diagnostics report', /Performance mode and the Copy Diagnostics report:\*\* what they measure and record, and the format of their reports/],
      ['the rate-limit numbers', /The numbers of limits and timeouts:\*\* how many requests a second a terminal may send/],
    ]) {
      assert.match(unstable, said, `the unstable list does not name ${what} (Q1)`);
    }

    // F-A6: no number of a limit is promised. The stable sections say the
    // OSC 7501 sizes and wait's rate are today's values, and the unstable
    // limits name both.
    const osc = flat(section(stable, '### OSC 7501'));
    assert.match(
      osc,
      /The sizes in this section, the body limit and the sizes of `app`, `id`, `msg` and `title`, are today's values, not promises: they may change in any release, 1\.x included \(see \*Not stable\*\)/,
      'the OSC 7501 section no longer says that its sizes are today\'s values that may change (F-A6)'
    );
    const api = flat(section(stable, '### Control API v1'));
    assert.match(
      api,
      /`wait` asks for `list` over and over, today once a second \(`src-tauri\/cli\/src\/wait\.rs:29`\), a rate that may change \(see \*Not stable\*\)/,
      'the control API section promises how often wait asks for list (F-A6)'
    );
    for (const [what, said] of [
      ['the sizes of an OSC 7501 report', /the sizes an OSC 7501 report may have: its body and its `app`, `id`, `msg` and `title` \(`src-tauri\/src\/pty\/program_status\.rs:55-64`\)/],
      ['how often wait asks for list', /how often `nexterm-cli wait` asks for `list` \(`src-tauri\/cli\/src\/wait\.rs:29`\)/],
    ]) {
      assert.match(unstable, said, `the unstable limits do not name ${what} (F-A6)`);
    }
    // F-A8: an earlier 1.x refuses a key a later one adds, as commands.json does.
    assert.match(
      api,
      /An earlier 1\.x refuses with `bad_request` a request key that a later 1\.x adds, and a key of a command's `args` too: neither is ignored/,
      'the control API section no longer says that an earlier 1.x refuses a key a later 1.x adds (F-A8)'
    );
    // F-C5: not every request reaches the check of its args' keys: one refused
    // before it gets that refusal's own code.
    assert.match(
      api,
      /A request refused before that check is reached gets that refusal's code instead, such as `unauthorized`, `rate_limited` or `disabled`\./,
      'the control API section no longer says which code a request refused before the check of its args gets (F-C5)'
    );
    assert.equal(flat(page).includes('checked for every request'), false, 'the page says again that args keys are checked for every request (F-C5)');
    // F-C6: the format of wait --timeout is promised, its longest value is
    // not: that one is an unstable limit, and args.rs's.
    assert.match(
      flat(section(stable, '### nexterm-cli')),
      /A `wait --timeout`\*\* is `90` \(seconds\), `30s`, `5m` or `1h`, and `0` for no limit \(`src-tauri\/cli\/src\/usage\.rs:\d+-\d+`\)\. The longest one it takes is today's value, not a promise \(see \*Not stable\*\)\./,
      'the nexterm-cli section no longer has the format of wait --timeout with its longest value as today\'s, not a promise (F-C6)'
    );
    assert.doesNotMatch(stable, /\b24 ?h/, 'the stable part promises the longest wait --timeout (F-C6)');
    const longest = one(unstable, /the longest `nexterm-cli wait --timeout`, today `(\d+)h` \(`src-tauri\/cli\/src\/args\.rs:\d+`\)/, 'the unstable limits: the longest wait --timeout and today\'s value (F-C6)')[1];
    const seconds = one(disk(FILES.args), /pub const MAX_WAIT_TIMEOUT: Duration = Duration::from_secs\((\d+(?: \* \d+)*)\);/, 'args.rs: MAX_WAIT_TIMEOUT')[1]
      .split(' * ')
      .reduce((product, n) => product * Number(n), 1);
    assert.equal(Number(longest) * 60 * 60, seconds, 'the longest wait --timeout on the page is not MAX_WAIT_TIMEOUT (F-C6)');
    assert.match(
      unstable,
      /What stays is how NexTerm refuses a request over a limit: `rate_limited` or `too_large`\./,
      'the unstable limits no longer say what stays: how NexTerm refuses a request over a limit (F-C6)'
    );
    // F-A7: a renamed key or a changed type loses saved values without a migration.
    assert.match(
      flat(section(stable, '### Saved settings')),
      /renames a setting's key or changes the type of its value must carry the saved value over in the same release, or that setting falls back to its default\. CC-08 in `tests\/adversarial\/compat_contract\.test\.js` pins every key/,
      'Saved settings no longer says that a renamed key or a changed type needs a migration, pinned by CC-08 (F-A7)'
    );

    const cited = [...page.matchAll(/`((?:src-tauri|src|tests)\/[\w./-]+?)(?::\d+(?:-\d+)?)?`/g)].map((m) => m[1]);
    assert.equal(cited.length >= 50, true, `only ${cited.length} citations read from the page`);
    const missing = [...new Set(cited)].filter((rel) => !existsSync(join(ROOT, ...rel.split('/'))));
    assert.deepEqual(missing, [], `the page cites files that are not there: ${missing.join(', ')}`);

    assert.ok(disk('README.md').includes('](docs/guide/compatibility.md'), 'README.md does not link the page');
    assert.ok(disk('docs/guide/control-nexterm-from-a-terminal.md').includes('](compatibility.md'), 'control-nexterm-from-a-terminal.md does not link the page');
  });

  test('CC-08: every SETTINGS_DEFAULTS key and the kind of its value are the pinned 1.0 shape; a rename, a removal, a type change and a new key are each reported with what to do', () => {
    assert.equal(Object.keys(SETTINGS_SHAPE).length, 59, 'the 59 settings of 1.0');
    const problems = settingsShapeProblems(SETTINGS_DEFAULTS);
    assert.deepEqual(problems, [], `SETTINGS_DEFAULTS (src/stores/settingsStore.js) is not the pinned shape:\n  ${problems.join('\n  ')}`);

    /** The comparison on a copy of the real defaults with `change` made to it. */
    const changed = (change) => {
      const copy = { ...SETTINGS_DEFAULTS };
      change(copy);
      return settingsShapeProblems(copy);
    };
    const lost = (key) => new RegExp(`what users saved under ${key} is dropped on load: carry it over with a migration in the same release, then take ${key} out of SETTINGS_SHAPE\\.$`);
    const pinIt = (key, kind) =>
      `${key} (${kind}) is new in SETTINGS_DEFAULTS and not pinned: add it to SETTINGS_SHAPE. A new setting needs no SCHEMA_VERSION change and no migration: settings saved without it load with its default.`;

    // (a) A renamed key: the old one is lost, the new one unpinned.
    const renamed = changed((d) => {
      d.terminalTextSize = d.terminalFontSize;
      delete d.terminalFontSize;
    });
    assert.equal(renamed.length, 2, renamed.join('\n'));
    assert.ok(renamed[0].startsWith('terminalFontSize (number) is pinned but not in SETTINGS_DEFAULTS: renamed (to terminalTextSize?). loadSettings'), renamed[0]);
    assert.match(renamed[0], lost('terminalFontSize'));
    assert.equal(renamed[1], pinIt('terminalTextSize', 'number'));

    // (b) A removed key.
    const removed = changed((d) => delete d.reducedMotion);
    assert.equal(removed.length, 1, removed.join('\n'));
    assert.ok(removed[0].startsWith('reducedMotion (boolean) is pinned but not in SETTINGS_DEFAULTS: removed. loadSettings'), removed[0]);
    assert.match(removed[0], lost('reducedMotion'));

    // (c) A changed type: a number made a string, a list made an object, an object made a list.
    for (const [key, value, was, now] of [
      ['terminalFontSize', '13', 'number', 'string'],
      ['terminalCustomThemes', {}, 'array', 'object'],
      ['keybindings', [], 'object', 'array'],
    ]) {
      const retyped = changed((d) => {
        d[key] = value;
      });
      assert.deepEqual(
        retyped,
        [
          `${key} changed from ${was} to ${now}: loadSettings (src/stores/settingsStore.js) keeps a saved value only of the default's type, ` +
            `so the ${was} users saved under ${key} is dropped on load: convert it with a migration in the same release, then pin ${key} as ${now} in SETTINGS_SHAPE.`,
        ],
        key
      );
    }

    // (d) A new key, not yet pinned: no migration, no SCHEMA_VERSION change.
    assert.deepEqual(changed((d) => (d.terminalLigatures = true)), [pinIt('terminalLigatures', 'boolean')]);

    // The pin itself is no migration: the saved settings' version is still 2 (CC-06).
    assert.match(disk(FILES.persistence), /^export const SCHEMA_VERSION = 2;$/m);
  });

  test('CC-90: one value changed in memory, on the page\'s side or the code\'s, is reported under its area', () => {
    assert.deepEqual(contractProblems(disk), [], 'the real page and code disagree');
    const cases = [
      ['commands', FILES.args, '    "focus",\n', ''],
      ['commands', FILES.page, '| `focus` | a TARGET |', '| `focus-on` | a TARGET |'],
      ['commands', FILES.usage, '"nexterm-cli new-split [--right|--down] [--cwd DIR] [-- command...]"', '"nexterm-cli new-split [--right|--down|--left] [--cwd DIR] [-- command...]"'],
      ['exit codes', FILES.page, '| 8 | `wait`: the terminal exited', '| 9 | `wait`: the terminal exited'],
      ['exit codes', FILES.usage, '  5  NexTerm is not running', '  5  NexTerm is somewhere else'],
      ['exit codes', FILES.page, '| 4 | refused: not allowed', '| 4 | `wait`: refused: not allowed'],
      ['control API', FILES.protocol, 'pub const VERSION: u64 = 1;', 'pub const VERSION: u64 = 2;'],
      ['control API', FILES.protocol, '"cmd", "args"]', '"cmd", "argv"]'],
      ['control API', FILES.protocol, 'Command::Focus => "focus"', 'Command::Focus => "focus-on"'],
      ['control API', FILES.control, 'pub const ENV_TOKEN: &str = "NEXTERM_CONTROL_TOKEN";', 'pub const ENV_TOKEN: &str = "NEXTERM_TOKEN";'],
      ['control API', FILES.page, '{"v":1,"id":7,"ok":true,"result":[]}', '{"v":1,"id":7,"ok":true,"value":[]}'],
      ['error codes', FILES.protocol, 'Code::Internal => "internal"', 'Code::Internal => "internal_error"'],
      ['error codes', FILES.cliProtocol, '"not_responding" | "rate_limited" => exit::NOT_RESPONDING', '"not_responding" => exit::NOT_RESPONDING'],
      ['OSC 7501', FILES.programStatus, 'QUERY_REPLY: &[u8] = b"\\x1b]7501;?:states=idle,working,done,blocked,error:kinds=permission,question,auth\\x1b', 'QUERY_REPLY: &[u8] = b"\\x1b]7501;?:states=idle,working,done,blocked,error:kinds=permission,question,auth,payment\\x1b'],
      ['OSC 7501', FILES.programStatus, 'const KINDS: [&str; 3] = ["permission", "question", "auth"];', 'const KINDS: [&str; 2] = ["permission", "question"];'],
      ['OSC 7501', FILES.programStatus, 'pub const MAX_BODY_BYTES: usize = 4087;', 'pub const MAX_BODY_BYTES: usize = 4086;'],
      ['OSC 7501', FILES.programStatus, '"app" => app = Some(value),', '"app" => app = Some(value),\n            "tool" => tool = Some(value),'],
      ['OSC 7501', FILES.page, 'states=idle,working,done,blocked,error:kinds', 'states=idle,working,done,blocked:kinds'],
      ['saved settings', FILES.persistence, 'export const SCHEMA_VERSION = 2;', 'export const SCHEMA_VERSION = 3;'],
      ['saved settings', FILES.page, '`SCHEMA_VERSION = 2`', '`SCHEMA_VERSION = 3`'],
      ['saved settings', FILES.page, 'an upgrade to a later 1.x release keeps your', 'an upgrade to a later 1.x release may reset your'],
      ['commands.json', FILES.projectCommands, 'export const FORMAT_VERSION = 1;', 'export const FORMAT_VERSION = 2;'],
      ['commands.json', FILES.projectCommands, "'command', 'placeholders']);", "'command', 'placeholders', 'cwd']);"],
    ];
    for (const [name, rel, from, to] of cases) {
      const problems = contractProblems(edited(rel, from, to));
      assert.ok(problems.length > 0, `nothing reported for ${rel}: ${JSON.stringify(from)} -> ${JSON.stringify(to)}`);
      assert.ok(
        problems.some((p) => p.startsWith(`${name}: `)),
        `${rel}: ${JSON.stringify(from)} -> ${JSON.stringify(to)} is not reported under "${name}":\n  ${problems.join('\n  ')}`
      );
    }
  });
});
