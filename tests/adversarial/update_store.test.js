/**
 * In-app updates, the store (T-20261219-224308-9456, B7, plan step P4; AC7):
 * src/stores/updateStore.js driven through every state — idle, checking,
 * available, downloading, ready, error, not-configured and manual — against
 * the browser mock (src/lib/ipc.js `BrowserMockBridge`: `updateFacts`,
 * `updateRelease`, `updateFailure`, `updateHold`), with what reached it
 * counted there (`updateRequests`, `updateRestarts`). The toasts are the real
 * toastStore's, the opener a recorder, the scheduler's clock moved by hand.
 *
 * And the ways in: runMenuAction('check-for-updates'), the palette's
 * 'Check for Updates…', and nothing anywhere calls update_install_and_restart
 * in this run (the restart warning is run 6's).
 */
import { readFileSync } from 'node:fs';
import { describe, test, beforeEach, afterEach, assert } from '../e2e/harness/testFramework.js';
import { mockBridge, UPDATE_PROGRESS_EVENT } from '../../src/lib/ipc.js';
import {
  RELEASES_URL,
  UPDATE_STATES,
  canInstallUpdate,
  compareVersions,
  downloadPageUrl,
  resetUpdateStore,
  setRestartPreparer,
  setUpdateOpener,
  startUpdates,
  updateStatusLine,
  updatesStarted,
  useUpdateStore,
} from '../../src/stores/updateStore.js';
import { CHECK_INTERVAL_MS, FIRST_CHECK_DELAY_MS } from '../../src/lib/updateMode.js';
import { resetToasts, setToastTimers, useToastStore } from '../../src/stores/toastStore.js';
import { paletteCommands } from '../../src/lib/paletteItems.js';
import { runMenuAction } from '../../src/lib/menuActions.js';

// A Windows checkout has CRLF line endings; the source checks match LF.
const source = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const store = () => useUpdateStore.getState();
const settle = async () => {
  for (let i = 0; i < 20; i += 1) await new Promise((resolve) => setImmediate(resolve));
};

function manualClock() {
  let now = 0;
  let seq = 0;
  const timers = new Map();
  return {
    now: () => now,
    setTimeout(fn, ms) {
      seq += 1;
      timers.set(seq, { at: now + Math.max(0, Number(ms) || 0), fn });
      return seq;
    },
    clearTimeout(id) {
      timers.delete(id);
    },
    pending: () => timers.size,
    async advance(ms) {
      const until = now + ms;
      for (;;) {
        let next = null;
        for (const [id, t] of timers) if (t.at <= until && (!next || t.at < next.t.at)) next = { id, t };
        if (!next) break;
        timers.delete(next.id);
        now = next.t.at;
        next.t.fn();
        await settle();
      }
      now = until;
    },
  };
}

/** The toasts up, as `{ kind, text, action }` with the action's label. */
const toasts = () => useToastStore.getState().toasts.map((t) => ({ kind: t.kind, text: t.text, action: t.action?.label ?? null }));
const toastTexts = () => useToastStore.getState().toasts.map((t) => t.text);

/** Fake toast timers, so no real timer is left behind. */
const NO_TIMERS = { setTimeout: () => 0, clearTimeout: () => {} };

let saved = null;
let opened = [];

/** A build NexTerm updates itself: Windows NSIS, configured, 1.0.0, and 2.0.0 published. */
function configuredNsis(release = { version: '2.0.0', notes: 'Fixes.', size: 400 }) {
  Object.assign(mockBridge.systemInfo, { os: 'windows', arch: 'x86_64', app_version: '1.0.0' });
  mockBridge.updateFacts = { kind: 'nsis', configured: true };
  mockBridge.updateRelease = release;
}

/** A .deb on Linux: told, never downloaded. */
function configuredDeb(release = { version: '2.0.0' }) {
  Object.assign(mockBridge.systemInfo, { os: 'linux', arch: 'x86_64', app_version: '1.0.0' });
  mockBridge.updateFacts = { kind: 'deb', configured: true };
  mockBridge.updateRelease = release;
}

/** Holds the mock at its next check or download; `release()` lets it go on. */
function holdNext() {
  const gate = {};
  gate.reached = new Promise((resolve) => {
    mockBridge.updateHold = (at) =>
      new Promise((go) => {
        gate.at = at.step;
        gate.release = () => {
          mockBridge.updateHold = null;
          go();
        };
        resolve();
      });
  });
  return gate;
}

/** The gate reached within a few turns of the event loop — else a failure naming what never started, not a hang. */
async function reachedSoon(gate, what) {
  let reached = false;
  gate.reached.then(() => {
    reached = true;
  });
  for (let i = 0; i < 50 && !reached; i += 1) await new Promise((resolve) => setImmediate(resolve));
  assert.ok(reached, `${what} never started`);
}

/** Nothing ever installed or restarted: the counters the mock keeps. */
function neverInstalled() {
  assert.equal(mockBridge.updateRequests.install, 0, 'update_install_and_restart was called');
  neverRestarted();
}

/** Nothing ever restarted, for the cases whose install is asked for and refused. */
function neverRestarted() {
  assert.equal(mockBridge.updateRestarts, 0, 'NexTerm was restarted');
}

function setUp() {
  saved = { os: mockBridge.systemInfo.os, arch: mockBridge.systemInfo.arch, version: mockBridge.systemInfo.app_version };
  mockBridge.resetUpdates();
  resetUpdateStore();
  resetToasts();
  setToastTimers(NO_TIMERS);
  opened = [];
  setUpdateOpener(async (url) => {
    opened.push(url);
    return true;
  });
}

function tearDown() {
  resetUpdateStore();
  resetToasts();
  mockBridge.resetUpdates();
  Object.assign(mockBridge.systemInfo, { os: saved.os, arch: saved.arch, app_version: saved.version });
}

describe('Update store: the states, driven through the mock (AC7)', () => {
  beforeEach(setUp);
  afterEach(tearDown);

  test('US-01 idle -> checking -> available -> downloading -> ready, told at each step, never installed', async () => {
    configuredNsis();
    const stop = startUpdates({ mode: 'check', clock: manualClock() });
    try {
      await settle();
      assert.equal(store().state, 'idle', 'a configured build that has not checked');
      assert.equal(updateStatusLine(store()), 'Not checked yet');

      const checkGate = holdNext();
      const checking = store().checkNow({ byUser: true });
      await reachedSoon(checkGate, 'the check');
      assert.equal(store().state, 'checking');
      assert.equal(updateStatusLine(store()), 'Checking for updates…');
      checkGate.release();
      assert.equal(await checking, 'available');
      assert.equal(store().version, '2.0.0');
      assert.equal(updateStatusLine(store()), 'NexTerm 2.0.0 is available');
      assert.deepEqual(toasts(), [{ kind: 'confirm', text: 'NexTerm 2.0.0 is available', action: 'Download and Install…' }]);
      assert.deepEqual(
        { update: store().entry?.update, title: store().entry?.title, action: store().entry?.action, keep: store().entry?.keep, read: store().entry?.read },
        { update: 'available', title: 'NexTerm 2.0.0 is available', action: 'Download and Install…', keep: false, read: false }
      );
      assert.equal(mockBridge.updateRequests.download, 0, 'Check mode downloaded before the user chose it');

      // Download and Install… on the toast.
      const downloadGate = holdNext();
      useToastStore.getState().toasts[0].action.run();
      await reachedSoon(downloadGate, 'the download');
      await settle();
      assert.equal(store().state, 'downloading');
      assert.deepEqual(store().progress, { downloaded: 100, total: 400, percent: 25 }, 'the first progress event');
      assert.equal(updateStatusLine(store()), 'Downloading… 25%');
      downloadGate.release();
      await settle();
      assert.equal(store().state, 'ready');
      assert.equal(updateStatusLine(store()), 'Restart to finish updating');
      assert.deepEqual(toasts().at(-1), { kind: 'confirm', text: 'Restart to finish updating', action: 'Restart Now…' });
      assert.deepEqual([store().entry?.update, store().entry?.keep, store().entry?.action], ['ready', true, 'Restart Now…']);
      assert.deepEqual(mockBridge.updateRequests, { check: 1, download: 1, install: 0 });
      neverInstalled();
    } finally {
      stop();
    }
  });

  test('US-02 ready: Restart Now… opens the restart warning (once) from the toast and the entry; Later and Clear all keep the entry; nothing restarts', async () => {
    configuredNsis();
    await store().checkNow({ byUser: true });
    await store().download();
    assert.equal(store().state, 'ready');
    assert.equal(store().restartDialog, null, 'the download opened the warning by itself');
    const ready = useToastStore.getState().toasts.find((t) => t.text === 'Restart to finish updating');
    ready.action.run();
    assert.deepEqual(store().restartDialog, { phase: 'ask', error: null }, 'Restart Now… on the toast');
    const open = store().restartDialog;
    store().actOnEntry();
    assert.equal(store().restartDialog, open, 'Restart Now… on the entry while it is open opens nothing more');
    assert.equal(store().entry.read, true, 'acted on: read');
    assert.equal(store().requestRestart(), true);
    assert.equal(store().restartDialog, open, 'a second request does not stack');
    assert.equal(store().later(), true);
    assert.equal(store().restartDialog, null, 'Later closes it');
    store().dismissEntry();
    assert.equal(store().entry?.update, 'ready', 'Later, the ✕ and Clear all leave the ready entry until the restart');
    assert.equal(store().state, 'ready');
    neverInstalled();
  });

  test('US-03 error: a check the user asked for says so; one of the schedule\'s does not; a failed download and a bad signature too', async () => {
    configuredNsis();
    mockBridge.updateFailure = { check: 'offline' };
    assert.equal(await store().checkNow({ byUser: true }), 'error');
    assert.equal(store().error, 'check-failed');
    assert.equal(updateStatusLine(store()), 'Could not check for updates (check-failed)');
    assert.deepEqual(toasts(), [{ kind: 'error', text: 'Could not check for updates (check-failed)', action: null }]);
    assert.deepEqual([store().entry?.update, store().entry?.action], ['error', 'Check Again']);

    resetToasts();
    setToastTimers(NO_TIMERS);
    resetUpdateStore();
    assert.equal(await store().checkNow({ byUser: false }), 'idle', 'a scheduled check that failed is no news');
    assert.deepEqual(toasts(), [], 'a scheduled failure said something');
    assert.equal(store().entry, null);

    mockBridge.updateFailure = { download: 'connection reset' };
    await store().checkNow({ byUser: true });
    assert.equal(store().state, 'available');
    assert.equal(await store().download(), 'error');
    assert.equal(store().error, 'download-failed');
    assert.deepEqual([store().entry?.update, store().entry?.action], ['error', 'Try Again']);
    assert.equal(toasts().at(-1).text, 'The update could not be downloaded (download-failed)');

    mockBridge.updateFailure = { signature: 'mismatch' };
    store().actOnEntry(); // Try Again
    await settle();
    assert.equal(store().state, 'error');
    assert.equal(store().error, 'bad-signature');
    assert.equal(toasts().at(-1).kind, 'error');

    mockBridge.updateFailure = null;
    store().actOnEntry(); // Try Again once more
    await settle();
    assert.equal(store().state, 'ready', 'the retry downloads what the check found');
    neverInstalled();
  });

  test('US-04 not-configured: the shipped build says it cannot check when asked, asks nothing, and the schedule says nothing', async () => {
    // The mock's default is the shipped build: no update key.
    const clock = manualClock();
    const stop = startUpdates({ mode: 'check', clock });
    try {
      await settle();
      assert.equal(store().state, 'not-configured');
      assert.equal(updateStatusLine(store()), 'This build cannot check for updates: it was made without an update key');
      await clock.advance(FIRST_CHECK_DELAY_MS + CHECK_INTERVAL_MS);
      assert.deepEqual(toasts(), [], 'the schedule said something');
      assert.equal(await store().checkNow({ byUser: true }), 'not-configured');
      assert.deepEqual(toasts(), [{ kind: 'confirm', text: 'This build cannot check for updates: it was made without an update key', action: null }]);
      assert.deepEqual(mockBridge.updateRequests, { check: 0, download: 0, install: 0 }, 'something reached the endpoint');

      // A platform NexTerm publishes nothing for.
      resetToasts();
      setToastTimers(NO_TIMERS);
      Object.assign(mockBridge.systemInfo, { os: 'macos', arch: 'x86_64' });
      mockBridge.updateFacts = { kind: 'app', configured: true };
      assert.equal(await store().checkNow({ byUser: true }), 'not-configured');
      assert.equal(toastTexts()[0], 'NexTerm publishes no updates for this system');
      assert.equal(updateStatusLine(store()), 'NexTerm publishes no updates for this system');
    } finally {
      stop();
    }
  });

  test('US-05 manual: a .deb is told with Open Download Page, which opens the release tag over https and downloads nothing — in Install mode too', async () => {
    configuredDeb();
    store().setMode('install');
    assert.equal(await store().checkNow({ byUser: false }), 'manual');
    assert.equal(updateStatusLine(store()), 'NexTerm 2.0.0 is available from its download page');
    assert.deepEqual(toasts(), [{ kind: 'confirm', text: 'NexTerm 2.0.0 is available', action: 'Open Download Page' }]);
    assert.deepEqual([store().entry?.update, store().entry?.action], ['manual', 'Open Download Page']);
    useToastStore.getState().toasts[0].action.run();
    await settle();
    store().actOnEntry();
    await settle();
    assert.deepEqual(opened, [
      'https://github.com/xgeekover/nexterm/releases/tag/v2.0.0',
      'https://github.com/xgeekover/nexterm/releases/tag/v2.0.0',
    ]);
    assert.equal(mockBridge.updateRequests.download, 0, 'a .deb was downloaded');
    assert.equal(store().state, 'manual');
    neverInstalled();
  });

  test('US-06 told once per version: a later scheduled check of the same version is quiet; a newer one, or one the user asks for, is told', async () => {
    configuredNsis();
    await store().checkNow({ byUser: false });
    assert.deepEqual(toastTexts(), ['NexTerm 2.0.0 is available']);
    resetToasts();
    setToastTimers(NO_TIMERS);
    await store().checkNow({ byUser: false });
    assert.deepEqual(toastTexts(), [], 'the same version told again by the schedule');
    await store().checkNow({ byUser: true });
    assert.deepEqual(toastTexts(), ['NexTerm 2.0.0 is available'], 'a check the user asked for always answers');
    resetToasts();
    setToastTimers(NO_TIMERS);
    mockBridge.updateRelease = { version: '2.1.0' };
    await store().checkNow({ byUser: false });
    assert.deepEqual(toastTexts(), ['NexTerm 2.1.0 is available'], 'a newer version is told');
    assert.equal(store().notifiedVersion, '2.1.0');
    assert.equal(mockBridge.updateRequests.download, 0);
  });

  test('US-07 nothing newer: "NexTerm is up to date" for a check the user asked for, silence for the schedule\'s', async () => {
    configuredNsis(null);
    assert.equal(await store().checkNow({ byUser: false }), 'idle');
    assert.deepEqual(toastTexts(), []);
    assert.equal(await store().checkNow({ byUser: true }), 'idle');
    assert.deepEqual(toastTexts(), ['NexTerm is up to date']);
    assert.equal(updateStatusLine(store()), 'NexTerm is up to date');
    assert.equal(store().entry, null, 'no entry for nothing');
  });

  test('US-08 the modes: Install downloads in the background and stops at ready; Check never downloads; Off never checks on its own', async () => {
    // Install.
    configuredNsis();
    let clock = manualClock();
    let stop = startUpdates({ mode: 'install', clock });
    await settle();
    await clock.advance(FIRST_CHECK_DELAY_MS);
    assert.equal(store().state, 'ready', 'Install fetched it in the background');
    assert.deepEqual(toastTexts(), ['Restart to finish updating'], 'told as ready, not as available');
    neverInstalled();
    stop();

    // Check.
    tearDown();
    setUp();
    configuredNsis();
    clock = manualClock();
    stop = startUpdates({ mode: 'check', clock });
    await settle();
    await clock.advance(FIRST_CHECK_DELAY_MS + 2 * CHECK_INTERVAL_MS);
    assert.equal(store().state, 'available');
    assert.equal(mockBridge.updateRequests.check, 3, '30 s after start, then each 24 h');
    assert.equal(mockBridge.updateRequests.download, 0, 'Check downloaded on its own');
    assert.deepEqual(toastTexts(), ['NexTerm 2.0.0 is available'], 'told once for three checks');
    // Switched to Install with the version found: fetched at once.
    store().setMode('install');
    await settle();
    assert.equal(store().state, 'ready');
    neverInstalled();
    stop();

    // Off.
    tearDown();
    setUp();
    configuredNsis();
    clock = manualClock();
    stop = startUpdates({ mode: 'off', clock });
    await settle();
    await clock.advance(FIRST_CHECK_DELAY_MS + 3 * CHECK_INTERVAL_MS);
    assert.equal(mockBridge.updateRequests.check, 0, 'Off checked on its own');
    assert.equal(clock.pending(), 0, 'Off left a timer');
    assert.equal(await store().checkNow({ byUser: true }), 'available', 'Check for Updates… still checks in Off');
    assert.equal(mockBridge.updateRequests.download, 0);
    stop();
  });

  test('US-09 one scheduler: a second start starts nothing; stop leaves no timer; the mode is followed live; a user check does not move the schedule', async () => {
    configuredNsis(null);
    const clock = manualClock();
    const stop = startUpdates({ mode: 'check', clock });
    const second = startUpdates({ mode: 'check', clock });
    assert.equal(clock.pending(), 1, 'two schedulers');
    second();
    assert.equal(updatesStarted(), true, 'the second start\'s stop stopped the first');
    await settle();
    await store().checkNow({ byUser: true });
    await clock.advance(FIRST_CHECK_DELAY_MS - 1);
    assert.equal(mockBridge.updateRequests.check, 1, 'the user check moved the first scheduled one earlier');
    await clock.advance(1);
    assert.equal(mockBridge.updateRequests.check, 2, 'the first scheduled check still ran 30 s after start');
    store().setMode('off');
    assert.equal(clock.pending(), 0, 'Off kept a timer');
    store().setMode('check');
    assert.equal(clock.pending(), 1, 'back to Check: the schedule again');
    stop();
    assert.equal(clock.pending(), 0, 'stop left a timer');
    assert.equal(updatesStarted(), false);
    // React's development double mount: start, stop, start — one live scheduler.
    const a = startUpdates({ clock });
    a();
    const b = startUpdates({ clock });
    assert.equal(clock.pending(), 1);
    b();
    assert.equal(clock.pending(), 0);
  });

  test('US-10 progress follows the event only while downloading, and stops with the session', async () => {
    configuredNsis({ version: '2.0.0', size: 1000 });
    const stop = startUpdates({ mode: 'check', clock: manualClock() });
    await settle();
    await mockBridge.emit(UPDATE_PROGRESS_EVENT, { version: '2.0.0', downloaded: 10, total: 1000 });
    assert.equal(store().progress, null, 'progress taken in while idle');
    await store().checkNow({ byUser: true });
    const gate = holdNext();
    const downloading = store().download();
    await reachedSoon(gate, 'the download');
    await settle();
    await mockBridge.emit(UPDATE_PROGRESS_EVENT, { version: '2.0.0', downloaded: 333, total: 1000 });
    assert.deepEqual(store().progress, { downloaded: 333, total: 1000, percent: 33 });
    await mockBridge.emit(UPDATE_PROGRESS_EVENT, { version: '2.0.0', downloaded: 5, total: null });
    assert.deepEqual(store().progress, { downloaded: 5, total: null, percent: null }, 'no size announced');
    assert.equal(updateStatusLine(store()), 'Downloading…');
    stop();
    await mockBridge.emit(UPDATE_PROGRESS_EVENT, { version: '2.0.0', downloaded: 900, total: 1000 });
    assert.deepEqual(store().progress, { downloaded: 5, total: null, percent: null }, 'heard after stop');
    gate.release();
    await downloading;
    assert.equal(store().state, 'ready');
  });

  test('US-11 the states and their lines; the download page is only ever the release tag over https', () => {
    assert.deepEqual(UPDATE_STATES, ['idle', 'checking', 'available', 'manual', 'downloading', 'ready', 'error', 'not-configured']);
    assert.equal(downloadPageUrl('1.2.3'), 'https://github.com/xgeekover/nexterm/releases/tag/v1.2.3');
    assert.equal(downloadPageUrl('1.2.3-beta.1'), 'https://github.com/xgeekover/nexterm/releases/tag/v1.2.3-beta.1');
    for (const bad of ['1.2', '../../evil', '1.2.3/../x', '1.2.3 --flag', null, 7, 'javascript:alert(1)']) {
      assert.equal(downloadPageUrl(bad), RELEASES_URL, `an address built from ${String(bad)}`);
    }
    assert.equal(compareVersions('2.1.0', '2.0.9'), 1);
    assert.equal(compareVersions('2.0.0', '2.0.0'), 0);
    assert.equal(compareVersions('2.0.0-rc.1', '2.0.0'), -1);
    assert.equal(compareVersions('1.10.0', '1.9.0'), 1);
    // semver.org §11, pre-releases: dot-separated identifiers left to right,
    // numbers as numbers, a number older than a word, fewer older when all
    // before are equal (B7 review B-R4: 1.0.0-beta.10 sorted before -beta.2).
    const chain = ['1.0.0-alpha', '1.0.0-alpha.1', '1.0.0-alpha.beta', '1.0.0-beta', '1.0.0-beta.2', '1.0.0-beta.10', '1.0.0-beta.11', '1.0.0-rc.1', '1.0.0'];
    for (let i = 0; i < chain.length; i += 1) {
      for (let j = 0; j < chain.length; j += 1) {
        assert.equal(compareVersions(chain[i], chain[j]), Math.sign(i - j), `${chain[i]} against ${chain[j]}`);
      }
    }
    assert.equal(compareVersions('1.0.0-beta.10', '1.0.0-beta.2'), 1, 'beta.10 is newer than beta.2');
    assert.equal(compareVersions('1.0.0-1', '1.0.0-alpha'), -1, 'a number is older than a word');
    assert.equal(compareVersions('1.0.0-rc-2', '1.0.0-rc-1'), 1, 'what follows a second hyphen counts');
    assert.equal(compareVersions('1.0.0-rc.1-a', '1.0.0-rc.1-b'), -1, 'a hyphen inside an identifier is part of it');
    assert.equal(compareVersions('1.0.0-alpha.99999999999999999999', '1.0.0-alpha.99999999999999999998'), 1, 'a long number as a number');
    assert.equal(compareVersions('1.0.0+build.5', '1.0.0+build.9'), 0, 'build metadata is ignored');
    assert.equal(compareVersions('1.0.0-rc.1+b.2', '1.0.0-rc.1'), 0, 'build metadata after a pre-release is ignored');
    assert.equal(compareVersions('1.0.0+build-1', '1.0.0-rc.1'), 1, 'a hyphen in the build metadata is no pre-release');
  });
});

describe('Update store: the ways in (AC7)', () => {
  beforeEach(setUp);
  afterEach(tearDown);

  test('US-20 runMenuAction(\'check-for-updates\') is the user\'s check', async () => {
    configuredNsis(null);
    runMenuAction('check-for-updates');
    await settle();
    assert.equal(mockBridge.updateRequests.check, 1, 'runMenuAction did not check');
    assert.deepEqual(toastTexts(), ['NexTerm is up to date'], 'answered as a check the user asked for');
  });

  test('US-21 the palette lists Check for Updates…, once, with no chord and no dialog, its line true in every mode, and runs the same check', () => {
    const rows = paletteCommands().filter((c) => c.command === 'check_for_updates');
    assert.equal(rows.length, 1);
    assert.deepEqual(
      { id: rows[0].id, type: rows[0].type, title: rows[0].title, opensDialog: rows[0].opensDialog ?? false, hint: rows[0].hint ?? null },
      { id: 'cmd-check-for-updates', type: 'command', title: 'Check for Updates…', opensDialog: false, hint: null }
    );
    // True in every mode (B7 review B-R2): a check the user asks for in
    // Install mode downloads an in-app update at once (US-08), so the row
    // does not promise that nothing is downloaded until it is chosen.
    assert.equal(
      rows[0].subtitle,
      'Ask whether a newer NexTerm is published; Install mode downloads an in-app update at once, the others only when you choose; nothing restarts until Restart Now'
    );
    assert.doesNotMatch(rows[0].subtitle, /nothing is downloaded/i);
    const palette = source('../../src/components/command/CommandPalette.jsx');
    assert.match(palette, /case 'check_for_updates':\n(?:\s*\/\/[^\n]*\n)*\s*checkForUpdatesByUser\(\);\n\s*return;/, 'the palette runs the user check');
  });

  test('US-22 only confirmRestart calls update_install_and_restart, and App.jsx starts one scheduler with the restart preparer and follows the setting', () => {
    // The code alone: block comments, then line comments.
    const own = source('../../src/stores/updateStore.js').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
    const calls = [...own.matchAll(/updateInstallAndRestart|update_install_and_restart/g)];
    assert.equal(calls.length, 1, 'updateStore.js calls the install once, in runInstall');
    assert.match(own, /const runInstall = async \(\) => \{\n\s+set\(\{ restartDialog: \{ phase: 'installing', error: null \} \}\);\n\s+try \{\n\s+await ipc\.updateInstallAndRestart\(\);/);
    assert.match(own, /case A\.INSTALL_AND_RESTART:\n(?:\s*\/\/[^\n]*\n)*\s*await runInstall\(\);/, 'runInstall runs for INSTALL_AND_RESTART only');
    assert.equal([...own.matchAll(/runInstall\(\)/g)].length, 1, 'runInstall is reached from one place');
    for (const file of [
      '../../src/App.jsx',
      '../../src/components/common/UpdateRestartDialog.jsx',
      '../../src/components/layout/StatusBar.jsx',
      '../../src/components/common/AboutDialog.jsx',
      '../../src/components/layout/NotificationCenter.jsx',
      '../../src/lib/menuActions.js',
      '../../src/components/command/CommandPalette.jsx',
    ]) {
      const text = source(file);
      assert.ok(!/updateInstallAndRestart|update_install_and_restart/.test(text.replace(/^\s*(?:\/\/|\*).*$/gm, '')), `${file} calls the install`);
    }
    const app = source('../../src/App.jsx');
    assert.match(app, /useEffect\(\(\) => startUpdates\(\{ mode: useSettingsStore\.getState\(\)\.updateMode, open: openExternal, prepareRestart \}\), \[\]\);/);
    assert.match(app, /import \{ prepareRestart, useUnsavedGuard \} from '\.\/hooks\/useUnsavedGuard\.js';/);
    assert.equal(app.match(/<UpdateRestartDialog \/>/g)?.length, 1, 'the restart warning is mounted once');
    assert.match(app, /useEffect\(\(\) => useUpdateStore\.getState\(\)\.setMode\(updateMode\), \[updateMode\]\);/);
  });
});

/** A promise and its resolve, for a step a case lets go of by hand. */
function deferred() {
  let resolve;
  const promise = new Promise((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

/** A configured NSIS build with 2.0.0 downloaded and ready. */
async function readyNsis() {
  configuredNsis();
  await store().checkNow({ byUser: true });
  await store().download();
  assert.equal(store().state, 'ready', 'precondition: ready');
  store().requestRestart();
  assert.deepEqual(store().restartDialog, { phase: 'ask', error: null }, 'precondition: the warning is open');
}

describe('Update store: Restart Now, Later and the restart (P6, AC9)', () => {
  beforeEach(setUp);
  afterEach(tearDown);

  test('US-23 confirmRestart: the preparer first, the install only once it resolved true, then restarting', async () => {
    await readyNsis();
    const prepared = deferred();
    const seen = [];
    setRestartPreparer(() => {
      seen.push(`prepare: install ${mockBridge.updateRequests.install}`);
      return prepared.promise;
    });
    const confirming = store().confirmRestart();
    await settle();
    assert.deepEqual(seen, ['prepare: install 0']);
    assert.equal(store().restartDialog.phase, 'saving');
    assert.equal(mockBridge.updateRequests.install, 0, 'installed before the preparer resolved');
    assert.equal(store().later(), false, 'Later while saving');
    assert.equal(store().restartDialog.phase, 'saving');
    assert.equal(await Promise.race([store().confirmRestart(), Promise.resolve('waited')]), 'busy', 'a second Restart Now');
    prepared.resolve(true);
    assert.equal(await confirming, 'restarting');
    assert.deepEqual(mockBridge.updateRequests, { check: 1, download: 1, install: 1 });
    assert.equal(mockBridge.updateRestarts, 1);
    assert.deepEqual(store().restartDialog, { phase: 'restarting', error: null });
  });

  test('US-24 Cancel in the unsaved prompt (the preparer says false) is Later: nothing installs, still ready, the entry kept', async () => {
    await readyNsis();
    setRestartPreparer(async () => false);
    assert.equal(await store().confirmRestart(), 'cancelled');
    assert.equal(store().restartDialog, null);
    assert.equal(store().state, 'ready');
    assert.equal(store().entry?.update, 'ready');
    neverInstalled();
  });

  test('US-25 a rejected install is shown in the warning, the status read again, and nothing restarts: install-failed, busy, not-downloaded', async () => {
    await readyNsis();
    setRestartPreparer(async () => true);
    mockBridge.updateFailure = { install: 'disk full' };
    assert.equal(await store().confirmRestart(), 'failed');
    assert.deepEqual(store().restartDialog, { phase: 'failed', error: 'install-failed' });
    assert.equal(store().state, 'ready', 'the download is kept for another try');
    assert.equal(mockBridge.updateRestarts, 0);
    mockBridge.updateFailure = null;
    mockBridge.updateStage = { ...mockBridge.updateStage, state: 'installing' };
    assert.equal(await store().confirmRestart(), 'failed');
    assert.deepEqual(store().restartDialog, { phase: 'failed', error: 'busy' });
    mockBridge.updateStage = { state: 'idle', offer: null, downloaded: 0, total: null };
    store().later();
    useUpdateStore.setState({ state: 'ready', status: { ...store().status, state: 'ready' } });
    store().requestRestart();
    assert.equal(await store().confirmRestart(), 'failed');
    assert.deepEqual(store().restartDialog, { phase: 'failed', error: 'not-downloaded' });
    assert.equal(store().state, 'idle', 'read again: nothing is downloaded');
    assert.equal(mockBridge.updateRestarts, 0);
    assert.equal(store().later(), true, 'Later after a failure');
    assert.equal(store().restartDialog, null);
  });

  test('US-26 no preparer, or one that throws: nothing installs, and the warning says why', async () => {
    await readyNsis();
    assert.equal(await store().confirmRestart(), 'failed', 'no preparer');
    assert.deepEqual(store().restartDialog, { phase: 'failed', error: 'unsaved-check-failed' });
    setRestartPreparer(() => {
      throw new Error('askBeforeLeaving broke');
    });
    assert.equal(await store().confirmRestart(), 'failed', 'a preparer that throws');
    assert.deepEqual(store().restartDialog, { phase: 'failed', error: 'unsaved-check-failed' });
    neverInstalled();
  });

  test('US-27 not ready (a .deb, or nothing downloaded): Restart Now… opens nothing and confirmRestart installs nothing', async () => {
    configuredDeb();
    await store().checkNow({ byUser: true });
    setRestartPreparer(async () => true);
    assert.equal(store().requestRestart(), false);
    assert.equal(store().restartDialog, null);
    assert.equal(await store().confirmRestart(), 'not-ready');
    neverInstalled();
  });

  test('US-28 Install mode over 48 h: downloads in the background, stops at ready, opens no warning and never installs', async () => {
    configuredNsis();
    setRestartPreparer(async () => true);
    const clock = manualClock();
    const stop = startUpdates({ mode: 'install', clock });
    try {
      await clock.advance(48 * 60 * 60 * 1000);
      assert.equal(store().state, 'ready');
      assert.equal(mockBridge.updateRequests.download, 1);
      assert.equal(store().restartDialog, null, 'the warning opened by itself');
      assert.deepEqual(toasts().at(-1), { kind: 'confirm', text: 'Restart to finish updating', action: 'Restart Now…' });
      neverInstalled();
    } finally {
      stop();
    }
  });

  test('US-30 the same entry posted again keeps its read mark and its time (a user check finding the same version, Later, Cancel); another version, or the ready step, is new and unread (B7 review B-R3)', async () => {
    const realNow = Date.now;
    let now = 1000;
    Date.now = () => now;
    try {
      configuredNsis();
      await store().checkNow({ byUser: true });
      const offered = store().entry;
      assert.deepEqual([offered.id, offered.read, offered.at], ['update-available-2.0.0', false, 1000], 'precondition: the offer, unread');
      store().markEntryRead();
      now = 2000;
      await store().checkNow({ byUser: true });
      assert.deepEqual([store().entry.id, store().entry.read, store().entry.at], ['update-available-2.0.0', true, 1000], 'the same version found again is shown as new');
      now = 3000;
      mockBridge.updateRelease = { version: '2.1.0', notes: 'More fixes.', size: 400 };
      await store().checkNow({ byUser: true });
      assert.deepEqual([store().entry.id, store().entry.read, store().entry.at], ['update-available-2.1.0', false, 3000], 'a newer version is not new and unread');
      now = 4000;
      await store().download();
      assert.equal(store().state, 'ready', 'precondition: ready');
      assert.deepEqual([store().entry.id, store().entry.read, store().entry.at], ['update-ready-2.1.0', false, 4000], 'the ready step is not new and unread');
      store().markEntryRead();
      now = 5000;
      assert.equal(store().requestRestart(), true);
      assert.equal(store().later(), true);
      await settle();
      assert.deepEqual([store().entry.id, store().entry.read, store().entry.at], ['update-ready-2.1.0', true, 4000], 'Later showed the read ready entry as new again');
      now = 6000;
      store().requestRestart();
      setRestartPreparer(async () => false);
      assert.equal(await store().confirmRestart(), 'cancelled');
      assert.deepEqual([store().entry.id, store().entry.read, store().entry.at], ['update-ready-2.1.0', true, 4000], 'Cancel showed the read ready entry as new again');
      neverInstalled();
    } finally {
      Date.now = realNow;
    }
  });

  test('US-29 startUpdates hands its prepareRestart to confirmRestart, and its stop takes it back', async () => {
    await readyNsis();
    const used = [];
    const stop = startUpdates({ mode: 'check', clock: manualClock(), prepareRestart: async () => used.push('prepared') && false });
    assert.equal(await store().confirmRestart(), 'cancelled');
    assert.deepEqual(used, ['prepared']);
    stop();
    store().requestRestart();
    assert.equal(await store().confirmRestart(), 'failed', 'the preparer outlived the session');
    neverInstalled();
  });

  test('US-31 canInstallUpdate is the rule Restart Now goes by: true when ready, false after the not-downloaded refusal, and confirmRestart then answers not-ready without the preparer or the install (F-B5)', async () => {
    await readyNsis();
    assert.equal(canInstallUpdate(store().mode, store().status), true, 'ready');
    let prepared = 0;
    setRestartPreparer(async () => {
      prepared += 1;
      return true;
    });
    // US-25's refusal: the backend has nothing downloaded any more.
    mockBridge.updateStage = { state: 'idle', offer: null, downloaded: 0, total: null };
    assert.equal(await store().confirmRestart(), 'failed');
    assert.deepEqual(store().restartDialog, { phase: 'failed', error: 'not-downloaded' });
    assert.equal(store().status?.state, 'idle', 'the status was not read again');
    assert.equal(canInstallUpdate(store().mode, store().status), false, 'Restart Now can install after the refusal');
    const asked = { prepared, installs: mockBridge.updateRequests.install };
    assert.equal(await store().confirmRestart(), 'not-ready');
    assert.deepEqual({ prepared, installs: mockBridge.updateRequests.install }, asked, 'the preparer or the install ran again');
    assert.deepEqual(store().restartDialog, { phase: 'failed', error: 'not-downloaded' }, 'the warning no longer says why');
    assert.equal(mockBridge.updateRestarts, 0);
    // Only a finished download of a kind NexTerm installs itself.
    const ready = { kind: 'nsis', in_app: true, configured: true, target: 'windows-x86_64-nsis', state: 'ready' };
    assert.equal(canInstallUpdate('check', ready), true);
    assert.equal(canInstallUpdate('check', { ...ready, in_app: false }), false, 'a .deb');
    for (const state of ['idle', 'available', 'downloading', 'installing']) {
      assert.equal(canInstallUpdate('check', { ...ready, state }), false, state);
    }
    assert.equal(canInstallUpdate('check', null), false, 'no status yet');
    // confirmRestart asks the same rule, before anything else it does.
    const own = source('../../src/stores/updateStore.js');
    const confirm = own.slice(own.indexOf('confirmRestart: async () => {'));
    assert.match(confirm, /^confirmRestart: async \(\) => \{\n(?:.*\n){2}\s+if \(!canInstallUpdate\(get\(\)\.mode, get\(\)\.status\)\) return 'not-ready';\n/);
  });

  /** The toast that offers the restart, or null. */
  const readyToast = () => useToastStore.getState().toasts.find((t) => t.text === 'Restart to finish updating') ?? null;
  const toastIds = () => useToastStore.getState().toasts.map((t) => t.id);
  /** No toast up, and still no real timer behind one. */
  const clearToasts = () => {
    resetToasts();
    setToastTimers(NO_TIMERS);
  };
  /** What the bell shows of the update entry. */
  const entryNow = () => {
    const { id, update, keep, action, read } = store().entry ?? {};
    return store().entry && { id, update, keep, action, read };
  };
  /** The backend no longer has the download, and still knows the version (its last check's offer). */
  const loseDownload = () => {
    mockBridge.updateStage = { ...mockBridge.updateStage, state: 'available', downloaded: 0, total: null };
  };
  const loseEverything = () => {
    mockBridge.updateStage = { state: 'idle', offer: null, downloaded: 0, total: null };
  };
  const OFFERED = Object.freeze({ id: 'update-available-2.0.0', update: 'available', keep: false, action: 'Download and Install…', read: false });

  test('US-32 a refusal that leaves the update available: the ready entry becomes the offer to download it, quietly, the ready toast goes with it, and acting on the entry gets back to ready (F-C1)', async () => {
    await readyNsis();
    setRestartPreparer(async () => true);
    const ready = readyToast();
    const before = toastIds();
    assert.ok(ready && before.length > 1, 'precondition: the ready toast is up, and not alone');
    loseDownload();
    assert.equal(await store().confirmRestart(), 'failed');
    assert.deepEqual(store().restartDialog, { phase: 'failed', error: 'not-downloaded' });
    assert.equal(store().state, 'available');
    assert.deepEqual(entryNow(), OFFERED, 'the bell still offers a restart into an update that is not downloaded');
    assert.deepEqual(toastIds(), before.filter((id) => id !== ready.id), 'only the ready toast goes, and none is added');
    assert.equal(store().notifiedVersion, '2.0.0');

    // Later, and Clear all: an offer like any other, not kept.
    assert.equal(store().later(), true);
    assert.deepEqual(entryNow(), OFFERED, 'Later put the ready entry back');

    // The schedule has told of 2.0.0 already.
    clearToasts();
    await store().checkNow({ byUser: false });
    assert.equal(mockBridge.updateRequests.check, 2, 'precondition: the scheduled check asked');
    assert.deepEqual(toastTexts(), [], 'told of the same version again');
    assert.deepEqual(entryNow(), OFFERED);

    // Its own control works: Download and Install….
    store().actOnEntry();
    await settle();
    assert.equal(mockBridge.updateRequests.download, 2, 'the entry did not download');
    assert.equal(store().state, 'ready');
    assert.deepEqual(entryNow(), { id: 'update-ready-2.0.0', update: 'ready', keep: true, action: 'Restart Now…', read: false });
    assert.ok(readyToast(), 'ready again, and not said');

    // Install mode never told of the version, only of ready: the offer raises
    // what was told, so a change to Check is not told of it again.
    clearToasts();
    resetUpdateStore();
    configuredNsis();
    loseEverything();
    store().setMode('install');
    await store().checkNow({ byUser: false });
    assert.deepEqual([store().state, store().notifiedVersion], ['ready', null], 'precondition: fetched in the background');
    setRestartPreparer(async () => true);
    loseDownload();
    assert.equal(await store().confirmRestart(), 'failed');
    assert.deepEqual(entryNow(), OFFERED);
    assert.equal(store().notifiedVersion, '2.0.0');
    assert.deepEqual(toastTexts(), []);
    store().dismissEntry();
    assert.equal(store().entry, null, 'the offer cannot be dismissed');
    neverRestarted();
  });

  test('US-33 a refusal that leaves nothing to download: the ready entry and its toast go, and the next check that finds the version tells of it once (F-C1)', async () => {
    await readyNsis();
    setRestartPreparer(async () => true);
    // Asked again while ready: the same toast, shown anew under another id.
    const first = readyToast();
    await store().checkNow({ byUser: true });
    const ready = readyToast();
    assert.notEqual(ready.id, first.id, 'precondition: the ready toast was shown again');
    const before = toastIds();
    loseEverything();
    assert.equal(await store().confirmRestart(), 'failed');
    assert.deepEqual(store().restartDialog, { phase: 'failed', error: 'not-downloaded' });
    assert.equal(store().state, 'idle');
    assert.equal(store().entry, null, 'an entry that cannot be used or dismissed is left in the bell');
    assert.equal(store().notifiedVersion, null, 'the version would never be told of again');
    assert.deepEqual(toastIds(), before.filter((id) => id !== ready.id), 'only the ready toast goes, and none is added');

    // Check mode's next checks: told once, then quiet.
    assert.equal(store().mode, 'check', 'precondition');
    clearToasts();
    await store().checkNow({ byUser: false });
    assert.deepEqual(toastTexts(), ['NexTerm 2.0.0 is available']);
    assert.deepEqual(entryNow(), OFFERED);
    clearToasts();
    await store().checkNow({ byUser: false });
    assert.equal(mockBridge.updateRequests.check, 3, 'precondition: both scheduled checks asked');
    assert.deepEqual(toastTexts(), [], 'the same version told again by the schedule');
    assert.deepEqual(entryNow(), OFFERED);

    // With the ready toast already used or dismissed, no other toast is touched.
    await store().download();
    assert.equal(store().state, 'ready', 'precondition: ready again');
    useToastStore.getState().dismiss(readyToast().id);
    const other = useToastStore.getState().show({ kind: 'error', text: 'Something else' });
    store().later();
    store().requestRestart();
    loseEverything();
    assert.equal(await store().confirmRestart(), 'failed');
    assert.equal(store().entry, null);
    assert.deepEqual(toastIds(), [other]);
    neverRestarted();
  });

  test('US-34 the ready entry and its toast stay while the update is ready or installing, and when the status cannot be read; a check that finds nothing drops a stale one (F-C1)', async () => {
    await readyNsis();
    setRestartPreparer(async () => true);
    const READY = { id: 'update-ready-2.0.0', update: 'ready', keep: true, action: 'Restart Now…', read: false };
    const before = toastIds();
    const kept = (what) => {
      assert.deepEqual(entryNow(), READY, `${what}: the ready entry is gone or changed`);
      assert.deepEqual(toastIds(), before, `${what}: the toasts changed`);
      assert.equal(store().notifiedVersion, '2.0.0', what);
    };
    mockBridge.updateFailure = { install: 'disk full' };
    assert.equal(await store().confirmRestart(), 'failed');
    assert.equal(store().status.state, 'ready', 'precondition');
    kept('install-failed');

    mockBridge.updateFailure = null;
    mockBridge.updateStage = { ...mockBridge.updateStage, state: 'installing' };
    assert.equal(await store().confirmRestart(), 'failed');
    assert.deepEqual(store().restartDialog, { phase: 'failed', error: 'busy' });
    assert.equal(store().status.state, 'installing', 'precondition');
    kept('busy');

    // update_status itself fails: nothing new is known.
    mockBridge.updateStatus = () => {
      throw new Error('no answer');
    };
    try {
      assert.equal(await store().refresh(), null, 'precondition: the status was read');
    } finally {
      delete mockBridge.updateStatus;
    }
    kept('an unread status');

    // A stale page: ready here, nothing there, and nothing newer published.
    useUpdateStore.setState({ status: { ...store().status, state: 'ready' } });
    store().later();
    kept('Later');
    loseEverything();
    mockBridge.updateRelease = null;
    assert.equal(await store().checkNow({ byUser: true }), 'idle');
    assert.equal(store().entry, null, 'a restart into an update that is gone is still offered');
    assert.equal(store().notifiedVersion, null);
    assert.equal(readyToast(), null, 'the ready toast outlived the update');
    assert.equal(toastTexts().at(-1), 'NexTerm is up to date');
    neverRestarted();
  });

  test('US-35 an error in the ready entry\'s place: the next status that is not ready still takes the ready toast down, and no other; with no version on offer the version is told of again once it is found (F-C1)', async () => {
    /**
     * Ready, its toast above one that is not an update's; then the backend
     * loses the update (`lose`) and a check the user asks for fails. Returns
     * the error entry and the ids of the toasts that have to stay.
     */
    const readyThenFailedCheck = async (lose) => {
      mockBridge.resetUpdates();
      resetUpdateStore();
      await readyNsis();
      store().later();
      clearToasts();
      const other = useToastStore.getState().show({ kind: 'error', text: 'Something else' });
      await store().checkNow({ byUser: true });
      const ready = readyToast();
      lose();
      mockBridge.updateFailure = { check: 'offline' };
      assert.equal(await store().checkNow({ byUser: true }), 'error', 'precondition: the check failed');
      mockBridge.updateFailure = null;
      const failed = entryNow();
      assert.equal(failed.id, 'update-error-check-failed', 'precondition: the error took the entry\'s place');
      const up = toastIds();
      assert.equal(up.length, 3, 'precondition: the other toast, the ready one and the error');
      assert.deepEqual(up.slice(0, 2), [other, ready.id], 'precondition');
      return { failed, others: up.filter((id) => id !== ready.id) };
    };

    // (a) The next check finds the version: told, as the user asked.
    const a = await readyThenFailedCheck(loseDownload);
    assert.equal(await store().checkNow({ byUser: true }), 'available');
    assert.equal(readyToast(), null, 'available: a restart that does nothing is still offered');
    assert.deepEqual(toastIds().slice(0, -1), a.others, 'available: another toast was taken down');
    assert.equal(toastTexts().at(-1), 'NexTerm 2.0.0 is available');
    assert.deepEqual(entryNow(), OFFERED);

    // (b) It finds nothing: the error stays the latest news, the version is forgotten.
    const b = await readyThenFailedCheck(loseEverything);
    mockBridge.updateRelease = null;
    assert.equal(await store().checkNow({ byUser: true }), 'idle');
    assert.equal(readyToast(), null, 'idle: a restart that does nothing is still offered');
    assert.deepEqual(toastIds().slice(0, -1), b.others, 'idle: another toast was taken down');
    assert.equal(toastTexts().at(-1), 'NexTerm is up to date');
    assert.deepEqual(entryNow(), b.failed, 'idle: the error entry is gone or changed');
    assert.equal(store().notifiedVersion, null, 'idle: the version would never be told of again');
    // Published again: the schedule tells of it once.
    configuredNsis();
    clearToasts();
    await store().checkNow({ byUser: false });
    assert.deepEqual(toastTexts(), ['NexTerm 2.0.0 is available']);
    assert.deepEqual(entryNow(), OFFERED);
    clearToasts();
    await store().checkNow({ byUser: false });
    assert.deepEqual(toastTexts(), [], 'the same version told again by the schedule');

    // (c) The status is only read, after a refused restart, and still offers
    // the version: nothing is said, and what was told of stays told.
    const c = await readyThenFailedCheck(loseDownload);
    setRestartPreparer(async () => true);
    assert.equal(store().requestRestart(), true, 'precondition: the page still takes the update for ready');
    assert.equal(await store().confirmRestart(), 'failed');
    assert.equal(store().state, 'available', 'precondition');
    assert.deepEqual(toastIds(), c.others, 'read: only the ready toast goes, and none is added');
    assert.deepEqual(entryNow(), c.failed, 'read: the error entry is gone or changed');
    assert.equal(store().notifiedVersion, '2.0.0', 'read: a version on offer was forgotten');
    neverRestarted();
  });
});
