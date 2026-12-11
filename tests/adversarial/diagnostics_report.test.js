/**
 * Copy Diagnostics: the report (T-20261207-212239-a374, P4) —
 * src/lib/diagnosticsReport.js and the registry's `rendererSummary`.
 *
 * RS-01 drives the real terminalRegistry.js under the WebGL model (webgl/
 * harness.js, xterm replaced by its double) and reads each terminal's
 * renderer as the report gets it: webgl or dom, a lost context, a renderer
 * let go after five minutes hidden, on screen or not, failures — and nothing
 * that is text.
 *
 * DR-01 … DR-04 are AC9: every key of SETTINGS_DEFAULTS is in exactly one of
 * DIAG_SETTINGS_LISTED and DIAG_SETTINGS_WITHHELD (a setting added without a
 * decision fails DR-01); the user's commands, the custom start folder, the
 * editor command and the other withheld values never appear, canaries and
 * all; a key in neither list is withheld; a listed value that is not of its
 * kind is withheld too. DR-05 … DR-11 are the builder's own rules: only
 * changed settings, a pure function, T1..Tn with only the named fields, a
 * report with no backend, the webview, a token the ring cut, and what the
 * collector reads and notes. The report's masking (AC7's report half), what
 * it never holds (AC8) and what it holds within 64 KiB (AC10) are in
 * diagnostics_masking.test.js; AC15's report half in
 * diagnostics_capture.test.js.
 */
import { register } from 'node:module';
import { describe, test, assert } from '../e2e/harness/testFramework.js';
import { openModel, settle } from './webgl/harness.js';
import { SETTINGS_DEFAULTS } from '../../src/stores/settingsStore.js';
import { knownMaskMaterial, resetPageDiagnostics } from '../../src/lib/diagnostics.js';
import { clearImeTrace, imeTraceEnabled, recordImeTrace, setImeTraceEnabled } from '../../src/lib/imeTrace.js';
import { mockBridge } from '../../src/lib/ipc.js';
import {
  DIAGNOSTICS_REPORT_HEADER,
  DIAGNOSTICS_TERMINALS_LISTED,
  DIAG_SETTINGS_LISTED,
  DIAG_SETTINGS_WITHHELD,
  SETTING_WITHHELD,
  buildDiagnosticsReport,
  collectDiagnosticFacts,
  describeSetting,
  diagnosticSettingsDiff,
  webviewFromUserAgent,
} from '../../src/lib/diagnosticsReport.js';

// Every `@xterm/*` import of the registry resolves to the double (as webgl_engine_model.test.js does).
register('./webgl/loader.mjs', import.meta.url);
const registryUrl = new URL('../../src/components/terminal/terminalRegistry.js', import.meta.url).href;

/** The registry warns when WebGL is unavailable; the model makes that happen on purpose. */
async function quietly(fn) {
  const { warn, log } = console;
  console.warn = () => {};
  console.log = () => {};
  try {
    return await fn();
  } finally {
    console.warn = warn;
    console.log = log;
  }
}

/** One section of a report: its lines from the `== title` heading up to the next heading. */
function section(report, title) {
  const lines = report.split('\n');
  const start = lines.findIndex((l) => l.startsWith(`== ${title}`));
  if (start < 0) return null;
  const end = lines.findIndex((l, i) => i > start && l.startsWith('== '));
  return lines.slice(start, end < 0 ? lines.length : end).filter(Boolean);
}

const RS_KEYS = ['attached', 'failures', 'lost', 'released', 'renderer'];

describe("Diagnostics report: each terminal's renderer, from the registry (rendererSummary)", () => {
  test('RS-01: webgl or dom, a lost context, a renderer let go after five minutes hidden, on screen, failures — booleans and numbers only, by tab id, disposed ones gone', async () => {
    await quietly(async () => {
      const app = await openModel({ registryUrl, engine: 'webkit' });
      try {
        const summary = () => app.reg.rendererSummary();
        const P = app.pane();
        app.focus(P);
        P.show('R1');
        await app.run(200);
        P.show('R2');
        await app.run(200);
        app.terminal('R3');
        await settle();
        let s = summary();
        assert.ok(s instanceof Map, 'a Map by tab id');
        assert.deepEqual([...s.keys()].sort(), ['R1', 'R2', 'R3']);
        assert.deepEqual(s.get('R1'), { renderer: 'webgl', lost: false, released: false, attached: false, failures: 0 }, 'hidden, it keeps its renderer');
        assert.deepEqual(s.get('R2'), { renderer: 'webgl', lost: false, released: false, attached: true, failures: 0 });
        assert.deepEqual(s.get('R3'), { renderer: 'dom', lost: false, released: false, attached: false, failures: 0 }, 'never shown: never had a renderer, so none was let go');

        app.contextOf('R2').getExtension('WEBGL_lose_context').loseContext();
        assert.equal(summary().get('R2').lost, true, 'seen at once, before addon-webgl says so 3 s later');
        await app.run(3000);
        assert.deepEqual(summary().get('R2'), { renderer: 'dom', lost: false, released: false, attached: true, failures: 1 }, 'let go after the loss, on screen: not "released while hidden"');
        await app.run(1000);
        assert.deepEqual(summary().get('R2'), { renderer: 'webgl', lost: false, released: false, attached: true, failures: 1 }, 'a new one after the backoff; the failure still counted');

        await app.wait(app.reg.terminalLab.hiddenReleaseMs + 1000);
        assert.deepEqual(summary().get('R1'), { renderer: 'dom', lost: false, released: true, attached: false, failures: 0 }, 'hidden five minutes: released');
        P.show('R1');
        await settle();
        assert.deepEqual(summary().get('R1'), { renderer: 'webgl', lost: false, released: false, attached: true, failures: 0 }, 'shown again: a renderer again');

        await app.close('R3');
        s = summary();
        assert.equal(s.has('R3'), false, 'a disposed terminal is not summarised');
        for (const [tabId, entry] of s) {
          assert.deepEqual(Object.keys(entry).sort(), RS_KEYS, `${tabId}: exactly these fields`);
          for (const [key, value] of Object.entries(entry)) {
            if (key === 'renderer') assert.ok(value === 'webgl' || value === 'dom', `${tabId}.renderer: ${value}`);
            else assert.ok(typeof value === 'boolean' || Number.isInteger(value), `${tabId}.${key} is no text: ${value}`);
          }
        }
      } finally {
        await app.dispose();
      }
    });
  });
});

// ---- AC9: the settings ----------------------------------------------------------------

/** A report from settings alone, everything else empty. */
const reportOf = (settings, extra = {}) => buildDiagnosticsReport({ settings, mask: {}, platform: 'macos', ...extra });

describe('Diagnostics report: settings, shown or withheld (AC9)', () => {
  test('DR-01: every key of SETTINGS_DEFAULTS is in exactly one of DIAG_SETTINGS_LISTED and DIAG_SETTINGS_WITHHELD, and neither names a key that is not one', () => {
    const listed = new Set(DIAG_SETTINGS_LISTED);
    const withheld = new Set(DIAG_SETTINGS_WITHHELD);
    assert.equal(listed.size, DIAG_SETTINGS_LISTED.length, 'no key listed twice');
    assert.equal(withheld.size, DIAG_SETTINGS_WITHHELD.length, 'no key withheld twice');
    const keys = Object.keys(SETTINGS_DEFAULTS);
    const neither = keys.filter((k) => !listed.has(k) && !withheld.has(k));
    const both = keys.filter((k) => listed.has(k) && withheld.has(k));
    assert.deepEqual(neither, [], `a setting with no decision — put it in DIAG_SETTINGS_LISTED or DIAG_SETTINGS_WITHHELD: ${neither.join(', ')}`);
    assert.deepEqual(both, []);
    const stale = [...listed, ...withheld].filter((k) => !(k in SETTINGS_DEFAULTS));
    assert.deepEqual(stale, [], 'no list names a setting that does not exist');
    for (const k of ['terminalUserCommands', 'terminalDefaultCwdPath', 'externalEditorCommand', 'terminalCustomThemes', 'keybindings', 'terminalDefaultShell']) {
      assert.ok(withheld.has(k), `${k} is withheld (F8)`);
    }
    assert.ok(Object.isFrozen(DIAG_SETTINGS_LISTED) && Object.isFrozen(DIAG_SETTINGS_WITHHELD), 'nobody adds to them at run time');
  });

  test("DR-02: the user's commands, the custom start folder, the editor command, imported themes, key bindings and the default shell's path never appear — only that they changed, or a count", () => {
    const settings = {
      ...SETTINGS_DEFAULTS,
      terminalUserCommands: JSON.stringify({ version: 1, commands: [{ name: 'deploy', run: 'scp build USERCMDCANARY@prod:/srv' }] }, null, 2),
      terminalDefaultCwd: 'custom',
      terminalDefaultCwdPath: '/work/CWDPATHCANARY/app',
      externalEditorCommand: 'subl --wait EDITORCANARY',
      terminalCustomThemes: [{ id: 'custom:themecanary', label: 'THEMECANARY', theme: { background: '#000000' } }],
      terminalTheme: 'custom:themecanary',
      keybindings: { 'split-right': 'mod+alt+CHORDCANARY', 'KEYIDCANARY-command': 'mod+k' },
      terminalDefaultShell: '/opt/SHELLDIRCANARY/bin/fish',
    };
    const report = reportOf(settings);
    for (const canary of ['USERCMDCANARY', 'CWDPATHCANARY', 'EDITORCANARY', 'THEMECANARY', 'CHORDCANARY', 'KEYIDCANARY', 'SHELLDIRCANARY']) {
      assert.ok(!report.toLowerCase().includes(canary.toLowerCase()), `${canary} reached the report:\n${report}`);
    }
    const lines = section(report, 'Settings that differ');
    assert.deepEqual(lines, [
      '== Settings that differ from the defaults: 8 ==',
      'terminalTheme: an imported theme (its name withheld)',
      'terminalCustomThemes: 1 imported theme (withheld)',
      `terminalUserCommands: ${SETTING_WITHHELD}; 9 lines`,
      'terminalDefaultShell: changed (path withheld): fish shell, fish',
      'terminalDefaultCwd: custom',
      `terminalDefaultCwdPath: ${SETTING_WITHHELD}`,
      `externalEditorCommand: ${SETTING_WITHHELD}`,
      'keybindings: 2 commands rebound, chords withheld: split-right; 1 id that is not a command',
    ]);
  });

  test('DR-03: a key in neither list is withheld — a string, a list and a map alike — and a strange key name is not printed either', () => {
    const settings = { ...SETTINGS_DEFAULTS, futureSetting: 'VALUECANARY-1', futureList: ['VALUECANARY-2', 'x'], futureMap: { a: 'VALUECANARY-3' }, 'odd key VALUECANARY-4': true };
    assert.equal(describeSetting('futureSetting', 'VALUECANARY-1'), SETTING_WITHHELD);
    const diff = diagnosticSettingsDiff(settings);
    assert.deepEqual(diff, [
      { key: 'futureSetting', shown: SETTING_WITHHELD },
      { key: 'futureList', shown: `${SETTING_WITHHELD}; 2 items` },
      { key: 'futureMap', shown: `${SETTING_WITHHELD}; 1 entry` },
      { key: 'odd key VALUECANARY-4', shown: SETTING_WITHHELD },
    ]);
    const report = reportOf(settings);
    assert.ok(!/VALUECANARY/i.test(report), report);
    assert.deepEqual(section(report, 'Settings that differ').slice(1), [
      `futureSetting: ${SETTING_WITHHELD}`,
      `futureList: ${SETTING_WITHHELD}; 2 items`,
      `futureMap: ${SETTING_WITHHELD}; 1 entry`,
      `a setting whose name is withheld: ${SETTING_WITHHELD}`,
    ]);
    // A setting added to the defaults with no decision behaves the same.
    const defaults = { ...SETTINGS_DEFAULTS, terminalNewThing: '' };
    assert.deepEqual(diagnosticSettingsDiff({ ...defaults, terminalNewThing: 'VALUECANARY-5' }, { defaults }), [{ key: 'terminalNewThing', shown: SETTING_WITHHELD }]);
  });

  test('DR-04: listed values are shown; one that is not of its kind (a hand-edited enum, a number as text) is withheld; the font family is cut to 100 characters and masked', () => {
    const settings = {
      ...SETTINGS_DEFAULTS,
      terminalFontSize: 15,
      terminalCursorBlink: false,
      terminalCursorStyle: 'block',
      terminalMultiLinePasteWarning: 'ENUMCANARY',
      terminalScrollback: '9000 CANARYNUMBER',
      terminalOsc52Write: 'yes CANARYBOOL',
      terminalTheme: 'solarized-dark-CANARYTHEME',
      terminalFontFamily: `/Users/alicecanary/Fonts/Mono.ttf, ${'x'.repeat(120)}`,
    };
    const report = reportOf(settings, { mask: { home_dirs: ['/Users/alicecanary'] } });
    assert.ok(!/canary/i.test(report), report);
    const lines = section(report, 'Settings that differ').slice(1);
    assert.deepEqual(lines.slice(0, 7), [
      `terminalFontFamily: "~/Fonts/Mono.ttf, ${'x'.repeat(100 - '/Users/alicecanary/Fonts/Mono.ttf, '.length)}…"`,
      'terminalFontSize: 15',
      'terminalCursorStyle: block',
      'terminalCursorBlink: false',
      `terminalScrollback: ${SETTING_WITHHELD}`,
      `terminalTheme: ${SETTING_WITHHELD}`,
      `terminalOsc52Write: ${SETTING_WITHHELD}`,
    ]);
    assert.deepEqual(lines.slice(7), [`terminalMultiLinePasteWarning: ${SETTING_WITHHELD}`]);
    assert.equal(describeSetting('terminalTheme', 'dark-modern'), 'dark-modern', 'a built-in theme id is shown');
  });
});

// ---- The builder's own rules ------------------------------------------------------------

const RENDERER = { renderer: 'webgl', lost: false, released: false, attached: true, failures: 0 };

describe('Diagnostics report: the builder', () => {
  test('DR-05: only the settings that differ; none differing says so; a map emptied back to {} and a list equal by content are the default', () => {
    assert.deepEqual(diagnosticSettingsDiff({ ...SETTINGS_DEFAULTS, keybindings: {}, terminalCustomThemes: [] }), []);
    assert.deepEqual(section(reportOf({ ...SETTINGS_DEFAULTS }), 'Settings that differ'), ['== Settings that differ from the defaults: 0 ==', '(none)']);
    assert.deepEqual(diagnosticSettingsDiff({ terminalFontSize: 13 }), [{ key: 'terminalFontSize', shown: '13' }], 'an absent key is at its default');
    assert.deepEqual(diagnosticSettingsDiff({ ...SETTINGS_DEFAULTS, setTheme: () => {} }), [], 'functions (a store\'s actions) are not settings');
  });

  test('DR-06: pure — the same facts give the same text, the facts are left as they were, and the text starts with the header', () => {
    const facts = {
      createdAtMs: Date.UTC(2026, 11, 8, 9, 0, 0),
      uptimeMs: 3_723_000,
      snapshot: { entries: [{ seq: 1, time_ms: 1, level: 'warn', area: 'control', message: 'x', repeat: 1 }], dropped: 2, app_version: '0.41.0', debug_build: false, os: { name: 'macOS', version: '27.2', build: '26B123', arch: 'aarch64', kernel: null }, webview: '605.1.15', mask: { home_dirs: ['/Users/example'], user_names: ['example'], host_name: 'example-host' } },
      page: { entries: [{ seq: 1, time_ms: 2, level: 'error', area: 'window', message: 'y', stack: 'Error: y\n    at a (index.js:1:1)', repeat: 3 }], dropped: 0 },
      mask: { home_dirs: [], user_names: [], host_names: [] },
      platform: 'macos',
      terminals: [{ shellKind: 'posix', shellName: 'zsh', renderer: RENDERER, agent: 'claude' }],
      groups: 1,
      settings: { ...SETTINGS_DEFAULTS, terminalFontSize: 14 },
      ime: { enabled: false, entries: 0 },
      navigator: { userAgent: 'Mozilla/5.0 (Macintosh) AppleWebKit/605.1.15 (KHTML, like Gecko)', language: 'ko-KR', devicePixelRatio: 2 },
    };
    const before = JSON.stringify(facts);
    const first = buildDiagnosticsReport(facts);
    assert.equal(buildDiagnosticsReport(facts), first);
    assert.equal(JSON.stringify(facts), before, 'facts unchanged');
    assert.ok(first.startsWith(`${DIAGNOSTICS_REPORT_HEADER}. Masked: home folders (~), user names (<user>), the host name (<host>), tokens and passwords ([hidden]).`), first.split('\n')[0]);
    assert.deepEqual(section(first, 'App'), ['== App ==', 'Version: 0.41.0', 'Build: release', 'Page uptime: 1h 02m 03s', 'Backend facts: answered']);
    assert.deepEqual(section(first, 'Page problems'), [
      '== Page problems, oldest first: 1 listed, 0 dropped earlier by the ring, 0 left out of this report to fit 64 KiB ==',
      '1970-01-01T00:00:00.002Z error [window] y (repeated 3 times, the last at 1970-01-01T00:00:00.002Z)',
      '    | Error: y',
      '    | at a (index.js:1:1)',
    ]);
  });

  test('DR-07: terminals are T1..Tn with only the named fields; anything else a summary carries is not read; past the cap they are counted', () => {
    const terminals = [
      { shellKind: 'posix', shellName: 'zsh', renderer: { ...RENDERER, title: 'TITLECANARY', buffer: 'BUFFERCANARY' }, agent: 'claude', title: 'TITLECANARY', cwd: '/work/CWDCANARY', id: 'tab-term-7' },
      { shellKind: 'NOT-A-KIND', shellName: 'my shell CANARYNAME', renderer: null, agent: 'AGENTCANARY' },
      { shellKind: 'powershell', shellName: 'pwsh.exe', renderer: { renderer: 'CANARYRENDERER', lost: 'yes', released: 1, attached: true, failures: -3 }, agent: 'opencode' },
    ];
    const report = buildDiagnosticsReport({ terminals, groups: 2, mask: {} });
    assert.ok(!/canary|tab-term/i.test(report), report);
    assert.deepEqual(section(report, 'Terminals'), [
      '== Terminals ==',
      'Terminals: 3, groups: 2',
      'T1: posix shell (zsh), renderer webgl, WebGL context lost no, released while hidden no, on screen yes, GPU failures 0, agent claude',
      'T2: unknown shell, renderer unknown, agent none',
      'T3: powershell shell (pwsh.exe), renderer dom, WebGL context lost no, released while hidden no, on screen yes, GPU failures 0, agent opencode',
    ]);
    const many = Array.from({ length: DIAGNOSTICS_TERMINALS_LISTED + 5 }, () => ({ shellKind: 'cmd', shellName: 'cmd.exe', renderer: RENDERER, agent: 'none' }));
    const lines = section(buildDiagnosticsReport({ terminals: many, groups: 1, mask: {} }), 'Terminals');
    assert.equal(lines[1], `Terminals: ${DIAGNOSTICS_TERMINALS_LISTED + 5}, groups: 1`);
    assert.equal(lines.filter((l) => /^T\d+: /.test(l)).length, DIAGNOSTICS_TERMINALS_LISTED);
    assert.equal(lines.at(-1), '5 more not listed');
  });

  // Run 11 (failure-3 N3): the builder prints only the copy's fixed reasons, so the case hands it one
  // ('the backend did not answer within 5 s'; any other text is 'reason withheld', DF-31). Still exact.
  test('DR-08: with no backend facts, the report says so, names the platform and still holds the page ring', () => {
    const report = buildDiagnosticsReport({
      snapshot: null,
      snapshotError: 'the backend did not answer within 5 s',
      platform: 'windows',
      appVersion: '0.41.0',
      arch: 'x86_64',
      page: { entries: [{ seq: 1, time_ms: 0, level: 'warn', area: 'console', message: 'kept', stack: null, repeat: 1 }], dropped: 4 },
      mask: {},
    });
    assert.deepEqual(section(report, 'App').slice(1), ['Version: 0.41.0', 'Build: unknown', 'Page uptime: unknown', 'Backend facts: unavailable (the backend did not answer within 5 s)']);
    assert.deepEqual(section(report, 'System').slice(1, 3), ['OS: windows (name and version unknown: no backend facts)', 'Arch: x86_64']);
    assert.match(report, /== Backend problems, oldest first: 0 listed, 0 dropped earlier by the ring, 0 left out of this report to fit 64 KiB ==\n\(none\)/);
    assert.match(report, /== Page problems, oldest first: 1 listed, 4 dropped earlier by the ring, 0 left out[^\n]*\n1970-01-01T00:00:00.000Z warn \[console\] kept$/);
  });

  test('DR-09: the webview: the engine from the user agent, the version from the backend when it has one; the kernel on Linux', () => {
    assert.equal(webviewFromUserAgent('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.2903.70'), 'WebView2 (Edge 131.0.2903.70)');
    assert.equal(webviewFromUserAgent('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko)'), 'WebKit 605.1.15');
    assert.equal(webviewFromUserAgent('Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15'), 'WebKit 605.1.15');
    assert.equal(webviewFromUserAgent(''), null);
    const report = buildDiagnosticsReport({
      snapshot: { entries: [], dropped: 0, app_version: '0.41.0', debug_build: true, os: { name: 'Linux', version: 'Example Linux 24.04', build: null, arch: 'x86_64', kernel: '6.8.0-example' }, webview: '2.44.0' },
      navigator: { userAgent: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/605.1.15 (KHTML, like Gecko)', language: 'en-US', devicePixelRatio: 1.25 },
      mask: {},
    });
    assert.deepEqual(section(report, 'System').slice(1), ['OS: Linux Example Linux 24.04', 'Arch: x86_64', 'Kernel: 6.8.0-example', 'Webview: WebKit 605.1.15, version 2.44.0', 'Page language: en-US', 'Device pixel ratio: 1.25']);
    assert.match(report, /\nBuild: debug\n/);
  });

  // Retargeted in run 10 (failure-2 section 4): the word the backend ring's cut landed in is now left out
  // whole when the report is built (dropCutWord), so the token is not '[hidden]' but gone, its prefix too;
  // the words before the cut and the cut itself are still shown, exactly.
  test('DR-10: a backend message the ring cut inside a token: the token is left out whole, the cut still shown', () => {
    // The backend ring cuts at 1020 bytes and adds "…" (diagnostics.rs); this one ends inside a GitHub token.
    const message = `${'x'.repeat(1008)} ghp_CANARY12`;
    const report = buildDiagnosticsReport({ snapshot: { entries: [{ seq: 1, time_ms: 0, level: 'error', area: 'control', message: `${message}…`, repeat: 1 }], dropped: 0 }, mask: {} });
    assert.ok(!report.includes('CANARY12') && !report.includes('ghp_'), section(report, 'Backend problems').join('\n'));
    assert.ok(report.includes(`error [control] ${'x'.repeat(1008)}…\n`), 'the words before the cut kept, the cut still shown');
  });

  test('DR-11: the collector reads only what the report needs, notes the snapshot\'s mask material, counts the IME trace without its entries, and joins renderers by tab id', async () => {
    resetPageDiagnostics();
    const wasOn = imeTraceEnabled();
    try {
      setImeTraceEnabled(true);
      recordImeTrace({}, { kind: 'compositionupdate', data: '카나리아' });
      recordImeTrace({}, { kind: 'data', data: '카나리아' });
      const snapshot = await mockBridge.invoke('diagnostics_snapshot', {});
      const facts = await collectDiagnosticFacts({
        snapshot,
        renderers: new Map([['tab-term-501', { ...RENDERER, title: 'TITLECANARY' }]]),
        terminal: {
          tabs: [
            { id: 'tab-term-501', title: 'TITLECANARY', cwd: '/work/CWDCANARY', sessionId: 'SESSIONCANARY', shell: '/bin/zsh', agent: { kind: 'claude', sessionId: 'AGENTCANARY', title: 'AGENTTITLECANARY' } },
            { id: 'tab-term-502', title: 'Terminal 2', cwd: '/work', sessionId: null, shell: null, agent: null },
          ],
          groups: [{ id: 'g1' }, { id: 'g2' }],
        },
        settings: { ...SETTINGS_DEFAULTS, terminalFontSize: 16, notASetting: 'NOTSETTINGCANARY', setFontSize: () => {} },
        system: { os: 'macos', defaultShell: '/bin/bash', appVersion: '0.41.0', arch: 'aarch64' },
        nav: { userAgent: 'AppleWebKit/605.1.15', language: 'en-US' },
        win: { devicePixelRatio: 2 },
        now: 0,
        uptimeMs: 5000,
      });
      assert.deepEqual(facts.terminals, [
        { shellKind: 'posix', shellName: 'zsh', renderer: RENDERER, agent: 'claude' },
        { shellKind: 'posix', shellName: 'bash', renderer: null, agent: 'none' },
      ], 'no id, title, folder or session; the system shell when the tab names none');
      assert.equal(facts.groups, 2);
      assert.deepEqual(facts.ime, { enabled: true, entries: 2 });
      assert.equal('notASetting' in facts.settings, false, 'only the keys of SETTINGS_DEFAULTS');
      assert.deepEqual(facts.navigator, { userAgent: 'AppleWebKit/605.1.15', language: 'en-US', devicePixelRatio: 2 });
      assert.ok(knownMaskMaterial().home_dirs.includes('/Users/developer') && knownMaskMaterial().host_names.includes('mock-host'), 'the snapshot\'s mask material is noted for the page ring');
      const report = buildDiagnosticsReport(facts);
      assert.ok(!/canary|tab-term|카나리아/i.test(report), report);
      assert.match(report, /\n== IME trace ==\non, 2 entries \(never included\)\n/);
      assert.match(report, /\nterminalFontSize: 16\n/);
      // Without a page, the registry is not loaded: the renderer is unknown.
      const bare = await collectDiagnosticFacts({ terminal: { tabs: [{ id: 'tab-term-503' }], groups: [] }, system: { os: 'linux' } });
      assert.equal(bare.terminals[0].renderer, null);
    } finally {
      clearImeTrace();
      setImeTraceEnabled(wasOn);
      resetPageDiagnostics();
    }
  });
});
