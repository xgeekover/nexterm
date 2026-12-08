/**
 * Module-level registry of persistent @xterm/xterm instances, one per
 * terminal tab, keyed by tabId — NOT React state. This is what makes the
 * terminal survive React unmounts (pane rebinding, split/close, re-renders):
 * `TerminalView` just attaches/detaches an entry's DOM node into whichever
 * wrapper is currently mounted; it never recreates the underlying Terminal.
 *
 * Deliberately has zero dependency on `terminalStore.js` — it only knows how
 * to spin up an xterm instance, wire its `onData` to a caller-supplied
 * callback, and pipe PTY output (given a session id to filter on) into it.
 * This keeps `disposeTerminal` safe to import lazily from `terminalStore.js`
 * without that module ever eagerly loading `@xterm/*` (which throws when
 * evaluated outside a browser — see the guard at the `terminalStore.js` call
 * site). It does read `settingsStore.js` (font/cursor/scrollback prefs) —
 * that store never touches `@xterm/*` itself, so no such cycle exists there.
 */
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { WebglAddon } from '@xterm/addon-webgl';
import { SearchAddon } from '@xterm/addon-search';
import { UnicodeGraphemesAddon } from '@xterm/addon-unicode-graphemes';
import '@xterm/xterm/css/xterm.css';
import { listen, pathKinds, writeClipboardText } from '../../lib/ipc.js';
import { useSettingsStore } from '../../stores/settingsStore.js';
import { notifyTerminal, setTerminalNoticeSink } from '../../lib/terminalNotice.js';
import { setContextAfterOutputSource, setContextTerminalSource } from '../../lib/copyContext.js';
import { listenForCommands, setLastOutputSource, trackLastCommandOutput } from '../../lib/lastCommandOutput.js';
import {
  APP_THEME_TOKENS,
  getTerminalThemeEntry,
  shownTerminalThemeId,
  themeColorsOf,
} from '../../lib/terminalThemes.js';
import {
  activateGraphemeWidths,
  fitAndReport,
  installPagerWheel,
  installScrollbackWheel,
  installXtVersionReply,
  windowsPtyFor,
} from '../../lib/terminalCompat.js';
import {
  GPU_HIDDEN_RELEASE_MS,
  claimAtlasMergePage,
  drawWebglNow,
  gpuFailure,
  isWebglContextLost,
  mustDrawScreenFirst,
  planGpuAttach,
  planGpuReconcile,
  releaseWebglAddon,
  repairWebglAtlas,
  settleWebglAtlas,
  webglInternals,
  webglRendererGrid,
} from '../../lib/webglLifecycle.js';
import { useSystemStore } from '../../stores/systemStore.js';
import { setTerminalOutputBarrier, tabRunsCmd, useTerminalStore } from '../../stores/terminalStore.js';
// NexTerm's own agent start and resume lines, for the message marks' floor;
// and the read-only input gate, handed to the store.
import { attachInputGate, setAgentLaunchObserver } from '../../stores/terminalStore.js';
import { installInputGate, isReadOnly } from '../../lib/readOnly.js';
import { useEditorStore } from '../../stores/editorStore.js';
import { fileLinkTarget, fileLinkTitle, linksAtRow, resolveLinkPath } from '../../lib/terminalLinks.js';
import { createKindLookup } from '../../lib/outputPaths.js';
import { trackDirectories } from '../../lib/outputContext.js';
import { createModifierTracker, installRevealLinks } from '../../lib/revealLinks.js';
import { shellKindFor } from '../../lib/dropPaths.js';
import { shellPathOf } from '../../lib/terminalFileDrop.js';
import { trackCommandMarks } from '../../lib/stickyCommand.js';
import { listenForPrompts, mergeMarks, promptJumpLine, trackPromptMarks } from '../../lib/promptMarks.js';
import { createScanScheduler, noteTerminalInput, trackAgentMessageMarks } from '../../lib/agentMessageMarks.js';
import { agentRuns } from '../../lib/terminalStatus.js';
import { submitsLine } from '../../lib/tabActivity.js';
import { hyperlinkTitle, isOpenable, openExternal } from '../../lib/openExternal.js';
import { hangulImeFor, installHangulInlineIme } from '../../lib/hangulInlineIme.js';
import { installImeCompositionGuard } from '../../lib/imeCompositionGuard.js';
import { installImeTrace } from '../../lib/imeTrace.js';
import { typingHidden } from '../../lib/secretInput.js';
import { installTerminalClipboard } from '../../lib/terminalClipboard.js';
import { installTerminalRightClick, readClipboard } from '../../lib/terminalRightClick.js';
import { installPasteWarning, withoutPasteMarkers } from '../../lib/pasteWarning.js';
import { usePastePromptStore } from '../../stores/pastePromptStore.js';
import { installModifyOtherKeys } from '../../lib/modifyOtherKeys.js';
import { installKittyKeyboard } from '../../lib/kittyKeyboard.js';
import { installFocusReports } from '../../lib/focusReport.js';
import { attachOutput, createHistoryMark, forgetOutput, startPtyOutputBus } from '../../lib/ptyOutputBus.js';
import { createOutputPacer } from '../../lib/outputPacing.js';
import { installProgramNotifications } from '../../lib/programNotifications.js';
import { installTerminalProgress } from '../../lib/terminalProgress.js';
import { installOsc52 } from '../../lib/osc52.js';
import { exitNotice, freshScreen } from '../../lib/shellExit.js';
import { screenRow, setBatchJobScreenReader } from '../../lib/batchJobReply.js';
import { MAX_FILE_BYTES, snapshotTerminal } from '../../lib/scrollbackSnapshot.js';
import { RESTORE_FIT_WAIT_MS, restoreScrollback } from '../../lib/scrollbackRestore.js';
import { scrollbackEnabled, scrollbackSaver, setScrollbackSnapshotSource, takeRestore } from '../../lib/scrollbackSession.js';
import { watchScrollbackChanges } from '../../lib/scrollbackWatch.js';
import { usablePtySize } from '../../lib/terminalCompat.js';
import { isMac, isWindows } from '../../lib/platform.js';
import { macOptionIsMetaFor } from '../../lib/optionAsMeta.js';

const instances = new Map();

/**
 * Draw a terminal with xterm's WebGL renderer.
 *
 * The DOM renderer draws block and box-drawing characters with the font, and a
 * glyph only covers the font's height — so at the default line height of 1.5
 * every row of a TUI's logo and every vertical border came out striped with the
 * background (reproduced with the block and box characters opencode draws:
 * gaps at 1.5, solid at 1.0). The WebGL renderer draws those characters itself,
 * filling the whole cell at any line height. It measures the font from the live
 * DOM, so it is made when the terminal is first shown. Without WebGL xterm
 * carries on with its DOM renderer.
 *
 * A context is scarce, and on WebKit making one is what costs
 * (`lib/webglLifecycle.js` has the rules and the reasons):
 *
 *   - a pane showing the terminal calls `ensureGpuRenderer`, which makes the
 *     renderer when it has none (before the pane fits the terminal — see
 *     `planGpuAttach`), and calls the function it returns when it stops; the
 *     terminal KEEPS its renderer while hidden, so switching tabs or groups
 *     makes no context;
 *   - hidden for five minutes on end (`hiddenSince`, `GPU_HIDDEN_RELEASE_MS`)
 *     it gives the renderer back — its buffer, marks and history stay — and
 *     gets a new one the same way when shown; every show starts the five
 *     minutes afresh. One timer wakes the pass when the first one falls due
 *     (`scheduleGpuWake`), so this happens with nobody touching anything;
 *   - past sixteen, the hidden terminal drawn longest ago gives its context
 *     back first, and every terminal on screen draws before a context is made
 *     (`drawScreenFirst`), so the engine never pushes out one on screen;
 *   - a lost context is retried, on a schedule that cannot become a loop; a
 *     hidden one whose context was lost gets a new one when shown;
 *   - when the glyph atlas merges pages, every renderer is repaired in place
 *     (`repairAtlas`) — addon-webgl 0.18 and 0.19 draw fragments after the
 *     second merge.
 *
 * Everything else is settled in one pass, `reconcileGpus`, queued as a
 * microtask: it runs after React has attached, detached and fitted every pane
 * of a commit, and before the browser paints, so a terminal just shown is
 * drawn at its fitted size for the very first frame.
 */
const gpuStats = {
  created: 0,
  failed: 0,
  released: 0,
  // Of `released`: the ones let go for having been hidden five minutes.
  releasedHidden: 0,
  freedContexts: 0,
  lost: 0,
  lostOnScreen: 0,
  drawnAhead: 0,
  atlasRepairs: 0,
  atlasRepairFallbacks: 0,
  lastAtlasRepairMs: 0,
  maxAtlasRepairMs: 0,
};
let gpuReconcileQueued = false;
let gpuWakeTimer = 0;
let gpuWakeTimerAt = Infinity;
let atlasRepairQueued = false;
// Every live renderer forwards the ONE shared atlas's merge to its own addon
// (see `claimAtlasMergePage`), so the same canvas is reported once per
// renderer. Tracked by identity, module-wide, so N reports of one merge ask
// for exactly one repair — a WeakSet costs nothing once the atlas moves on.
const handledAtlasMergeCanvases = new WeakSet();
// The contexts let go of, weakly. WebKit keeps a lost context's slot until it
// is garbage collected, so until then it still counts towards the cap.
const releasedContexts = [];

const clock = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

function scheduleGpuReconcile() {
  if (gpuReconcileQueued) return;
  gpuReconcileQueued = true;
  queueMicrotask(reconcileGpus);
}

/**
 * One timer, for whatever falls due first — a retry after a loss, or a hidden
 * terminal's five minutes (the pass's `retryAt` and `releaseAt`, null when
 * nothing waits); the pass it starts sets the next. A due time that moved
 * later — the terminal was shown meanwhile — only costs a pass that finds
 * nothing to do.
 */
function scheduleGpuWake(...dueTimes) {
  const at = Math.min(...dueTimes.filter((due) => Number.isFinite(due)));
  if (!Number.isFinite(at) || at >= gpuWakeTimerAt) return;
  clearTimeout(gpuWakeTimer);
  gpuWakeTimerAt = at;
  gpuWakeTimer = setTimeout(() => {
    gpuWakeTimer = 0;
    gpuWakeTimerAt = Infinity;
    scheduleGpuReconcile();
  }, Math.max(0, at - clock()));
}

function gpuStateOf(entry) {
  const attached = entry.attachCount > 0;
  return {
    // Off screen since then: five minutes of it, and the renderer goes.
    hiddenSince: attached ? null : entry.hiddenSince,
    attached,
    connected: entry.container.isConnected,
    hasGpu: Boolean(entry.gpu),
    lost: Boolean(entry.gpu) && isWebglContextLost(entry.gpu),
    rebuild: entry.gpuRebuild,
    // Off screen at the last pass and on screen now: the user is looking at
    // it again, and whatever gave up on its renderer gets another go.
    freshAttach: attached && !entry.wasAttached,
    retryAt: entry.gpuRetryAt,
    attachedAt: entry.attachedAt,
    drawnAt: entry.lastDrawnAt,
  };
}

/** Contexts let go of that may still hold a slot; null when that cannot be known. */
function lingeringContexts() {
  if (typeof WeakRef === 'undefined') return null;
  for (let i = releasedContexts.length - 1; i >= 0; i -= 1) {
    if (!releasedContexts[i].deref()) releasedContexts.splice(i, 1);
  }
  return releasedContexts.length;
}

function releaseGpu(entry) {
  const addon = entry.gpu;
  if (!addon) return;
  entry.gpu = null;
  const { gl } = webglInternals(addon);
  const { freedContext } = releaseWebglAddon(addon);
  if (gl && typeof WeakRef !== 'undefined') releasedContexts.push(new WeakRef(gl));
  gpuStats.released += 1;
  if (freedContext) gpuStats.freedContexts += 1;
}

/**
 * Right before a context is made: when the page may be at its cap, every
 * terminal on screen draws now, so the context the engine pushes out to make
 * room is one nobody is looking at (`mustDrawScreenFirst`).
 */
function drawScreenFirst() {
  let held = 0;
  for (const entry of instances.values()) if (entry.gpu && !isWebglContextLost(entry.gpu)) held += 1;
  if (!mustDrawScreenFirst({ held, lingering: lingeringContexts() })) return;
  for (const entry of instances.values()) {
    if (!entry.gpu || entry.attachCount === 0) continue;
    if (drawWebglNow(entry.gpu, entry.term, { flush: true })) {
      entry.lastDrawnAt = clock();
      gpuStats.drawnAhead += 1;
    }
  }
}

/** @returns {boolean} whether the terminal now has a WebGL renderer */
function createGpu(entry) {
  let addon = null;
  try {
    addon = new WebglAddon();
    addon.onContextLoss(() => handleGpuLoss(entry, addon));
    // The atlas is shared, but this callback is not: every live renderer
    // forwards the SAME merge canvas here, once each. `claimAtlasMergePage`
    // lets only the first of those through, so N renderers ask for one
    // repair instead of N.
    addon.onAddTextureAtlasCanvas((canvas) => {
      if (claimAtlasMergePage(canvas, handledAtlasMergeCanvases)) requestAtlasRepair();
    });
    entry.term.loadAddon(addon);
  } catch (err) {
    console.warn('[Terminal] WebGL renderer unavailable, using the DOM renderer:', err);
    if (addon) releaseWebglAddon(addon);
    gpuStats.failed += 1;
    // Never made, so not a renderer that had been healthy: no fresh count.
    const next = gpuFailure({ failures: entry.gpuFailures, createdAt: null }, clock());
    entry.gpuFailures = next.failures;
    entry.gpuRetryAt = next.retryAt;
    return false;
  }
  entry.gpu = addon;
  entry.gpuCreatedAt = clock();
  // A context counts as active from the moment it is made.
  entry.lastDrawnAt = entry.gpuCreatedAt;
  entry.drawPending = true;
  gpuStats.created += 1;
  return true;
}

/**
 * Fit a terminal on screen to its pane again, and tell the shell: its renderer
 * changed under it, and WebGL and DOM cells are not the same width.
 */
function refitOnScreen(tabId, entry) {
  fitAndReport({
    tabId,
    term: entry.term,
    fitAddon: entry.fitAddon,
    resizePty: useTerminalStore.getState().resizePty,
    fittable: isFittable(entry.container),
  });
}

/**
 * addon-webgl reports a loss only after waiting 3 s for the browser to restore
 * the context itself, so by now it is gone for good. A hidden terminal gets a
 * new one when it is shown again; one on screen after the backoff.
 */
function handleGpuLoss(entry, addon) {
  if (entry.gpu !== addon) return;
  gpuStats.lost += 1;
  if (entry.attachCount > 0) gpuStats.lostOnScreen += 1;
  const createdAt = entry.gpuCreatedAt;
  releaseGpu(entry);
  const next = gpuFailure({ failures: entry.gpuFailures, createdAt }, clock());
  entry.gpuFailures = next.failures;
  entry.gpuRetryAt = next.retryAt;
  entry.refitPending = entry.attachCount > 0;
  scheduleGpuReconcile();
}

/**
 * The atlas is shared by every terminal with the same font and colours, and
 * a merge leaves every renderer drawing from it wrong (see
 * `repairWebglAtlas`). Called from inside a render, hence a queued pass: by
 * the time it runs, the render that merged has finished.
 */
function requestAtlasRepair() {
  if (atlasRepairQueued) return;
  atlasRepairQueued = true;
  queueMicrotask(repairAtlas);
}

/**
 * Every renderer re-uploads its pages and rebuilds its cells: one on screen
 * draws its whole viewport now, before the frame is painted, and a hidden one
 * — or one whose program is in the middle of a synchronized update — is drawn
 * in full when xterm next draws it. No renderer is made or let go, so no
 * context is either. Then the atlas stops asking every frame for a rebuild.
 * A renderer this addon version cannot repair in place is made again — on
 * screen now, hidden when next shown.
 */
function repairAtlas() {
  atlasRepairQueued = false;
  const startedAt = clock();
  const atlases = new Set();
  let unrepaired = false;
  for (const entry of instances.values()) {
    if (!entry.gpu) continue;
    const atlas = repairWebglAtlas(entry.gpu);
    if (!atlas) {
      entry.gpuRebuild = true;
      unrepaired = true;
      continue;
    }
    atlases.add(atlas);
    if (entry.attachCount > 0 && drawWebglNow(entry.gpu, entry.term)) {
      entry.lastDrawnAt = clock();
    } else {
      // Hidden, or in the middle of a synchronized update: the next frame
      // xterm draws covers the whole viewport.
      entry.term.refresh(0, entry.term.rows - 1);
    }
  }
  for (const atlas of atlases) settleWebglAtlas(atlas);
  const ms = clock() - startedAt;
  gpuStats.atlasRepairs += 1;
  gpuStats.lastAtlasRepairMs = ms;
  gpuStats.maxAtlasRepairMs = Math.max(gpuStats.maxAtlasRepairMs, ms);
  if (unrepaired) {
    gpuStats.atlasRepairFallbacks += 1;
    scheduleGpuReconcile();
  }
}

function reconcileGpus() {
  gpuReconcileQueued = false;
  const tabIds = [...instances.keys()];
  const entries = [...instances.values()];
  const states = entries.map((entry) => {
    const state = gpuStateOf(entry);
    if (state.freshAttach) {
      entry.gpuFailures = 0;
      entry.gpuRetryAt = 0;
      state.retryAt = 0;
    }
    entry.wasAttached = state.attached;
    return state;
  });
  const plan = planGpuReconcile(states, { now: clock() });

  for (const i of plan.release) {
    entries[i].gpuRebuild = false;
    releaseGpu(entries[i]);
  }
  gpuStats.releasedHidden += plan.expired.length;
  if (plan.create.length > 0) drawScreenFirst();
  for (const i of plan.create) {
    // Already on screen and fitted — with the DOM renderer's cells, unless
    // this is a rebuild, where the refit finds nothing to change.
    if (createGpu(entries[i])) entries[i].refitPending = true;
  }
  entries.forEach((entry, i) => {
    if (entry.refitPending) {
      entry.refitPending = false;
      if (entry.attachCount > 0) refitOnScreen(tabIds[i], entry);
    }
    if (entry.drawPending) {
      entry.drawPending = false;
      if (entry.gpu && entry.attachCount > 0 && drawWebglNow(entry.gpu, entry.term)) entry.lastDrawnAt = clock();
    }
  });
  scheduleGpuWake(plan.retryAt, plan.releaseAt);
}

/**
 * A pane is showing this terminal: give it a WebGL renderer if it has none,
 * now if a context can be had, else as soon as one is free. Returns the
 * function to call when the pane stops showing it. The terminal keeps its
 * renderer after that — a context made on every tab switch is what pushed an
 * idle terminal on screen out of its own — until it has been hidden for five
 * minutes on end (`reconcileGpus`); showing it restarts that count.
 */
export function ensureGpuRenderer(entry) {
  if (!entry || entry.disposed) return () => {};
  entry.attachCount += 1;
  if (entry.attachCount === 1) {
    entry.attachedAt = clock();
    entry.hiddenSince = null;
    if (entry.wasAttached === false) {
      entry.gpuFailures = 0;
      entry.gpuRetryAt = 0;
    }
    // Kept while hidden, and lost meanwhile — pushed out to make room, or a
    // GPU reset. addon-webgl would say so only after waiting 3 s, with the
    // terminal blank on screen all the while.
    if (entry.gpu && isWebglContextLost(entry.gpu)) {
      gpuStats.lost += 1;
      releaseGpu(entry);
    }
    if (!entry.gpu) {
      const entries = [...instances.values()];
      const decision = planGpuAttach(entries.map(gpuStateOf), entries.indexOf(entry));
      if (decision.create) {
        for (const i of decision.releaseFirst) releaseGpu(entries[i]);
        drawScreenFirst();
        createGpu(entry);
      }
    }
    entry.wasAttached = true;
  }
  // Drawn by the queued pass, once the pane has fitted it.
  entry.drawPending = true;
  scheduleGpuReconcile();
  let shown = true;
  return function stopShowing() {
    if (!shown) return;
    shown = false;
    entry.attachCount = Math.max(0, entry.attachCount - 1);
    // On no pane from now: the pass this schedules arms the wake for five
    // minutes on. Shown again before the pass runs — a pane re-rendering in
    // the same commit — and this never counted.
    if (entry.attachCount === 0 && !entry.disposed) entry.hiddenSince = clock();
    scheduleGpuReconcile();
  };
}

/** What the GPU renderers are doing — read by the lab and through the app's debug bridge. */
export function getGpuStats() {
  let live = 0;
  let hidden = 0;
  let shown = 0;
  let shownWithoutGpu = 0;
  for (const entry of instances.values()) {
    if (entry.gpu) {
      live += 1;
      if (entry.attachCount === 0) hidden += 1;
    }
    if (entry.attachCount > 0) {
      shown += 1;
      if (!entry.gpu) shownWithoutGpu += 1;
    }
  }
  return { live, hidden, shown, shownWithoutGpu, lingering: lingeringContexts(), ...gpuStats };
}

/**
 * Each terminal's renderer, for Copy Diagnostics (src/lib/diagnosticsReport.js),
 * as a Map from tab id to `{ renderer: 'webgl' | 'dom', lost, released,
 * attached, failures }`. Read from the fields `gpuStateOf` and `getGpuStats`
 * read, and from nothing else: no title, folder, buffer or input, so nothing
 * a terminal shows can reach the report through it. `released`: on no pane,
 * without the renderer it once had (hidden five minutes, past the cap, or
 * lost while hidden); `lost`: it holds a context the browser took away.
 */
export function rendererSummary() {
  const out = new Map();
  for (const [tabId, entry] of instances) {
    if (entry.disposed) continue;
    const attached = entry.attachCount > 0;
    out.set(tabId, {
      renderer: entry.gpu ? 'webgl' : 'dom',
      lost: Boolean(entry.gpu) && isWebglContextLost(entry.gpu),
      released: !entry.gpu && !attached && entry.gpuCreatedAt !== null,
      attached,
      failures: Number.isFinite(entry.gpuFailures) ? entry.gpuFailures : 0,
    });
  }
  return out;
}

/**
 * The lab's look at what a renderer has on screen: drawn now, read back in the
 * same task (before compositing may clear it), and every pixel not of the
 * most common colour — the background — counted as ink. Null when the
 * context cannot be read or the terminal could not be drawn now.
 */
function inkSample(entry) {
  const { gl } = webglInternals(entry.gpu);
  try {
    if (!gl || typeof gl.readPixels !== 'function' || gl.isContextLost()) return null;
    if (!drawWebglNow(entry.gpu, entry.term)) return null;
    const width = gl.drawingBufferWidth;
    const height = gl.drawingBufferHeight;
    if (!(width > 0 && height > 0)) return null;
    const pixels = new Uint8Array(width * height * 4);
    gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    const counts = new Map();
    let background = 0;
    for (let i = 0; i < pixels.length; i += 4) {
      const colour = pixels[i] * 65536 + pixels[i + 1] * 256 + pixels[i + 2];
      const n = (counts.get(colour) ?? 0) + 1;
      counts.set(colour, n);
      if (n > background) background = n;
    }
    return { width, height, ink: width * height - background };
  } catch {
    return null;
  }
}

/**
 * For the lab: how many decorations — the prompt and message marks on the
 * ruler — the terminal's xterm holds now, read from xterm 6's decoration
 * service (core state, not public API); null when that cannot be read.
 */
function liveDecorations(term) {
  try {
    const all = term?._core?._decorationService?.decorations;
    if (!all || typeof all[Symbol.iterator] !== 'function') return null;
    let n = 0;
    for (const decoration of all) if (!decoration.isDisposed) n += 1;
    return n;
  } catch {
    return null;
  }
}

/**
 * The memory lab's handles (tests/perf/hidden-memory.js, B10). App.jsx puts
 * this on `window.__nexterm.lab` inside its DEV / `?debug` guard, and nothing
 * else refers to it, so a normal build never calls it.
 *
 *   - `gpuStats()`: `getGpuStats`, for the page.
 *   - `releaseHiddenRenderers()`: every terminal on no pane gives its WebGL
 *     renderer back now, as past the cap — the "hidden without WebGL" state.
 *     It gets a new one when shown, as after a loss.
 *   - `terminalInfo(tabId, waitMs)`: once its xterm has read all it was
 *     given (`settled`), or after `waitMs` as it stands, its size and the
 *     lines in its normal buffer; null with no xterm, or once it was
 *     disposed while waiting.
 *   - `hiddenReleaseMs`: how long a terminal stays hidden before it gives its
 *     renderer back (`GPU_HIDDEN_RELEASE_MS`).
 *   - `ageHidden(ms)`: every terminal on no pane counts as hidden `ms`
 *     longer, and the pass runs — the real rule, with only the clock moved.
 *     Resolves with how many renderers that pass let go for it.
 *   - `rendererInfo(tabId, { sample })`: whether it holds a renderer, whether
 *     that context is lost, the grid the renderer is sized for, the
 *     terminal's own size, its marker count and its live decorations (the
 *     marks on the ruler; `liveDecorations`); null with no terminal. With
 *     `sample`, a terminal on screen is drawn now and its pixels read back in
 *     the same task: `ink` counts the pixels not of the most common colour
 *     (the background), null when they cannot be read.
 */
export const terminalLab = {
  gpuStats: getGpuStats,
  hiddenReleaseMs: GPU_HIDDEN_RELEASE_MS,
  ageHidden(ms) {
    const by = Math.max(0, Number(ms) || 0);
    for (const entry of instances.values()) {
      if (entry.attachCount === 0 && Number.isFinite(entry.hiddenSince)) entry.hiddenSince -= by;
    }
    const before = gpuStats.releasedHidden;
    // Queued ahead of the resolve below, so it has run by then.
    scheduleGpuReconcile();
    return new Promise((resolve) => queueMicrotask(() => resolve(gpuStats.releasedHidden - before)));
  },
  rendererInfo(tabId, { sample = false } = {}) {
    const entry = instances.get(tabId);
    if (!entry || entry.disposed) return null;
    const { term } = entry;
    return {
      hasGpu: Boolean(entry.gpu),
      lost: Boolean(entry.gpu) && isWebglContextLost(entry.gpu),
      grid: entry.gpu ? webglRendererGrid(entry.gpu) : null,
      cols: term.cols,
      rows: term.rows,
      markers: Array.isArray(term.markers) ? term.markers.length : null,
      decorations: liveDecorations(term),
      hiddenSince: entry.hiddenSince,
      ink: sample && entry.gpu && entry.attachCount > 0 ? inkSample(entry) : null,
    };
  },
  releaseHiddenRenderers() {
    let released = 0;
    for (const entry of instances.values()) {
      if (!entry.gpu || entry.attachCount > 0) continue;
      releaseGpu(entry);
      released += 1;
    }
    return released;
  },
  terminalInfo(tabId, waitMs = 5000) {
    const entry = instances.get(tabId);
    if (!entry || entry.disposed) return Promise.resolve(null);
    return new Promise((resolve) => {
      const info = (settled) => {
        if (entry.disposed) {
          resolve(null);
          return;
        }
        const { term } = entry;
        resolve({ cols: term.cols, rows: term.rows, lines: term.buffer.normal.length, settled });
      };
      const timer = setTimeout(() => info(false), waitMs);
      const queued = afterOutputSoFar(entry, () => {
        clearTimeout(timer);
        info(true);
      });
      if (!queued) {
        clearTimeout(timer);
        info(true);
      }
    });
  },
};

/** Keys the Settings window exposes that should update every live terminal
 * instance in place, without recreating it. */
const LIVE_TERMINAL_SETTINGS_KEYS = [
  'terminalFontFamily',
  'terminalFontSize',
  'terminalLineHeight',
  'terminalCursorStyle',
  'terminalCursorBlink',
  'terminalScrollback',
];

/**
 * Keys that change which colours the terminals draw, and nothing else: the
 * chosen theme, the one the gallery is previewing, and the imported themes
 * either may name. Kept apart from the keys above because those refit every
 * terminal and re-report its size to the shell — right for a font, and pure
 * waste for a colour, which the gallery changes as fast as the pointer moves
 * over its cards.
 */
const THEME_SETTINGS_KEYS = ['terminalTheme', 'terminalThemePreview', 'terminalCustomThemes'];

/**
 * Reads the current ANSI/base palette from the design-token CSS variables so
 * xterm's theme always matches the active VS Code light/dark palette — never
 * hard-code a colour here, mirror src/styles/index.css instead. Which token
 * stands for which colour is terminalThemes.js's `APP_THEME_TOKENS`, the
 * table the gallery's cards name too.
 */
export function readTheme() {
  const cs = getComputedStyle(document.documentElement);
  const v = (name) => {
    const val = cs.getPropertyValue(name).trim();
    return val || undefined;
  };
  const theme = {};
  for (const [key, token] of Object.entries(APP_THEME_TOKENS)) theme[key] = v(token);
  theme.cursor ??= v('--vsc-fg');
  return theme;
}

/**
 * Resolve a theme id into an actual xterm `ITheme`, through the one resolver
 * every place that draws a terminal uses (terminalThemes.js's
 * `getTerminalThemeEntry`): a fixed published palette, the live `readTheme()`
 * snapshot of the app's own tokens for `followsAppTheme` entries (the default
 * NexTerm Dark), or an imported theme over those tokens for whatever colour
 * it left out. An unknown id — an older or newer version's value, a deleted
 * import, undefined before the store has loaded — is the default theme.
 *
 * `customThemes` defaults to the store's, so a caller with only an id still
 * finds the user's imported themes.
 */
export function resolveTerminalTheme(themeId, customThemes = useSettingsStore.getState().terminalCustomThemes) {
  const entry = getTerminalThemeEntry(themeId, customThemes);
  return themeColorsOf(entry, entry.followsAppTheme || entry.custom ? readTheme() : null);
}

/**
 * The colours every terminal shows right now: the theme the Settings
 * window's gallery is previewing, else the chosen one.
 */
export function shownTerminalTheme(state = useSettingsStore.getState()) {
  return withScrollbarColours(resolveTerminalTheme(shownTerminalThemeId(state), state.terminalCustomThemes));
}

/**
 * The scrollbar's colours on top of a terminal theme: xterm 6 draws its own
 * scrollbar (VS Code's scrollable element), which the app's
 * `::-webkit-scrollbar` rules never reach. The slider — the box for the part
 * on screen — is --vsc-scrollbar, and --vsc-scrollbar-hover while hovered or
 * dragged, as every other scrollbar of the app; translucent, so the prompt
 * marks under it show through. The 1px line xterm draws down the ruler's
 * left edge is the terminal's own background, so the track stays invisible.
 * Read at every repaint, as the theme is. The literals are the tokens' own
 * values, for a document without them.
 */
function withScrollbarColours(theme) {
  const cs = getComputedStyle(document.documentElement);
  const v = (name, fallback) => cs.getPropertyValue(name).trim() || fallback;
  const slider = v('--vsc-scrollbar', 'rgba(155, 163, 175, 0.28)');
  const hover = v('--vsc-scrollbar-hover', 'rgba(155, 163, 175, 0.45)');
  return {
    ...theme,
    scrollbarSliderBackground: slider,
    scrollbarSliderHoverBackground: hover,
    scrollbarSliderActiveBackground: hover,
    overviewRulerBorder: theme?.background ?? v(APP_THEME_TOKENS.background, '#0E1014'),
  };
}

export function readFontFamily() {
  const cs = getComputedStyle(document.documentElement);
  return cs.getPropertyValue('--font-mono').trim() || 'monospace';
}

/**
 * The Settings window's `terminalFontFamily` overrides the app's mono token
 * when set; '' means "follow --font-mono", same convention the store's own
 * doc comment describes.
 */
export function resolveTerminalFontFamily() {
  const custom = useSettingsStore.getState().terminalFontFamily;
  return custom && custom.trim() ? custom.trim() : readFontFamily();
}

/**
 * xterm's FitAddon measures the container and, when it is detached or has
 * zero size, leaves the render dimensions undefined — a viewport sync
 * scheduled on the next frame then throws asynchronously (outside any
 * try/catch around fit()). Only fit when the element is actually laid out
 * and visible.
 */
export function isFittable(container) {
  return (
    !!container &&
    container.isConnected &&
    container.offsetParent !== null &&
    container.offsetWidth > 0 &&
    container.offsetHeight > 0
  );
}

// One MutationObserver for every terminal instance, started lazily on first
// use — light/dark flips are rare, no need for a per-component observer.
let themeObserverStarted = false;
function ensureThemeObserverStarted() {
  if (themeObserverStarted) return;
  themeObserverStarted = true;
  if (typeof MutationObserver === 'undefined') return;
  const rootEl = document.documentElement;
  const observer = new MutationObserver(() => {
    // A fixed (non-followsAppTheme) terminal theme deliberately ignores the
    // app's own light/dark flip — only re-read the live tokens when the
    // theme on screen draws with them: the default, or an imported theme
    // that left some colours to it.
    const state = useSettingsStore.getState();
    const entryDef = getTerminalThemeEntry(shownTerminalThemeId(state), state.terminalCustomThemes);
    const fontFamily = resolveTerminalFontFamily();
    const theme = entryDef.followsAppTheme || entryDef.custom ? shownTerminalTheme(state) : null;
    for (const entry of instances.values()) {
      if (theme) entry.term.options.theme = theme;
      entry.term.options.fontFamily = fontFamily;
    }
    refreshPromptMarkColour();
  });
  observer.observe(rootEl, { attributes: true, attributeFilter: ['class'] });
}

/**
 * Paint every terminal in the theme on screen (`shownTerminalTheme`) — and
 * only that: no refit, no size report, since a colour moves nothing. One
 * object for all of them, so a terminal can never be left in another theme.
 */
function applyShownTerminalTheme() {
  const theme = shownTerminalTheme();
  for (const entry of instances.values()) entry.term.options.theme = theme;
}

/**
 * At most one repaint a frame. The gallery previews a theme as the pointer
 * crosses each card and as an arrow key repeats, and every repaint rebuilds
 * each terminal's glyph atlas; what matters is the theme on screen when the
 * frame is drawn. Without a frame clock (tests) it repaints at once.
 */
let themeRepaintQueued = false;
function scheduleThemeRepaint() {
  if (typeof requestAnimationFrame !== 'function') {
    applyShownTerminalTheme();
    refreshPromptMarkColour();
    return;
  }
  if (themeRepaintQueued) return;
  themeRepaintQueued = true;
  requestAnimationFrame(() => {
    themeRepaintQueued = false;
    applyShownTerminalTheme();
    refreshPromptMarkColour();
  });
}

/**
 * Push every terminal-related Settings-window value onto every live xterm
 * instance's `.options`, then refit (reusing `FitAddon`, the same one
 * `TerminalView`'s own resize-observer calls) so a font/line-height change
 * takes effect immediately instead of only on the next natural resize.
 *
 * The refit has to be reported to the shell as well. A smaller font fits more
 * columns into the same pane, but the pane itself does not move, so
 * `TerminalView`'s ResizeObserver never fires and nothing used to send the new
 * size on: halving the font took the grid from 107x33 to 251x70 while the
 * shell went on believing it had 107 columns. Everything drawing a full screen
 * — vim, htop, a TUI — then drew for the wrong width until something else
 * happened to resize the window. `resizePty` ignores a size the tab has
 * already reported, so calling it here costs nothing when nothing moved.
 */
function applyLiveTerminalSettings(state) {
  const fontFamily = state.terminalFontFamily?.trim() ? state.terminalFontFamily.trim() : readFontFamily();
  const resizePty = useTerminalStore.getState().resizePty;
  for (const [tabId, entry] of instances.entries()) {
    entry.term.options.fontFamily = fontFamily;
    entry.term.options.fontSize = state.terminalFontSize;
    entry.term.options.lineHeight = state.terminalLineHeight;
    entry.term.options.cursorStyle = state.terminalCursorStyle;
    entry.term.options.cursorBlink = state.terminalCursorBlink;
    entry.term.options.scrollback = state.terminalScrollback;
    fitAndReport({
      tabId,
      term: entry.term,
      fitAddon: entry.fitAddon,
      resizePty,
      fittable: isFittable(entry.container),
    });
  }
}

// One subscription for every terminal instance, started lazily on first use
// — mirrors `ensureThemeObserverStarted` above.
let settingsSubscriptionStarted = false;
function ensureSettingsSubscriptionStarted() {
  if (settingsSubscriptionStarted) return;
  settingsSubscriptionStarted = true;
  useSettingsStore.subscribe((state, prevState) => {
    const changed = LIVE_TERMINAL_SETTINGS_KEYS.some((key) => state[key] !== prevState[key]);
    if (changed) applyLiveTerminalSettings(state);
    if (THEME_SETTINGS_KEYS.some((key) => state[key] !== prevState[key])) scheduleThemeRepaint();
    // Prompt Marks on Scrollbar: only the decorations come and go. The marks
    // are kept, and the scrollbar stays 10px, so no terminal reflows.
    if (state.terminalPromptMarks !== prevState.terminalPromptMarks) {
      for (const entry of instances.values()) {
        entry.promptMarks?.setVisible(promptMarksShown(state));
        entry.messageMarks?.setVisible(promptMarksShown(state));
      }
    }
    // Restore Scrollback turned back on: what every terminal shows now is
    // saved, not only what they print from here on — turning it off deleted
    // every file (scrollbackSession.js).
    if (scrollbackEnabled(state) && !scrollbackEnabled(prevState)) {
      for (const [tabId, entry] of instances) if (!entry.disposed) scrollbackSaver.markDirty(tabId);
    }
    // Option as Meta (macOS, src/lib/optionAsMeta.js): xterm reads the option
    // at every key, so every open terminal takes the change at once, no
    // reflow and nothing redrawn.
    if (state.terminalOptionAsMeta !== prevState.terminalOptionAsMeta) {
      const macOptionIsMeta = macOptionIsMetaFor(state, { mac: isMac });
      for (const entry of instances.values()) if (!entry.disposed) entry.term.options.macOptionIsMeta = macOptionIsMeta;
    }
    // Draw Bold Text in Bright Colors (bundle 7, F3): set on every open
    // terminal, nothing recreated and nothing refitted. xterm's RenderService
    // repaints every row when this option changes, and addon-webgl 0.19 keys
    // its glyph atlas on it (CharAtlasUtils `configEquals`). That alone left
    // the WebGL renderer wrong after a live change to off: xterm's
    // minimum-contrast cache (ThemeService; NexTerm asks for a ratio of 4.5)
    // is keyed by a cell's colours, not by this option. With the option on,
    // bold red resolves to bright red, which needs no adjustment, and that
    // "none" stays cached, so once it was off bold red was drawn as the raw
    // palette red (204,0,0) instead of the adjusted red a plain red cell gets
    // (219,70,70). The DOM renderer happened to be right. Re-assigning the
    // theme, the same colours as a new object, is xterm's public way to clear
    // that cache; `clearTextureAtlas()` then drops the glyphs addon-webgl had
    // already drawn from it. Neither is enough alone (BH-05 in
    // bold_bright_colors_headless.test.js draws it with the real WebGL
    // renderer). Only on a terminal whose option really changes: like every
    // theme change in NexTerm, the re-assign also drops colours a program set
    // with OSC 4/10/11. Terminals that shared one theme object (as
    // `applyShownTerminalTheme` hands it out) share its one copy.
    if (state.terminalBoldBrightColors !== prevState.terminalBoldBrightColors) {
      const bright = state.terminalBoldBrightColors !== false;
      const copies = new Map();
      for (const entry of instances.values()) {
        if (entry.disposed || entry.term.options.drawBoldTextInBrightColors === bright) continue;
        entry.term.options.drawBoldTextInBrightColors = bright;
        const theme = entry.term.options.theme;
        if (!copies.has(theme)) copies.set(theme, { ...theme });
        entry.term.options.theme = copies.get(theme);
        entry.term.clearTextureAtlas();
      }
    }
  });
}

/**
 * Keep every terminal's `windowsPty` in step with what the backend reports.
 *
 * The first terminals are created at startup, before `system_get_info` has
 * answered, so they were made without the build number; they get it as soon as
 * it arrives. `{}` is xterm's own "not set" value.
 */
useSystemStore.subscribe((state, prev) => {
  if (state.os === prev.os && state.osBuild === prev.osBuild) return;
  const windowsPty = windowsPtyFor(state) ?? {};
  for (const entry of instances.values()) entry.term.options.windowsPty = windowsPty;
});

/**
 * Make paths and URLs in the output clickable.
 *
 * A stack trace names a file and a line, and this app has that file's editor
 * in the same window — having to retype the path to reach it was most of the
 * reason that pairing did not pay off. What counts as a link, and where on
 * screen it sits, is decided by `src/lib/terminalLinks.js`, which is pure and
 * tested; this says what a click does.
 *
 * xterm asks again every time the pointer moves onto another row, so what it
 * asks has to stay cheap however long the line under the pointer is — see
 * `linksAtRow`, which reads a bounded stretch of a wrapped line, not all of it.
 *
 * A relative path is resolved against the TAB'S live cwd, read at click time
 * rather than captured here — the shell may have `cd`'d twenty times since
 * this instance was created.
 */
function registerLinks(term, tabId) {
  return term.registerLinkProvider({
    provideLinks(row, callback) {
      const matches = linksAtRow(term.buffer.active, row);
      if (matches.length === 0) {
        callback(undefined);
        return;
      }
      callback(
        matches.map((match) => ({
          range: match.range,
          text: match.text,
          decorations: { pointerCursor: true, underline: true },
          activate: (event) => {
            if (match.kind === 'url') {
              openWebLink(event, match.href);
              return;
            }
            event?.preventDefault?.();
            const tab = useTerminalStore.getState().tabs?.find((t) => t.id === tabId);
            const editor = useEditorStore.getState();
            // Null when there is nothing to resolve against, or when the path
            // is on another machine: opening one signs in to that machine,
            // and the backend would do so before it refused the read.
            const resolved = resolveLinkPath(match.path, tab?.cwd || editor.rootPath);
            if (!resolved) return;
            openPathLink(tabId, resolved, match.line, match.column);
          },
        }))
      );
    },
  });
}

/**
 * Make the names of files and folders in the output — `ls`, `dir`, `find`,
 * `git status` — show in the file manager on Cmd+click (macOS) or Ctrl+click
 * (Windows, Linux): a folder opened, a file selected in its folder, never a
 * file opened. Looked up and underlined only while the modifier is down;
 * without it nothing is different, the links above keep their plain click,
 * and a double-click still selects a word. Which words, which directory and
 * the rest of the rules are src/lib/outputPaths.js, src/lib/outputContext.js
 * and src/lib/revealLinks.js; this says where the tab is and what a click
 * does.
 *
 * The modifier is followed once for the window, and what exists is
 * remembered for every terminal for a few seconds: a path is a path whichever
 * terminal printed it. A relative name is read against the directory the
 * tab was in when the row was printed: every change of `tab.cwd` (`pty-cwd`)
 * is marked on the row the cursor is on once the output before it has been
 * written, a reset starting it again (`trackDirectories`), and the shell's
 * command marks say which command printed it (`entry.commandMarks`,
 * stickyCommand.js).
 */
let revealModifier = null;
const revealKinds = createKindLookup({ ask: pathKinds });

function registerRevealLinks(term, tabId, container) {
  if (!revealModifier) {
    revealModifier = createModifierTracker(typeof window === 'undefined' ? null : window, () => useSystemStore.getState().os);
  }
  const tabOf = (state) => state.tabs.find((t) => t.id === tabId);
  const startedIn = tabOf(useTerminalStore.getState())?.cwd || useEditorStore.getState().rootPath || null;
  const liveCwd = () => tabOf(useTerminalStore.getState())?.cwd || useEditorStore.getState().rootPath || null;
  // The directory each row was printed in — see `trackDirectories`.
  const commandMarks = () => instances.get(tabId)?.commandMarks?.marks ?? [];
  const dirs = trackDirectories(term, { initial: startedIn, current: liveCwd, marks: commandMarks });
  const stopTrail = useTerminalStore.subscribe((state, prev) => {
    const cwd = tabOf(state)?.cwd;
    if (!cwd || cwd === tabOf(prev)?.cwd) return;
    // The folder's mark goes after what the shell printed in the old one,
    // held or not (`note` waits for xterm to have read what it was given),
    // and after a restore still being written (`afterRestore`).
    const note = () => {
      flushPacedOutput(tabId);
      dirs.note(cwd);
    };
    afterRestore(instances.get(tabId), note);
  });
  const links = installRevealLinks(term, container, {
    modifier: revealModifier,
    kinds: revealKinds,
    where: () => {
      const tab = tabOf(useTerminalStore.getState());
      const system = useSystemStore.getState();
      const shell = shellPathOf(tab, {
        defaultShell: useSettingsStore.getState().terminalDefaultShell,
        systemShell: system.defaultShell,
      });
      const kind = shellKindFor(shell, system.os);
      return { os: system.os, home: system.homeDir, msys: kind === 'msys' || kind === 'cygwin' };
    },
    cwdAt: (line) => dirs.at(line) || liveCwd(),
    marks: commandMarks,
    reveal: (path) => useEditorStore.getState().revealPath(path),
    notice: (message) => writeNotice(tabId, message),
  });
  return {
    dispose() {
      stopTrail();
      dirs.dispose();
      links.dispose();
    },
  };
}

/**
 * What a click on a web address in the output does — the same whichever way
 * the output made it one: an address printed as text (`registerLinks`) or a
 * program's OSC 8 hyperlink (`hyperlinkHandler`). xterm calls both on the
 * same click, and both go to the browser through `openExternal`, which hands
 * over http and https and refuses the rest.
 */
function openWebLink(event, href) {
  event?.preventDefault?.();
  openExternal(href);
}

/**
 * What a click on a file in the output does — the same whichever way the
 * output made it one: a `path:line` printed as text (`registerLinks`, once
 * resolved against the tab's directory) or a program's OSC 8 `file://`
 * hyperlink (`hyperlinkHandler`, once `fileLinkTarget` has taken it as a
 * file on this machine). It opens in NexTerm's own editor, at the line and
 * column when there are any — never through the operating system.
 *
 * A path a tool printed may not exist, may be a folder, may sit outside the
 * workspace the backend confines reads to, or may have been deleted since it
 * was printed; the editor's read refuses all of them. Say so in the terminal
 * and carry on — a click that cannot land must not take the window down.
 */
function openPathLink(tabId, path, line, column) {
  const failed = () => writeNotice(tabId, `could not open ${path}`);
  try {
    Promise.resolve(useEditorStore.getState().openFileAt(path, line, column)).catch(failed);
  } catch {
    failed();
  }
}

/**
 * xterm's handler for OSC 8 hyperlinks — text a program has made a link,
 * `ESC ] 8 ; ; <address> ST <text> ESC ] 8 ; ; ST`: `ls --hyperlink`, gcc's
 * diagnostics, delta, the links OpenCode and Claude Code print.
 *
 * With no handler xterm opens one itself, with `window.confirm` and then
 * `window.open`: a dialog of the webview's, then the page handed to the
 * webview rather than to the browser. Here it opens on the same click, and
 * the same way, as every other link in the terminal.
 *
 * xterm offers a hyperlink of every scheme or of http and https only
 * (`allowNonHttpProtocols`), nothing in between, and a `file://` hyperlink
 * — what `ls --hyperlink` prints — is only offered with every scheme. So
 * every scheme is offered, and this decides, on the click:
 *
 *   - http and https (`isOpenable`) go to the browser as every web address
 *     in the terminal does (`openWebLink`, through openExternal);
 *   - `file:` goes to the editor (`openPathLink`) only when `fileLinkTarget`
 *     takes it as a file on THIS machine — an empty host, `localhost` or the
 *     machine's own name (`hostname`, from the backend once at startup; null
 *     before that, and then only the first two) — and is never handed to the
 *     operating system: on Windows a `file://` naming a share on another
 *     machine signs in to that machine when opened;
 *   - anything else — `javascript:`, `mailto:`, `vscode:`, a `file://` to
 *     another host — does nothing at all.
 *
 * What a hyperlink shows is not where it goes, so while the pointer is on one
 * the terminal's tooltip says where: the address as the browser would get it
 * (`hyperlinkTitle`), or the decoded local path a file link opens
 * (`fileLinkTitle`: past HYPERLINK_TITLE_LIMIT characters only its end, the
 * file's name, with an ellipsis in front). One that does nothing gets no
 * tooltip. xterm still underlines it, as it underlines
 * every hyperlink it offers; the tooltip is the one thing this can withhold,
 * and naming a place the click will not go would be the misleading part.
 */
function hyperlinkHandler(container, tabId) {
  const fileOf = (uri) => fileLinkTarget(uri, { hostname: useSystemStore.getState().hostname });
  return {
    allowNonHttpProtocols: true,
    activate: (event, uri) => {
      if (isOpenable(uri)) {
        openWebLink(event, uri);
        return;
      }
      const file = fileOf(uri);
      if (!file) return;
      event?.preventDefault?.();
      openPathLink(tabId, file.path, file.line, file.column);
    },
    hover: (_event, uri) => {
      const title = hyperlinkTitle(uri) ?? fileLinkTitle(fileOf(uri)?.path);
      if (title) container.title = title;
    },
    leave: () => container.removeAttribute('title'),
  };
}

/**
 * Get the persistent xterm instance for a tab, creating it on first use.
 * `sessionId` and `onData` are only consulted the first time — the PTY
 * listener and keystroke wiring are set up once, for the lifetime of the
 * instance, so remounting the owning component never double-subscribes.
 */
/**
 * Point an instance's PTY listeners at `sessionId`, replacing whatever they
 * were listening to before.
 *
 * A tab keeps its id across a restore while its shell gets a NEW session id,
 * so an instance left bound to the old one shows no output and sends input
 * nowhere — a terminal that looks alive and is completely inert. Rebinding on
 * change is what keeps the instance and its shell together.
 */
function bindSession(entry, sessionId) {
  // What the shell before printed and is still held goes on screen before
  // anything of the next one.
  flushPaced(entry);
  entry.stopPtyListener?.();
  if (entry.sessionId && entry.sessionId !== sessionId) {
    // A shell this instance no longer shows is gone (a restore respawned it,
    // or Enter started a new one after it exited): nothing it left waiting
    // will ever be written anywhere.
    forgetOutput(entry.sessionId);
    // Nor are the kitty keyboard flags its programs pushed the new shell's:
    // emptied now, for a key pressed before xterm catches up, and again once
    // xterm has read what the old shell printed — a push still waiting to be
    // parsed would bring them back. The new shell's output is attached after
    // this write, so nothing of it is parsed before. See kittyKeyboard.js.
    resetKittyKeyboard(entry);
    // Nor is what its programs left on the screen any business of the new
    // one. Written before the new shell's output is attached, so before any
    // of it — and after a restore still being written, so its text goes up
    // into the scrollback with the rest. See `freshScreen`.
    const fresh = () => {
      if (sessionId) entry.term.write(freshScreen(entry.term.rows));
    };
    if (entry.restoring) entry.restoring.then(fresh, fresh);
    else fresh();
  }
  entry.sessionId = sessionId;
  entry.exited = false;

  let ptyUnlisten = null;
  let exitUnlisten = null;
  let cancelled = false;

  if (sessionId) {
    // Output through the one listener in ptyOutputBus.js: first what the shell
    // printed before this terminal existed — a tab never shown kept it there —
    // then everything live, with nothing lost or doubled in between.
    startPtyOutputBus();
    const attach = () => {
      if (cancelled) return;
      // What was kept is written as history (`entry.history`): the progress it
      // reports and the bells it rings are over by now, and a message in it is
      // filed under when it arrived. Ended whatever the write does — left up,
      // every bell and bar of the terminal's life would be taken for history.
      ptyUnlisten = attachOutput(sessionId, (data, kept, at, read) => {
        if (!kept) {
          deliverLive(entry, data, read);
          return;
        }
        entry.history.before(at);
        try {
          writeOutput(entry, data, read);
        } finally {
          entry.history.after(entry.term);
        }
      });
    };
    // A tab the start restored shows its saved output first (stage 6, spec
    // D7): the shell's is attached once that has been written, so its first
    // prompt — and everything it printed meanwhile, which the bus keeps —
    // comes after it. Keys reach the shell all the while. `entry.restoring`
    // always settles, whatever the restore met (scrollbackRestore.js).
    if (entry.restoring) entry.restoring.then(attach, attach);
    else attach();

    // When the shell exits, say so — with the code as Windows documents it —
    // and that Enter starts a new one (the store's `restartShell`). The pane
    // used to keep a blinking cursor and swallow every keystroke, then print
    // a failed write for each one. What its last program left switched on
    // goes off first, so a drag selects text again (see `exitNotice`).
    listen('pty-exit', (payload) => {
      const { session_id, exit_code } = payload || {};
      if (session_id !== sessionId || entry.exited) return;
      entry.exited = true;
      // After what the shell printed: behind a restore still being written,
      // and the output attached after it.
      const notice = () => {
        flushPaced(entry);
        entry.term.write(exitNotice(typeof exit_code === 'number' ? exit_code : null));
      };
      if (entry.restoring) entry.restoring.then(notice, notice);
      else notice();
    }).then((off) => {
      if (cancelled) off();
      else exitUnlisten = off;
    });
  }

  entry.stopPtyListener = () => {
    cancelled = true;
    ptyUnlisten?.();
    exitUnlisten?.();
  };
}

/**
 * One chunk of a shell's output into its terminal.
 *
 * While a Ctrl+C sent to a cmd tab waits for cmd's "Terminate batch job
 * (Y/N)?" (src/lib/batchJobReply.js), the store hears that the chunk has
 * arrived — whether the wait is still open is judged then, not when xterm
 * gets round to parsing it — and is asked to look at the screen once xterm
 * has written the chunk, its write callback: the question is matched on the
 * row the cursor is on, not in the raw output, which ConPTY reorders.
 *
 * `read`, when the output bus hands one over, is called from the same
 * callback: flow control waits for xterm to have read a chunk, not for it to
 * have been queued (src-tauri/src/pty/flow_gate.rs). Kept output, already
 * acknowledged when it was kept, comes without one.
 */
function writeOutput(entry, data, read = null) {
  const { tabId, term } = entry;
  // Output, for the message marks' scans: only this asks for one once parsed.
  entry.messageScans?.wrote();
  // Performance mode only (src/lib/perf/): what it may want told once xterm
  // has read this chunk. Null otherwise.
  const timed = writeObserver ? writeObserver(tabId, data) : null;
  const waiting = useTerminalStore.getState().batchJobOutputArrived?.(tabId);
  if (!waiting && !read && !timed) {
    term.write(data);
    return;
  }
  // `read` is the output bus's: the chunk acknowledged to the backend's flow
  // control (ptyOutputBus.js) once xterm has read it, and not before.
  term.write(data, () => {
    entry.unparsed -= data.length;
    read?.();
    timed?.();
    if (waiting && !entry.disposed) {
      // In xterm's write loop: a throw would stop the terminal parsing.
      try {
        useTerminalStore.getState().answerBatchJobPrompt?.(tabId, term);
      } catch (err) {
        console.warn('[Terminal] could not answer cmd\'s question:', err);
      }
    }
  });
  // Characters handed to xterm and not parsed yet, of the chunks flow control
  // counts (they all come with a `read`): how far a hidden page may run ahead
  // of it (`deliverLive`). Counted once xterm took the write — one it threw
  // away (past its 50 M) will never be parsed, and never counted down.
  entry.unparsed = (entry.unparsed ?? 0) + data.length;
}

/**
 * Performance mode's view of every chunk written into a terminal
 * (src/lib/perf/perfProbe.js): `observer(tabId, data)` may return a function
 * for xterm to call once it has read that chunk, which is how long a write
 * waited behind the ones before it. Null when the app is not being measured.
 */
let writeObserver = null;

export function setWriteObserver(observer) {
  writeObserver = typeof observer === 'function' ? observer : null;
}

/** The xterm of `tabId` if it has one — never makes one. For performance mode's runner. */
export function existingTerminal(tabId) {
  const entry = instances.get(tabId);
  return entry && !entry.disposed ? entry.term : null;
}

// ---- Output pacing (stage 4) ---------------------------------------------------
/**
 * A terminal the user is not typing in gets its output at a pace
 * (src/lib/outputPacing.js): at most every PACE_MS, and — held output being
 * unacknowledged to the backend's flow control until xterm reads it — a
 * background terminal that floods slows its own program rather than the
 * terminal in front. The one typed in, and one whose cmd waits to be
 * answered (batchJobReply.js judges each chunk as it arrives), are written
 * at once.
 *
 * Whatever reads the screen as the shell left it writes what is held first:
 * the exit notice, a NexTerm notice, the output barrier the progress bar
 * waits on, a clear, a command's mark (TerminalView), another shell bound to
 * the same instance, and the terminal becoming the one typed in.
 */
const pacer = createOutputPacer({
  write: (entry, data, read) => writeOutput(entry, data, read),
  paced: (entry) => {
    // Nothing is drawn while the page is hidden; held, it would only wait on
    // timers a hidden page runs late (deliverLive).
    if (entry.disposed || pageHidden()) return false;
    const store = useTerminalStore.getState();
    return store.activeTabId !== entry.tabId && !store.batchJobWaiting?.(entry.tabId);
  },
  now: clock,
});

/** How output for terminals without focus is paced: `ms` 0 writes all at once; `kb` 0 is no limit per write. */
export function setOutputPacing(options) {
  pacer.configure(options);
}

/**
 * A hidden page — minimised, or covered on a platform that throttles it —
 * runs its timers late or not at all, and xterm parses on timers: a chunk
 * acknowledged only once parsed would hold the program behind it (flow
 * control) for as long as the window is out of sight, which v0.21.0 never
 * did (found in review: a build left running while NexTerm is minimised
 * would crawl, an agent would stall in its own write). So while the page is
 * hidden a chunk is acknowledged as it is handed to xterm — up to
 * HIDDEN_AHEAD characters waiting in that terminal, far below the 50 M at
 * which xterm throws a write away; past that, it waits to be parsed again.
 */
export const HIDDEN_AHEAD = 8_000_000;
let hiddenAhead = HIDDEN_AHEAD;

/** For the suites: how far a hidden page may run ahead of xterm. */
export function setHiddenAhead(chars) {
  hiddenAhead = Number.isFinite(chars) && chars >= 0 ? chars : HIDDEN_AHEAD;
}

function pageHidden() {
  return typeof document !== 'undefined' && document.visibilityState === 'hidden';
}

function deliverLive(entry, data, read) {
  if (read && pageHidden() && (entry.unparsed ?? 0) < hiddenAhead) {
    read();
    // Still counted as waiting in xterm until it is parsed: that is the limit.
    read = () => {};
  }
  pacer.deliver(entry, data, read);
}

/**
 * `fn` now — or, while the output `entry`'s tab had last time is still being
 * restored (`entry.restoring`, stage 6), once that has been written: the
 * restored text and its separator, then the shell's own output, which waits
 * for the same restore (`bindSession`) and was queued for it first.
 *
 * Everything that writes to the terminal, or acts on its screen as it
 * stands, goes through here. Before the restore lands the terminal is empty,
 * and what was done to it then ended up above the restored text, or was
 * undone by it: a ⌘K during the wait cleared nothing and was then saved with
 * the restored text in it; a notice, a command's mark and the progress
 * bar's barrier landed above it (review, round 2).
 */
function afterRestore(entry, fn) {
  const restoring = entry?.restoring;
  if (restoring) restoring.then(fn, fn);
  else fn();
}

/**
 * `fn` once xterm has read everything this terminal has been given so far —
 * held output first. A write is parsed later than it is made, so whatever
 * acts on the screen as it stands (a command's mark, a clear) waits for it
 * (found in review: a mark made right after a flush landed on the row the
 * held output had not reached yet). And after a restore still being written
 * (`afterRestore`).
 */
function afterOutputSoFar(entry, fn) {
  if (!entry || entry.disposed) return false;
  if (entry.restoring) {
    afterRestore(entry, () => afterOutputSoFar(entry, fn));
    return true;
  }
  flushPaced(entry);
  entry.term.write('', () => {
    if (entry.disposed) return;
    // Inside xterm's write loop: a throw here would stop that terminal
    // parsing anything ever again (found in review).
    try {
      fn(entry);
    } catch (err) {
      console.warn('[Terminal] could not act on the terminal after its output:', err);
    }
  });
  return true;
}

/** `fn(entry)` once `tabId`'s terminal has read all it was given so far (TerminalView's command marks). */
export function afterTerminalOutput(tabId, fn) {
  return afterOutputSoFar(instances.get(tabId), fn);
}

function flushPaced(entry) {
  if (entry) pacer.flush(entry);
}

/** Write what is held for `tabId` now — before something reads its screen. */
export function flushPacedOutput(tabId) {
  flushPaced(instances.get(tabId));
}

/**
 * `tabId`'s xterm once it has read every byte it was handed so far — held
 * output first (`afterOutputSoFar`) — for reading its screen as the program
 * left it (`nexterm-cli read-screen`, stage 7) and its modes before a key is
 * encoded for it (`send`): a background terminal's output waits for its
 * pace, and a program's `CSI ? 1 h` can be in what waits. At most `waitMs`:
 * a terminal still parsing 50 MB is read as it stands. Null for a terminal
 * that has no xterm — never shown — which is never made one here.
 */
export function terminalAfterOutput(tabId, waitMs = 500) {
  const entry = instances.get(tabId);
  if (!entry || entry.disposed) return Promise.resolve(null);
  return new Promise((resolve) => {
    const done = () => resolve(entry.disposed ? null : entry.term);
    const timer = setTimeout(done, waitMs);
    const queued = afterOutputSoFar(entry, () => {
      clearTimeout(timer);
      done();
    });
    if (!queued) {
      clearTimeout(timer);
      done();
    }
  });
}

/**
 * The modes a key or a paste sent to `tabId` must follow (stage 7, `send`;
 * src/lib/controlKeys.js): DECCKM, bracketed paste, modifyOtherKeys' level
 * and the active screen's kitty keyboard flags, as its program last set
 * them. Null for a terminal with no xterm — nothing has read its output to
 * know.
 */
export function terminalModes(tabId) {
  const entry = instances.get(tabId);
  if (!entry || entry.disposed) return null;
  const modes = entry.term.modes ?? {};
  return {
    applicationCursorKeys: modes.applicationCursorKeysMode === true,
    bracketedPaste: modes.bracketedPasteMode === true,
    modifyOtherKeys: entry.modifyOtherKeys?.level ?? 0,
    kittyFlags: entry.kittyKeyboard?.flags ?? 0,
  };
}

let focusSubscription = null;

/** The terminal typed in is never behind: what was held for it goes the moment it gets focus. */
function ensureFocusSubscriptionStarted() {
  if (focusSubscription) return;
  let focused = useTerminalStore.getState().activeTabId;
  focusSubscription = useTerminalStore.subscribe((state) => {
    if (state.activeTabId === focused) return;
    focused = state.activeTabId;
    flushPaced(instances.get(focused));
  });
}

export function getOrCreateTerminal(tabId, { sessionId, onData } = {}) {
  let entry = instances.get(tabId);
  if (entry) {
    // The instance is reused across pane moves and remounts, but its SHELL can
    // change underneath it (a restore respawns every terminal with the same tab
    // id and a fresh session).
    if (sessionId && entry.sessionId !== sessionId) bindSession(entry, sessionId);
    return entry;
  }

  const container = document.createElement('div');
  container.style.width = '100%';
  container.style.height = '100%';

  const settingsState = useSettingsStore.getState();
  const term = new Terminal({
    fontFamily: resolveTerminalFontFamily(),
    fontSize: settingsState.terminalFontSize,
    // xterm's lineHeight is a multiplier of fontSize.
    lineHeight: settingsState.terminalLineHeight,
    cursorStyle: settingsState.terminalCursorStyle,
    cursorBlink: settingsState.terminalCursorBlink,
    scrollback: settingsState.terminalScrollback,
    // xterm's default is 1, i.e. no correction, and several canonical palettes
    // define an ANSI colour equal to their own background — Monokai, One Dark,
    // Gruvbox, Tomorrow Night and Solarized all render "black" invisibly, as
    // does the default theme (#000000 on #0E1014). VS Code lifts the same
    // palettes to 4.5 rather than editing them, and so do we: the theme stays
    // the canonical one, the text stays readable.
    minimumContrastRatio: 4.5,
    allowProposedApi: true,
    theme: shownTerminalTheme(settingsState),
    // xterm's own scrollbar, 10px wide like the app's other scrollbars
    // (xterm's default is 14), with its overview ruler drawn under it: the
    // prompt marks (`entry.promptMarks`). FitAddon takes the same width off
    // the columns. The width stays when the marks are turned off, so the
    // setting never changes the column count. See promptMarks.js.
    overviewRuler: { width: SCROLLBAR_WIDTH },
    // `{}` off Windows: xterm's own "not set". See terminalCompat.js.
    windowsPty: windowsPtyFor(useSystemStore.getState()) ?? {},
    // ⌥ as Meta (Esc and the key) when Use Option as Meta is on, macOS only;
    // xterm's default, false, otherwise. See optionAsMeta.js.
    macOptionIsMeta: macOptionIsMetaFor(settingsState, { mac: isMac }),
    // Bold in the eight basic colours drawn bright (xterm's default, true)
    // unless Draw Bold Text in Bright Colors is off. Only a real `false`
    // turns it off, so a missing value keeps today's look.
    drawBoldTextInBrightColors: settingsState.terminalBoldBrightColors !== false,
    // A program's OSC 8 hyperlinks open as the terminal's other links do: a
    // web address in the browser, a file on this machine in the editor.
    linkHandler: hyperlinkHandler(container, tabId),
  });
  // The read-only gate (bundle 4, A3): told by xterm which `onData` chunk is
  // the user's, before any other listener hears it — so this comes before
  // every addon and listener below. While the terminal is read-only it drops
  // the user's chunks (keys, IME text, pastes, mouse reports) for every
  // listener that asks (`unlessBlocked`, `forward`) and lets the terminal's
  // own replies through. With read-only off it drops nothing. Without
  // xterm's user-input signal it is not `available`, and read-only cannot be
  // turned on here (`setReadOnly`). See readOnly.js.
  const inputGate = installInputGate(term, {
    readOnly: () => isReadOnly(useTerminalStore.getState(), tabId),
    onBlocked: () => useTerminalStore.getState().noteReadOnlyInput?.(tabId),
  });
  const detachInputGate = attachInputGate(tabId, inputGate);
  const fitAddon = new FitAddon();
  term.loadAddon(fitAddon);
  // Emoji — VS16, ZWJ and skin-tone sequences included — are two cells wide
  // to the programs running here; see terminalCompat.js.
  activateGraphemeWidths(term, UnicodeGraphemesAddon);
  // XTVERSION, answered as xterm.js 6.1 answers it: Claude Code asks for DEC
  // 2026 (synchronized output) only after this reply. See terminalCompat.js.
  installXtVersionReply(term);
  // Shift+Enter and Ctrl+Enter as keys of their own to a program that turns
  // xterm's modifyOtherKeys on (OpenCode), and Enter as before to every other.
  // It follows the program's output from the first byte; TerminalView sends
  // the keys. See modifyOtherKeys.js.
  const modifyOtherKeys = installModifyOtherKeys(term);
  // The kitty keyboard protocol, its first flag only: `CSI ? u` answered with
  // what NexTerm applies, and Shift+Enter, Esc and Ctrl+letter as keys of
  // their own to a program that pushed the flag. Followed from the first
  // byte; while Settings > Terminal > Kitty Keyboard Protocol is off (read at
  // each sequence and key) nothing is answered or tracked. ⌥ as Meta and the
  // Korean syllable being composed are read at the key. TerminalView sends
  // the keys; the guards below (`bindSession`, `ensureKittyKeyboardResets`)
  // empty its stacks. See kittyKeyboard.js.
  const kittyKeyboard = installKittyKeyboard(term, {
    enabled: () => useSettingsStore.getState().terminalKittyKeyboard !== false,
    mac: isMac,
    imePending: () => hangulImeFor(term)?.pending ?? '',
  });
  // What xterm last told the program about focus (`CSI I` / `CSI O`), so a
  // terminal taken off screen without a blur can still be reported as gone —
  // WebKit sends none. TerminalView asks; see focusReport.js.
  const focusReports = installFocusReports(term);
  // Whether what this terminal is reading is output kept for it before it was
  // first shown (`bindSession`): history, whose progress and bells are over,
  // and whose messages are filed under when they were printed. See
  // `createHistoryMark` in ptyOutputBus.js.
  const history = createHistoryMark();
  // What a program asks to tell the user — OpenCode, Claude Code — through
  // OSC 9, 99 or 777: to the bell, and to the desktop while the window is in
  // the background. Read from the first byte, so OpenCode's start-up question
  // about OSC 99 is answered; the setting is read as each one arrives, and
  // the store decides where it goes. Disposed with the terminal. See
  // programNotifications.js.
  installProgramNotifications(term, {
    enabled: () => useSettingsStore.getState().terminalProgramNotifications !== false,
    // When the output being read was printed, if it is output kept from
    // before the terminal was shown (`history`): the addon rate-limits such
    // messages by that time, apart from live ones, and hands it on.
    keptAt: () => (history.reading ? history.at ?? Date.now() : null),
    // Live ones count against the terminal's one allowance, which
    // `nexterm-cli notify` shares (stage 7): one rate, however they come.
    allowLive: (now) => useTerminalStore.getState().allowProgramNote?.(tabId, now) ?? true,
    // One from kept output goes with the time it was printed: the store files
    // it there, and never shows it on the desktop or as a flash.
    onNotify: (note, keptAt) => {
      if (keptAt === null || keptAt === undefined) {
        useTerminalStore.getState().notifyFromProgram?.(tabId, note);
        return;
      }
      const kept = { keptAt };
      useTerminalStore.getState().notifyFromProgram?.(tabId, note, undefined, kept);
    },
  });
  // How far along a program says it is — ConEmu's OSC 9;4, which winget and
  // Claude Code send — on the tab chip and the taskbar. Its own OSC 9 handler
  // beside the one above, taking `4;…` and nothing else; the setting is read
  // as each report arrives, and the store paces the updates. Not taken from
  // history. Disposed with the terminal. See terminalProgress.js.
  installTerminalProgress(term, {
    enabled: () => !history.reading && useSettingsStore.getState().terminalProgress !== false,
    onProgress: (report) => useTerminalStore.getState().setTabProgress?.(tabId, report),
  });
  // A program putting text on the clipboard — OSC 52, from tmux, vim or a
  // shell over ssh: written only while Settings > Terminal > Let Programs Set
  // the Clipboard (OSC 52) is on, read at each sequence; reads and clears are
  // refused, and output kept from before the terminal was shown is ignored.
  // While it is off, the first write in this tab prints one notice naming the
  // setting, held while a full-screen program has the screen. Nothing the
  // program wrote is logged. Disposed with the terminal. See osc52.js.
  installOsc52(term, {
    enabled: () => useSettingsStore.getState().terminalOsc52Write === true,
    keptHistory: () => history.reading,
    write: (text) => writeClipboardText(text),
    notice: (message) => notifyTerminal(tabId, message),
    noticeKey: tabId,
  });
  // The terminal's bell — a BEL in the output — to the store, which decides
  // whether it is worth an entry (`bellFromTerminal`); a BEL in history rang
  // long ago, and is not news. xterm fires this from inside its parser, so a
  // listener that threw would wedge the write queue the way a throwing OSC
  // handler does: it never throws. Disposed with the terminal.
  const bellDisposable = term.onBell(() => {
    try {
      if (history.reading) return;
      useTerminalStore.getState().bellFromTerminal?.(tabId);
    } catch (err) {
      console.warn('[Terminal] could not take the bell:', err);
    }
  });
  // What changed since its scrollback was last saved, and a clear in the
  // output — `clear`, Ctrl+L, a reset — which is saved at once, at most once
  // every 2 s (stage 6, spec D5; src/lib/scrollbackWatch.js, the saver's
  // `saveCleared`). Not what a restore writes (`scrollbackQuiet`): that is
  // what the file already holds. Disposed with the terminal.
  const scrollbackWatch = watchScrollbackChanges(term, {
    changed: () => scrollbackSaver.markDirty(tabId),
    cleared: () => scrollbackSaver.saveCleared(tabId),
    quiet: () => Boolean(entry?.scrollbackQuiet),
  });
  const linkProvider = registerLinks(term, tabId);
  // After `registerLinks`, so its links come first where both would claim
  // the same text (`findLinks` keeps them apart anyway).
  const revealLinks = registerRevealLinks(term, tabId, container);
  const searchAddon = new SearchAddon();
  term.loadAddon(searchAddon);
  // The find bar reads its "n of m" from here. Reported per tab because the
  // bar belongs to whichever terminal is focused, and a search left running in
  // a background tab must not overwrite the count the user is looking at.
  searchAddon.onDidChangeResults((results) => {
    useTerminalStore.getState().setFindResults?.(tabId, results);
  });
  term.open(container);

  // The wheel moves the scrollback, and a pager (`less`, `man`, `git log`), as
  // far as it did under xterm 5.5 — xterm 6 scrolls a fixed 50 px a notch and
  // sends a pager one arrow per wheel event. The scrollback's listener goes on
  // `term.element`, hence after `open`; disposed with the terminal.
  // terminalCompat.js.
  installPagerWheel(term);
  installScrollbackWheel(term);
  // A press on a prompt mark on the scrollbar's track jumps to that prompt;
  // see `installPromptMarkClicks`. On `term.element`, hence after `open`.
  const promptMarkClicks = installPromptMarkClicks(term, () => allMarks(instances.get(tabId)));

  // ---- Korean inline IME (macOS only) — see src/lib/hangulInlineIme.js ----
  // WebKit composes Hangul by rewriting the textarea in place, which xterm
  // ignores; this sends each syllable whole. Installed once per instance so it
  // survives remounts, and disposed with the terminal. Does nothing elsewhere.
  // The opt-in IME trace goes first, so it hears what the bindings keep from
  // xterm; off until the palette turns it on (src/lib/imeTrace.js). Where the
  // inline IME is not installed (Windows, Linux), the composition guard keeps
  // a mid-syllable Backspace and a blur's commit from xterm's slips
  // (src/lib/imeCompositionGuard.js).
  installImeTrace(term, container, { hidden: () => typingHidden(useTerminalStore.getState(), tabId), tab: tabId });
  if (!installHangulInlineIme(term, container)) installImeCompositionGuard(term, container);
  // ---- end Korean inline IME ----------------------------------------------

  // ---- Selection, copy on select, mouse reporting — src/lib/terminalClipboard.js ----
  // Warp's model: only a full-screen program gets the mouse, a drag anywhere
  // else selects, and a selection is copied as it is made. After the IME, so
  // its mousedown listener still runs first. Disposed with the terminal.
  installTerminalClipboard(term, container, { settings: useSettingsStore });
  // ---- end selection, copy on select, mouse reporting ------------------------

  // ---- Right-click copies or pastes — src/lib/terminalRightClick.js ----------
  // Windows Terminal's right-click, Windows' default: the selection is copied,
  // or the clipboard pasted, and neither xterm nor the program hears of it.
  // Last of the container's capture listeners, so the IME, mouse reporting and
  // copy on select still hear the press it stops. The find bar's highlighted
  // match is not a selection to copy. Disposed with the terminal.
  // A read-only terminal's paste is refused before the clipboard is read.
  const refusePaste = () => {
    if (!isReadOnly(useTerminalStore.getState(), tabId)) return false;
    useTerminalStore.getState().noteReadOnlyInput?.(tabId);
    return true;
  };
  // Files copied in Finder or Explorer paste as their paths, as a drop of
  // them writes them: for this tab's shell (`shellPathOf`, as the drop and
  // the reveal links ask it), with a notice for any left out. Settings ▸
  // Terminal ▸ Paste Copied Files as Paths, read at every paste. Both the
  // right-click and the browser's paste below use it — src/lib/pasteFiles.js.
  const pasteFilesAsPaths = {
    enabled: () => useSettingsStore.getState().terminalPasteFilesAsPaths !== false,
    shell: () => {
      const system = useSystemStore.getState();
      const tab = useTerminalStore.getState().tabs?.find((t) => t.id === tabId);
      const shellPath = shellPathOf(tab, {
        defaultShell: useSettingsStore.getState().terminalDefaultShell,
        systemShell: system.defaultShell,
      });
      return { shellPath, platform: system.os };
    },
    notice: (message) => writeNotice(tabId, message),
    read: readClipboard,
  };
  installTerminalRightClick(term, container, {
    settings: useSettingsStore,
    refuse: refusePaste,
    files: pasteFilesAsPaths,
    isFindOpen: () => {
      const find = useTerminalStore.getState().find;
      return Boolean(find?.open && find?.tabId === tabId);
    },
  });
  // ---- end right-click ---------------------------------------------------------

  // ---- Several lines pasted — src/lib/pasteWarning.js -------------------------
  // A program that never asked for bracketed paste (cmd) runs a pasted block
  // line by line as it arrives, so such a paste is asked about first: the
  // browser's paste (Ctrl+V, Shift+Insert, ⌘V, the Edit menu) is held by a
  // capture listener on the container, ahead of xterm's own, and the
  // right-click paste above asks the same check. The question is drawn by
  // PasteWarningDialog.jsx; the setting is read at every paste. Disposed with
  // the terminal.
  installPasteWarning(term, container, {
    settings: useSettingsStore,
    // A read-only terminal's paste: refused, never asked about (readOnly.js).
    refuse: refusePaste,
    // A paste whose types list 'Files': their paths, when the setting is on.
    files: pasteFilesAsPaths,
    ask: (question) => usePastePromptStore.getState().ask(tabId, question),
    withdraw: () => usePastePromptStore.getState().withdraw(tabId),
  });
  // ---- end multi-line paste ----------------------------------------------------

  // ---- Messages sent to Claude Code, on the scrollbar — src/lib/agentMessageMarks.js ----
  // Ahead of the view's own listener (`onData`), so the Enter that starts
  // Claude Code is still a shell's: the store has not heard of it yet.
  // Never a chunk a read-only terminal dropped (`inputGate`).
  const messageInput = term.onData(inputGate.unlessBlocked((data) => noteMessageInput(tabId, data)));
  // After a parsed write with the shell's output in it (`writeOutput`): a
  // scan, soon, while Claude Code runs on the normal screen (`messageScans`),
  // and nothing at all otherwise — not for a scan's own empty write.
  const messageParsed = term.onWriteParsed(() => instances.get(tabId)?.messageScans?.parsed());
  // ---- end messages sent to Claude Code -----------------------------------------
  // The alternate screen hides the scrollbar (index.css), as it always did.
  const bufferChange = term.buffer.onBufferChange?.((buffer) => showAlternateScreen(term, buffer?.type === 'alternate'));

  // The view's forwarder to the PTY, through the read-only gate: a dropped
  // chunk goes nowhere, and the terminal's own replies go marked as such
  // (`AUTOMATIC`), which only a read-only terminal's `writeRaw` looks at.
  const dataDisposable = onData ? term.onData(inputGate.forward(onData)) : null;

  // Feed this tab's PTY output straight into its xterm for the whole life of
  // the instance — independent of whichever component currently has it
  // mounted, and independent of the store's own (bookkeeping) pty-output
  // listener.
  ensureThemeObserverStarted();
  ensureSettingsSubscriptionStarted();
  ensureFocusSubscriptionStarted();
  ensurePromptMarksListening();
  ensureKittyKeyboardResets();
  ensureLastCommandOutputListening();
  ensureForcedColoursWatched();

  entry = {
    // Whose output `writeOutput` is writing, for what the store looks for in it.
    tabId,
    term,
    // Characters written to xterm it has not parsed yet (`writeOutput`).
    unparsed: 0,
    fitAddon,
    linkProvider,
    revealLinks,
    searchAddon,
    // Asked for what a key sends by TerminalView's key handler; null when the
    // terminal has no parser (a test double).
    modifyOtherKeys,
    // The same for the kitty keyboard protocol, which wins where its flags
    // are on; emptied by the guards in `bindSession` and
    // `ensureKittyKeyboardResets`. Null for a test double.
    kittyKeyboard,
    // Sends the focus-out a hidden terminal never got (`reportFocusOut`).
    focusReports,
    // The read-only gate, asked by TerminalView's suggestion tracker too;
    // disposed, and taken back from the store, with the terminal.
    inputGate,
    detachInputGate,
    bellDisposable,
    // Kept output being read — see `createHistoryMark`.
    history,
    // Its scrollback's change tracking (`scrollbackWatch`), and — while the
    // output it had last time is being restored — that restore, which the
    // shell's output and every other write wait for (`afterRestore`), and
    // that what is parsed meanwhile is not a change.
    scrollbackWatch,
    restoring: null,
    scrollbackQuiet: false,
    sessionId: null,
    container,
    dataDisposable,
    exited: false,
    stopPtyListener: null,
    // The WebGL renderer and its bookkeeping — see `ensureGpuRenderer`.
    gpu: null,
    attachCount: 0,
    attachedAt: 0,
    wasAttached: false,
    gpuRebuild: false,
    gpuFailures: 0,
    gpuRetryAt: 0,
    gpuCreatedAt: null,
    // When a pane last stopped showing it (clock time), null while one shows
    // it: five minutes of that, and it gives its renderer back.
    hiddenSince: null,
    // When its renderer last drew: the engines push out the context that has
    // gone longest without drawing, so this is the order hidden ones go in.
    lastDrawnAt: 0,
    renderDisposable: null,
    drawPending: false,
    refitPending: false,
    disposed: false,
    // Where each command's output began, for the sticky header: TerminalView
    // marks each command as it starts and asks what to show. Disposed with
    // the terminal. See stickyCommand.js.
    commandMarks: trackCommandMarks(term),
    // Copy Last Command Output's blocks (bundle 4, A2), fed by the one
    // app-level listener (`ensureLastCommandOutputListening`), so a terminal
    // in no pane still gets them. See lastCommandOutput.js.
    lastOutput: trackLastCommandOutput(term),
    // Where each prompt is, on the scrollbar: marked on every OSC 133 D of
    // its session by the one app-level listener (`ensurePromptMarksListening`),
    // whether or not a pane shows this terminal. Disposed with it. See
    // promptMarks.js.
    promptMarks: trackPromptMarks(term, {
      decorate: promptMarkDecorator(term),
      visible: promptMarksShown(settingsState),
      color: promptMarkColour(),
      // Terminal: Clear (`clearTerminal`) takes every message mark as well;
      // Claude Code's rows start below the cursor from then on.
      onClear: () => instances.get(tabId)?.messageMarks?.afterClear(),
    }),
    promptMarkClicks,
    // Where each message sent to Claude Code is, on the same ruler, in its
    // own colour: found on screen once Claude Code has drawn it, matched to
    // what its box held at Enter (`noteMessageInput`, `messageScans`). Kept
    // apart from the prompt marks, with a limit of its own; merged with them
    // for the click and the keys (`allMarks`). See agentMessageMarks.js.
    messageMarks: trackAgentMessageMarks(term, {
      decorate: promptMarkDecorator(term),
      visible: promptMarksShown(settingsState),
      color: messageMarkColour(),
    }),
    messageScans: null,
    claudeRan: false,
    messageInput,
    messageParsed,
    bufferChange,
  };
  entry.messageScans = messageScanner(entry);
  const drawn = entry;
  entry.renderDisposable = term.onRender(() => {
    drawn.lastDrawnAt = clock();
  });
  // What it printed when NexTerm last closed, if the start brought this tab
  // back (stage 6, spec D7). Taken once: a remount or a move to another pane
  // reuses this xterm and never comes here again. The shell's output is
  // attached once it has settled (`bindSession`).
  if (takeRestore(tabId)) entry.restoring = restoreSavedOutput(tabId, entry);
  bindSession(entry, sessionId);
  instances.set(tabId, entry);
  // A tab first shown after its shell already exited heard no exit event:
  // what the shell printed comes from the output bus above, and the notice
  // that it is gone — and how to get a new one — goes after it, so after a
  // restore that output waits for.
  const exited = useTerminalStore.getState().tabs.find((t) => t.id === tabId)?.exited;
  const noticeExited = () => {
    if (exited && sessionId) {
      entry.exited = true;
      term.write(exitNotice(typeof exited.code === 'number' ? exited.code : null));
    }
  };
  if (entry.restoring) entry.restoring.then(noticeExited, noticeExited);
  else noticeExited();
  return entry;
}

/**
 * Whether the pane has given `entry`'s terminal its size: it is laid out,
 * and fitting it would change nothing (what `fitAndReport` would size it to
 * is what it has). False while it cannot be told.
 */
function fittedToPane(entry) {
  if (!isFittable(entry.container)) return false;
  try {
    const size = usablePtySize(entry.fitAddon.proposeDimensions());
    return Boolean(size) && size.cols === entry.term.cols && size.rows === entry.term.rows;
  } catch {
    return false;
  }
}

/**
 * Resolves once the terminal has its pane's size — at once when it already
 * has, else on its first resize — or after RESTORE_FIT_WAIT_MS. Looked at
 * once a frame meanwhile: a pane that fits an 80×24 terminal exactly
 * resizes nothing.
 */
function firstFit(entry, timeoutMs = RESTORE_FIT_WAIT_MS) {
  return new Promise((resolve) => {
    let done = false;
    let frame = 0;
    let resized = null;
    let timer = 0;
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resized?.dispose();
      if (frame && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(frame);
      resolve();
    };
    const look = () => {
      frame = 0;
      if (done) return;
      if (entry.disposed || fittedToPane(entry)) {
        finish();
        return;
      }
      if (typeof requestAnimationFrame === 'function') frame = requestAnimationFrame(look);
    };
    timer = setTimeout(finish, timeoutMs);
    try {
      resized = entry.term.onResize(finish);
    } catch {
      finish();
      return;
    }
    look();
  });
}

/**
 * Write the output `tabId` had last time into its new terminal, before any
 * of its shell's (scrollbackRestore.js). Pushed into the scrollback on
 * Windows — ConPTY paints by absolute position on a screen it takes to be
 * empty, for every shell in it, cmd, PowerShell, Git Bash and WSL alike;
 * left above the prompt elsewhere. Settles whatever happens, and only then
 * is the output attached: a failed restore costs nothing but the restore.
 */
function restoreSavedOutput(tabId, entry) {
  const { term } = entry;
  const os = useSystemStore.getState().os;
  const done = () => {
    entry.restoring = null;
  };
  return restoreScrollback({
    term,
    tabId,
    read: (id) => scrollbackSaver.read(id),
    waitForFit: () => firstFit(entry),
    history: entry.history,
    quiet: (on) => {
      entry.scrollbackQuiet = on;
    },
    // A read that timed out or failed leaves the file alone this session.
    keepFile: (id) => scrollbackSaver.keepFile(id),
    // The first terminals are made before `system_get_info` has answered.
    pushIntoScrollback: os ? os === 'windows' : isWindows,
    locale: typeof navigator !== 'undefined' ? navigator.language : undefined,
    maxLines: (term.options.scrollback ?? useSettingsStore.getState().terminalScrollback) + term.rows,
  }).then(done, done);
}

/**
 * What the saver writes for `tabId` (scrollbackSaver.js): its normal buffer
 * as the file's text, up to the scrollback setting's lines and the screen's
 * rows and MAX_FILE_BYTES — or undefined, which leaves the file as it was,
 * for a tab with no terminal (never shown since the start, or closed).
 */
setScrollbackSnapshotSource((tabId) => {
  const entry = instances.get(tabId);
  if (!entry || entry.disposed) return undefined;
  const { term } = entry;
  return snapshotTerminal(term, {
    tabId,
    now: Date.now(),
    maxLines: (term.options.scrollback ?? 0) + term.rows,
    maxBytes: MAX_FILE_BYTES,
  });
});

/**
 * Colours for the search decorations, read from the app's own tokens.
 *
 * xterm parses these itself and accepts `#RRGGBB` ONLY — a token carrying an
 * alpha channel (several of ours do) is dropped without a word, and the
 * matches then highlight in xterm's own yellow instead of the app's. Hence the
 * shape check and the literal fallback.
 */
function searchDecorations() {
  const cs = getComputedStyle(document.documentElement);
  const v = (name, fallback) => {
    const val = cs.getPropertyValue(name).trim();
    return /^#[0-9a-f]{6}$/i.test(val) ? val : fallback;
  };
  const other = v('--vsc-find-match-other', '#613214');
  const active = v('--vsc-find-match', '#9e6a03');
  return {
    matchBackground: other,
    // The ruler under the scrollbar is the prompts' alone (the human's
    // choice): the matches go on it fully transparent. Not left out — the
    // addon would hand the canvas an undefined colour, which paints in the
    // one drawn before it.
    matchOverviewRuler: 'rgba(0, 0, 0, 0)',
    activeMatchBackground: active,
    activeMatchColorOverviewRuler: 'rgba(0, 0, 0, 0)',
  };
}

/**
 * Run a search over a tab's scrollback.
 *
 * `direction` is 'next', 'previous' or 'incremental' — the last is what typing
 * does: xterm then grows the current selection while it still matches, instead
 * of jumping to the following occurrence on every keystroke.
 *
 * `decorations` is not optional in practice. Without it xterm highlights only
 * the current match and never fires `onDidChangeResults`, so the bar could not
 * say "3 of 17" — which is the part that makes searching a 5000-line buffer
 * worth anything.
 */
export function searchInTerminal(tabId, query, { direction = 'next', ...options } = {}) {
  const entry = instances.get(tabId);
  if (!entry?.searchAddon) return false;
  if (!query) {
    entry.searchAddon.clearDecorations();
    return false;
  }
  const searchOptions = { ...options, decorations: searchDecorations() };
  if (direction === 'previous') return entry.searchAddon.findPrevious(query, searchOptions);
  return entry.searchAddon.findNext(query, { ...searchOptions, incremental: direction === 'incremental' });
}

/** Drop every highlight — the find bar closing, or its query emptying. */
export function clearTerminalSearch(tabId) {
  const entry = instances.get(tabId);
  entry?.searchAddon?.clearDecorations();
}

/** Tear down a tab's xterm instance for good. Call only when its tab closes. */
/**
 * Print a NexTerm message into a terminal, styled so it cannot be mistaken for
 * program output. Used for things the user has to be told about but the shell
 * knows nothing of — a paste the kernel refused, for instance.
 */
export function writeNotice(tabId, message) {
  const entry = instances.get(tabId);
  if (!entry || !message) return false;
  // Below the restored text, never above it (`afterRestore`).
  afterRestore(entry, () => {
    if (entry.disposed) return;
    flushPaced(entry);
    entry.term.write(`\r\n\x1b[33m[NexTerm] ${message}\x1b[0m\r\n`);
  });
  return true;
}

// ---- Prompt marks on the scrollbar — src/lib/promptMarks.js -----------------

/** The terminal's scrollbar, and the overview ruler under it, in CSS px (index.css: "The terminal minimap"). */
export const SCROLLBAR_WIDTH = 10;

/** Settings ▸ Terminal ▸ Prompt Marks on Scrollbar; on unless turned off. */
function promptMarksShown(state = useSettingsStore.getState()) {
  return state.terminalPromptMarks !== false;
}

function forcedColours() {
  try {
    return typeof matchMedia === 'function' && matchMedia('(forced-colors: active)').matches;
  } catch {
    return false;
  }
}

/**
 * A system colour as the page resolves it now. The browser recolours the DOM
 * in forced colours (Windows High Contrast), never a canvas: the ruler is
 * handed the colour itself, read off a probe element styled with it. The
 * probe opts out of forced colours, so the keyword it was given is what
 * resolves, not the forced text colour put in its place.
 */
function systemColour(keyword) {
  const body = typeof document !== 'undefined' ? document.body : null;
  if (!body?.appendChild) return keyword;
  const probe = document.createElement('span');
  probe.style.forcedColorAdjust = 'none';
  probe.style.color = keyword;
  probe.style.display = 'none';
  body.appendChild(probe);
  const resolved = getComputedStyle(probe).color;
  probe.remove?.();
  return resolved || keyword;
}

/**
 * What a prompt mark is drawn in: --vsc-accent, or Highlight in forced
 * colours. The literal is the token's own value, for a document without it.
 */
function promptMarkColour() {
  if (forcedColours()) return systemColour('Highlight');
  const value = getComputedStyle(document.documentElement).getPropertyValue('--vsc-accent').trim();
  return value || '#8B5CF6';
}

/**
 * What a mark of a message sent to Claude Code is drawn in: --vsc-info, or
 * LinkText in forced colours, so it is told apart from a prompt mark
 * (--vsc-accent, Highlight). The literal is the token's own value.
 */
function messageMarkColour() {
  if (forcedColours()) return systemColour('LinkText');
  const value = getComputedStyle(document.documentElement).getPropertyValue('--vsc-info').trim();
  return value || '#3794ff';
}

/** Every terminal's marks in the colour of now: a theme repaint, a light/dark flip, forced colours on or off. */
function refreshPromptMarkColour() {
  if (instances.size === 0) return;
  const colour = promptMarkColour();
  const messageColour = messageMarkColour();
  for (const entry of instances.values()) {
    entry.promptMarks?.setColor(colour);
    entry.messageMarks?.setColor(messageColour);
  }
}

let forcedColoursWatched = false;
function ensureForcedColoursWatched() {
  if (forcedColoursWatched) return;
  forcedColoursWatched = true;
  try {
    matchMedia?.('(forced-colors: active)')?.addEventListener?.('change', refreshPromptMarkColour);
  } catch {
    // No media queries here: the marks keep the accent.
  }
}

/**
 * A mark on the ruler: a full-width bar, 2 device pixels tall (xterm's
 * 'full' lane). The decoration's element in the text — one empty cell at
 * column 0 of the prompt row — takes no pointer events, so a selection or a
 * link click starting there still reaches the terminal.
 */
function promptMarkDecorator(term) {
  return (marker, color) => {
    const decoration = term.registerDecoration?.({ marker, overviewRulerOptions: { color, position: 'full' } });
    decoration?.onRender?.((element) => {
      element.style.pointerEvents = 'none';
    });
    return decoration ?? null;
  };
}

/**
 * A press on the scrollbar's track within 4px of a drawn mark — a shell
 * prompt or a message sent to Claude Code (`allMarks`) — scrolls that row to
 * the top of the view, and nothing else happens: xterm's own
 * jump to the press is not run as well. Everywhere else the scrollbar is
 * xterm's: a press on the track away from the marks centres the slider
 * there, a press on the slider drags it, even over a mark, and the wheel is
 * untouched. The click is in buffer lines, as the ruler draws them
 * (`hitPromptMark`). Nothing on the alternate screen, where xterm hides the
 * ruler. A capture listener on `term.element`, ahead of the scrollbar's own;
 * the track is VS Code's DOM inside xterm (`.xterm-scrollable-element >
 * .scrollbar.vertical`), which the browser suite pins. Returns its remover.
 */
function installPromptMarkClicks(term, marksOf) {
  const root = term.element;
  if (!root?.addEventListener) return () => {};
  const onPointerDown = (event) => {
    if (event.button !== 0) return;
    const track = event.target;
    if (!track?.matches?.('.xterm-scrollable-element > .scrollbar.vertical')) return;
    const buffer = term.buffer.active;
    const marks = marksOf();
    if (!marks || buffer.type === 'alternate') return;
    const ruler = root.querySelector('.xterm-decoration-overview-ruler');
    const area = (ruler ?? track).getBoundingClientRect();
    const slider = track.querySelector('.slider')?.getBoundingClientRect();
    const line = marks.hit({
      offsetY: event.clientY - area.top,
      rulerHeight: area.height,
      bufferLength: buffer.length,
      sliderTop: slider ? slider.top - area.top : 0,
      sliderHeight: slider ? slider.height : 0,
    });
    if (line === null) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    term.scrollToLine(line);
  };
  root.addEventListener('pointerdown', onPointerDown, true);
  return () => root.removeEventListener('pointerdown', onPointerDown, true);
}

/**
 * The one listener for prompts, for every terminal: each `pty-command-done`
 * marks every live terminal of that session once xterm has read what the
 * shell printed before it (`afterOutputSoFar`: held output first, after a
 * restore still being written). Started when this module loads — the app's
 * bootstrap — and again, idempotently, as each terminal is made. Kept here,
 * not in TerminalView, so a terminal alive in the registry but in no pane
 * still gets its prompts.
 */
let promptListening = null;
function ensurePromptMarksListening() {
  if (promptListening) return;
  promptListening = listenForPrompts({
    listen,
    entries: () => instances.values(),
    mark: (entry) => afterOutputSoFar(entry, (e) => e.promptMarks?.mark()),
  }).catch((err) => {
    promptListening = null;
    console.warn('[Terminal] could not listen for prompts:', err);
  });
}
ensurePromptMarksListening();

/** Both kitty keyboard stacks of `entry` emptied now and once xterm has read what it was given so far. */
function resetKittyKeyboard(entry) {
  const keys = entry?.kittyKeyboard;
  if (!keys) return;
  keys.reset();
  try {
    entry.term.write('', () => {
      // Inside xterm's write loop: a throw here would stop it for good.
      try {
        keys.reset();
      } catch (err) {
        console.warn('[Terminal] could not reset the kitty keyboard flags:', err);
      }
    });
  } catch (err) {
    console.warn('[Terminal] could not reset the kitty keyboard flags:', err);
  }
}

/**
 * The kitty keyboard protocol's guard at the prompt, for every terminal: each
 * `pty-command-done` (OSC 133 D) of a terminal's session empties both of its
 * stacks once xterm has read what the shell printed before it
 * (`afterOutputSoFar`, as the prompt marks are placed). A program that pushed
 * flags and died without popping them — Claude Code runs on the normal
 * screen, where leaving the alternate one is no guard — leaves the shell
 * receiving `CSI 99;5u` for Ctrl+C and `CSI 27u` for Esc until then. A
 * listener of its own beside `ensurePromptMarksListening`, started when this
 * module loads and again, idempotently, as each terminal is made. See
 * kittyKeyboard.js.
 */
let kittyResetListening = null;
function ensureKittyKeyboardResets() {
  if (kittyResetListening) return;
  // One listener (`listenForPrompts`): when it fails, none was made, so
  // there is nothing to take back before the guard is reset (review A-R4).
  kittyResetListening = listenForPrompts({
    listen,
    entries: () => instances.values(),
    mark: (entry) => afterOutputSoFar(entry, (e) => e.kittyKeyboard?.reset()),
  }).catch((err) => {
    kittyResetListening = null;
    console.warn('[Terminal] could not listen for prompts to reset the kitty keyboard flags:', err);
  });
}
ensureKittyKeyboardResets();

/**
 * Copy Last Command Output's listener, for every terminal (bundle 4, A2;
 * lastCommandOutput.js): each `pty-command-started` (OSC 133 C) opens a block
 * and each `pty-command-done` (OSC 133 D) closes it, once xterm has read what
 * the shell printed before it (`afterOutputSoFar`), so the marker is on the
 * exact row — the backend sends both where they were in the output. The
 * command is the tab's `commandLine` as the C arrives (null when unknown).
 * Started when this module loads and again, idempotently, as each terminal
 * is made.
 */
let lastOutputListening = null;
function ensureLastCommandOutputListening() {
  if (lastOutputListening) return;
  lastOutputListening = listenForCommands({
    listen,
    entries: () => instances.entries(),
    started: (tabId, entry) => {
      const command = useTerminalStore.getState().tabs.find((t) => t.id === tabId)?.commandLine ?? null;
      afterOutputSoFar(entry, (e) => e.lastOutput?.started(command));
    },
    finished: (_tabId, entry, exitCode) => afterOutputSoFar(entry, (e) => e.lastOutput?.finished(exitCode)),
  }).catch((err) => {
    lastOutputListening = null;
    console.warn('[Terminal] could not listen for commands to copy their output:', err);
  });
}
ensureLastCommandOutputListening();

/** Both kinds of marks of `entry`'s terminal as one, for the click and the keys (promptMarks.js `mergeMarks`). */
function allMarks(entry) {
  if (!entry || entry.disposed) return null;
  return mergeMarks(entry.promptMarks, entry.messageMarks);
}

/** Whether NexTerm believes Claude Code runs in `tabId`'s terminal (`agentRuns`, the agent record agentDone goes by). */
function claudeRunsIn(tabId) {
  const tab = useTerminalStore.getState().tabs?.find((t) => t.id === tabId);
  return Boolean(tab) && tab.agent?.kind === 'claude' && agentRuns(tab);
}

/**
 * What the user sends `tabId`'s terminal, for the message marks
 * (agentMessageMarks.js `noteTerminalInput`): an Enter while Claude Code runs
 * reads its box now, before Claude Code has the key, and a scan follows; an
 * Enter at a shell is the floor below which a later Claude Code draws; what
 * is typed is noted, and xterm's own reports and escape keys are not. Never
 * throws.
 */
function noteMessageInput(tabId, data) {
  const entry = instances.get(tabId);
  const marks = entry?.messageMarks;
  if (!marks || entry.disposed) return;
  try {
    const kind = noteTerminalInput(marks, data, { submits: submitsLine, agentRuns: () => claudeRunsIn(tabId) });
    if (kind === 'submit') entry.messageScans?.poke();
  } catch (err) {
    console.warn('[Terminal] could not note a sent message:', err);
  }
}

/**
 * When `entry`'s message marks are looked for: after parsed output, once it
 * has settled (about 150 ms) and at most 4 times a second while it keeps
 * coming (`createScanScheduler`), only while Claude Code runs there on the
 * normal screen; once it is idle, not at all. Once it stops, what was waiting for an echo goes and the
 * marks stay with their lines. Each scan reads the screen as the output left
 * it (`afterOutputSoFar`).
 */
function messageScanner(entry) {
  const wanted = () => {
    if (entry.disposed) return false;
    const runs = claudeRunsIn(entry.tabId);
    if (!runs && entry.claudeRan) entry.messageMarks?.stop();
    entry.claudeRan = runs;
    return runs && entry.term.buffer.active.type === 'normal';
  };
  return createScanScheduler({
    wanted,
    scan: () => afterOutputSoFar(entry, (e) => e.messageMarks?.scan()),
  });
}

/**
 * The scrollbar is always shown on the normal screen and hidden on the
 * alternate one (index.css, "The terminal minimap"): a full-screen program
 * has nothing to scroll back to, and xterm hides the ruler there.
 */
function showAlternateScreen(term, alternate) {
  term.element?.classList?.toggle('xterm-alternate-screen', Boolean(alternate));
}

/**
 * Terminal: Go to Previous Prompt / Next Prompt (keybindings.js) on `tabId`'s
 * terminal: the newest mark above the top row, or the first one below it
 * — past the newest, the bottom — scrolled to the top, at once; a shell
 * prompt or a message sent to Claude Code, whichever is nearer (`allMarks`).
 * False, and nothing done, where there is nowhere to go, no terminal, or the
 * alternate screen is up. Works whether or not the marks are shown.
 */
export function jumpToPrompt(tabId, direction) {
  const entry = instances.get(tabId);
  if (!entry || entry.disposed || !entry.promptMarks) return false;
  // Shell prompts and messages sent to Claude Code, in buffer order.
  const line = promptJumpLine(entry.term.buffer.active, allMarks(entry), direction);
  if (line === null) return false;
  entry.term.scrollToLine(line);
  return true;
}

/** Whether `tabId`'s terminal shows its normal buffer — not a full-screen program's alternate one. */
export function terminalShowsNormalBuffer(tabId) {
  const entry = instances.get(tabId);
  return Boolean(entry && !entry.disposed && entry.term.buffer.active.type === 'normal');
}

/**
 * Whether Terminal: Go to Previous / Next Prompt take their key over the
 * focused terminal `tabId` (keybindings.js, `promptKeysClaimed`): today, while
 * it shows its normal buffer, where the marks are. On the alternate screen a
 * full-screen program keeps the key. The one place to decide it, so a later
 * mode for a program on the alternate screen (OpenCode's own previous/next
 * message commands) can claim the keys there.
 */
export function terminalClaimsMarkKeys(tabId) {
  return terminalShowsNormalBuffer(tabId);
}

// Let the store reach the screen without importing this module (it runs in
// Node under the test suites, and xterm brings a stylesheet with it).
setTerminalNoticeSink(writeNotice);

// Copy Context (src/lib/copyContext.js) reads a terminal's screen from here,
// at once and never after its output is written: the clipboard write must
// stay inside the click or Enter that asked for it (macOS WebKit, release
// check H9). So what it copies is what has been drawn — output held back by
// pacing is not in it — and a terminal never shown has no xterm to read.
setContextTerminalSource(existingTerminal);

// Send to Agent's password-prompt check (src/stores/terminalStore.js
// `typeAgentReference`) reads a terminal's screen once it has read every byte
// it was given, held output first, as `nexterm-cli send` reads it (review
// A-R1): a `Password:` still held by pacing is on the screen it checks.
setContextAfterOutputSource((tabId) => terminalAfterOutput(tabId));

// Copy Last Command Output (src/lib/lastCommandOutput.js) reads a terminal's
// blocks from here, the same way: at once, inside the click or Enter.
setLastOutputSource((tabId) => {
  const entry = instances.get(tabId);
  return entry && !entry.disposed ? { tracker: entry.lastOutput ?? null, isCmd: tabRunsCmd(tabId) } : null;
});

// NexTerm types an agent's start or resume line itself (`startAgent`,
// `resumeAgent`), so no Enter of the user's comes through `noteMessageInput`
// for it: the floor of the message marks goes to the row it is typed at once
// xterm has read everything before it (the prompt), ahead of the line's echo.
setAgentLaunchObserver((tabId) => {
  afterOutputSoFar(instances.get(tabId), (entry) => entry.messageMarks?.noteShellSubmit());
});

// What the store waits for before taking a progress bar down at a command's
// end: everything the shell printed before it, read. xterm runs a write's
// callback once it has parsed everything written before it, and an empty
// write is how to ask for exactly that. With no terminal there is nothing to
// wait for.
setTerminalOutputBarrier((tabId, fn) => {
  const entry = instances.get(tabId);
  if (!entry || entry.disposed) {
    fn();
    return;
  }
  // Inside xterm's write loop a throw would stop the terminal parsing for
  // good (review): whatever `fn` does, the loop goes on.
  const guarded = () => {
    try {
      fn();
    } catch (err) {
      console.warn('[Terminal] the output barrier\'s callback failed:', err);
    }
  };
  const wait = () => {
    if (entry.disposed) {
      guarded();
      return;
    }
    try {
      flushPaced(entry);
      entry.term.write('', guarded);
    } catch {
      guarded();
    }
  };
  // After a restore still being written, and the output it holds back
  // (`afterRestore`): that output is what the bar is waiting to see read.
  if (entry.restoring) entry.restoring.then(wait, wait);
  else wait();
});

// The row on a tab's screen as a Ctrl+C arms the wait for cmd's batch-job
// question, so a question already on screen then is never the one answered
// (src/lib/batchJobReply.js). Null for a tab with no terminal.
setBatchJobScreenReader((tabId) => {
  const entry = instances.get(tabId);
  return entry && !entry.disposed ? screenRow(entry.term) : null;
});

/**
 * Tell the program in `tabId`'s terminal that the terminal lost focus, when it
 * asked for focus reports and xterm last told it the opposite — for a terminal
 * TerminalView is taking off screen, which WebKit does without a `blur` (see
 * focusReport.js).
 *
 * Decided a task later, once React has finished: TerminalView asks from an
 * effect cleanup, and the cleanup that detaches the terminal from its pane may
 * not have run yet — asked then, the terminal still looked on screen and
 * focused, so nothing was sent, and once detached nothing ever was. A task
 * later it is off screen, or — React's development double run — back on
 * screen with the focus, and left alone.
 */
export function reportFocusOut(tabId) {
  setTimeout(() => {
    instances.get(tabId)?.focusReports?.reportOut();
  }, 0);
}

/**
 * Clear a terminal as VS Code's Terminal: Clear does: the scrollback and the
 * screen go, and the line the cursor is on — the prompt being typed at —
 * moves to the top. The shell is not told and loses nothing. Returns whether
 * there was a terminal to clear.
 */
export function clearTerminal(tabId) {
  // What arrived before the clear is cleared with it: written, and read —
  // restored output included, while it is still being written
  // (`afterOutputSoFar`). And the cleared terminal is saved at once (stage
  // 6, `noteCleared`).
  return afterOutputSoFar(instances.get(tabId), (entry) => {
    // The clear takes every prompt mark; the prompt the cursor is on keeps
    // one, on its new row, when it had one.
    const promptMarked = entry.promptMarks?.cursorOnNewestMark() ?? false;
    entry.term.clear();
    entry.promptMarks?.afterClear(promptMarked);
    // Copy Last Command Output: what was cleared is not copied any more
    // (xterm's clear() leaves markers on the rows it blanked). See
    // lastCommandOutput.js `cleared`.
    entry.lastOutput?.cleared();
    noteCleared(entry);
  });
}

/**
 * A terminal just cleared by Terminal: Clear is saved now, every time, not a
 * second later: a macOS quit is never held for a save (spec D6), and one
 * inside the wait brought back what was cleared at the next start (review,
 * round 2). `term.clear()` goes past xterm's parser, so the watcher never
 * hears of it; the batch it is parsed in is only a change to it.
 */
function noteCleared(entry) {
  scrollbackSaver.saveNow(entry.tabId);
}

/**
 * Hand `text` to a tab's terminal as a paste and give that terminal the
 * keyboard — what dropping files on a pane ends in (the text is written by
 * src/lib/dropPaths.js). Through xterm's own `paste`, as Ctrl+V and a
 * right-click paste go (`pasteClipboard` in terminalRightClick.js): bracketed
 * when the program asked for that, so OpenCode or Claude Code take the paths
 * as one pasted string rather than as keys typed one by one.
 *
 * Returns whether there was a live terminal to take it. A tab never shown
 * has none, and then nothing is sent: written to the shell unseen, the paths
 * would turn up later in a prompt nobody remembers typing into. Nothing is
 * pasted for empty text either — an EMPTY bracketed paste is what Ctrl+V
 * sends for an image-only clipboard, and OpenCode attaches the clipboard's
 * image when it reads one.
 *
 * Straight to xterm's `paste`, never past the multi-line paste question
 * (src/lib/pasteWarning.js): the user chose these paths by dropping them, and
 * they are one line however many there are. Without bracketed paste's
 * markers, as every paste is: a file's name can hold an escape character
 * on Linux and macOS.
 */
export function pasteIntoTerminal(tabId, text) {
  const entry = instances.get(tabId);
  if (!entry || entry.disposed || typeof text !== 'string' || text === '') return false;
  // Nothing goes into a read-only terminal; it says so (at most every 3 s).
  if (isReadOnly(useTerminalStore.getState(), tabId)) {
    useTerminalStore.getState().noteReadOnlyInput?.(tabId);
    return false;
  }
  const clean = withoutPasteMarkers(text);
  if (!clean) return false;
  entry.term.paste(clean);
  entry.term.focus();
  return true;
}

/**
 * Give `tabId`'s terminal the keyboard — what going to a notification ends
 * in (`goToNotification` in terminalStore.js). False when it has no terminal
 * on the page to take it: never shown, or not in a pane right now.
 */
export function focusTerminalView(tabId) {
  const entry = instances.get(tabId);
  if (!entry || entry.disposed || !entry.container?.isConnected) return false;
  entry.term.focus();
  return true;
}

export function disposeTerminal(tabId) {
  const entry = instances.get(tabId);
  if (!entry) return;
  // Before `term.dispose()`, which would drop the WebGL addon without letting
  // its context go — and a context nothing can reach still counts against the
  // browser's 16 until it is collected, evicting terminals that are open.
  entry.disposed = true;
  entry.attachCount = 0;
  // Held output will never be written: acknowledged, so flow control does
  // not wait for it.
  pacer.drop(entry);
  releaseGpu(entry);
  entry.renderDisposable?.dispose();
  entry.stopPtyListener();
  entry.dataDisposable?.dispose();
  entry.inputGate?.dispose();
  entry.detachInputGate?.();
  entry.bellDisposable?.dispose();
  entry.linkProvider?.dispose();
  entry.revealLinks?.dispose();
  entry.searchAddon?.dispose();
  entry.commandMarks.dispose();
  entry.lastOutput?.dispose();
  entry.promptMarkClicks?.();
  entry.promptMarks.dispose();
  entry.messageInput?.dispose();
  entry.messageParsed?.dispose();
  entry.bufferChange?.dispose?.();
  entry.messageScans?.dispose();
  entry.messageMarks?.dispose();
  // Its file is the store's to delete, with the tab (`forgetScrollback`).
  entry.scrollbackWatch?.dispose();
  entry.term.dispose();
  instances.delete(tabId);
  // The context just freed may be the one a terminal on screen is waiting for.
  scheduleGpuReconcile();
}
