/**
 * In-app updates (B7, plan step P6): what a restart to update stops, and
 * what the restart warning (src/components/common/UpdateRestartDialog.jsx)
 * says about it. Pure: the dialog hands in the stores' state, so the suites
 * count from fixtures (tests/adversarial/update_restart.test.js).
 *
 * The restart is the same exit as a quit: `update_install_and_restart`
 * (src-tauri/src/commands/update.rs) ends the event loop the way `app_quit`
 * does, so what comes back is what comes back after a quit — the session
 * (groups, layouts, names, each terminal's folder: docs/guide/
 * sessions-what-comes-back.md), each terminal's last output while Restore
 * Scrollback is on (`terminalRestoreScrollback`), the open files while
 * Restore Open Editors is on (`editorRestoreTabs`, read from disk), and an
 * agent's conversation offered back, never run again. Nothing that ran in a
 * terminal is started again.
 */
import { agentRuns } from './terminalStatus.js';

/**
 * What a restart stops, from the stores' state:
 *
 *   terminals  every open terminal (terminalStore `tabs`, every group's)
 *   agents     the agents running in them (`agentRuns`: OpenCode or Claude
 *              Code typed into this very shell, not only offered back)
 *   working    of those, Claude Code working (`agentActivity` 'working')
 *   waiting    of those, Claude Code blocked on you (`agentActivity`
 *              'blocked', its own OSC 7501 report); an idle one is neither
 *   unsaved    editor tabs with unsaved edits (never a preview tab: any tab
 *              with a `kind`, as editorStore's `hasUnsavedEdits`)
 *
 * `terminal` is `{ tabs, agentActivity }`, `editor` is `{ tabs }`; anything
 * missing counts as none.
 */
export function restartImpact({ terminal = null, editor = null } = {}) {
  const tabs = Array.isArray(terminal?.tabs) ? terminal.tabs : [];
  const activity = terminal?.agentActivity && typeof terminal.agentActivity === 'object' ? terminal.agentActivity : {};
  let agents = 0;
  let working = 0;
  let waiting = 0;
  for (const tab of tabs) {
    if (!agentRuns(tab)) continue;
    agents += 1;
    const state = activity[tab.id]?.state;
    if (state === 'working') working += 1;
    else if (state === 'blocked') waiting += 1;
  }
  const files = Array.isArray(editor?.tabs) ? editor.tabs : [];
  const unsaved = files.filter((t) => Boolean(t) && t.kind == null && Boolean(t.isDirty)).length;
  return Object.freeze({ terminals: tabs.length, agents, working, waiting, unsaved });
}

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/**
 * The warning's words for `impact` (`restartImpact`'s): `{ title, lead,
 * items: [{ id, text }], after }`. `version` is the update's; `restoreScrollback`
 * and `restoreTabs` are the two settings, so nothing is promised that does
 * not come back.
 */
export function restartWording(impact, { version = null, restoreScrollback = true, restoreTabs = true } = {}) {
  const n = impact?.terminals ?? 0;
  const items = [
    {
      id: 'terminals',
      text:
        n === 0
          ? 'No terminal is open.'
          : n === 1
            ? '1 terminal closes: its shell and everything running in it stop.'
            : `${n} terminals close: their shells and everything running in them stop.`,
    },
  ];
  const agents = impact?.agents ?? 0;
  if (agents > 0) {
    const parts = [];
    if (impact.working > 0) parts.push(`${impact.working} working`);
    if (impact.waiting > 0) parts.push(`${impact.waiting} waiting for you`);
    items.push({
      id: 'agents',
      text: `${plural(agents, 'agent')} ${agents === 1 ? 'stops' : 'stop'}${parts.length ? ` (${parts.join(', ')})` : ''}.`,
    });
  }
  const unsaved = impact?.unsaved ?? 0;
  if (unsaved > 0) {
    items.push({
      id: 'unsaved',
      text: `${plural(unsaved, 'editor tab')} ${unsaved === 1 ? 'has' : 'have'} unsaved changes: you are asked to save ${unsaved === 1 ? 'it' : 'them'} first.`,
    });
  }
  const back = restoreScrollback
    ? 'Groups, layouts, folders and each terminal\u{2019}s last output come back, with new shells.'
    : 'Groups, layouts and folders come back, with new shells.';
  const after = [
    back,
    restoreTabs ? 'Open files reopen as they are on disk.' : null,
    'An agent\u{2019}s conversation is offered back, not restarted, and nothing else that was running starts again by itself.',
  ]
    .filter(Boolean)
    .join(' ');
  return {
    title: 'Restart to Update NexTerm',
    lead:
      typeof version === 'string' && version
        ? `NexTerm closes, installs ${version} and opens again.`
        : 'NexTerm closes, installs the update and opens again.',
    items,
    after,
  };
}

/** What the warning says while Restart Now is under way, by phase. */
export const RESTART_PHASE_TEXT = Object.freeze({
  saving: 'Saving before the restart\u{2026}',
  installing: 'Installing the update\u{2026}',
  restarting: 'Restarting NexTerm\u{2026}',
});

/**
 * Restart Now's title while it is off with nothing to install (F-B5): a
 * refusal left the update not ready (`not-downloaded`, say).
 */
export const RESTART_NOT_READY_TEXT = 'The update has to be downloaded again before NexTerm can restart into it';

/**
 * Why Restart Now is off while `status` (the last `update_status` answer) is
 * not ready (F-C3): the step that is under way, when one is, for then nothing
 * has to be downloaded again; else RESTART_NOT_READY_TEXT. It follows that
 * answer only, which can lag behind a check or download the page itself has
 * just started.
 */
export function restartNotReadyText(status) {
  switch (status?.state) {
    case 'installing':
      return 'The update is already being installed';
    case 'downloading':
      return 'The update is still downloading';
    case 'checking':
      return 'NexTerm is checking for updates';
    default:
      return RESTART_NOT_READY_TEXT;
  }
}

/** Why a restart did not happen: what went wrong, and that nothing was closed. */
export function restartErrorText(code, words) {
  const what = code === 'unsaved-check-failed' ? 'Could not check for unsaved changes' : words;
  return `${what}. NexTerm did not restart: everything is still open.`;
}
