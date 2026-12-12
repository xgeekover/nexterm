/**
 * A pointer press on a split divider leaves it focused; this lets it go, and
 * gives the keyboard back to what had it before the press.
 *
 * react-resizable-panels v4 focuses a separator from its own capture
 * pointerdown on the document (`element.focus({ focusVisible: false })`)
 * whenever a press lands in a separator's hit area, and nothing blurs it
 * afterwards. A focused separator reports `data-separator="focus"` instead of
 * `"hover"`, so from the first drag on only the line's own 1px turned violet
 * under the pointer, not the 10px hit area around it (the "stuck" highlight).
 *
 * The rule: when a press ends, the separator that this press focused is
 * blurred, and no other. `installSeparatorFocusRelease(doc)` adds three
 * capture listeners:
 *
 * - `pointerdown` on the window (`doc.defaultView`) remembers
 *   `doc.activeElement`, the focus before the press. Window capture runs
 *   before every listener on the document, so before the library's focus,
 *   and before the engine's own focus on mousedown.
 * - `pointerup` and `pointercancel` on the document: if `doc.activeElement`
 *   is a separator and is not the element focused before the press, its
 *   `blur()` is called, back to `"hover"`/`"inactive"`. Then the press is
 *   forgotten.
 *
 * So a separator focused by Tab keeps its 3px ring and its arrow keys when a
 * press that moves no focus (a menu item, a Dismiss) ends somewhere else, and
 * when a press on it ends (a drag of a divider the user tabbed to: they chose
 * keyboard focus). This asks nothing of the engine: it does not depend on
 * `:focus-visible`, or on the engine honouring `focusVisible: false`.
 *
 * After the blur, the keyboard goes back to the element focused before the
 * press (follow-up item 5, review-c3 R5): the user typing in a terminal who
 * drags a divider keeps typing into that terminal, where a bare blur left
 * the keys on the page body until the next click. It is focused with
 * `preventScroll`, and only if it is still in the document (`isConnected`:
 * the pane it was in may have closed during the drag), is not the body, is
 * not a separator (a divider tabbed to, then another one dragged: the drag
 * moved the keyboard off the first) and is not a BUTTON (a button keeps
 * focus only from its own click, not as a place to type). Otherwise, or if
 * something else took the focus as the separator let it go, focus stays where
 * the blur left it, as before. The check is written out here, not taken from
 * the workspace focus helpers, so that this module still names no DOM global
 * and imports nothing that does.
 *
 * Every press is armed, whatever the button (review-c3 R1). The library
 * focuses for the main button only, but an engine may focus the separator
 * (a tabIndex=0 div) natively on a right or middle mousedown; whether
 * WKWebView and WebView2 do is not verified (docs/guide/terminals-panes-and-groups.md H29, WINDOWS_VERIFICATION
 * V81). A filter on the button protected nothing: a separator focused before
 * the press is never blurred, and a press that focuses none blurs none.
 *
 * Presses are counted per `pointerId` (review-c3 R2), so a second finger is
 * part of the same gesture, not a new one. The focus before is taken at the
 * first pointerdown while no pointer is counted, and a later pointer never
 * overwrites it (by then the library has focused the separator). The rule
 * runs when the last counted pointer lifts or is cancelled; while another
 * pointer is still down the drag goes on, and nothing is blurred. An event
 * without a `pointerId` (an old engine, a test's fake) counts as one
 * anonymous pointer. A pointer whose end never reached us is dropped when it
 * goes down again, and a primary pointer going down drops every counted
 * pointer of its type (only the first pointer of a type is primary), so a
 * lost end cannot hold the rule off for good.
 *
 * The blur waits for the release rather than happening on the focus: the
 * library is starting a drag then, and the drag ends on the release (or on a
 * cancel, when the engine takes the pointer over).
 *
 * A document with no window (`defaultView` null) gets its pointerdown on the
 * document instead. There it runs in registration order with the library's:
 * installed before the library it still sees the focus before the press;
 * installed after it, a pressed separator already counts as focused before,
 * and is kept focused (the stuck highlight, never a lost keyboard focus).
 *
 * Nothing here touches a DOM global: the document is passed in (PanelLayout
 * passes `document` from an effect), and the window is the document's own,
 * so a test hands it a fake one.
 */

/** What the library puts on every separator, in every state. */
export const SEPARATOR_SELECTOR = '[data-separator]';

/** The key a press is counted under when its event has no `pointerId`. */
const NO_POINTER_ID = 'no pointerId';

const pointerIdOf = (event) => (event && typeof event.pointerId === 'number' ? event.pointerId : NO_POINTER_ID);

/**
 * Whether the keyboard may go back to `el`, focused before a press whose
 * separator was just blurred: still in the document, not the body, not a
 * separator, not a button, and nothing else took the focus meanwhile.
 */
function mayRefocus(doc, el) {
  if (!el || el === doc.body || el.isConnected !== true) return false;
  if (typeof el.focus !== 'function' || typeof el.matches !== 'function') return false;
  if (el.matches(SEPARATOR_SELECTOR)) return false;
  if (String(el.tagName ?? '').toUpperCase() === 'BUTTON') return false;
  const now = doc.activeElement;
  return !now || now === doc.body;
}

/**
 * Blurs, when a pointer press ends, the separator that press focused, and
 * focuses again what had focus before it.
 *
 * @param {Document | { addEventListener: Function, removeEventListener: Function, activeElement?: Element | null, body?: Element | null, defaultView?: { addEventListener: Function, removeEventListener: Function } | null } | null | undefined} doc
 * @returns {() => void} removes the listeners again; calling it twice is harmless.
 */
export function installSeparatorFocusRelease(doc) {
  if (!doc || typeof doc.addEventListener !== 'function') return () => {};
  const view = doc.defaultView;
  const pressTarget = view && typeof view.addEventListener === 'function' ? view : doc;

  // The pointers down in the gesture under way (pointerId -> pointerType),
  // and what had focus before its first press.
  const pressing = new Map();
  let focusedBefore = null;

  const onPointerDown = (event) => {
    const id = pointerIdOf(event);
    const type = event?.pointerType;
    // Counted as down already: its end never reached us. And a primary
    // pointer goes down only when no other pointer of its type is down.
    pressing.delete(id);
    if (event?.isPrimary === true) {
      for (const [other, otherType] of pressing) if (otherType === type) pressing.delete(other);
    }
    if (pressing.size === 0) focusedBefore = doc.activeElement ?? null;
    pressing.set(id, type);
  };

  const onPressEnd = (event) => {
    if (!pressing.delete(pointerIdOf(event))) return;
    // Another pointer of the gesture is still down: the drag goes on.
    if (pressing.size > 0) return;
    const before = focusedBefore;
    focusedBefore = null;
    const active = doc.activeElement;
    // Focused before the press (Tab, then a press anywhere): not the press's to undo.
    if (!active || active === before) return;
    if (typeof active.matches !== 'function' || typeof active.blur !== 'function') return;
    if (!active.matches(SEPARATOR_SELECTOR)) return;
    active.blur();
    if (mayRefocus(doc, before)) before.focus({ preventScroll: true });
  };

  pressTarget.addEventListener('pointerdown', onPointerDown, true);
  doc.addEventListener('pointerup', onPressEnd, true);
  doc.addEventListener('pointercancel', onPressEnd, true);
  let installed = true;
  return () => {
    if (!installed) return;
    installed = false;
    pressing.clear();
    focusedBefore = null;
    pressTarget.removeEventListener('pointerdown', onPointerDown, true);
    doc.removeEventListener('pointerup', onPressEnd, true);
    doc.removeEventListener('pointercancel', onPressEnd, true);
  };
}
