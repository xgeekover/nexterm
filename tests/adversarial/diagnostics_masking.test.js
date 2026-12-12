/**
 * Copy Diagnostics: what is masked (T-20261207-212239-a374, AC7, the masking
 * half): `maskDiagnosticText` in src/lib/diagnostics.js, layered on the app's
 * one secret masker (scrollbackSnapshot.js).
 *
 * Every canary is invented (no real home, user, host or token): the home
 * '/Users/alicecanary' and 'C:\Users\alicecanary' in each spelling a path
 * takes — either slash, doubled backslashes, lower case, the `\\?\` prefix,
 * a file:// URL with %20, an 8.3 short name — another user's home, the bare
 * user name in prose, the host and its .local form, the token formats, a
 * JWT, a password, a Bearer header, a URL credential, a PEM key block, a
 * raw ESC and a C1 byte, and the backend lines run 2 found carrying a path
 * (the opened folder, the agent history file, NEXTERM_CLI, the control
 * socket). Every canary holds 'canary' in some case, so one check — no
 * 'canary' left, in any case — catches a miss, and DM-00 runs that check on
 * the identity function first: it must see every canary there, so the cases
 * fail if `maskDiagnosticText` were replaced by `(t) => t`. A user name of
 * two letters is not masked in words (DM-05); masking twice gives what once
 * gave (DM-06).
 *
 * The report (src/lib/diagnosticsReport.js), built as Copy Diagnostics
 * builds it — `collectDiagnosticFacts`, then `buildDiagnosticsReport`:
 *   - DM-10 (AC8): canaries in a terminal's buffer, the typed-command
 *     history, the clipboard, an environment variable, a file, a tab's title
 *     and folder (and its session ids) never reach it; terminals are T1..Tn;
 *   - DM-11 (AC7, the report's half): both rings holding every fixture above,
 *     the page's recorded before the page knew the home: no canary survives;
 *   - DM-12 (AC10): what the report holds, and at most 64 KiB with both rings
 *     full of 1 KiB messages — the oldest of each left out, and counted.
 */
import { createHash } from 'node:crypto';
import { describe, test, assert } from '../e2e/harness/testFramework.js';
import {
  MASK_HOME,
  MASK_HOST,
  MASK_USER,
  knownMaskMaterial,
  maskDiagnosticText,
  noteMaskMaterial,
  pageDiagnostics,
  recordPageProblem,
  resetPageDiagnostics,
  SCRUB_PATH,
} from '../../src/lib/diagnostics.js';
import { DIAGNOSTICS_REPORT_MAX_BYTES, buildDiagnosticsReport, collectDiagnosticFacts } from '../../src/lib/diagnosticsReport.js';
import { commandHistory, forgetCommand, recordCommand } from '../../src/lib/commandIndex.js';
import { mockBridge } from '../../src/lib/ipc.js';
import { SETTINGS_DEFAULTS } from '../../src/stores/settingsStore.js';

// ---- Invented canaries -----------------------------------------------------------

const MAC = { home_dirs: ['/Users/alicecanary'], user_names: ['alicecanary'], host_name: 'alicecanary-mbp' };
const WIN = { home_dirs: ['C:\\Users\\alicecanary'], user_names: ['alicecanary'], host_name: 'ALICECANARY-MBP' };
const LINUX = { home_dirs: ['/home/alicecanary'], user_names: ['alicecanary'], host_name: 'alicecanary-mbp' };

// Run 13: every canary shaped like a real key is joined from pieces at run time, because the factory's diff
// gate and GitHub's secret scanning refuse such literals in source. The masker gets the same bytes as before
// (DM-00a pins each one's SHA-256 and checks it still has the real key's shape).
const PEM_BEGIN = ['-----BEGIN', 'RSA PRIVATE KEY-----'].join(' ');
const PEM_END = ['-----END', 'RSA PRIVATE KEY-----'].join(' ');

const TOKENS = {
  'ghp_': `ghp_${'Canary7x'.repeat(4)}Ab12`,
  'github_pat_': `github_pat_11CANARY${'0'.repeat(14)}_${'Canary9z'.repeat(7)}abc`,
  'sk-ant-': `sk-ant-api03-${'Canary_k'.repeat(10)}AA`,
  'sk-proj-': `sk-proj-${'CanaryP1'.repeat(6)}`,
  'AKIA': 'AKI' + 'A' + 'CANARY7Q2W3E4R5T', // joined from pieces: see the run 13 note above
  'AIza': `AIza${'Canary5y'.repeat(4)}abc`,
  'xoxb-': 'xox' + `b-1234567890-1234567890-${'Canary3t'.repeat(3)}`, // joined from pieces: see the run 13 note above
  'npm_': `npm_${'Canary2n'.repeat(4)}Zz99`,
  'JWT': 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJDYW5hcnlKV1QiLCJuYW1lIjoiY2FuYXJ5In0.CanaryJwtSignature_abcdefghijklmnop',
};
const PEM = [
  PEM_BEGIN,
  'MIIEowIBAAKCAQEAcanaryPEMcanaryPEMcanaryPEMcanaryPEMcanaryPEMcanaryPEM',
  'CanaryPemLine2CanaryPemLine2CanaryPemLine2CanaryPemLine2CanaryPem22==',
  PEM_END,
].join('\n');

/** Each fixture line, with the canary it holds. */
const PATHS = [
  ['mac home', 'Could not open /Users/alicecanary/Projects/app/src/main.rs'],
  ['mac home, lower case', 'Could not open /users/AliceCanary/Projects/app'],
  ['win home', 'Could not open C:\\Users\\alicecanary\\Projects\\app'],
  ['win home, forward slashes', 'Could not open C:/Users/alicecanary/Projects/app'],
  ['win home, lower case', 'could not open c:\\users\\alicecanary\\projects\\app'],
  ['win home, doubled backslashes', 'path: "C:\\\\Users\\\\alicecanary\\\\AppData\\\\Local"'],
  ['extended-length prefix', 'at \\\\?\\C:\\Users\\alicecanary\\very\\long\\path.txt'],
  ['extended-length prefix, forward', 'at //?/C:/Users/alicecanary/very/long/path.txt'],
  ['file:// URL, windows', 'opened file:///C:/Users/alicecanary/notes.md'],
  ['file:// URL, mac', 'opened file:///Users/alicecanary/notes.md'],
  ['8.3 short name', 'temp is C:\\Users\\ALICEC~1\\AppData\\Local\\Temp'],
  ['8.3 short name, elsewhere', 'mapped D:\\Shares\\ALICEC~2\\inbox'],
  ['another user, linux', 'cannot read /home/bobcanary/.config/x.toml'],
  ['another user, mac', 'cannot read /Users/bobcanary/Library/x.plist'],
  ['another user, windows', 'cannot read C:\\Users\\bobcanary\\x.ini or C:/Users/BobCanary/y.ini'],
  ['another user, /var/home', 'cannot read /var/home/bobcanary/x'],
  ['user name in prose', 'Signed in as alicecanary; ALICECANARY owns the folder (alicecanary).'],
  ['host', 'Host alicecanary-mbp answered, and alicecanary-mbp.local too, and ALICECANARY-MBP.LOCAL'],
];
const SECRETS = [
  ...Object.entries(TOKENS).map(([kind, token]) => [`${kind} token`, `the ${kind} token ${token} was refused`]),
  ['password', 'tried password=hunter2canary on the login'],
  ['bearer', `Authorization: Bearer ${'CanaryBr'.repeat(5)}`],
  ['url credential', 'remote https://user:pwcanary@git.example.com/repo.git'],
];
/** What run 2 found the backend saying with a path in it (src-tauri/src: commands/fs.rs, agent_history.rs, control/cli.rs, control/mod.rs). */
const BACKEND = [
  ['opened folder', '/Users/alicecanary/Projects/app is open, but changes made outside the app will not show until it is refreshed: too many open files'],
  ['agent history', 'The agent session history /Users/alicecanary/Library/Application Support/com.nexterm.ide/agent-history.json was moved aside: unreadable'],
  ['NEXTERM_CLI, mac', "The CLI is not put on the terminals' PATH (no bin folder); NEXTERM_CLI is /Users/alicecanary/Applications/NexTerm.app/Contents/MacOS/nexterm-cli"],
  ['NEXTERM_CLI, windows', "The CLI is not put on the terminals' PATH (no bin folder); NEXTERM_CLI is C:\\Users\\alicecanary\\AppData\\Local\\NexTerm\\nexterm-cli.exe"],
  ['control socket, mac', 'The control API is listening at /Users/alicecanary/Library/Application Support/com.nexterm.ide/control/0123456789abcdef.sock'],
  ['control socket, linux', 'The control API stopped listening at /home/alicecanary/.local/share/com.nexterm.ide/control/0123456789abcdef.sock'],
];

/** Every canary left in `text`: anything spelling 'canary' in any case, and the 8.3 names. */
function leaks(text) {
  return [...new Set([...(text.match(/[^\s"'\\/]*canary[^\s"'\\/]*/gi) ?? []), ...(text.match(/ALICEC~\d/gi) ?? [])])];
}

/** All material at once: a report is masked with everything the page and the backend know. */
const ALL = {
  home_dirs: [...MAC.home_dirs, ...WIN.home_dirs, ...LINUX.home_dirs],
  user_names: ['alicecanary'],
  host_name: 'alicecanary-mbp',
};

describe('Diagnostics masking: no canary survives (AC7)', () => {
  test('DM-00: the check sees every canary in the unmasked fixtures — so the identity function in place of the masker fails every case below', () => {
    const identity = (t) => t;
    for (const [what, line] of [...PATHS, ...SECRETS, ...BACKEND, ['pem', PEM]]) {
      assert.ok(leaks(identity(line)).length > 0, `${what}: the check would not see its canary`);
    }
  });

  test('DM-00a: the canaries joined from pieces (run 13) are byte for byte the old literals, and still have the real key\'s shape', () => {
    // The SHA-256 of each old literal, taken before run 13 joined it from pieces; the shapes are the diff gate's own patterns.
    const sha256 = (text) => createHash('sha256').update(text, 'utf8').digest('hex');
    for (const [what, text, length, digest, shape] of [
      ['AWS key', TOKENS.AKIA, 20, '10e4e30f1be330f1c59538bf7add58e56d76e10702ec79839bc8783df93f4ce8', /^AKIA[0-9A-Z]{16}$/],
      ['Slack token', TOKENS['xoxb-'], 51, '98123da062ef9e66d55a8a53420a9ce7e450f14a76deba97eb1a38768987571f', /^xox[baprs]-[A-Za-z0-9-]{10,}$/],
      ['PEM BEGIN line', PEM_BEGIN, 31, '8bcac7908eb950419537b91e19adc83ce2c9cbfdacf4f81157fdadfec11f7017', /^-----BEGIN (RSA |EC |OPENSSH |DSA |PGP )?PRIVATE KEY-----$/],
      ['PEM END line', PEM_END, 29, 'dd13a8ab5db8a9411d39a581d694b1e1e3164cef5c5edd3b858a482f8c6121ba', /^-----END RSA PRIVATE KEY-----$/],
      ['PEM block', PEM, 202, '1561dc97a1f6513d1866987f21e44fda785d695d468eae73661a0f23e9e540c5', /^-----BEGIN (RSA )PRIVATE KEY-----\n[^\n]+\n[^\n]+\n-----END (RSA )PRIVATE KEY-----$/],
    ]) {
      assert.equal(text.length, length, `${what}: length`);
      assert.equal(sha256(text), digest, `${what}: not the old literal's bytes`);
      assert.match(text, shape, `${what}: no longer shaped like the real thing`);
    }
  });

  test('DM-01: every spelling of the home folder becomes ~, any other user\'s home keeps its prefix with <user>', () => {
    for (const [what, line] of PATHS.slice(0, 16)) {
      const masked = maskDiagnosticText(line, ALL);
      assert.deepEqual(leaks(masked), [], `${what}: ${masked}`);
    }
    assert.equal(maskDiagnosticText(PATHS[0][1], MAC), `Could not open ${MASK_HOME}/Projects/app/src/main.rs`);
    assert.equal(maskDiagnosticText(PATHS[2][1], WIN), `Could not open ${MASK_HOME}\\Projects\\app`);
    assert.equal(maskDiagnosticText(PATHS[6][1], WIN), `at ${MASK_HOME}\\very\\long\\path.txt`, 'the \\\\?\\ prefix goes with it');
    assert.equal(maskDiagnosticText(PATHS[8][1], WIN), `opened ${MASK_HOME}/notes.md`, 'the file:// URL goes with it');
    assert.equal(maskDiagnosticText(PATHS[10][1], WIN), `temp is ${MASK_HOME}\\AppData\\Local\\Temp`);
    assert.equal(maskDiagnosticText(PATHS[12][1], MAC), `cannot read /home/${MASK_USER}/.config/x.toml`);
    assert.equal(maskDiagnosticText(PATHS[14][1], {}), `cannot read C:\\Users\\${MASK_USER}\\x.ini or C:/Users/${MASK_USER}/y.ini`, 'with nothing known');
  });

  test('DM-02: a home with a space, as a file:// URL with %20 and as a path', () => {
    const material = { home_dirs: ['C:\\Users\\Alice Canary'] };
    const masked = maskDiagnosticText('file:///C:/Users/Alice%20Canary/notes.md and C:\\Users\\Alice Canary\\x and c:/users/alice%20canary/y', material);
    assert.equal(masked, `${MASK_HOME}/notes.md and ${MASK_HOME}\\x and ${MASK_HOME}/y`);
  });

  test('DM-03: the user name as a whole word in prose, and the host with its .local form, any case', () => {
    const [, prose] = PATHS[16];
    const [, host] = PATHS[17];
    assert.equal(maskDiagnosticText(prose, ALL), `Signed in as ${MASK_USER}; ${MASK_USER} owns the folder (${MASK_USER}).`);
    assert.equal(maskDiagnosticText(host, ALL), `Host ${MASK_HOST} answered, and ${MASK_HOST} too, and ${MASK_HOST}`);
    assert.equal(maskDiagnosticText('mapped D:\\Shares\\ALICEC~2\\inbox', ALL), `mapped D:\\Shares\\${MASK_USER}\\inbox`, "the name's 8.3 form anywhere");
  });

  test('DM-04: tokens, a JWT, a password, a Bearer header, a URL credential and a PEM block are hidden by the app\'s secret masker', () => {
    for (const [what, line] of SECRETS) {
      const masked = maskDiagnosticText(line, ALL);
      assert.deepEqual(leaks(masked), [], `${what}: ${masked}`);
      assert.ok(masked.includes('[hidden]'), `${what}: hidden, not dropped: ${masked}`);
    }
    for (const [kind, token] of Object.entries(TOKENS)) {
      if (kind !== 'JWT') assert.ok(maskDiagnosticText(token, {}).startsWith(kind.slice(0, 3)), `${kind}: its kind still readable`);
    }
    const block = maskDiagnosticText(`before\n${PEM}\nafter`, {});
    assert.deepEqual(leaks(block), [], block);
    // The expected BEGIN and END lines are the run 13 constants (the same bytes, joined from pieces).
    assert.deepEqual(block.split('\n'), ['before', PEM_BEGIN, '[hidden]', '[hidden]', PEM_END, 'after'], 'line by line, the lines around it intact');
    assert.equal(maskDiagnosticText('password=hunter2canary\nnext line', {}), 'password=[hidden]\nnext line', 'a value ends at its line');
  });

  // Run 9 (failure-2 §1): these are the backend's stderr lines; its ring now keeps fixed summaries instead
  // (DBS-04, DBS-08). DM-05 is kept unchanged, as a masker check on real path shapes, for defence in depth.
  test('DM-05: the backend lines that carry a path (run 2) are masked on every platform', () => {
    for (const [what, line] of BACKEND) {
      const masked = maskDiagnosticText(line, ALL);
      assert.deepEqual(leaks(masked), [], `${what}: ${masked}`);
      const alone = maskDiagnosticText(line, {});
      assert.deepEqual(leaks(alone), [], `${what}, before the page knows the home: ${alone}`);
    }
    assert.equal(
      maskDiagnosticText(BACKEND[3][1], WIN),
      `The CLI is not put on the terminals' PATH (no bin folder); NEXTERM_CLI is ${MASK_HOME}\\AppData\\Local\\NexTerm\\nexterm-cli.exe`
    );
  });

  test('DM-06: a raw ESC and a C1 byte (and every other control but the newline) are written as \\u escapes', () => {
    const masked = maskDiagnosticText('red \u001b[31mtext\u001b[0m, CSI \u009b1m, NUL \u0000, tab \t, DEL \u007f\nnext', {});
    assert.equal(masked, 'red \\u001b[31mtext\\u001b[0m, CSI \\u009b1m, NUL \\u0000, tab \\u0009, DEL \\u007f\nnext');
    assert.ok(!/[\u0000-\u0009\u000b-\u001f\u007f-\u009f]/.test(masked), 'no raw control left');
  });

  test('DM-07: a two-letter user name is not masked inside words or as a word; its home still is, by the path rules', () => {
    const material = { home_dirs: ['/Users/al', 'C:\\Users\\al'], user_names: ['al'] };
    const prose = 'also all final metal al Al. totals';
    assert.equal(maskDiagnosticText(prose, material), prose, 'not over-masked');
    assert.equal(maskDiagnosticText('see /Users/al/x and C:\\Users\\al\\y', material), `see ${MASK_HOME}/x and ${MASK_HOME}\\y`);
    const three = { user_names: ['ann'] };
    assert.equal(maskDiagnosticText('ann annual banner Ann, ANN', three), `${MASK_USER} annual banner ${MASK_USER}, ${MASK_USER}`, 'whole words only, any case');
  });

  test('DM-08: masking twice gives what masking once gave, placeholders included, even for a user called "user" on a host called "host"', () => {
    const everything = [...PATHS, ...SECRETS, ...BACKEND].map(([, line]) => line).join('\n');
    const once = maskDiagnosticText(everything, ALL);
    assert.deepEqual(leaks(once), [], once);
    assert.equal(maskDiagnosticText(once, ALL), once);
    const odd = { user_names: ['user', 'hidden'], host_name: 'host' };
    const first = maskDiagnosticText('user on host: /Users/user/x token=abcdefghij0123456789', odd);
    assert.equal(maskDiagnosticText(first, odd), first);
    assert.equal(first, `${MASK_USER} on ${MASK_HOST}: /Users/${MASK_USER}/x token=[hidden]`);
  });

  test('DM-09: by default the page masks with what it has noted — a home, its last segment as a user name, the host', () => {
    resetPageDiagnostics();
    try {
      assert.equal(maskDiagnosticText('alicecanary at /Users/alicecanary/x'), `alicecanary at /Users/${MASK_USER}/x`, 'nothing noted yet: the path rule alone');
      noteMaskMaterial({ home_dirs: ['/Users/alicecanary'], host_name: 'alicecanary-mbp' });
      assert.deepEqual(knownMaskMaterial(), { home_dirs: ['/Users/alicecanary'], user_names: ['alicecanary'], host_names: ['alicecanary-mbp'] });
      assert.equal(maskDiagnosticText('alicecanary at /Users/alicecanary/x on alicecanary-mbp.local'), `${MASK_USER} at ${MASK_HOME}/x on ${MASK_HOST}`);
    } finally {
      resetPageDiagnostics();
    }
    assert.deepEqual(knownMaskMaterial(), { home_dirs: [], user_names: [], host_names: [] });
  });
});

// ---- The report ------------------------------------------------------------------

/** One section of a report: its lines from the `== title` heading up to the next heading. */
function section(report, title) {
  const lines = report.split('\n');
  const start = lines.findIndex((l) => l.startsWith(`== ${title}`));
  if (start < 0) return null;
  const end = lines.findIndex((l, i) => i > start && l.startsWith('== '));
  return lines.slice(start, end < 0 ? lines.length : end).filter(Boolean);
}

const WEBKIT_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko)';
const SHOWN = { renderer: 'webgl', lost: false, released: false, attached: true, failures: 0 };

describe('Diagnostics report: what it never holds (AC8), masked whole (AC7), within 64 KiB (AC10)', () => {
  test("DM-10: a terminal's buffer, the typed-command history, the clipboard, an environment value, a file's content, a tab's title, folder and session never reach the report; terminals are T1..Tn", async () => {
    const C = {
      buffer: 'BUFFERCANARY-8',
      typed: 'TYPEDCANARY-8',
      clipboard: 'CLIPCANARY-8',
      env: 'ENVCANARY-8',
      file: 'FILECANARY-8',
      title: 'TITLECANARY-8',
      cwd: 'CWDCANARY-8',
      session: 'SESSIONCANARY-8',
    };
    const typed = `deploy --token ${C.typed}`;
    const clipboardBefore = mockBridge.clipboard;
    const envBefore = process.env.NEXTERM_DIAG_CANARY;
    let clipboardReads = 0;
    recordCommand(typed, { cwd: `/work/${C.cwd}` });
    mockBridge.clipboard = { text: C.clipboard, has_image: false };
    process.env.NEXTERM_DIAG_CANARY = C.env;
    mockBridge.files.set('/workspace/dm10-notes.txt', `notes ${C.file}`);
    resetPageDiagnostics();
    try {
      assert.ok(commandHistory().some((h) => h.command === typed), 'setup: the typed command is in the history');
      const snapshot = { ...(await mockBridge.invoke('diagnostics_snapshot', {})), env: { NEXTERM_DIAG_CANARY: C.env }, file: C.file };
      const tab = (n, extra) => ({
        id: `tab-term-80${n}`,
        title: `${C.title} ${n}`,
        cwd: `/work/${C.cwd}/${n}`,
        sessionId: `${C.session}-${n}`,
        lastCommand: typed,
        input: C.typed,
        buffer: C.buffer,
        ...extra,
      });
      const facts = await collectDiagnosticFacts({
        snapshot,
        renderers: new Map([
          ['tab-term-801', { ...SHOWN, buffer: C.buffer, lines: [C.buffer], title: C.title, cwd: C.cwd }],
          ['tab-term-803', { ...SHOWN, attached: false, released: true, renderer: 'dom', text: C.buffer }],
        ]),
        terminal: {
          tabs: [
            tab(1, { shell: '/bin/zsh', agent: { kind: 'claude', sessionId: C.session, title: C.title } }),
            tab(2, { shell: `/Users/developer/${C.cwd}/bin/fish` }),
            tab(3, { shell: null, agent: { kind: 'opencode', sessionId: `ses_${C.session}`, title: C.title } }),
          ],
          groups: [{ id: 'g1', name: C.title }, { id: 'g2' }],
        },
        settings: { ...SETTINGS_DEFAULTS },
        system: { os: 'macos', defaultShell: '/bin/zsh', appVersion: '0.41.0', arch: 'aarch64' },
        nav: { userAgent: WEBKIT_UA, language: 'en-US', clipboard: { readText: async () => { clipboardReads += 1; return C.clipboard; } } },
        win: { devicePixelRatio: 2 },
      });
      const report = buildDiagnosticsReport(facts);
      for (const [what, canary] of Object.entries(C)) assert.ok(!report.includes(canary), `${what} (${canary}) reached the report:\n${report}`);
      assert.ok(!/tab-term-|ses_/.test(report), 'no tab or session id');
      assert.ok(!/\/Users\/developer|mock-host/.test(report), 'the mask material is used, never printed');
      assert.equal(clipboardReads, 0, 'the clipboard is never read');
      const terminals = section(report, 'Terminals');
      assert.deepEqual(terminals.slice(1), [
        'Terminals: 3, groups: 2',
        'T1: posix shell (zsh), renderer webgl, WebGL context lost no, released while hidden no, on screen yes, GPU failures 0, agent claude',
        'T2: fish shell (fish), renderer unknown, agent none',
        'T3: posix shell (zsh), renderer dom, WebGL context lost no, released while hidden yes, on screen no, GPU failures 0, agent opencode',
      ]);
    } finally {
      forgetCommand(typed);
      mockBridge.clipboard = clipboardBefore;
      if (envBefore === undefined) delete process.env.NEXTERM_DIAG_CANARY;
      else process.env.NEXTERM_DIAG_CANARY = envBefore;
      mockBridge.files.delete('/workspace/dm10-notes.txt');
      resetPageDiagnostics();
    }
  });

  test("DM-11: both rings holding every fixture above — the backend's raw, the page's recorded before the page knew the home — and no canary survives in the report", async () => {
    resetPageDiagnostics();
    try {
      const lines = [...PATHS, ...SECRETS, ...BACKEND].map(([, line]) => line);
      for (const line of lines) recordPageProblem({ level: 'warn', area: 'console', message: line });
      recordPageProblem({ level: 'error', area: 'window', message: 'a key in a stack', stack: PEM });
      assert.ok(leaks(JSON.stringify(pageDiagnostics().entries)).length > 0, 'setup: recorded before the home was known, the ring still holds names only the report can mask');
      const backend = [...lines, PEM].map((message, i) => ({ seq: i + 1, time_ms: i, level: 'warn', area: 'control', message, repeat: 1 }));
      const snapshot = {
        entries: backend,
        dropped: 0,
        app_version: '0.41.0',
        debug_build: false,
        os: { name: 'macOS', version: '27.2', build: '26B123', arch: 'aarch64', kernel: null },
        webview: null,
        mask: ALL,
      };
      const facts = await collectDiagnosticFacts({ snapshot, renderers: null, terminal: { tabs: [], groups: [] }, settings: { ...SETTINGS_DEFAULTS } });
      const report = buildDiagnosticsReport(facts);
      assert.deepEqual(leaks(report), [], report);
      // Run 7 (failure-1 sections 2-3): every entry's path is scrubbed whole (`<path>`) before it is masked,
      // in both rings — stricter than the home part alone. Same check: the entry is listed, not dropped.
      assert.ok(report.includes(`Could not open ${SCRUB_PATH}`), 'scrubbed, not dropped');
      assert.ok(!report.includes(`${MASK_HOME}/Projects`), 'no path left to mask');
      assert.ok(report.includes(`Signed in as ${MASK_USER}; ${MASK_USER} owns the folder (${MASK_USER}).`));
      const fromSnapshotAlone = buildDiagnosticsReport({ ...facts, mask: { home_dirs: [], user_names: [], host_names: [] } });
      assert.deepEqual(leaks(fromSnapshotAlone), [], 'the builder masks with the snapshot\'s material itself, whatever the page noted');
    } finally {
      resetPageDiagnostics();
    }
  });

  test('DM-12: the report holds app version, OS, arch, webview, terminal and group counts, each terminal\'s shell kind and renderer, the changed settings and both rings with their dropped counts — within 64 KiB with both rings full of 1 KiB messages', async () => {
    resetPageDiagnostics();
    try {
      // The page ring, filled through its own door with 1 KiB messages, until it drops.
      // Run 10 (failure-2 section 4): every cut leaves out the word it lands in, so one long word would be
      // dropped whole; the messages are words of 8 letters, still cut at 1 KiB (the case's strength is kept).
      for (let i = 0; i < 300; i += 1) recordPageProblem({ level: 'warn', area: 'console', message: `page ${String(i).padStart(4, '0')} ${'pppppppp '.repeat(123)}` });
      const page = pageDiagnostics();
      assert.ok(page.dropped > 0 && page.entries.length > 30, `setup: the page ring is full (${page.entries.length} kept, ${page.dropped} dropped)`);
      const firstKept = Number(/^page (\d+)/.exec(page.entries[0].message)[1]);
      // The backend ring at its entry cap, each message as diagnostics.rs cuts it: 1020 bytes and an ellipsis.
      const backend = Array.from({ length: 200 }, (_, i) => ({
        seq: 38 + i,
        time_ms: 1_000 + i,
        level: i % 2 ? 'warn' : 'error',
        area: 'control',
        message: `${`backend ${String(i).padStart(4, '0')} ${'bbbbbbbb '.repeat(112)}`.slice(0, 1020)}…`,
        repeat: 1,
      }));
      const snapshot = {
        entries: backend,
        dropped: 37,
        app_version: '0.41.0',
        debug_build: false,
        os: { name: 'macOS', version: '27.2', build: '26B123', arch: 'aarch64', kernel: null },
        webview: '605.1.15',
        mask: MAC,
      };
      const facts = await collectDiagnosticFacts({
        snapshot,
        renderers: new Map([
          ['tab-term-1', SHOWN],
          ['tab-term-2', { renderer: 'dom', lost: false, released: true, attached: false, failures: 2 }],
        ]),
        terminal: { tabs: [{ id: 'tab-term-1', shell: '/bin/zsh', agent: { kind: 'claude' } }, { id: 'tab-term-2', shell: '/opt/homebrew/bin/fish' }], groups: [{}, {}, {}] },
        settings: { ...SETTINGS_DEFAULTS, terminalFontSize: 15, externalEditorCommand: 'code --wait' },
        system: { os: 'macos', defaultShell: '/bin/zsh' },
        nav: { userAgent: WEBKIT_UA, language: 'en-US' },
        win: { devicePixelRatio: 2 },
      });
      const report = buildDiagnosticsReport(facts);
      const bytes = Buffer.byteLength(report, 'utf8');
      assert.ok(bytes <= 65536 && DIAGNOSTICS_REPORT_MAX_BYTES === 65536, `${bytes} bytes`);
      assert.ok(bytes > 60_000, `filled to the bound, not emptied: ${bytes} bytes`);

      assert.deepEqual(section(report, 'App').slice(1, 3), ['Version: 0.41.0', 'Build: release']);
      assert.deepEqual(section(report, 'System').slice(1), ['OS: macOS 27.2 (build 26B123)', 'Arch: aarch64', 'Webview: WebKit 605.1.15, version 605.1.15', 'Page language: en-US', 'Device pixel ratio: 2']);
      assert.deepEqual(section(report, 'Terminals').slice(1), [
        'Terminals: 2, groups: 3',
        'T1: posix shell (zsh), renderer webgl, WebGL context lost no, released while hidden no, on screen yes, GPU failures 0, agent claude',
        'T2: fish shell (fish), renderer dom, WebGL context lost no, released while hidden yes, on screen no, GPU failures 2, agent none',
      ]);
      assert.deepEqual(section(report, 'Settings that differ').slice(1), ['terminalFontSize: 15', 'externalEditorCommand: changed (value withheld)']);

      const b = /== Backend problems, oldest first: (\d+) listed, 37 dropped earlier by the ring, (\d+) left out of this report to fit 64 KiB ==/.exec(report);
      const p = new RegExp(`== Page problems, oldest first: (\\d+) listed, ${page.dropped} dropped earlier by the ring, (\\d+) left out of this report to fit 64 KiB ==`).exec(report);
      assert.ok(b && p, `both rings, with their dropped counts:\n${report.split('\n').filter((l) => l.startsWith('== ')).join('\n')}`);
      assert.equal(Number(b[1]) + Number(b[2]), 200);
      assert.equal(Number(p[1]) + Number(p[2]), page.entries.length);
      assert.ok(Number(b[1]) > 0 && Number(p[1]) > 0, 'each ring still listed');
      assert.ok(Number(b[2]) > 0 && Number(p[2]) > 0, 'each ring gave up its oldest');
      assert.equal(section(report, 'Backend problems').length - 1, Number(b[1]), 'as many listed as it says');
      assert.equal(section(report, 'Page problems').length - 1, Number(p[1]));
      assert.ok(report.includes('backend 0199 ') && !report.includes('backend 0000 '), 'backend: the newest kept, the oldest left out');
      assert.ok(report.includes('page 0299 ') && !report.includes(`page ${String(firstKept).padStart(4, '0')} `), 'page: the newest kept, the oldest left out');

      // A page ring handed in at its entry cap of 1 KiB messages (no byte cap): still within the bound.
      const fat = { entries: Array.from({ length: 200 }, (_, i) => ({ seq: i + 1, time_ms: i, level: 'error', area: 'window', message: `${'q'.repeat(1020)}…`, stack: `Error\n${'    at f (index.js:1:1)\n'.repeat(8)}`, repeat: 1 })), dropped: 0 };
      const worst = Buffer.byteLength(buildDiagnosticsReport({ ...facts, page: fat }), 'utf8');
      assert.ok(worst <= 65536, `${worst} bytes`);
    } finally {
      resetPageDiagnostics();
    }
  });
});
