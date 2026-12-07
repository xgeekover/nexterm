import { describe, test, beforeEach, assert, AppEnvironment } from '../harness/index.js';
import { resetToasts, setToastTimers, useToastStore } from '../../../src/stores/toastStore.js';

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
    // So the list is pinned exactly in both states: these twenty-nine with no
    // error up (a confirmation alone changes nothing), and these thirty, the
    // new one right after Mark All Notifications Read, with one up. The
    // store is emptied first so no toast an earlier case left decides it.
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
    ];
    try {
      assert.equal(builtIns.length, 29);
      assert.deepEqual(titlesNow(), builtIns, 'The palette offers exactly the twenty-nine commands the app implements');
      useToastStore.getState().show({ text: 'Path copied' });
      assert.deepEqual(titlesNow(), builtIns, 'A confirmation alone lists no Dismiss Error Toasts');
      useToastStore.getState().show({ kind: 'error', text: 'Path not copied' });
      const withError = [...builtIns];
      withError.splice(builtIns.indexOf('Mark All Notifications Read') + 1, 0, 'Dismiss Error Toasts');
      assert.deepEqual(titlesNow(), withError, 'With an error toast up: exactly those twenty-nine and Dismiss Error Toasts');
      useToastStore.getState().dismissAllErrors();
      assert.deepEqual(titlesNow(), builtIns, 'The last error gone: the twenty-nine again');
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
});
