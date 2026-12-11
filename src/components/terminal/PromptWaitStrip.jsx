import React from 'react';
import { Hourglass } from 'lucide-react';
import { useTerminalStore } from '../../stores/terminalStore.js';
import { TYPING_HIDDEN_LABEL, typingHidden } from '../../lib/secretInput.js';
import { displayText } from '../../lib/projectCommands.js';
import { cn } from '../../lib/utils.js';

/** What the strip says before the held lines' names. */
export const PROMPT_WAIT_TEXT = 'Waiting for the shell\u{2019}s first prompt to type:';
/** The button that types the held lines now, without the prompt. */
export const PROMPT_WAIT_TYPE_NOW = 'Type Now';
export const PROMPT_WAIT_TYPE_NOW_HINT = 'Type the held lines now, without waiting for the prompt';
/** The button that drops them. */
export const PROMPT_WAIT_CANCEL = 'Cancel';
export const PROMPT_WAIT_CANCEL_HINT = 'Do not type the held lines';

/** How many code points of one held line's name the strip shows (the full text is in the tooltip). */
const ITEM_MAX = 80;

/**
 * The strip a terminal's pane shows while NexTerm holds lines it would type
 * on its own — an agent, a resume, a fork, a startup or project command —
 * for the shell's first prompt (task A, item 1; `untilPromptReady` in the
 * terminal store). A shell that reports its first prompt is no longer typed
 * into after a fixed wait: a slow rc file, or one asking a question
 * (compinit's insecure-directories prompt, a `read`), would take the line
 * as its answer. The hold has no time limit, so the user must see that
 * something waits, what, and have a way out: Type Now (`typeHeldNow`, the
 * lines go in at once, as they did after the old wait) and Cancel
 * (`cancelHeldTyping`, none of them goes in). An rc file that execs tmux or
 * another shell never sends the outer prompt's report, and this strip is
 * then the only way on.
 *
 * A row of its own ABOVE the terminal, as the read-only strip is
 * (STYLEGUIDE, "an in-pane notice"): laid over it, it would hide the very
 * rows where the rc file asks its question. TerminalView's ResizeObserver
 * refits the xterm when it comes and goes.
 *
 * Subscribed to that one terminal's `promptHold` (`{ since, items }`, the
 * waiters' labels; never saved) and to whether its typing is hidden. The
 * labels are what the callers name — the agent, or "startup command:" and
 * the line the user wrote, which the terminal's own notices print too; the
 * strip never reads what is typed into the terminal. Each is shown as one
 * cleaned line (`displayText`).
 *
 * Type Now is disabled, not hidden, while the terminal asks for a password:
 * the store would refuse the line then anyway (`untilTypingSafe`), and a
 * button that vanished would not say why. Cancel stays. Neither button has
 * the violet fill: waiting is the safe course and needs no button, so
 * neither way out is pushed. The strip never takes focus on its own — it
 * appears while the user may be answering that very question in the
 * terminal. A press on either hands the keyboard back to the terminal, as
 * Turn Off does, since the button goes with the strip. Nothing moves, so
 * reduced motion has nothing to stop.
 */
export function PromptWaitStrip({ tabId }) {
  const hold = useTerminalStore((s) => s.tabs.find((t) => t.id === tabId)?.promptHold ?? null);
  const hidden = useTerminalStore((s) => typingHidden(s, tabId));
  const items = Array.isArray(hold?.items) ? hold.items.map((item) => displayText(String(item), ITEM_MAX)).filter(Boolean) : [];
  if (!hold || items.length === 0) return null;
  const words = `${PROMPT_WAIT_TEXT} ${items.join(', ')}`;
  const act = (action) => (e) => {
    useTerminalStore.getState()[action]?.(tabId);
    // The keyboard back to the terminal; the button is gone with the strip.
    const input = e.currentTarget.closest?.('[data-pane-body]')?.querySelector?.('.xterm-helper-textarea');
    setTimeout(() => input?.focus?.({ preventScroll: true }), 0);
  };
  const button =
    'shrink-0 flex items-center h-[18px] px-2 rounded-control bg-vsc-button-secondary border border-vsc-input-border hover:bg-vsc-item-hover text-vsc-fg transition-colors disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:bg-vsc-button-secondary';
  return (
    <div
      role="status"
      data-prompt-wait-strip={tabId}
      title={words}
      className={cn(
        'shrink-0 flex items-center gap-2 h-[24px] px-2',
        'bg-vsc-panel border-b border-vsc-border text-ui-sm text-vsc-fg'
      )}
    >
      <Hourglass size={12} strokeWidth={2.25} aria-hidden="true" className="shrink-0 text-vsc-fg-bright" />
      <span data-prompt-wait-text="" className="min-w-0 flex-1 truncate">
        {words}
      </span>
      <button
        type="button"
        data-prompt-wait-type-now={tabId}
        disabled={hidden}
        title={hidden ? TYPING_HIDDEN_LABEL : PROMPT_WAIT_TYPE_NOW_HINT}
        onClick={act('typeHeldNow')}
        className={button}
      >
        {PROMPT_WAIT_TYPE_NOW}
      </button>
      <button
        type="button"
        data-prompt-wait-cancel={tabId}
        title={PROMPT_WAIT_CANCEL_HINT}
        onClick={act('cancelHeldTyping')}
        className={button}
      >
        {PROMPT_WAIT_CANCEL}
      </button>
    </div>
  );
}

export default PromptWaitStrip;
