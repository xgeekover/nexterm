/**
 * Copy Diagnostics, the page ring fails closed (T-20261207-212239-a374,
 * failure-1 sections 1–3; AC6, AC7, AC8, AC15): what the reviewers proved
 * reached the report — a tab's title through an error toast, a link clicked
 * in a terminal and a workspace path through console lines, the backend's
 * own messages with their folders — and the rules that now keep them out
 * (DF-*).
 *
 *   - DF-01 … DF-03: `scrubDiagnosticText`, every path, URL and quote shape
 *     it is meant to catch, what it must leave alone (apostrophes, "1 / 2",
 *     the AC15 fixed messages, its own placeholders), run twice.
 *   - DF-04 … DF-08: the console capture keeps only its first argument,
 *     scrubbed, and an error's name and code; never a further value, an
 *     error's message or its stack; a withheld message alone; xterm's
 *     'Parsing error: ' line with terminal bytes after it; two warnings that
 *     differ in a path collapse into one.
 *   - DF-09 … DF-11: an error toast is the fixed words 'error toast' (and
 *     its caller's `diagnostic`), driven through the terminal store's
 *     read-only refusal with a title canary (R1), and the full report.
 *   - DF-12 … DF-13: the reviewers' other two probes on the real modules: a
 *     refused file:// link through openExternal (R2), a file that cannot be
 *     opened through the editor store (R3); canaries in neither ring nor
 *     report.
 *   - DF-17: a terminal asked to start in its folder or nowhere (strictCwd)
 *     whose spawn is refused with the folder in the error (B2).
 *   - DF-14 … DF-15: the backend's entries are scrubbed when the report is
 *     built (R3: `{root} is open…`, a link-refusal path, NEXTERM_CLI, a URL,
 *     a cut entry), while the report's own words stay as they are.
 *   - DF-16: a window error and a rejection: the message scrubbed, the stack
 *     frames only (never V8's first line, which repeats the message).
 * Retry 1, run 8 (failure-1 sections 5 and 6, the Queen's addition):
 *   - DF-18: a window error's, a rejection's and a text reason's message is
 *     cut to its first 160 characters once scrubbed, the error's name kept;
 *     a canary after them and one in quotes are in neither ring nor report.
 *   - DF-19: a Windows home under Users\ with a space in the user's name is
 *     one path to the scrubber and one user to the masker (R5).
 *   - DF-20: a secret name's value whatever its length; long hex and base64
 *     runs — and, the other way, words, versions, short git hashes, a UUID,
 *     paths, file:line and the report's own fields left alone (R5).
 *   - DF-21: an entry cut inside the user's name has that start masked (R5).
 *   - DF-22: a report from both rings full of 1 KiB slash runs builds in
 *     well under 200 ms (R6).
 *   - DF-23: while the error boundary takes an error, React's console line
 *     for it (the error itself, or 'The above error occurred in …') is not
 *     recorded; other lines are, and after it the same line is again (B3).
 * Retry 2, run 10 (failure-2 sections 3, 4 and 6):
 *   - DF-16 and DF-18 retargeted: a window error, a rejection and (EB-04)
 *     the boundary keep the error's name, code and place, never its message;
 *     a text reason only its length. DF-10: the toast diagnostic's cut
 *     leaves out the word it lands in.
 *   - DF-24: quotes (R3) — 'Bob's Secret Plan', ‘…’, «…», ‹…›, 「…」, 『…』,
 *     „…“, a quote opened at a word's edge and never closed.
 *   - DF-25: paths and addresses (R5) — ./, ../, ~name/, after `<`, `>` and
 *     `|`, scp's user@host:path, e-mail, IPv4 and IPv6; placeholders, the
 *     report's fields, versions, times and Rust paths left alone.
 *   - DF-26: cuts (R2) — a hex and a base64 key across the old 160-character
 *     cut and across the backend ring's 1 KiB cut, and across the page
 *     ring's 4 KiB read: no 8 characters of the key are left.
 *   - DF-27: reviewer A's `pty_spawn failed: psql … CMDCANARY` as an error
 *     rejection, a text rejection and a window error.
 *   - DF-28: what a thrown value is kept as — a string, a symbol, a number,
 *     a code or a name that is no identifier, a stack with no frame.
 * Run 11 (failure-3 N1, N3):
 *   - a console line is kept by its first words only when they start with
 *     one of NexTerm's heads (CONSOLE_HEADS), or are exactly xterm's parser
 *     error; any other line is CONSOLE_LIBRARY_ENTRY's fixed words. The
 *     cases that drove the console with made-up heads ('[x] …') now use a
 *     real head ('[Terminal] ', '[EditorStore] '), so they still check what
 *     is kept, exactly (DF-04..08, DF-23..25);
 *   - DF-30: reviewer A's three canaries (a folder with spaces after its
 *     last separator, a Windows one, a bare relative path) written by a
 *     library: in neither ring nor report, the fixed entry listed;
 *   - DF-31: "Backend facts: unavailable (…)" says why in fixed words only —
 *     a refusal quoting a folder, a timeout, a reason handed to the builder.
 * Canaries are invented; every case starts from an empty ring and puts the
 * console, the stores and the mock back.
 */
import { describe, test, assert } from '../e2e/harness/testFramework.js';
import {
  CONSOLE_LIBRARY_ENTRY,
  SCRUB_EMAIL,
  SCRUB_IP,
  SCRUB_PATH,
  SCRUB_TEXT,
  SCRUB_URL,
  TOAST_DIAGNOSTIC_MAX_CHARS,
  TOAST_ENTRY,
  dropCutWord,
  installDiagnosticsCapture,
  keptThrownText,
  maskDiagnosticSecrets,
  maskDiagnosticText,
  noteBoundaryCatching,
  noteMaskMaterial,
  pageDiagnostics,
  recordPageProblem,
  resetPageDiagnostics,
  scrubDiagnosticText,
  withholdConsoleDetails,
} from '../../src/lib/diagnostics.js';
import {
  SNAPSHOT_REASON_WITHHELD,
  SNAPSHOT_REFUSED,
  buildDiagnosticsReport,
  collectDiagnosticFacts,
  copyDiagnosticsAndConfirm,
  snapshotLate,
} from '../../src/lib/diagnosticsReport.js';
import { resetToasts, setToastTimers, useToastStore } from '../../src/stores/toastStore.js';
import { useTerminalStore } from '../../src/stores/terminalStore.js';
import { useEditorStore } from '../../src/stores/editorStore.js';
import { openExternal } from '../../src/lib/openExternal.js';
import { mockBridge } from '../../src/lib/ipc.js';

const ringText = () => JSON.stringify(pageDiagnostics());
const messages = () => pageDiagnostics().entries.map((e) => e.message);
/** What a library's console line is kept as (run 11, failure-3 N1). */
const LIBRARY = CONSOLE_LIBRARY_ENTRY;

/** A console whose calls are noted and shown nowhere. */
function quietConsole() {
  const calls = [];
  return { calls, target: { error: (...args) => calls.push(['error', args]), warn: (...args) => calls.push(['warn', args]) } };
}

/** `fn` with the capture on the given targets, every original back after. */
async function captured(targets, fn) {
  resetPageDiagnostics();
  const uninstall = installDiagnosticsCapture({ win: null, console: null, toastStore: null, systemStore: null, ...targets });
  try {
    await fn();
  } finally {
    uninstall();
  }
}

/** `fn` with the capture on the global console, its warn and error silent (each call noted, as the inspector would show it). */
async function onTheConsole(targets, fn) {
  const { warn, error } = console;
  const shown = [];
  console.warn = (...args) => shown.push(args.map(String).join(' '));
  console.error = (...args) => shown.push(args.map(String).join(' '));
  try {
    await captured({ console, ...targets }, () => fn(shown));
  } finally {
    console.warn = warn;
    console.error = error;
  }
}

/** The full report as Copy Diagnostics builds it, from the real ring and stores, with `snapshot` (or none). */
async function fullReport(snapshot = null) {
  const facts = await collectDiagnosticFacts({
    snapshot,
    snapshotError: snapshot ? null : 'no backend in this suite',
    renderers: null,
    settings: {},
    system: {},
    nav: {},
    win: {},
  });
  return buildDiagnosticsReport(facts);
}

const AC15_FIXED = [
  '[TerminalStore] A project command was not typed, and no terminal could show why:',
  '[TerminalStore] A resume continues the most recent conversation, and no terminal could show why:',
  '[TerminalStore] Could not start a terminal in its folder — using the default directory:',
  '[TerminalStore] Could not start the first terminal in its folder — using the open folder:',
  '[TerminalStore] Could not restore a terminal — skipping it:',
];

describe('Copy Diagnostics fails closed: the scrubber', () => {
  test('DF-01: absolute paths in every spelling become <path>, the words around them kept', () => {
    const cases = [
      ['Failed to open file /srv/clients/acme/PATHCANARY.md:', `Failed to open file ${SCRUB_PATH}:`],
      ['root ~/work/PATHCANARY is open', `root ${SCRUB_PATH} is open`],
      ['Could not open C:\\Users\\bob\\PATHCANARY\\x.txt now', `Could not open ${SCRUB_PATH} now`],
      ['Could not open c:/users/bob/PATHCANARY/x.txt', `Could not open ${SCRUB_PATH}`],
      ['json "C:\\\\Users\\\\bob\\\\PATHCANARY"', `json ${SCRUB_TEXT}`],
      ['doubled C:\\\\Users\\\\bob\\\\PATHCANARY', `doubled ${SCRUB_PATH}`],
      ['share \\\\fileserver\\PATHCANARY\\x and \\\\?\\C:\\long\\PATHCANARY', `share ${SCRUB_PATH} and ${SCRUB_PATH}`],
      ['a folder with spaces /Users/bob/My PATHCANARY/notes/x.md.', `a folder with spaces ${SCRUB_PATH}.`],
      ['rename /a/PATHCANARY -> /b/PATHCANARY:', `rename ${SCRUB_PATH} -> ${SCRUB_PATH}:`],
      ['(at /x/PATHCANARY.js:1:2)', `(at ${SCRUB_PATH})`],
      ['NEXTERM_CLI=/opt/PATHCANARY/bin/nexterm-cli', `NEXTERM_CLI=${SCRUB_PATH}`],
    ];
    for (const [text, want] of cases) assert.equal(scrubDiagnosticText(text), want, text);
  });

  test('DF-02: URLs of any scheme become <url>; quoted spans in four quote styles become <text>, a quote never closed to the end', () => {
    const cases = [
      ['see https://example.com/a?code=URLCANARY#x) now', `see ${SCRUB_URL}) now`],
      ['file:///srv/acme/URLCANARY%20x.pdf', SCRUB_URL],
      ['ssh://bob@host/URLCANARY and vscode://file/URLCANARY', `${SCRUB_URL} and ${SCRUB_URL}`],
      ["title 'acme-prod TITLECANARY' refused", `title ${SCRUB_TEXT} refused`],
      ['said "psql -U admin CMDCANARY" then', `said ${SCRUB_TEXT} then`],
      ['ran `rm CMDCANARY` and \u201cquoted CANARY\u201d', `ran ${SCRUB_TEXT} and ${SCRUB_TEXT}`],
      ['unclosed "rest of it CANARY', `unclosed ${SCRUB_TEXT}`],
      ["unclosed 'rest of it CANARY", `unclosed ${SCRUB_TEXT}`],
      ["'C:\\Users\\bob\\My Docs\\CANARY.txt' is gone", `${SCRUB_TEXT} is gone`],
    ];
    for (const [text, want] of cases) assert.equal(scrubDiagnosticText(text), want, text);
    for (const [text] of cases) assert.ok(!/CANARY/.test(scrubDiagnosticText(text)), text);
  });

  test('DF-03: what is not a path, URL or quote is left as it was; scrubbing twice gives what once gave', () => {
    const kept = [
      "[Terminal] could not answer cmd's question:",
      "it's the user's own",
      '60 KiB / 64 KiB, and/or 1/2',
      'Uncaught TypeError: x is not a function (index-abc123.js:12:34)',
      'ghp_[hidden] for <user> on <host> at ~',
      'xterm.js: Parsing error: ',
      ...AC15_FIXED,
    ];
    for (const text of kept) assert.equal(scrubDiagnosticText(text), text, text);
    const mixed = "open '/a b/c' at https://x.y/z and /p/q, C:\\r and \"s\"";
    const once = scrubDiagnosticText(mixed);
    // A word after a path that holds a separator continues it (a folder name with a space): the drive path joins the first.
    assert.equal(once, `open ${SCRUB_TEXT} at ${SCRUB_URL} and ${SCRUB_PATH} and ${SCRUB_TEXT}`);
    assert.equal(scrubDiagnosticText(once), once, 'scrubbed twice');
    assert.equal(scrubDiagnosticText(''), '');
    assert.equal(scrubDiagnosticText(null), '');
  });
});

describe('Copy Diagnostics fails closed: the console capture keeps the first argument only', () => {
  // Run 11 (failure-3 N1): the first argument starts with a head of NexTerm's ('[Terminal] '), as every console
  // site of src/ does (DCS-05); a made-up head ('[x] ') is now a library's line (DF-30). Still exact.
  test("DF-04: a further argument is dropped — text, an object, a number; an error adds its name and code, never its message nor its stack", async () => {
    const { target, calls } = quietConsole();
    await captured({ console: target }, () => {
      const err = new Error('could not open /srv/ERRCANARY');
      err.code = 'ENOENT';
      const plain = new TypeError("reading 'ERRCANARY2'");
      const args = ['[Terminal] could not:', '/srv/ARGCANARY', { path: 'OBJCANARY' }, 42, err, plain];
      target.error(...args);
      assert.equal(calls.length, 1);
      args.forEach((a, i) => assert.ok(Object.is(calls[0][1][i], a), `argument ${i} handed to the console as it was`));
      const [entry] = pageDiagnostics().entries;
      assert.equal(entry.message, '[Terminal] could not: [Error ENOENT] [TypeError]');
      assert.equal(entry.stack, null, 'no stack from a console argument');
      assert.ok(!/CANARY/.test(ringText()), ringText());
    });
  });

  // Run 11 (failure-3 N1): a first argument that is not text is no line of NexTerm's (DCS-05: every site's first
  // argument is text), so it is a library's: the fixed words for its level, then its kind or its error's name and
  // code as before. Still exact on every entry.
  test('DF-05: a first argument that is not text adds its kind only; an error there, its name and code; one that throws while read, a fixed phrase', async () => {
    const { target } = quietConsole();
    await captured({ console: target }, () => {
      const odd = new Error('ERRCANARY');
      odd.name = 'title: TITLECANARY with spaces';
      odd.code = { not: 'a code' };
      target.error(new RangeError('ERRCANARY'));
      target.error(odd);
      target.warn({ title: 'OBJCANARY' });
      target.warn(['ARRCANARY']);
      target.warn(null);
      target.warn(7);
      const hostile = new Proxy({}, { getPrototypeOf() { throw new Error('no'); }, get() { throw new Error('no'); }, has() { throw new Error('no'); } });
      target.warn(hostile);
      target.warn('[Terminal] hostile after:', hostile);
      assert.deepEqual(messages(), [
        `${LIBRARY.error} [RangeError]`,
        `${LIBRARY.error} [Error]`,
        `${LIBRARY.warn} [object]`,
        `${LIBRARY.warn} [array]`,
        `${LIBRARY.warn} [null]`,
        `${LIBRARY.warn} [number]`,
        `${LIBRARY.warn} [object]`,
        '[Terminal] hostile after:',
      ]);
      assert.ok(!/CANARY/.test(ringText()), ringText());
    });
  });

  // Run 11 (failure-3 N1): a real head ('[EditorStore] ') in place of '[x] '. Still exact.
  test('DF-06: the first argument is scrubbed; a withheld message is kept alone, errors after it included', async () => {
    const { target } = quietConsole();
    const WITHHELD = withholdConsoleDetails('[DF-06] withheld, fixed words:');
    await captured({ console: target }, () => {
      target.warn(`[EditorStore] Failed to open /srv/clients/PATHCANARY.md at https://h/URLCANARY for 'TITLECANARY':`);
      const err = new Error('x');
      err.code = 'EACCES';
      target.warn(WITHHELD, 'CMDCANARY', err);
      assert.deepEqual(messages(), [`[EditorStore] Failed to open ${SCRUB_PATH} at ${SCRUB_URL} for ${SCRUB_TEXT}:`, WITHHELD]);
      assert.ok(!/CANARY/.test(ringText()), ringText());
    });
  });

  // Run 11 (failure-3 N1): only xterm's parser error, exactly, is kept by its words (CONSOLE_LIBRARY_LINES, pinned
  // against the bundle by DCS-06); any other xterm line, the bare prefix included, is a library's fixed words.
  test("DF-07: xterm's own 'Parsing error: ' line keeps its fixed words; the parser state after it, terminal bytes included, is dropped; any other xterm line is a library's", async () => {
    const { target } = quietConsole();
    await captured({ console: target }, () => {
      // The shape of xterm's LogService call: console.error('xterm.js: ' + message, ...optionalParams).
      const state = { position: 3, code: 0x41, currentState: 4, collect: 'XTERMCANARY', params: [1, 2], abort: false, data: 'XTERMCANARY2 secret line' };
      target.error('xterm.js: Parsing error: ', state);
      target.warn('xterm.js: ', 'XTERMCANARY3');
      target.error('xterm.js: Parsing error: XTERMCANARY4 /Users/bob/Acme Plan', state);
      target.warn('xterm.js: writeSync is unreliable and will be removed soon.');
      assert.deepEqual(messages(), ['xterm.js: Parsing error: ', LIBRARY.warn, LIBRARY.error, LIBRARY.warn]);
      assert.ok(!/CANARY/.test(ringText()), ringText());
    });
  });

  test('DF-08: two warnings that differ only in a path are one problem, counted twice (the repeat check sees the scrubbed text)', async () => {
    const { target } = quietConsole();
    await captured({ console: target }, () => {
      // Run 11 (failure-3 N1): a real head in place of '[x] '. Still exact.
      target.warn('[Terminal] could not watch /srv/a/ONE');
      target.warn('[Terminal] could not watch /srv/b/TWO');
      target.warn('[Terminal] could not watch C:\\c\\THREE');
      const entries = pageDiagnostics().entries;
      assert.deepEqual(entries.map((e) => [e.message, e.repeat]), [[`[Terminal] could not watch ${SCRUB_PATH}`, 3]]);
    });
  });
});

describe('Copy Diagnostics fails closed: an error toast is fixed words (R1)', () => {
  test("DF-09: the terminal store's read-only refusal names the tab's title in its toast; the ring keeps 'error toast', no title, in the ring or the full report", async () => {
    const restoreTimers = setToastTimers({ setTimeout: () => 0, clearTimeout: () => {} });
    const before = useTerminalStore.getState();
    try {
      useTerminalStore.setState({
        tabs: [{ id: 'df-09', title: 'Terminal', programTitle: 'acme-prod-db: psql -U admin TITLECANARY', defaultTitle: 'Terminal' }],
        activeTabId: 'df-09',
      });
      await captured({ toastStore: useToastStore }, async () => {
        assert.equal(useTerminalStore.getState().noteReadOnlyInput('df-09', 1_000), true, 'the refusal was said');
        const toast = useToastStore.getState().toasts.at(-1);
        assert.equal(toast.kind, 'error');
        assert.ok(toast.text.includes('TITLECANARY'), `setup: the toast on screen names the title as before: ${toast.text}`);
        assert.deepEqual(pageDiagnostics().entries.map((e) => [e.level, e.area, e.message]), [['error', 'toast', TOAST_ENTRY]]);
        assert.ok(!ringText().includes('TITLECANARY'), ringText());
        const report = await fullReport();
        assert.ok(!report.includes('TITLECANARY'), 'the title in the report');
        assert.ok(new RegExp(`error \\[toast\\] ${TOAST_ENTRY}$`, 'm').test(report), `the fixed entry listed: ${report.slice(-400)}`);
      });
    } finally {
      useTerminalStore.setState({ tabs: before.tabs, activeTabId: before.activeTabId });
      restoreTimers();
      resetToasts();
    }
  });

  // Retargeted in run 10 (failure-2 section 4): the 80-character cut leaves out the word it lands in
  // ('… long words lon' loses 'lon'). Still exact on every entry.
  test("DF-10: a toast's caller-set `diagnostic` follows the fixed words, cut to 80 characters without the word the cut lands in; a confirmation is never kept, nor its diagnostic", async () => {
    const restoreTimers = setToastTimers({ setTimeout: () => 0, clearTimeout: () => {} });
    try {
      await captured({ toastStore: useToastStore }, () => {
        const show = (t) => useToastStore.getState().show(t);
        show({ kind: 'error', text: 'Not saved: /srv/TOASTCANARY is full', diagnostic: 'save refused by the disk' });
        show({ kind: 'confirm', text: 'Saved CONFIRMCANARY', diagnostic: 'never kept' });
        show({ kind: 'error', text: 'Other TOASTCANARY2', diagnostic: `  ${'long words '.repeat(20)}  ` });
        show({ kind: 'error', text: 'Third TOASTCANARY3', diagnostic: 42 });
        assert.deepEqual(messages(), [
          `${TOAST_ENTRY}: save refused by the disk`,
          `${TOAST_ENTRY}: ${'long words '.repeat(7).trim()}`,
          TOAST_ENTRY,
        ]);
        assert.equal(TOAST_DIAGNOSTIC_MAX_CHARS, 80);
        assert.ok(!/CANARY|never kept/.test(ringText()), ringText());
        const toasts = useToastStore.getState().toasts;
        assert.equal(toasts.find((t) => t.kind === 'confirm')?.diagnostic, undefined, 'a confirmation carries no diagnostic');
        assert.equal(toasts.find((t) => t.text === 'Third TOASTCANARY3')?.diagnostic, undefined, 'a diagnostic that is not text is not kept');
      });
    } finally {
      restoreTimers();
      resetToasts();
    }
  });

  test('DF-11: two different error toasts back to back are one problem twice — the text that differs is not kept to tell them apart', async () => {
    const restoreTimers = setToastTimers({ setTimeout: () => 0, clearTimeout: () => {} });
    try {
      await captured({ toastStore: useToastStore }, () => {
        useToastStore.getState().show({ kind: 'error', text: 'Not typed: ONE is read-only' });
        useToastStore.getState().show({ kind: 'error', text: 'Not typed: TWO is read-only' });
        assert.deepEqual(pageDiagnostics().entries.map((e) => [e.message, e.repeat]), [[TOAST_ENTRY, 2]]);
      });
    } finally {
      restoreTimers();
      resetToasts();
    }
  });
});

describe("Copy Diagnostics fails closed: the reviewers' console probes on the real modules (R2, R3)", () => {
  test('DF-12: a file:// link clicked in a terminal, refused by openExternal — on the console, not in the ring or the report', async () => {
    await onTheConsole({}, async (shown) => {
      assert.equal(await openExternal('file:///srv/clients/acme/URLCANARY.pdf'), false, 'refused');
      assert.ok(shown.some((line) => line.includes('URLCANARY')), 'the console still shows the link');
      assert.deepEqual(messages(), ['[openExternal] refused a URL that is not http(s):']);
      assert.ok(!(await fullReport()).includes('URLCANARY'), 'the link in the report');
    });
  });

  test('DF-13: a file in the open folder that cannot be opened — its path on the console, not in the ring or the report', async () => {
    const path = '/srv/clients/acme PATHCANARY/notes PATHCANARY2.md';
    mockBridge.invoke = function failing(command, args, ...rest) {
      if (command === 'fs_read_file') return Promise.reject(`Failed to read file '${args?.path}': No such file or directory (os error 2)`);
      return Object.getPrototypeOf(mockBridge).invoke.call(mockBridge, command, args, ...rest);
    };
    const restoreTimers = setToastTimers({ setTimeout: () => 0, clearTimeout: () => {} });
    const before = useEditorStore.getState();
    try {
      await onTheConsole({ toastStore: useToastStore }, async (shown) => {
        let failed = false;
        await useEditorStore.getState().openFile(path).catch(() => { failed = true; });
        assert.ok(failed, 'setup: the open failed, as a refused read does');
        assert.ok(shown.some((line) => line.includes('PATHCANARY')), 'the console still shows the path');
        assert.ok(messages().includes('[EditorStore] Failed to open a file:'), JSON.stringify(messages()));
        assert.ok(!/PATHCANARY/.test(ringText()), ringText());
        assert.ok(!/PATHCANARY/.test(await fullReport()), 'the path in the report');
      });
    } finally {
      delete mockBridge.invoke;
      useEditorStore.setState({ tabs: before.tabs, activeTabId: before.activeTabId, openFailure: before.openFailure });
      restoreTimers();
      resetToasts();
    }
  });
});

describe('Copy Diagnostics fails closed: a terminal asked to start in its folder or nowhere (B2)', () => {
  test("DF-17: strictCwd, and the backend's spawn refusal quotes the folder — the folder is on the console only; the ring keeps the fixed words and the error's name", async () => {
    const folder = '/srv/clients/acme CWDCANARY/proj';
    const before = useTerminalStore.getState();
    mockBridge.invoke = function refusing(command, args, ...rest) {
      if (command === 'pty_spawn') return Promise.reject(new Error(`cannot start a shell in ${args?.cwd ?? folder}: CWDCANARY2 refused`));
      return Object.getPrototypeOf(mockBridge).invoke.call(mockBridge, command, args, ...rest);
    };
    try {
      await onTheConsole({}, async (shown) => {
        const made = await useTerminalStore.getState().createTab({ cwd: folder, strictCwd: true });
        assert.equal(made, null, 'setup: no terminal was made');
        assert.ok(shown.some((line) => line.includes('CWDCANARY')), 'the console still shows why');
        assert.deepEqual(messages(), ['[TerminalStore] Failed to create terminal tab: [Error]']);
        assert.ok(!/CWDCANARY/.test(ringText()), ringText());
        assert.ok(!/CWDCANARY/.test(await fullReport()), 'the folder in the report');
      });
    } finally {
      delete mockBridge.invoke;
      useTerminalStore.setState({ tabs: before.tabs, activeTabId: before.activeTabId });
    }
  });
});

describe("Copy Diagnostics fails closed: the backend's entries in the report (R3)", () => {
  const BACKEND = [
    '/Users/alice/work/ROOTCANARY is open in another NexTerm window',
    "agent history: refused a link at '/srv/LINKCANARY/history.json'",
    'NEXTERM_CLI=/opt/CLICANARY/bin/nexterm-cli could not be written',
    'could not watch C:\\Users\\bob\\WINCANARY\\proj',
    'update check: https://updates.example/URLCANARY?token=x failed',
    `scrollback: could not save ${'x'.repeat(980)} /srv/CUTCANARY/long/path/that/is/cut\u2026`,
  ];
  const snapshot = (entries) => ({
    app_version: '0.40.0',
    debug_build: false,
    os: { name: 'macOS', version: '15.0', arch: 'aarch64' },
    webview: '20621',
    mask: { home_dirs: ['/Users/alice'], user_names: ['alice'], host_name: 'alice-mbp' },
    entries: entries.map((message, i) => ({ seq: i + 1, time_ms: 1_000 + i, level: 'warn', area: 'backend', message, repeat: 1 })),
    dropped: 0,
  });

  // Run 9 (failure-2 §1): a real backend no longer sends such messages — its ring keeps each site's fixed
  // summary (pinned in DBS-04, through the report in DBS-08; the fs.rs folder canary is the Rust test
  // a_folder_that_cannot_be_watched_leaves_no_folder_name_in_copy_diagnostics). DF-14 is kept unchanged, at
  // full strength, as the report-time scrubber's defence-in-depth check on hostile backend entries.
  test('DF-14: every backend entry is scrubbed when the report is built — no folder, link-refusal path, NEXTERM_CLI path, Windows path, URL or cut path', async () => {
    resetPageDiagnostics();
    const report = await fullReport(snapshot(BACKEND));
    assert.ok(!/CANARY/.test(report), report.split('\n').filter((l) => /CANARY/.test(l)).join('\n'));
    const listed = report.split('== Backend problems')[1].split('== Page problems')[0];
    assert.ok(listed.includes(`${SCRUB_PATH} is open in another NexTerm window`), listed);
    assert.ok(listed.includes(`refused a link at ${SCRUB_TEXT}`), listed);
    assert.ok(listed.includes(`NEXTERM_CLI=${SCRUB_PATH} could not be written`), listed);
    assert.ok(listed.includes(`could not watch ${SCRUB_PATH}`), listed);
    assert.ok(listed.includes(`update check: ${SCRUB_URL} failed`), listed);
    assert.ok(/scrollback: could not save x+ <path>…/.test(listed), `the cut entry keeps its ellipsis: ${listed.slice(-200)}`);
  });

  test("DF-15: the report's own words, the AC15 fixed messages and an entry with nothing to scrub are left as they were", async () => {
    const { target } = quietConsole();
    await captured({ console: target }, async () => {
      for (const fixed of AC15_FIXED) target.warn(withholdConsoleDetails(fixed), 'CMDCANARY');
      const report = await fullReport(snapshot(['the control API listens; 3 clients']));
      for (const fixed of AC15_FIXED) assert.ok(report.includes(`[console] ${fixed}`), fixed);
      assert.ok(report.includes('] the control API listens; 3 clients'), 'a plain backend entry as it was');
      assert.ok(report.startsWith('NexTerm diagnostics report. Masked: home folders (~), user names (<user>), the host name (<host>), tokens and passwords ([hidden]).'), report.slice(0, 200));
      assert.ok(/^== Backend problems, oldest first: 1 listed/m.test(report) && /^== Page problems, oldest first: 5 listed/m.test(report), 'the section lines');
      assert.ok(!report.includes('CMDCANARY'));
    });
  });
});

describe('Copy Diagnostics fails closed: window errors and rejections', () => {
  // Retargeted in run 10 (failure-2 section 3; was: the message scrubbed): no message is kept at all — the
  // error's name and its place (the event's script, else the first frame's), a text reason's length. The
  // stacks are checked exactly as before.
  test("DF-16: no message is kept, only the name and the place, and the stack is frames only — V8's first line, which repeats the message, is never kept; a frame's URL is its basename", async () => {
    const listeners = new Map();
    const win = { addEventListener: (t, fn) => listeners.set(t, fn), removeEventListener: (t) => listeners.delete(t) };
    await captured({ win }, () => {
      const v8 = new Error('could not open /srv/STACKCANARY/x.md');
      v8.stack = `Error: could not open /srv/STACKCANARY/x.md\n    at openIt (http://tauri.localhost/assets/index-abc.js:10:5)\n    at run (http://tauri.localhost/assets/index-abc.js:20:7)`;
      listeners.get('error')({ message: 'Uncaught Error: could not open /srv/STACKCANARY/x.md', filename: 'http://tauri.localhost/assets/index-abc.js', lineno: 10, colno: 5, error: v8 });
      const jsc = new Error("title 'STACKCANARY2' refused");
      jsc.stack = 'openIt@tauri://localhost/assets/index-abc.js:10:5\nglobal code@tauri://localhost/assets/index-abc.js:1:1';
      listeners.get('unhandledrejection')({ reason: jsc });
      listeners.get('unhandledrejection')({ reason: "Failed to read file '/srv/STACKCANARY3': denied" });
      listeners.get('unhandledrejection')({ reason: { path: '/srv/STACKCANARY4' } });
      const entries = pageDiagnostics().entries;
      assert.deepEqual(entries.map((e) => e.message), [
        'Uncaught Error at index-abc.js:10:5',
        'Unhandled rejection: Error at index-abc.js:10:5',
        `Unhandled rejection (text, ${"Failed to read file '/srv/STACKCANARY3': denied".length} chars)`,
        'Unhandled rejection: [object]',
      ]);
      assert.ok(!/could not open|refused|Failed to read/.test(ringText()), ringText());
      assert.equal(entries[0].stack, '    at openIt (index-abc.js:10:5)\n    at run (index-abc.js:20:7)');
      assert.equal(entries[1].stack, 'openIt@index-abc.js:10:5\nglobal code@index-abc.js:1:1');
      assert.ok(!/CANARY/.test(ringText()), ringText());
    });
  });
});

describe('Copy Diagnostics fails closed: an error keeps its name, code and place, never its message (failure-2 section 3)', () => {
  // Retargeted in run 10 (failure-2 section 3; was: the name and the first 160 characters of the scrubbed
  // message): the same three inputs, canaries in quotes and after 160 characters, plus one in the first
  // unquoted words, which the 160-character rule kept. Exact on every entry; no word of any message left.
  test('DF-18: a window error, a rejected error and a text reason keep no word of the message — a canary in its first words, in quotes or after 160 characters is in neither ring nor report', async () => {
    const listeners = new Map();
    const win = { addEventListener: (t, fn) => listeners.set(t, fn), removeEventListener: (t) => listeners.delete(t) };
    const words = 'w'.repeat(170);
    await captured({ win }, async () => {
      listeners.get('error')({ message: `Uncaught TypeError: tab HEADCANARY "QUOTECANARY one" ${words} TAILCANARY1`, filename: 'http://tauri.localhost/assets/index-abc.js', lineno: 3, colno: 9, error: null });
      const range = new RangeError(`title HEADCANARY 'QUOTECANARY two' ${words} TAILCANARY2`);
      range.stack = `RangeError: ${range.message}\n    at go (http://tauri.localhost/assets/index-abc.js:4:2)`;
      listeners.get('unhandledrejection')({ reason: range });
      const reason = `reason HEADCANARY ${words} TAILCANARY3`;
      listeners.get('unhandledrejection')({ reason });
      listeners.get('unhandledrejection')({ reason: new Error('short and whole') });
      const all = messages();
      assert.deepEqual(all.slice(0, 3), [
        'Uncaught TypeError at index-abc.js:3:9',
        'Unhandled rejection: RangeError at index-abc.js:4:2',
        `Unhandled rejection (text, ${reason.length} chars)`,
      ]);
      // A real stack: its first frame is this file.
      assert.match(all[3], /^Unhandled rejection: Error at diagnostics_fail_closed\.test\.js:\d+:\d+$/);
      const report = await fullReport();
      // The canaries, and words of the messages that the report's own lines never use.
      assert.ok(!/CANARY|short and whole|www/.test(`${ringText()}\n${report}`), report.split('\n').filter((l) => /CANARY|www/.test(l)).join('\n'));
      assert.ok(report.includes('Unhandled rejection: RangeError at index-abc.js:4:2'), 'the name and the place are in the report');
    });
  });

  test("DF-27: reviewer A's rejection 'pty_spawn failed: psql -h prod-db -U admin CMDCANARY exited 1' — as an error, as text and as a window error — leaves no word of the command in ring or report", async () => {
    const listeners = new Map();
    const win = { addEventListener: (t, fn) => listeners.set(t, fn), removeEventListener: (t) => listeners.delete(t) };
    const CMD = 'pty_spawn failed: psql -h prod-db -U admin CMDCANARY exited 1';
    await captured({ win }, async () => {
      const spawn = new Error(CMD);
      spawn.stack = `Error: ${CMD}\n    at spawn (http://tauri.localhost/assets/index-abc.js:20:7)`;
      listeners.get('unhandledrejection')({ reason: spawn });
      listeners.get('unhandledrejection')({ reason: CMD });
      listeners.get('error')({ message: `Uncaught Error: ${CMD}`, filename: 'http://tauri.localhost/assets/index-abc.js', lineno: 7, colno: 3, error: Object.assign(new Error(CMD), { code: 'ENOENT', stack: `Error: ${CMD}` }) });
      listeners.get('error')({ message: `Uncaught TypeError: ${CMD}`, filename: '', error: null });
      assert.deepEqual(messages(), [
        'Unhandled rejection: Error at index-abc.js:20:7',
        `Unhandled rejection (text, ${CMD.length} chars)`,
        'Uncaught Error ENOENT at index-abc.js:7:3',
        'Uncaught TypeError',
      ]);
      const report = await fullReport();
      assert.ok(!/CMDCANARY|psql|prod-db|admin|pty_spawn|exited/.test(`${ringText()}\n${report}`), report.split('\n').filter((l) => /psql|CANARY/.test(l)).join('\n'));
    });
  });

  test('DF-28: a thrown string is its length, a symbol and a number their kind, a code or a name that is no identifier is left out, a stack with no frame is none', async () => {
    const listeners = new Map();
    const win = { addEventListener: (t, fn) => listeners.set(t, fn), removeEventListener: (t) => listeners.delete(t) };
    await captured({ win }, () => {
      listeners.get('error')({ message: 'Uncaught thrown TEXTCANARY', filename: 'http://tauri.localhost/assets/x.js?v=2', lineno: 1, colno: 2, error: 'thrown TEXTCANARY' });
      listeners.get('error')({ message: 'Script error.', filename: '', error: null });
      listeners.get('unhandledrejection')({ reason: Symbol('SYMCANARY') });
      listeners.get('unhandledrejection')({ reason: 42 });
      const odd = Object.assign(new Error('CODECANARY'), { code: 'bad code CODECANARY', stack: 'Error: STACKCANARY only, no frame' });
      listeners.get('unhandledrejection')({ reason: odd });
      const named = new Error('x');
      named.name = 'Not An Identifier NAMECANARY';
      named.stack = '';
      listeners.get('unhandledrejection')({ reason: named });
      // The last two read the same once their code, name and frames are left out: one entry, twice.
      assert.deepEqual(pageDiagnostics().entries.map((e) => [e.message, e.repeat]), [
        ['Uncaught (text, 17 chars) at x.js:1:2', 1],
        ['Uncaught Error', 1],
        ['Unhandled rejection: [symbol]', 1],
        ['Unhandled rejection: [number]', 1],
        ['Unhandled rejection: Error', 2],
      ]);
      assert.equal(pageDiagnostics().entries[4].stack, null, 'a stack with no frame keeps nothing');
      assert.ok(!/CANARY/.test(ringText()), ringText());
      const jsc = Object.assign(new RangeError('x'), { stack: 'go@http://tauri.localhost/assets/index-abc.js:3:4\nglobal code@http://tauri.localhost/assets/index-abc.js:1:1' });
      assert.equal(keptThrownText(jsc), 'RangeError at index-abc.js:3:4', "a JavaScriptCore frame's place (its 'fn@' is no e-mail address)");
    });
  });
});

describe('Copy Diagnostics fails closed: stacks are frames (failure-2 section 3, R8)', () => {
  test("DF-29: every stack the ring keeps is frames — a script's URL or path its basename:line:col, the rest scrubbed — and the report scrubs each stack line again", async () => {
    resetPageDiagnostics();
    recordPageProblem({
      level: 'error',
      area: 'react',
      message: 'The window stopped drawing: Error',
      stack: "    at Thrower (http://localhost:5173/src/App.jsx?t=1:84:5)\n    at /Users/bob/STACKCANARY/x.js:1:2\n    at Wrap (C:\\Users\\bob\\STACKCANARY\\y.js:3:4)\n    at div\n    in 'STACKCANARY title'",
    });
    assert.equal(pageDiagnostics().entries[0].stack, `    at Thrower (App.jsx:84:5)\n    at x.js:1:2\n    at Wrap (y.js:3:4)\n    at div\n    in ${SCRUB_TEXT}`);
    const handed = { entries: [{ seq: 1, time_ms: 0, level: 'error', area: 'window', message: 'Uncaught Error', stack: 'at f (/srv/STACKCANARY/z.js:1:2)\nat g (https://example.com/STACKCANARY.js:1:1)', repeat: 1 }], dropped: 0 };
    const report = buildDiagnosticsReport({ page: handed, mask: {} });
    assert.ok(report.includes(`    | at f (${SCRUB_PATH})\n    | at g (${SCRUB_URL})`), report.slice(-200));
    assert.ok(!/STACKCANARY/.test(`${ringText()}\n${report}`));
    resetPageDiagnostics();
  });
});

describe('Copy Diagnostics fails closed: the scrubber, hardened (failure-2 section 4)', () => {
  test("DF-24: quotes — 'Bob's Secret Plan', curly, angle and CJK quotes, and a quote opened at a word's edge and never closed are <text>; an apostrophe inside a word is not a quote", async () => {
    const cases = [
      ["could not open 'Bob's QUOTECANARY Plan' now", `could not open ${SCRUB_TEXT} now`],
      ['could not open ‘Bob’s QUOTECANARY Plan’ now', `could not open ${SCRUB_TEXT} now`],
      ['«QUOTECANARY», ‹QUOTECANARY›, 「QUOTECANARY」, 『QUOTECANARY』 and „QUOTECANARY“ end', `${SCRUB_TEXT}, ${SCRUB_TEXT}, ${SCRUB_TEXT}, ${SCRUB_TEXT} and ${SCRUB_TEXT} end`],
      ["never closed 'Bob's QUOTECANARY", `never closed ${SCRUB_TEXT}`],
      ['never closed «QUOTECANARY and 「QUOTECANARY', `never closed ${SCRUB_TEXT}`],
      ["'a' then 'it's QUOTECANARY' end", `${SCRUB_TEXT} then ${SCRUB_TEXT} end`],
    ];
    for (const [text, want] of cases) assert.equal(scrubDiagnosticText(text), want, text);
    for (const text of ["it's Bob's and Bob’s own", "[Terminal] could not answer cmd's question:"]) assert.equal(scrubDiagnosticText(text), text, text);
    const { target } = quietConsole();
    await captured({ console: target }, async () => {
      // Run 11 (failure-3 N1): after a head of NexTerm's, so the ring keeps the line and the scrubber is what bites.
      for (const [text] of cases) target.warn(`[Terminal] ${text}`);
      // The same scrubbed line back to back is one entry (DF-08).
      assert.deepEqual(messages(), cases.map(([, want]) => `[Terminal] ${want}`).filter((m, i, all) => m !== all[i - 1]));
      assert.ok(!/QUOTECANARY/.test(ringText()), ringText());
      assert.ok(!/QUOTECANARY/.test(await fullReport()), 'in the report');
    });
  });

  test("DF-25: paths and addresses — ./, ../, ~name/, after <, > and |, scp's user@host:path, e-mail, IPv4 and IPv6 — become placeholders; placeholders, versions, times and Rust paths stay", async () => {
    const cases = [
      ['run ./PATHCANARY/x and ../PATHCANARY/y', `run ${SCRUB_PATH} and ${SCRUB_PATH}`],
      ['~alice/PATHCANARY and ~/PATHCANARY', `${SCRUB_PATH} and ${SCRUB_PATH}`],
      ['a>/srv/PATHCANARY x|/srv/PATHCANARY y</Users/bob/PATHCANARY', `a>${SCRUB_PATH} x|${SCRUB_PATH} y<${SCRUB_PATH}`],
      ['clone git@github.com:acme/PATHCANARY-repo.git failed', `clone ${SCRUB_PATH} failed`],
      ['mail ALICECANARY@acme.example and mailto:BOBCANARY@acme.example.', `mail ${SCRUB_EMAIL} and mailto:${SCRUB_EMAIL}.`],
      ['ssh IPCANARY@10.0.0.5 and 192.168.0.71:322, [fe80::1]:8080 and 2001:db8:0:0:0:0:0:1.', `ssh ${SCRUB_EMAIL} and ${SCRUB_IP}:322, [${SCRUB_IP}]:8080 and ${SCRUB_IP}.`],
    ];
    for (const [text, want] of cases) {
      assert.equal(scrubDiagnosticText(text), want, text);
      assert.equal(scrubDiagnosticText(want), want, `scrubbed twice: ${want}`);
    }
    const kept = [
      `${SCRUB_PATH} and <user> on <host>, ${SCRUB_EMAIL}, ${SCRUB_IP}, ${SCRUB_TEXT} and ${SCRUB_URL}`,
      'Webview: WebKit 605.1.15, version 20621.1.15.11.10; rustc 1.99.1 at 10:20:30',
      'Token::new and std::io::Error failed',
      '60 KiB / 64 KiB, and/or 1/2',
      'npm i @types/node',
      '== Page problems, oldest first: 3 listed, 0 dropped earlier by the ring, 0 left out of this report to fit 64 KiB ==',
    ];
    for (const text of kept) assert.equal(scrubDiagnosticText(text), text, text);
    const { target } = quietConsole();
    await captured({ console: target }, async () => {
      // Run 11 (failure-3 N1): after a head of NexTerm's, so the ring keeps the line and the scrubber is what bites.
      for (const [text] of cases) target.warn(`[Terminal] ${text}`);
      // The same scrubbed line back to back is one entry (DF-08).
      assert.deepEqual(messages(), cases.map(([, want]) => `[Terminal] ${want}`).filter((m, i, all) => m !== all[i - 1]));
      const report = await fullReport();
      assert.ok(!/CANARY|10\.0\.0\.5|192\.168|fe80|2001:db8|acme/.test(`${ringText()}\n${report}`), report.split('\n').filter((l) => /CANARY|acme/.test(l)).join('\n'));
    });
  });

  test("DF-26: a cut leaves out the word it lands in — a hex and a base64 key across the old 160-character cut, the backend ring's 1 KiB cut and the page ring's 4 KiB read leave no 8 characters of the key", async () => {
    const HEX = '9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08';
    const B64 = 'Zm9vYmFyYmF6cXV4MTIzNDU2Nzg5MGFiY2RlZmdoaWpr';
    const pieces = (key) => Array.from({ length: key.length - 7 }, (_, i) => key.slice(i, i + 8));
    const leaked = (text) => [...pieces(HEX), ...pieces(B64)].filter((p) => text.includes(p));
    assert.equal(dropCutWord('abc def gh', 'i'), 'abc def', 'the cut word left out');
    assert.equal(dropCutWord('abc def', ' '), 'abc def', 'a cut between words keeps both');
    assert.equal(dropCutWord('abc def'), 'abc', 'no next character known: the last word counts as cut');
    assert.equal(dropCutWord(`abc ${SCRUB_PATH}`, 'x'), `abc ${SCRUB_PATH}`, 'a placeholder is whole');
    assert.equal(dropCutWord('abc [hidden]'), 'abc [hidden]');
    assert.equal(dropCutWord('abcdef', 'x'), '', 'one word, cut: nothing');
    const listeners = new Map();
    const win = { addEventListener: (t, fn) => listeners.set(t, fn), removeEventListener: (t) => listeners.delete(t) };
    await captured({ win }, async () => {
      // The old 160-character cut points: 150 characters of words, then the key across character 160.
      const filler = `${'w'.repeat(149)} `;
      listeners.get('error')({ message: `Uncaught Error: ${filler}${HEX}`, filename: 'http://tauri.localhost/assets/index-abc.js', lineno: 1, colno: 1, error: null });
      listeners.get('unhandledrejection')({ reason: `${filler}${B64}` });
      listeners.get('unhandledrejection')({ reason: Object.assign(new Error(`${filler}${HEX}`), { stack: '' }) });
      // The page ring's 4 KiB read lands 20 characters into the key; scrubbing the path shrinks the rest below 1 KiB.
      recordPageProblem({ level: 'warn', area: 'console', message: `/${'p'.repeat(4074)} ${HEX}` });
      recordPageProblem({ level: 'warn', area: 'console', message: `/${'p'.repeat(4074)} ${B64}` });
      assert.deepEqual(leaked(ringText()), [], ringText().slice(-300));
      assert.ok(messages().slice(3).every((m) => m === `${SCRUB_PATH}…`), `the read cut: ${messages().slice(3)}`);
      // The backend ring's own 1 KiB cut (1020 bytes and '…'), 20 characters into each key.
      const cutAt = (key) => `${`${'b'.repeat(999)} ${key}`.slice(0, 1020)}…`;
      const snapshot = {
        app_version: '0.40.0',
        debug_build: false,
        os: { name: 'macOS', version: '15.0', arch: 'aarch64' },
        webview: '20621',
        mask: { home_dirs: [], user_names: [], host_name: null },
        entries: [HEX, B64].map((key, i) => ({ seq: i + 1, time_ms: i, level: 'warn', area: 'backend', message: cutAt(key), repeat: 1 })),
        dropped: 0,
      };
      const report = await fullReport(snapshot);
      assert.deepEqual(leaked(report), [], report.split('\n').filter((l) => leaked(l).length).join('\n'));
      assert.equal(report.split('\n').filter((l) => l.endsWith(`] ${'b'.repeat(999)}…`)).length, 2, 'the words before each cut kept, the cut shown');
    });
  });
});

describe('Copy Diagnostics fails closed: masker hardening (R5, R6)', () => {
  const material = { home_dirs: ['/Users/alice'], user_names: ['alice'], host_names: ['alice-mbp'] };

  test('DF-19: a Windows home under Users\\ with a space in the name: one path to the scrubber, one user to the masker, up to the next separator', () => {
    assert.equal(scrubDiagnosticText('could not open C:\\Users\\Bob SPACECANARY'), `could not open ${SCRUB_PATH}`);
    assert.equal(scrubDiagnosticText('C:\\Users\\Bob SPACECANARY\\My Docs\\x.txt failed.'), `${SCRUB_PATH} failed.`);
    assert.equal(scrubDiagnosticText('at C:/Users/Bob SPACECANARY/n.md, then'), `at ${SCRUB_PATH}, then`);
    assert.equal(scrubDiagnosticText('at C:/Users/Bob SPACECANARY, then'), `at ${SCRUB_PATH}`, 'no separator after the name: fail closed, to the end of the line');
    assert.equal(scrubDiagnosticText('see \\\\?\\C:\\Users\\Bob SPACECANARY'), `see ${SCRUB_PATH}`);
    assert.equal(maskDiagnosticText('C:\\Users\\Bob SPACECANARY\\notes', material), 'C:\\Users\\<user>\\notes');
    assert.equal(maskDiagnosticText('C:/Users/Bob SPACECANARY/notes and D:\\Users\\Amy Q', material), 'C:/Users/<user>/notes and D:\\Users\\<user>');
    assert.equal(maskDiagnosticText('\\\\Users\\\\Bob SPACECANARY\\\\x', material), '\\\\Users\\\\<user>\\\\x', 'doubled backslashes (JSON)');
    assert.equal(maskDiagnosticText('/Users/bob/x and /home/carol/y', material), '/Users/<user>/x and /home/<user>/y', 'POSIX homes as before');
  });

  test('DF-20: a secret name masks its value whatever its length; long hex and base64 runs are masked — and ordinary words, versions, short hashes, paths and the report fields are not', () => {
    const hidden = [
      ['API_SECRET=zzz', 'API_SECRET=[hidden]'],
      ['db_pass=a', 'db_pass=[hidden]'],
      ['MY_TOKEN: x1', 'MY_TOKEN: [hidden]'],
      ['password: ab, next', 'password: [hidden], next'],
      ['apiKey=k', 'apiKey=[hidden]'],
      ['X_AUTH=q', 'X_AUTH=[hidden]'],
      ['credential=c', 'credential=[hidden]'],
      ['private=p', 'private=[hidden]'],
      ['Authorization: Bearer abc', 'Authorization: Bearer [hidden]'],
      [`sum ${'0123456789abcdef'.repeat(4)} end`, 'sum [hidden] end'],
      [`aws ${'AbCdEfGh1234567890+/AbCdEfGh1234567890+/'} end`, 'aws [hidden] end'],
      [`code=4/${'0AX4XfWhQ_8sLk2-vN3pRt5yZb7cDe9fGh1jKl'}x`, 'code=[hidden]'],
      [`a ${'Zm9vYmFyMTIz'.repeat(4)}== b`, 'a [hidden] b'],
    ];
    for (const [given, want] of hidden) assert.equal(maskDiagnosticSecrets(given), want, given);
    const kept = [
      'tests: 3 failed, version 0.40.0, rustc 1.99.1',
      'commit e289602 and 97ca8fb350957 (short hashes)',
      'uuid 123e4567-e89b-12d3-a456-426614174000',
      'terminalKeepAwakeWhileAgentsWorkAndMoreWords and diagnostics_report_records_into_the_app_ring',
      'src/components/terminal/terminalRegistry.js:2280 and src/auth.rs:12:5: failed',
      'Token::new failed; a==b; token=<path>; pass=<text>; secret: [hidden]',
      `x${'/'.repeat(80)}y`,
      `filler ${'b'.repeat(64)} and ${'1'.repeat(40)} (one letter, or digits only, is not a key)`,
      'Created: 2026-12-08T10:20:30.000Z',
      '2026-12-08T10:20:30.000Z warn [console] auth failed, refresh later',
      'Webview: WebKit 605.1.15, version 20621.1.15.11.10',
      '== Backend problems, oldest first: 3 listed, 0 dropped earlier by the ring, 0 left out of this report to fit 64 KiB ==',
      'terminalFontFamily: Menlo; terminalScrollback: 10000',
    ];
    for (const text of kept) assert.equal(maskDiagnosticSecrets(text), text, text);
    // Through the masker every ring entry and the report go through, and through the ring itself.
    const hex = '0123456789abcdef'.repeat(4);
    assert.equal(maskDiagnosticText(`API_SECRET=zzz and ${hex}`, material), 'API_SECRET=[hidden] and [hidden]');
    resetPageDiagnostics();
    recordPageProblem({ level: 'warn', area: 'console', message: `token: ab; sum ${hex}` });
    assert.deepEqual(messages(), ['token: [hidden]; sum [hidden]']);
    resetPageDiagnostics();
  });

  test("DF-21: an entry cut inside the user's name ('… al…') has that start masked when the report is built", () => {
    assert.equal(maskDiagnosticText('could not save x al', material, { cut: true }), 'could not save x <user>');
    assert.equal(maskDiagnosticText('could not save x ALIC', material, { cut: true }), 'could not save x <user>');
    assert.equal(maskDiagnosticText('could not save x al', material), 'could not save x al', 'not cut: a word, left alone');
    assert.equal(maskDiagnosticText('could not save x also', material, { cut: true }), 'could not save x also', 'not the start of a name');
  });

  test('DF-22: a report from both rings full of 1 KiB slash runs builds in well under 200 ms (no quadratic backtracking in the home rules)', async () => {
    resetPageDiagnostics();
    noteMaskMaterial({ home_dirs: ['/Users/alice', 'C:\\Users\\alice'], user_names: ['alice'], host_name: 'alice-mbp' });
    const run = (i, slash) => `x${slash.repeat(1000)}${i}`;
    let page = 0;
    for (let i = 0; i < 200 && page < 400; i++, page++) recordPageProblem({ level: 'warn', area: 'console', message: run(i, i % 2 ? '/' : '\\') });
    const snapshot = {
      app_version: '0.40.0',
      debug_build: false,
      os: { name: 'macOS', version: '15.0', arch: 'aarch64' },
      webview: '20621',
      mask: { home_dirs: ['/Users/alice'], user_names: ['alice'], host_name: 'alice-mbp' },
      entries: Array.from({ length: 64 }, (_, i) => ({ seq: i + 1, time_ms: i, level: 'warn', area: 'backend', message: run(i, i % 2 ? '/' : '\\'), repeat: 1 })),
      dropped: 0,
    };
    await fullReport(snapshot); // warm the patterns once
    const started = performance.now();
    const report = await fullReport(snapshot);
    const took = performance.now() - started;
    assert.ok(report.includes('== Page problems'), 'built');
    assert.ok(took < 200, `built in ${took.toFixed(1)} ms`);
    resetPageDiagnostics();
  });
});

describe("Copy Diagnostics fails closed: React's line for the error the boundary takes (B3)", () => {
  test("DF-23: while the boundary takes an error, React's console line for it is not recorded; other lines are, and afterwards that line is again", async () => {
    const { target } = quietConsole();
    await captured({ console: target }, () => {
      const taken = new Error('BOUNDCANARY in render');
      noteBoundaryCatching(taken);
      try {
        target.error(taken);
        target.error('The above error occurred in the <Thrower> component:\n\n    at Thrower (BOUNDCANARY.js:1:1)');
        target.warn('[Terminal] another warning while it draws');
      } finally {
        noteBoundaryCatching(null);
      }
      target.error(taken);
      // Run 11 (failure-3 N1): the other line has a head of NexTerm's; the error, logged on its own, is a library's line.
      assert.deepEqual(messages(), ['[Terminal] another warning while it draws', `${LIBRARY.error} [Error]`]);
      assert.ok(!/BOUNDCANARY/.test(ringText()), ringText());
    });
  });
});

describe("Copy Diagnostics fails closed: a library's console line, and why the backend's facts are missing (failure-3)", () => {
  test("DF-30: reviewer A's folder, Windows folder and relative-path canaries in a library's console lines are in neither ring nor report; the fixed library entry is, with the error's name and code; NexTerm's own line is still kept", async () => {
    const lines = [
      'Watching /Users/bob/Clients/Acme CWDCANARY Plan for changes',
      'D:\\Work\\Client WINCWDCANARY Folder is not readable',
      'Could not load src/RELCANARY/secret.txt',
    ];
    const { target, calls } = quietConsole();
    await onTheConsole({}, async (shown) => {
      // On the global console, as a bundled library writes: each as a warning and as an error.
      for (const line of lines) console.warn(line);
      for (const line of lines) console.error(line, Object.assign(new Error(`ERRCANARY ${line}`), { code: 'ENOENT' }));
      // A head that is no head of NexTerm's ('[Monaco] '), and a line that only mentions one ('… [Terminal] …').
      console.warn('[Monaco] HEADCANARY src/RELCANARY2/x.ts');
      console.warn('Monaco: [Terminal] HEADCANARY2 /Users/bob/Acme CWDCANARY2 Plan');
      console.warn('[Terminal] could not take the bell:', 'CWDCANARY3');
      assert.equal(shown.length, 9, 'the console still shows every line');
      assert.ok(shown.some((l) => l.includes('CWDCANARY Plan')) && shown.some((l) => l.includes('RELCANARY')), 'whole, on the console');
      assert.deepEqual(
        pageDiagnostics().entries.map((e) => [e.level, e.message, e.repeat]),
        [
          ['warn', LIBRARY.warn, 3],
          ['error', `${LIBRARY.error} [Error ENOENT]`, 3],
          ['warn', LIBRARY.warn, 2],
          ['warn', '[Terminal] could not take the bell:', 1],
        ]
      );
      assert.equal(LIBRARY.warn, 'console warning from a library (text withheld)');
      assert.equal(LIBRARY.error, 'console error from a library (text withheld)');
      const canary = /CANARY|Acme|Clients|Client\b|Watching|Folder|secret|src\/|Monaco|D:/;
      assert.ok(!canary.test(ringText()), ringText());
      const report = await fullReport();
      assert.ok(!canary.test(report), report.split('\n').filter((l) => canary.test(l)).join('\n'));
      const listed = report.split('\n').filter((l) => l.includes(' [console] ')).map((l) => l.replace(/^\S+ /, '').replace(/, the last at \S+\)$/, ')'));
      assert.deepEqual(listed, [
        `warn [console] ${LIBRARY.warn} (repeated 3 times)`,
        `error [console] ${LIBRARY.error} [Error ENOENT] (repeated 3 times)`,
        `warn [console] ${LIBRARY.warn} (repeated 2 times)`,
        'warn [console] [Terminal] could not take the bell:',
      ], 'the fixed entries listed in the report, exactly');
    });
    assert.equal(calls.length, 0, 'setup: the quiet console was not used');
  });

  test('DF-31: "Backend facts: unavailable (…)" says why in fixed words only — a refusal quoting a folder, as text or as an error; a timeout; any other reason handed to the builder', async () => {
    const refusal = 'could not read /Users/bob/Clients/Acme SNAPCANARY Plan: denied';
    const written = [];
    const copy = (snapshot, waitMs = 2000) =>
      copyDiagnosticsAndConfirm({
        snapshot,
        waitMs,
        collect: (facts) => collectDiagnosticFacts({ ...facts, renderers: null, settings: {}, system: {}, nav: {}, win: {} }),
        write: async (text) => {
          written.push(text);
        },
        toasts: { getState: () => ({ show: () => {} }) },
      });
    const backendLine = (text) => text.split('\n').find((l) => l.startsWith('Backend facts: '));
    resetPageDiagnostics();
    for (const snapshot of [() => Promise.reject(refusal), () => Promise.reject(new Error(refusal)), () => { throw new TypeError(refusal); }]) {
      const result = await copy(snapshot);
      assert.equal(result.ok, true, 'the page part is copied');
      assert.equal(backendLine(written.at(-1)), `Backend facts: unavailable (${SNAPSHOT_REFUSED})`);
    }
    await copy(() => new Promise(() => {}), 30);
    assert.equal(backendLine(written.at(-1)), 'Backend facts: unavailable (the backend did not answer within 30 ms)');
    assert.equal(snapshotLate(5000), 'the backend did not answer within 5 s');
    assert.equal(SNAPSHOT_REFUSED, 'the backend refused the request');
    for (const text of written) assert.ok(!/SNAPCANARY|Acme|Clients|denied|could not read/.test(text), backendLine(text));
    // The builder prints no other reason, whoever hands it one.
    const built = buildDiagnosticsReport({ snapshot: null, snapshotError: refusal, mask: {} });
    assert.equal(backendLine(built), `Backend facts: unavailable (${SNAPSHOT_REASON_WITHHELD})`);
    assert.ok(!/SNAPCANARY|Acme/.test(built));
    assert.equal(backendLine(buildDiagnosticsReport({ snapshot: null, snapshotError: null, mask: {} })), 'Backend facts: unavailable');
    assert.equal(backendLine(buildDiagnosticsReport({ snapshot: null, snapshotError: 'the backend did not answer within 7 s', mask: {} })), 'Backend facts: unavailable (the backend did not answer within 7 s)');
  });
});
