import React, { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { useSettingsStore } from '../../stores/settingsStore.js';
import { checkForUpdatesByUser, updateStatusLine, useUpdateStore } from '../../stores/updateStore.js';
import { BUILD_INFO, updatedLabel } from '../../lib/buildInfo.js';
import { APP_ICON_URL } from '../../lib/appIcon.js';
import { dialogReturn, focusBack } from '../../lib/dialogReturn.js';
import { swallowRepeatsOf } from '../../lib/heldKeys.js';
import { focusWorkspace } from '../../lib/workspaceFocus.js';
import { holdModal } from '../../lib/modalLock.js';

/**
 * About NexTerm: the app icon, the name, this build's version and the day it
 * was last updated (src/lib/buildInfo.js: the commit's day, or the build's,
 * labelled "(build date)").
 *
 * Opened by `runMenuAction('about')`: the status bar's version, the palette's
 * About NexTerm, and the native NexTerm and Help menus on macOS. Built as
 * ControlLogDialog.jsx is: it takes the keyboard as it opens and gives it
 * back as it closes (src/lib/dialogReturn.js), Escape and the ✕ close it, Tab
 * stays inside, a click beside it closes it, and the app's chords and menu do
 * nothing behind it (modalLock.js).
 *
 * Under them, where an update is (B7, src/stores/updateStore.js): "NexTerm is
 * up to date", "NexTerm 1.2.0 is available", "Downloading… 40%", "Restart to
 * finish updating", or why this build never checks — said as it changes (a
 * polite live region) — and a Check for Updates button, the same check as
 * Help ▸ Check for Updates… and the palette's. The button is never disabled:
 * a check asked for while one is out waits on that one.
 *
 * Drawn in the app's tree, not a portal, so the render suite draws it. No
 * motion of its own, so reduced motion has nothing to stop.
 */

/** One "Version" or "Updated" line. */
function AboutRow({ label, value, field }) {
  return (
    <div className="flex items-baseline gap-3">
      <dt className="w-[64px] shrink-0 text-right text-vsc-muted">{label}</dt>
      <dd data-about-field={field} className="m-0 tabular-nums select-text">
        {value}
      </dd>
    </div>
  );
}

/** Where an update is, and Check for Updates. */
function AboutUpdate() {
  const line = useUpdateStore(updateStatusLine);
  return (
    <div className="flex flex-col items-center gap-2 text-ui-sm">
      <p data-about-field="update" role="status" aria-live="polite" className="m-0 text-center text-vsc-muted">
        {line}
      </p>
      <button
        type="button"
        data-about-check-updates=""
        onClick={() => checkForUpdatesByUser()}
        className="px-3 py-1 rounded-sm border border-vsc-widget-border text-vsc-fg hover:bg-vsc-item-hover"
      >
        Check for Updates
      </button>
    </div>
  );
}

/** The open dialog. */
function AboutBox() {
  const setAboutOpen = useSettingsStore((s) => s.setAboutOpen);
  const boxRef = useRef(null);
  const closeRef = useRef(null);
  const [returnTo] = useState(() => dialogReturn());
  const close = () => setAboutOpen(false);

  // The app's chords and menu do nothing while this is open.
  useEffect(() => holdModal(), []);

  useEffect(() => {
    const box = boxRef.current;
    const focused = document.activeElement;
    const opener = returnTo ?? (box?.contains(focused) || focused === document.body ? null : focused);
    closeRef.current?.focus();
    // In the capture phase, ahead of whatever the key was aimed at: a
    // terminal behind the dialog must not also get a key the dialog keeps.
    const onKey = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        swallowRepeatsOf('Escape');
        setAboutOpen(false);
        return;
      }
      if (e.key !== 'Tab') return;
      // Plain 'button', filtered here: the test DOM (tests/adversarial/react_page.js)
      // takes neither `:not()` nor a selector list. Close and Check for
      // Updates are the stops today; add a link or a tabindex="0" element and
      // this must become ControlLogDialog's 'button:not([disabled]),
      // [tabindex="0"]', or Tab will never reach it.
      const stops = Array.from(box?.querySelectorAll('button') ?? []).filter((b) => !b.disabled);
      if (stops.length === 0) return;
      e.preventDefault();
      const at = stops.indexOf(document.activeElement);
      const next = at === -1 ? 0 : (at + (e.shiftKey ? stops.length - 1 : 1)) % stops.length;
      stops[next]?.focus();
    };
    // The keyboard stays in the dialog: a pane made active behind it (a
    // program's `focus`) takes focus as it does, and keys would go to it.
    const onFocusIn = (e) => {
      if (!box || box.contains(e.target)) return;
      closeRef.current?.focus();
    };
    window.addEventListener('keydown', onKey, true);
    document.addEventListener('focusin', onFocusIn, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      document.removeEventListener('focusin', onFocusIn, true);
      // Still on the page: React's development double effects, not a close.
      if (box?.isConnected) return;
      const now = document.activeElement;
      if (now && now !== document.body && !box?.contains(now)) return;
      focusBack(opener, () => focusWorkspace('terminal'));
    };
    // Once per opening.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div
      className="fixed inset-0 z-[60] flex items-start justify-center bg-black/40 pt-[15vh]"
      onMouseDown={(e) => {
        if (e.target !== e.currentTarget) return;
        e.preventDefault();
        close();
      }}
    >
      <div
        ref={boxRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="about-title"
        data-about-dialog=""
        tabIndex={-1}
        className="relative w-[320px] max-w-[94vw] flex flex-col items-center gap-3 px-6 pt-6 pb-5 bg-vsc-widget border border-vsc-widget-border shadow-widget rounded-popover text-vsc-fg outline-none"
      >
        <button
          ref={closeRef}
          type="button"
          onClick={close}
          title="Close"
          aria-label="Close"
          className="absolute top-2 right-2 p-1 rounded-sm text-vsc-muted hover:text-vsc-fg hover:bg-vsc-item-hover"
        >
          <X size={14} />
        </button>
        <img src={APP_ICON_URL} alt="NexTerm icon" width={64} height={64} draggable={false} className="w-[64px] h-[64px]" />
        <h2 id="about-title" className="m-0 text-ui font-semibold">
          NexTerm
        </h2>
        <dl className="m-0 flex flex-col gap-1 text-ui-sm">
          <AboutRow label="Version" field="version" value={BUILD_INFO.version ?? 'unknown'} />
          <AboutRow label="Updated" field="updated" value={updatedLabel(BUILD_INFO)} />
        </dl>
        <AboutUpdate />
      </div>
    </div>
  );
}

/** The About window, while it is open. */
export function AboutDialog() {
  const open = useSettingsStore((s) => s.isAboutOpen);
  return open ? <AboutBox /> : null;
}

export default AboutDialog;
