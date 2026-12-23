import React, { useEffect } from 'react';
import { ConfirmDialog } from './ConfirmDialog.jsx';
import { useTerminalStore } from '../../stores/terminalStore.js';
import { useEditorStore } from '../../stores/editorStore.js';
import { useSettingsStore } from '../../stores/settingsStore.js';
import { canInstallUpdate, updateErrorText, useUpdateStore } from '../../stores/updateStore.js';
import { RESTART_PHASE_TEXT, restartErrorText, restartImpact, restartNotReadyText, restartWording } from '../../lib/updateRestart.js';
import { holdModal } from '../../lib/modalLock.js';
import { focusWorkspace } from '../../lib/workspaceFocus.js';

/**
 * The restart warning (B7, plan step P6; HUMAN DECISION Q2): what restarting
 * to update stops — the open terminals, the agents working or waiting in
 * them, the unsaved editor tabs, counted live (src/lib/updateRestart.js) —
 * and what comes back, then Later and Restart Now.
 *
 * Opened by `requestRestart()` (src/stores/updateStore.js): the ready toast's
 * and entry's Restart Now…, and the status bar's 'Update ready'. Mounted once,
 * in App.jsx, and drawn from the store's one `restartDialog`, so a second
 * request while it is open opens nothing more.
 *
 * A ConfirmDialog, as every question of the app's is: Later has the keyboard
 * when it opens, Escape, the ✕ and a press beside it are Later, and a click
 * on Restart Now in the first moments after it opened does not count (the
 * second click of a double-click). The app's chords and menu do nothing
 * behind it (modalLock.js). Restart Now is `confirmRestart()`: the unsaved
 * prompt, which opens over this one, then the scrollback saved, and only
 * then `update_install_and_restart`. While that runs, Later waits; a failure
 * is said here, with nothing closed. Restart Now is off, with why, while
 * there is nothing to install (`canInstallUpdate`, F-B5): after a refusal
 * that left the update not ready, `not-downloaded` say. Why follows the
 * status then (`restartNotReadyText`, F-C3): already installing, still
 * downloading, checking, or to be downloaded again. Drawn in the app's
 * tree, not a portal, so the render suite draws it.
 */
function RestartWarning({ dialog }) {
  const version = useUpdateStore((s) => s.version);
  const canInstall = useUpdateStore((s) => canInstallUpdate(s.mode, s.status));
  const notReadyText = useUpdateStore((s) => restartNotReadyText(s.status));
  const confirmRestart = useUpdateStore((s) => s.confirmRestart);
  const later = useUpdateStore((s) => s.later);
  const tabs = useTerminalStore((s) => s.tabs);
  const agentActivity = useTerminalStore((s) => s.agentActivity);
  const files = useEditorStore((s) => s.tabs);
  const restoreScrollback = useSettingsStore((s) => s.terminalRestoreScrollback !== false);
  const restoreTabs = useSettingsStore((s) => s.editorRestoreTabs !== false);

  // The app's chords and menu do nothing while this is open.
  useEffect(() => holdModal(), []);

  const impact = restartImpact({ terminal: { tabs, agentActivity }, editor: { tabs: files } });
  const words = restartWording(impact, { version, restoreScrollback, restoreTabs });
  const busy = dialog.phase === 'saving' || dialog.phase === 'installing' || dialog.phase === 'restarting';
  const message = (
    <div data-update-restart="" data-restart-phase={dialog.phase} className="flex flex-col gap-2">
      <p className="m-0">{words.lead}</p>
      <ul className="m-0 pl-4 list-disc flex flex-col gap-1">
        {words.items.map((item) => (
          <li key={item.id} data-restart-count={item.id}>
            {item.text}
          </li>
        ))}
      </ul>
      <p className="m-0 text-vsc-muted">{words.after}</p>
      {busy && (
        <p data-restart-status="" role="status" className="m-0">
          {RESTART_PHASE_TEXT[dialog.phase]}
        </p>
      )}
      {dialog.phase === 'failed' && (
        <p data-restart-error={dialog.error ?? ''} role="alert" className="m-0 text-vsc-error">
          {restartErrorText(dialog.error, updateErrorText(dialog.error))}
        </p>
      )}
    </div>
  );

  return (
    <ConfirmDialog
      open
      title={words.title}
      message={message}
      confirmLabel="Restart Now"
      cancelLabel="Later"
      initialFocus="cancel"
      confirmDisabled={busy || !canInstall}
      confirmDisabledReason={busy ? RESTART_PHASE_TEXT[dialog.phase] : canInstall ? null : notReadyText}
      onConfirm={() => {
        confirmRestart();
      }}
      onCancel={() => {
        later();
      }}
      fallbackFocus={() => focusWorkspace('terminal')}
    />
  );
}

/** The restart warning, while it is open. */
export function UpdateRestartDialog() {
  const dialog = useUpdateStore((s) => s.restartDialog);
  return dialog ? <RestartWarning dialog={dialog} /> : null;
}

export default UpdateRestartDialog;
