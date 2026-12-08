/**
 * The app's top-level error boundary (T-20261207-212239-a374, F12; the human
 * chose it, Q3 = a): src/main.jsx wraps <App /> in it.
 *
 * Why: an error thrown while React draws, with no boundary above it, takes
 * the whole tree down and leaves an empty window — and the palette's Copy
 * Diagnostics with it, at the moment a report is most wanted. React 18 keeps
 * nothing on screen then, in development or release. So this catches it,
 * keeps it in the page ring (`recordPageProblem`, src/lib/diagnostics.js)
 * with the component stack that says where in the tree it happened, and
 * draws a small page of its own in place of the app: what failed, in one
 * line, and a Copy Diagnostics button (`copyDiagnosticsAndConfirm`,
 * src/lib/diagnosticsReport.js), so a report is still possible.
 *
 * What it shows is masked before it is drawn (`maskDiagnosticText`): the
 * error's name and message only — no stack, whose lines carry home paths —
 * cut to ERROR_SUMMARY_MAX_CHARS — on the user's own screen, never in the
 * report. The ring keeps the error as a window error is kept
 * (`keptThrownText`: its name, its code and where it was thrown, never its
 * message — Queen, retry 2) and the component stack, which the ring keeps
 * as it keeps every stack (each script as its basename:line:col, the rest
 * scrubbed), masked as kept and again in the report. While it takes an error it tells the capture so
 * (`noteBoundaryCatching`, from getDerivedStateFromError until
 * componentDidCatch has recorded it): React's own console line for the same
 * error is then not recorded, and one render error is one entry (B3).
 *
 * The app's toasts are drawn by ToastHost, inside the App this replaces, so
 * the copy's result is said here, beside the button: a confirmation in a
 * polite status line, an error as an alert, as the toasts would say them.
 * The button is disabled while the copy runs (STYLEGUIDE, In-flight
 * feedback). Errors in event handlers and effects' async work are not
 * render errors: React does not hand them to a boundary, and the page ring's
 * window 'error' and 'unhandledrejection' capture keeps those.
 */
import React from 'react';
import { keptThrownText, knownMaskMaterial, maskDiagnosticText, noteBoundaryCatching, recordPageProblem } from '../../lib/diagnostics.js';
import { copyDiagnosticsAndConfirm } from '../../lib/diagnosticsReport.js';

/** The most characters of the error the fallback shows. */
export const ERROR_SUMMARY_MAX_CHARS = 300;

/** The fallback's title. */
export const ERROR_BOUNDARY_TITLE = 'NexTerm stopped drawing this window after an error';

/** How much of a message is masked before it is cut for the summary (masking a longer one only costs). */
const MASKED_SPAN = 4096;

/** `name: message` of what was thrown, as text; never throws. */
function describeThrown(error) {
  try {
    if (error !== null && typeof error === 'object' && typeof error.message === 'string') {
      const name = typeof error.name === 'string' && error.name ? error.name : 'Error';
      return error.message ? `${name}: ${error.message}` : name;
    }
    return String(error);
  } catch (_) {
    return 'an error that could not be read';
  }
}

/**
 * What the fallback says failed: the error's name and message, masked
 * (homes, user names, the host, secrets), on one line, at most
 * ERROR_SUMMARY_MAX_CHARS characters. No stack.
 */
export function errorSummary(error) {
  const raw = describeThrown(error);
  const long = raw.length > MASKED_SPAN;
  let text;
  try {
    text = maskDiagnosticText(long ? raw.slice(0, MASKED_SPAN) : raw, knownMaskMaterial(), { cut: long });
  } catch (_) {
    return 'an error that could not be shown';
  }
  text = text.replace(/\s+/g, ' ').trim() || 'Error';
  return text.length > ERROR_SUMMARY_MAX_CHARS ? `${text.slice(0, ERROR_SUMMARY_MAX_CHARS)}…` : text;
}

/** A component stack without the empty first line React starts it with. */
function componentStackOf(info) {
  const stack = typeof info?.componentStack === 'string' ? info.componentStack.replace(/^\s*\n/, '') : '';
  return stack.trim() ? stack : null;
}

export class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { summary: null, copying: false, result: null };
    this.copy = this.copy.bind(this);
  }

  static getDerivedStateFromError(error) {
    noteBoundaryCatching(error);
    return { summary: errorSummary(error) };
  }

  componentDidCatch(error, info) {
    try {
      recordPageProblem({
        level: 'error',
        area: 'react',
        message: `The window stopped drawing: ${keptThrownText(error)}`,
        stack: componentStackOf(info),
      });
    } finally {
      noteBoundaryCatching(null);
    }
  }

  copy() {
    if (this.state.copying) return;
    this.setState({ copying: true, result: null });
    copyDiagnosticsAndConfirm().then((result) => {
      this.setState({ copying: false, result: result && typeof result.message === 'string' ? result : null });
    });
  }

  render() {
    const { summary, copying, result } = this.state;
    if (summary === null) return this.props.children;
    return (
      <div data-error-boundary="" className="h-screen w-screen flex items-center justify-center p-4 bg-vsc-panel text-vsc-fg">
        <div className="w-[480px] max-w-full flex flex-col gap-3 p-4 rounded-popover bg-vsc-widget border border-vsc-widget-border shadow-widget">
          <h1 className="text-ui font-semibold m-0">{ERROR_BOUNDARY_TITLE}</h1>
          <p data-error-summary="" className="m-0 font-mono text-code text-vsc-fg break-words">
            {summary}
          </p>
          <p className="m-0 text-ui text-vsc-muted">
            Copy Diagnostics puts a report of recent errors and app facts on the clipboard, with secrets, home folders,
            user names and the host name masked. Nothing is sent. Quit and reopen NexTerm to go on.
          </p>
          <div className="flex items-center gap-3">
            <button
              type="button"
              data-copy-diagnostics=""
              disabled={copying}
              onClick={this.copy}
              className="shrink-0 h-[26px] px-3 text-ui rounded-control transition-colors text-vsc-accent-fg bg-vsc-accent-solid hover:bg-vsc-accent-hover active:bg-vsc-accent-pressed disabled:opacity-50 disabled:cursor-default"
            >
              Copy Diagnostics
            </button>
            <p role="status" aria-live="polite" data-copy-status="" className="m-0 text-ui-sm text-vsc-muted">
              {result?.ok ? result.message : ''}
            </p>
          </div>
          {result && !result.ok ? (
            <p role="alert" data-copy-error="" className="m-0 text-ui-sm text-vsc-fg">
              {result.message}
            </p>
          ) : null}
        </div>
      </div>
    );
  }
}

export default ErrorBoundary;
