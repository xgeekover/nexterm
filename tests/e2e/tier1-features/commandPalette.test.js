import { describe, test, beforeEach, assert, AppEnvironment } from '../harness/index.js';
import { resetToasts, setToastTimers, useToastStore } from '../../../src/stores/toastStore.js';
import { useSettingsStore } from '../../../src/stores/settingsStore.js';
import { useTerminalStore } from '../../../src/stores/terminalStore.js';
import { mockBridge } from '../../../src/lib/ipc.js';
import { recordPageProblem, resetPageDiagnostics } from '../../../src/lib/diagnostics.js';
import { DIAGNOSTICS_REPORT_HEADER, copyDiagnosticsAndConfirm } from '../../../src/lib/diagnosticsReport.js';

describe('Tier 1: Command Palette (⌘K) Feature Coverage', () => {
  let app;

  beforeEach(async () => {
    app = new AppEnvironment();
    await app.initialize();
  });

  test('TC-PAL-01: Command palette opens and closes, resetting input query', () => {
    assert.equal(app.paletteOpen, false, 'Palette should be closed initially');

    app.openCommandPalette();
    assert.equal(app.paletteOpen, true, 'Palette should be open');
    assert.equal(app.paletteQuery, '', 'Palette search query should be empty');

    app.closeCommandPalette();
    assert.equal(app.paletteOpen, false, 'Palette should be closed');
  });

  test('TC-PAL-02: Searching files filters matches across filesystem paths', () => {
    app.openCommandPalette();
    const results = app.searchPalette('calc');

    assert.ok(results.files.length > 0, 'Should find matching file for "calc"');
    assert.equal(results.files[0].path, '/workspace/src/calculator.js');
    assert.equal(results.files[0].title, 'calculator.js');
  });

  test('TC-PAL-03: Searching commands filters built-in IDE actions', () => {
    app.openCommandPalette();
    const results = app.searchPalette('new terminal');

    assert.ok(results.commands.length > 0, 'Should find matching command for "new terminal"');
    assert.equal(results.commands[0].title, 'New Terminal Tab');
    assert.equal(results.commands[0].command, 'new_terminal');

    // Dismiss Error Toasts (follow-up item 2, after v0.40.0) is listed only
    // while an error toast is up, as the palette passes it (`errorToasts`,
    // read off the toast store by this harness as CommandPalette reads it).
    // So the list is pinned exactly in both states: these thirty-one with no
    // error up (a confirmation alone changes nothing), and these thirty-two,
    // the new one right after Mark All Notifications Read, with one up. The
    // store is emptied first so no toast an earlier case left decides it.
    // Retargeted from twenty-nine and thirty (T-20261207-212239-a374, F10):
    // Copy Diagnostics is a new built-in, always listed, right after Copy
    // IME Trace; the lists stay exact in both states, nothing else moved.
    // Retargeted from thirty and thirty-one (T-20261211-234110-9232): About
    // NexTerm is a new built-in, always listed, last; nothing else moved.
    resetToasts();
    setToastTimers({ setTimeout: () => 0, clearTimeout: () => {} });
    const titlesNow = () => app.searchPalette('').commands.map((c) => c.title);
    const builtIns = [
      'New Terminal Tab',
      'Clear Terminal',
      'Toggle Pane Zoom',
      'Equalize Splits',
      'Swap Pane With…',
      'Rename Terminal…',
      'Close Terminal',
      // The prompt marks on the scrollbar, one prompt at a time.
      'Terminal: Go to Previous Prompt',
      'Terminal: Go to Next Prompt',
      // Bundle 4, A3 (src/lib/readOnly.js): keep the active terminal's
      // keys, pastes and drops from its program, or let them through.
      'Terminal: Toggle Read-Only',
      'Go to Latest Unread Notification',
      'Mark All Notifications Read',
      // Editor placement C2 (FC11): a file split out of its pane, as Move
      // to New Pane does for a terminal.
      'Move Editor to New Pane Right',
      'Move Editor to New Pane Down',
      // Orca bundle 5, B3 (src/lib/workbenchCommands.js): the Markdown
      // preview of the text tab Save would save. Listed only for a Markdown
      // tab; this harness passes no `markdownPreview`, so it is listed.
      'Open Markdown Preview',
      'Save All Files',
      // Stage 5: the project commands' own three. The commands themselves
      // are listed in a group of their own, never among these.
      'Run Project Command…',
      'Open Project Commands File',
      "Stop Trusting This Folder's Commands",
      // Stage 7: what programs in terminals asked of NexTerm through nexterm-cli.
      'Show Control Log',
      // T-20261205-073945-8a18 (src/lib/imeTrace.js): the opt-in IME trace,
      // turned on and copied by hand for a Korean input problem.
      'Toggle IME Trace (Korean Input Diagnosis)',
      'Copy IME Trace',
      // T-20261207-212239-a374 (src/lib/diagnosticsReport.js): both rings'
      // problems and the app's facts, masked, for a bug report.
      'Copy Diagnostics',
      // The agent session history (AGENT SESSIONS): the pick, and emptying it after asking.
      'Resume Agent Session…',
      // Bundle 1: fork the active terminal's Claude Code conversation, and
      // copy its last lines (the Copy Context Lines setting, 200 by default)
      // with secrets masked.
      'Fork Conversation',
      'Copy Last 200 Lines (Secrets Masked)',
      // Bundle 4, A2 (src/lib/lastCommandOutput.js): what the active
      // terminal's last command printed, masked. Listed beside Copy Context;
      // this harness passes no `copyContext`, so both are listed.
      'Copy Last Command Output (Secrets Masked)',
      // Bundle 4, A4 (src/lib/agentReference.js): an @ reference typed into
      // the agent terminal. Always listed — greyed out with the reason when
      // it cannot send (`sendToAgent`, which this harness does not pass).
      'Send Selection to Agent',
      'Send File to Agent',
      'Clear Agent Session History…',
      // T-20261219-224308-9456 (B7, src/stores/updateStore.js): the Help
      // menu's and the About window's check, answered in a toast.
      'Check for Updates…',
      // T-20261211-234110-9232 (src/components/common/AboutDialog.jsx): the
      // version and update day, in the window the status bar's version opens.
      'About NexTerm',
    ];
    try {
      assert.equal(builtIns.length, 32);
      assert.deepEqual(titlesNow(), builtIns, 'The palette offers exactly the thirty-two commands the app implements');
      useToastStore.getState().show({ text: 'Path copied' });
      assert.deepEqual(titlesNow(), builtIns, 'A confirmation alone lists no Dismiss Error Toasts');
      useToastStore.getState().show({ kind: 'error', text: 'Path not copied' });
      const withError = [...builtIns];
      withError.splice(builtIns.indexOf('Mark All Notifications Read') + 1, 0, 'Dismiss Error Toasts');
      assert.equal(withError.length, 33);
      assert.deepEqual(titlesNow(), withError, 'With an error toast up: exactly those thirty-two and Dismiss Error Toasts');
      useToastStore.getState().dismissAllErrors();
      assert.deepEqual(titlesNow(), builtIns, 'The last error gone: the thirty-two again');
    } finally {
      resetToasts();
    }
  });

  test('TC-PAL-04: Files nested in subfolders are findable, not just top-level ones', () => {
    app.openCommandPalette();
    const results = app.searchPalette('calculator');

    // `fs_read_dir` returns a nested tree; a palette that reads only its top
    // level can never offer anything under `src/`, which is what ⌘P did.
    assert.ok(results.files.length > 0, 'A file two levels down must be offered');
    assert.equal(results.files[0].path, '/workspace/src/calculator.js');
    assert.ok(
      app.searchPalette('').files.some((f) => f.path === '/workspace/tests/calculator.test.js'),
      'Every file in the tree is offered when the query is empty'
    );
  });

  test('TC-PAL-07: Quick-open mode (⌘P) offers files only, never commands', () => {
    app.openCommandPalette('files');
    const results = app.searchPalette('terminal');

    assert.equal(results.commands.length, 0, 'Quick open must not offer commands');
    app.closeCommandPalette();

    app.openCommandPalette('all');
    assert.ok(
      app.searchPalette('terminal').commands.length > 0,
      'The full palette still offers commands for the same query'
    );
  });

  test('TC-PAL-05: Selecting a file result from palette opens file in Monaco editor', async () => {
    app.openCommandPalette();
    const results = app.searchPalette('App.jsx');
    assert.ok(results.files.length > 0);

    await app.executePaletteItem(results.files[0]);
    assert.equal(app.paletteOpen, false, 'Palette should close after item execution');
    assert.ok(app.editorTabs.length > 0, 'Editor tab should be opened');
    assert.equal(app.getActiveEditorTab().filePath, '/workspace/src/App.jsx');
  });

  test('TC-PAL-06: Selecting an IDE command from palette executes corresponding action', async () => {
    app.openCommandPalette();
    const results = app.searchPalette('save all');
    const saveAllCmd = results.commands.find((c) => c.command === 'save_all');
    assert.ok(saveAllCmd, 'Save All command must exist');

    const tab = await app.openFile('/workspace/README.md');
    app.editBuffer(tab.id, '# edited by the palette test\n');
    assert.equal(tab.isDirty, true);

    await app.executePaletteItem(saveAllCmd);
    assert.equal(app.paletteOpen, false, 'Palette should close');
    assert.equal(tab.isDirty, false, 'Save All must write every dirty buffer');
    assert.equal(
      await app.ipc.invoke('fs_read_file', { path: '/workspace/README.md' }),
      '# edited by the palette test\n',
      'Disk must hold what Save All wrote'
    );
  });

  test('TC-PAL-08: Toggle Pane Zoom zooms the active pane of a split, and the second run shows every pane', async () => {
    const newPane = await app.terminal.splitActivePane('horizontal');
    assert.ok(newPane, 'setup: a second pane');
    const group = () => app.terminal.getActiveGroup();

    app.openCommandPalette();
    const zoom = app.searchPalette('pane zoom').commands.find((c) => c.command === 'toggle_pane_zoom');
    assert.ok(zoom, 'the palette offers Toggle Pane Zoom');

    await app.executePaletteItem(zoom);
    assert.equal(group().zoomedPaneId, newPane, 'the active pane — the one just split off — fills the group');

    await app.executePaletteItem(zoom);
    assert.equal(group().zoomedPaneId, undefined, 'and running it again shows every pane');
    assert.equal(group().tree.type, 'split', 'the split itself was never touched');
  });

  test('TC-PAL-09: Go to Latest Unread Notification shows the terminal that is waiting, and reads it; Mark All Read reads the rest', async () => {
    const first = app.terminal.activeTabId;
    const second = (await app.terminal.createTab()).id;
    const third = (await app.terminal.createTab()).id;
    app.terminal.switchTab(first);
    const background = { focused: false, visible: true };
    const note = { title: 'opencode', body: 'Session done', occasion: 'always', urgency: 1 };
    app.terminal.notifyFromProgram(second, note, background);
    app.terminal.notifyFromProgram(third, note, background);
    const unread = () => app.terminal.notifications.filter((n) => n.read === false).map((n) => n.tabId);
    assert.deepEqual(unread().sort(), [second, third].sort(), 'setup: two terminals are waiting');

    app.openCommandPalette();
    const go = app.searchPalette('unread').commands.find((c) => c.command === 'go_to_unread_notification');
    assert.ok(go, 'the palette offers it');
    const target = await app.executePaletteItem(go);
    assert.equal(target, third, 'the newest first');
    assert.equal(app.terminal.activeTabId, third);
    assert.deepEqual(unread(), [second]);

    app.openCommandPalette();
    const mark = app.searchPalette('mark all').commands.find((c) => c.command === 'mark_notifications_read');
    await app.executePaletteItem(mark);
    assert.deepEqual(unread(), []);
    assert.equal(app.terminal.activeTabId, third, 'marking read goes nowhere');
    assert.equal(await app.executePaletteItem(go), null, 'and with nothing unread, the jump does nothing');
  });

  // ---- Copy Diagnostics (T-20261207-212239-a374, F10, AC11) ------------------

  /**
   * Put canaries where a report must never show them, run `fn`, and put the
   * mock backend's ring, its `invoke`, the page ring, the toasts and the
   * settings back after. Each canary is the user's own (a terminal's title
   * and folder, a saved command), another user's home, or a secret: none
   * may reach the clipboard.
   */
  async function withDiagnosticsCanaries(fn) {
    const saved = { entries: mockBridge.diagnosticsEntries, dropped: mockBridge.diagnosticsDropped, invoke: mockBridge.invoke };
    const savedCommands = useSettingsStore.getState().terminalUserCommands;
    resetToasts();
    setToastTimers({ setTimeout: () => 0, clearTimeout: () => {} });
    resetPageDiagnostics();
    try {
      const tabId = app.terminal.activeTabId;
      app.terminal.renameTab(tabId, 'title-zqcanary01');
      useTerminalStore.setState((s) => ({ tabs: s.tabs.map((t) => (t.id === tabId ? { ...t, cwd: '/workspace/cwd-zqcanary02' } : t)) }));
      useSettingsStore.setState({ terminalUserCommands: 'deploy --token zqcanary03' });
      mockBridge.diagnosticsEntries = [
        {
          seq: 1,
          time_ms: Date.UTC(2026, 11, 7, 12, 0, 0),
          level: 'error',
          area: 'folder',
          message: `could not read /Users/zqcanary04/notes.md with ghp_${'Z'.repeat(36)}`,
          repeat: 1,
        },
      ];
      mockBridge.diagnosticsDropped = 3;
      recordPageProblem({ level: 'warn', area: 'console', message: 'login failed: password=zqcanary05 for /home/zqcanary06/x' });
      await fn();
    } finally {
      mockBridge.diagnosticsEntries = saved.entries;
      mockBridge.diagnosticsDropped = saved.dropped;
      mockBridge.invoke = saved.invoke;
      useSettingsStore.setState({ terminalUserCommands: savedCommands });
      resetPageDiagnostics();
      resetToasts();
    }
  }

  const DIAGNOSTICS_CANARY = /zqcanary\d\d|Z{36}/;
  const SECTIONS = [
    '== App ==',
    '== System ==',
    '== Terminals ==',
    '== Settings that differ from the defaults: ',
    '== IME trace ==',
    '== Backend problems, oldest first: 1 listed, 3 dropped earlier by the ring',
    '== Page problems, oldest first: 1 listed, 0 dropped earlier by the ring',
  ];

  test('TC-PAL-10: Copy Diagnostics writes one masked report through clipboard_write_text and confirms with the count (AC11)', async () => {
    await withDiagnosticsCanaries(async () => {
      app.openCommandPalette();
      const copy = app.searchPalette('diagnostics').commands.find((c) => c.command === 'copy_diagnostics');
      assert.ok(copy, 'the palette offers Copy Diagnostics');
      assert.equal(copy.title, 'Copy Diagnostics');
      assert.equal(copy.id, 'cmd-copy-diagnostics');
      const before = app.ipc.getCalls('clipboard_write_text').length;

      const result = await app.executePaletteItem(copy);
      assert.equal(app.paletteOpen, false, 'the palette closes');
      const writes = app.ipc.getCalls('clipboard_write_text').slice(before);
      assert.equal(writes.length, 1, 'one clipboard_write_text call');
      assert.equal(app.ipc.getCalls('diagnostics_snapshot').length >= 1, true, 'the backend was asked first');
      const text = writes[0].args.text;
      assert.equal(mockBridge.lastClipboardWrite, text, 'it reached the (mock) clipboard');
      assert.ok(text.startsWith(DIAGNOSTICS_REPORT_HEADER), 'the report header comes first');
      for (const section of SECTIONS) assert.ok(text.includes(section), `the report has "${section}"`);
      assert.ok(text.includes('Backend facts: answered'), 'with the backend part');
      // Run 9 (failure-2 §1): a real backend's entry is now a fixed summary (DBS-04, DBS-08); this hostile entry is
      // kept, unchanged, so the end-to-end copy still proves the report-time scrubber and masker on backend input.
      // Retargeted in retry 1 (failure-1 sections 2 and 3, R3): every message, the backend's included, is scrubbed
      // before it is masked, so an absolute path is `<path>` whole and no longer `/Users/<user>/…`. Still exact.
      assert.ok(text.includes('could not read <path> with ghp_[hidden]'), 'the backend problem is listed, scrubbed and masked');
      assert.ok(text.includes('login failed: password=[hidden] for <path>'), 'the page problem is listed, scrubbed and masked');
      assert.ok(/terminalUserCommands: /.test(text), 'the changed saved commands are named');
      assert.equal(DIAGNOSTICS_CANARY.exec(text), null, 'no canary reaches the clipboard');

      assert.deepEqual(result, { ok: true, problems: 2, message: 'Diagnostics copied (2 problems, masked) — paste it into your report' });
      const toasts = useToastStore.getState().toasts;
      assert.deepEqual(
        toasts.map((t) => [t.kind, t.text]),
        [['confirm', 'Diagnostics copied (2 problems, masked) — paste it into your report']],
        'the confirm toast, and nothing else'
      );
    });
  });

  test('TC-PAL-11: a refused clipboard write is an error toast that starts "Not copied:" and quotes none of the report, whatever the refusal carries (AC11)', async () => {
    await withDiagnosticsCanaries(async () => {
      const real = mockBridge.invoke;
      const refusals = [
        // The backend's own words, the OS's part after them not shown.
        [(text) => `could not write the clipboard: the OS said no to ${text}`, 'Not copied: could not write the clipboard'],
        // A refusal in any other words — even one that is the report itself.
        [(text) => text, 'Not copied: the clipboard refused it'],
      ];
      app.openCommandPalette();
      const copy = app.searchPalette('copy diagnostics').commands.find((c) => c.command === 'copy_diagnostics');
      for (const [reason, expected] of refusals) {
        resetToasts();
        let refused = null;
        mockBridge.invoke = (command, args) => {
          if (command !== 'clipboard_write_text') return real(command, args);
          refused = args.text;
          return Promise.reject(new Error(reason(args.text)));
        };
        const writesBefore = mockBridge.clipboardWrites;
        const result = await app.executePaletteItem(copy);
        mockBridge.invoke = real;

        assert.ok(refused && refused.startsWith(DIAGNOSTICS_REPORT_HEADER), 'setup: the report was offered and refused');
        assert.equal(mockBridge.clipboardWrites, writesBefore, 'nothing reached the clipboard');
        const toasts = useToastStore.getState().toasts;
        assert.equal(toasts.length, 1, 'one toast');
        assert.equal(toasts[0].kind, 'error');
        assert.ok(toasts[0].text.startsWith('Not copied:'), toasts[0].text);
        assert.equal(toasts[0].text, expected);
        assert.equal(result.ok, false);
        assert.equal(result.message, expected);
        const lines = refused.split('\n').filter((line) => line.trim().length >= 8);
        assert.ok(lines.length > 20, 'setup: the report has lines to look for');
        for (const line of lines) assert.ok(!toasts[0].text.includes(line), `the toast quotes the report: "${line}"`);
        assert.ok(!toasts[0].text.includes(DIAGNOSTICS_REPORT_HEADER));
      }
    });
  });

  test('TC-PAL-12: with no backend snapshot — refused, or no answer in time — the page part alone is copied and says the backend part is unavailable (F10)', async () => {
    await withDiagnosticsCanaries(async () => {
      const real = mockBridge.invoke;
      mockBridge.invoke = (command, args) =>
        command === 'diagnostics_snapshot' ? Promise.reject(new Error('the backend is busy')) : real(command, args);
      try {
        app.openCommandPalette();
        const copy = app.searchPalette('diagnostics').commands.find((c) => c.command === 'copy_diagnostics');
        const result = await app.executePaletteItem(copy);
        const text = mockBridge.lastClipboardWrite;
        assert.ok(text.startsWith(DIAGNOSTICS_REPORT_HEADER));
        // Retargeted in run 11 (failure-3 N3): why is said in fixed words only, never what the refusal said. Still exact.
        assert.ok(text.includes('Backend facts: unavailable (the backend refused the request)'), 'it says the backend part is missing, and why');
        assert.ok(!text.includes('the backend is busy'), "the refusal's own words are not kept");
        assert.ok(text.includes('== Backend problems, oldest first: 0 listed, 0 dropped earlier by the ring'), 'no backend problems claimed');
        // Retargeted in retry 1 (failure-1 section 2): the page entry's path is scrubbed to `<path>` as it is kept. Still exact.
        assert.ok(text.includes('login failed: password=[hidden] for <path>'), 'the page problems are still there');
        assert.equal(DIAGNOSTICS_CANARY.exec(text), null);
        assert.deepEqual(result, { ok: true, problems: 1, message: 'Diagnostics copied (1 problem, masked) — paste it into your report' });
        assert.deepEqual(useToastStore.getState().toasts.map((t) => t.kind), ['confirm']);
      } finally {
        mockBridge.invoke = real;
      }

      // A snapshot that never answers: the page part, after the wait.
      resetToasts();
      const started = Date.now();
      const late = await copyDiagnosticsAndConfirm({ snapshot: () => new Promise(() => {}), waitMs: 30 });
      assert.ok(Date.now() - started < 2000, 'it did not wait for ever');
      assert.equal(late.ok, true);
      // Run 11 (failure-3 N3): the fixed words for no answer in time.
      assert.ok(mockBridge.lastClipboardWrite.includes('Backend facts: unavailable (the backend did not answer within 30 ms)'), 'no answer, said as such');
    });
  });
});
