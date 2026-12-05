/**
 * The IME trace: what the keyboard, the IME and xterm did, key by key, for a
 * Korean input problem that only shows on the user's machine (Windows with
 * the Microsoft IME, T-20261205-073945-8a18).
 *
 * Off by default, and off again at every start: nothing is recorded until the
 * palette's Toggle IME Trace turns it on, and nothing is ever written to disk
 * or sent anywhere. Copy IME Trace puts it on the clipboard, as Copy Context
 * does, for the user to attach to a report by hand.
 *
 * Each terminal's capture listeners (on its container, ahead of xterm's own
 * on the helper textarea) record, while the trace is on:
 *   - keydown / keyup: `key`, `keyCode`, `isComposing`;
 *   - compositionstart / update / end: `data`;
 *   - beforeinput / input: `inputType`, `data`;
 *   - the textarea's focus and blur;
 *   - every `term.onData` chunk ('data'), the bytes sent to the program;
 *   - what the composition guard did (src/lib/imeCompositionGuard.js);
 * each with the textarea's value LENGTH and selection (never its text) and
 * xterm's composing flags, read inside a try (private state, read only, for
 * this diagnosis alone). The last IME_TRACE_LIMIT entries are kept.
 *
 * Masked always, on every platform, whether or not a password prompt is up
 * (Windows cannot tell NexTerm about one): letters, digits, symbols, space
 * and every other script are never recorded, only their count. In `data`
 * (composition, input, onData, the guard's) each such character becomes
 * IME_TRACE_MASK, one per character, so lengths and positions still line up.
 * A key that is a character (`a`, `2`, `!`) becomes IME_TRACE_MASK, and a
 * `keyCode` is kept only when it is on a list of keys that type nothing
 * (NON_CHARACTER_KEYCODES: 229, Backspace, Enter, the arrows, F-keys, …) or
 * the key is Hangul; any other is null. Only listed fields are recorded
 * (IME_TRACE_FIELDS); anything else a caller passes is dropped. Kept,
 * because the diagnosis needs them:
 *   - Hangul syllables and jamo (U+AC00–D7A3, U+1100–11FF, U+3130–318F,
 *     U+A960–A97F, U+D7B0–D7FF), and a Hangul key's letter keyCode. So
 *     Hangul typed in Korean mode, a password typed in Korean mode
 *     included, is recorded and can be mapped back to the keys (the human's
 *     decision Q5 of 2026-12-05: kept, and said so in the README, first in
 *     the palette's subtitle, in the turn-on toast (IME_TRACE_DISCLOSURE)
 *     and in WINDOWS_VERIFICATION V78);
 *   - C0 and C1 controls and DEL (`\x7f`, `\r`; Ctrl+letter's C0 byte too,
 *     so 0x01 says Ctrl+A); the export writes them as JSON escapes (`\r`,
 *     `\u001b`, and `\u007f` for DEL and `\u0085` for a C1, which
 *     JSON.stringify leaves raw), so none reaches the text as a raw byte;
 *   - a complete CSI or SS3 sequence that ends in a final byte xterm or
 *     NexTerm sends for a key or a reply (KEPT_FINALS: A B C D E F H P Q R S
 *     Z u ~ I O, and `$y` for DECRQM replies); a kitty (`CSI 99;5u`) or
 *     modifyOtherKeys (`CSI 27;5;99~`) key code naming a character is masked
 *     too, digit by digit, the kitty keypad's digits and operators included;
 *     Enter 13, Tab 9, Esc 27 and Backspace 127 stay readable. Any other
 *     sequence keeps its introducer only: its parameters, intermediates and
 *     final byte are masked as typed text. A sequence with a kept final
 *     keeps its parameters (`ESC[115~`, `ESC[115A`, SS3 `ESC O 115 u`): no
 *     key sends typed text that way, but pasted text that contains escape
 *     sequences does, and xterm sends a paste as it is, so the parameters of
 *     such a kept sequence stay in the trace;
 *   - named keys (`Backspace`, `Enter`, `Process`, `Shift`, arrows).
 * Even so, do not type a secret while the trace is on: its length and the
 * keys around it are still there.
 *
 * While the terminal asks for a password (`typingHidden`, macOS and Linux)
 * the masking is stronger still: data and onData bytes become `[hidden]`
 * with their length, Hangul included, and a printable key loses its key and
 * keyCode.
 *
 * Listeners cost one branch per event while it is off.
 */
import { copyAndConfirm } from './copyFeedback.js';
import { copyText } from './copyText.js';
import { useToastStore } from '../stores/toastStore.js';

/** How many entries are kept; older ones are dropped. */
export const IME_TRACE_LIMIT = 300;

/** What a masked value is replaced with while the terminal asks for a password. */
export const IME_TRACE_HIDDEN = '[hidden]';

/** What each masked character is replaced with, always. */
export const IME_TRACE_MASK = '•';

/** The palette's titles. */
export const TOGGLE_IME_TRACE_TITLE = 'Toggle IME Trace (Korean Input Diagnosis)';
export const COPY_IME_TRACE_TITLE = 'Copy IME Trace';

/**
 * What the trace keeps that matters for a password (decision Q5,
 * 2026-12-05): Hangul typed in Korean mode is recorded, a password typed in
 * Korean mode included, and can be mapped back to the keys. It leads the
 * palette's subtitle and the toast that says the trace is on.
 */
export const IME_TRACE_DISCLOSURE = 'Records Hangul, passwords too: use English for them';

/**
 * What Toggle IME Trace says in the palette, before the user turns it on.
 * The palette draws a subtitle on one line, cut with an ellipsis where the
 * row ends, and the title gives up room in proportion: measured in headless
 * Chromium with the app's CSS (600px palette, and 590px for a 10px
 * scrollbar), 65 to 75 characters of this text are on screen, so the
 * disclosure (its first 51) always is. Keep it first and the text short.
 */
export const TOGGLE_IME_TRACE_SUBTITLE = `${IME_TRACE_DISCLOSURE}. Letters, digits and symbols are masked; off by default, never saved or sent`;

/** The toast when the trace turns on: the disclosure again, then what to do. */
export const IME_TRACE_ON_TOAST = `IME trace on. ${IME_TRACE_DISCLOSURE}. Reproduce the problem, then run Copy IME Trace`;

/** The error when there is no trace to copy. */
export const IME_TRACE_EMPTY = 'Not copied: the IME trace is empty — turn it on with Toggle IME Trace and reproduce the problem first';

let enabled = false;
let entries = [];
let dropped = 0;
let startedAt = 0;

const now = () => (typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now());

/** Per terminal: `{ hidden, tab }`, set by installImeTrace. */
const terminals = new WeakMap();

/** Whether the trace is recording. */
export function imeTraceEnabled() {
  return enabled;
}

/**
 * Turn the trace on or off. Turning it on starts a new trace (the old one is
 * dropped); turning it off keeps what was recorded, for Copy IME Trace.
 */
export function setImeTraceEnabled(on) {
  const next = on === true;
  if (next && !enabled) {
    entries = [];
    dropped = 0;
    startedAt = now();
  }
  enabled = next;
  return enabled;
}

/** Drop what was recorded. */
export function clearImeTrace() {
  entries = [];
  dropped = 0;
}

/** A copy of what is recorded, oldest first. */
export function imeTraceEntries() {
  return entries.slice();
}

/** xterm's composing flags, read only and inside a try: `{ composing, sending }`, null each when unreadable. */
function xtermComposing(term) {
  try {
    const helper = term._core._compositionHelper;
    return { composing: helper._isComposing === true, sending: helper._isSendingComposition === true };
  } catch (_) {
    return { composing: null, sending: null };
  }
}

function textareaState(term) {
  try {
    const ta = term.textarea;
    if (!ta) return { len: null, selStart: null, selEnd: null };
    return { len: ta.value.length, selStart: ta.selectionStart, selEnd: ta.selectionEnd };
  } catch (_) {
    return { len: null, selStart: null, selEnd: null };
  }
}

/* ---- Always: every character the diagnosis does not need, on every platform ---- */

const HANGUL = [
  [0xac00, 0xd7a3], // syllables
  [0x1100, 0x11ff], // jamo
  [0x3130, 0x318f], // compatibility jamo (what a keyup's key says)
  [0xa960, 0xa97f], // jamo extended-A
  [0xd7b0, 0xd7ff], // jamo extended-B
];
const isHangul = (cp) => HANGUL.some(([from, to]) => cp >= from && cp <= to);

/** C0, DEL and C1. */
const isControl = (cp) => cp <= 0x1f || (cp >= 0x7f && cp <= 0x9f);

/**
 * Kitty's functional keys (F13, media, modifiers, the keypad's navigation)
 * are numbered in the private use area. The keypad keys that type a
 * character are not kept: KP_0–KP_9 (57399–57408) and KP_DECIMAL, DIVIDE,
 * MULTIPLY, SUBTRACT, ADD, EQUAL, SEPARATOR (57409–57416 bar KP_ENTER 57414).
 */
const isKittyFunctional = (cp) => cp >= 0xe000 && cp <= 0xf8ff && !(cp >= 57399 && cp <= 57416 && cp !== 57414);

/**
 * The final bytes of the sequences xterm and NexTerm send for a key or a
 * reply: cursor keys and Home/End (A–D, E, F, H), F1–F4 (P–S), Shift+Tab (Z),
 * kitty (u), `~` keys and modifyOtherKeys, the cursor position report (R),
 * focus reports (I, O). DECRQM's reply ends in `$y`.
 */
const KEPT_FINALS = new Set(['A', 'B', 'C', 'D', 'E', 'F', 'H', 'P', 'Q', 'R', 'S', 'Z', 'u', '~', 'I', 'O']);
const keptSequence = (intermediates, final) => (intermediates === '' && KEPT_FINALS.has(final)) || (intermediates === '$' && final === 'y');

/** A decimal key code in a kitty or modifyOtherKeys sequence, masked digit by digit when it names a character. */
function maskKeyCode(code) {
  if (!/^\d+$/.test(code)) return code;
  const cp = Number(code);
  if (isControl(cp) || isHangul(cp) || isKittyFunctional(cp)) return code;
  return IME_TRACE_MASK.repeat(code.length);
}

/**
 * A CSI's parameters with the key codes that name a character masked:
 * kitty's `CSI key[:alternates] ; mods[:event] ; text[:text] u` (fields 1 and
 * 3) and modifyOtherKeys' `CSI 27 ; mods ; key ~` (field 3). A private marker
 * (`CSI ? 1 u`, the kitty flags reply) is not a key.
 */
function maskCsiParams(params, final) {
  if (/^[<=>?]/.test(params)) return params;
  const fields = params.split(';');
  const subfields = (i) => {
    if (fields[i] !== undefined) fields[i] = fields[i].split(':').map(maskKeyCode).join(':');
  };
  if (final === 'u') {
    subfields(0);
    subfields(2);
  } else if (final === '~' && fields[0] === '27' && fields.length >= 3) {
    subfields(2);
  }
  return fields.join(';');
}

/**
 * The CSI or SS3 sequence whose parameters start at `start`: parameter bytes
 * 0x30–0x3F, intermediates 0x20–0x2F, a final byte 0x40–0x7E. Returns
 * `{ end (exclusive), paramsEnd }`, or null when it is not complete in `cps`,
 * so that a lone Alt+`[` or Alt+`O` (`ESC [`, `ESC O`) is masked as typed text.
 */
function sequenceAt(cps, start) {
  let i = start;
  while (i < cps.length && cps[i] >= '\x30' && cps[i] <= '\x3f') i += 1;
  const paramsEnd = i;
  while (i < cps.length && cps[i] >= '\x20' && cps[i] <= '\x2f') i += 1;
  return i < cps.length && cps[i] >= '\x40' && cps[i] <= '\x7e' ? { end: i + 1, paramsEnd } : null;
}

/**
 * `text` with every character the diagnosis does not need replaced by
 * IME_TRACE_MASK, one per character (so the count is kept): Hangul, controls
 * and complete CSI/SS3 sequences with a kept final stay as they are, bar the
 * key codes maskCsiParams masks. Another sequence keeps its introducer; the
 * rest of it is masked like typed text.
 */
export function maskImeTraceText(text) {
  if (typeof text !== 'string') return text;
  const cps = Array.from(text);
  let out = '';
  let i = 0;
  while (i < cps.length) {
    const ch = cps[i];
    // The introducer: ESC [ or C1 CSI; ESC O (SS3). Then where its parameters start.
    const csi = (ch === '\x1b' && cps[i + 1] === '[') ? 2 : ch === '\x9b' ? 1 : 0;
    const ss3 = ch === '\x1b' && cps[i + 1] === 'O' ? 2 : 0;
    const introducer = csi || ss3;
    const seq = introducer ? sequenceAt(cps, i + introducer) : null;
    if (seq) {
      const params = cps.slice(i + introducer, seq.paramsEnd).join('');
      const intermediates = cps.slice(seq.paramsEnd, seq.end - 1).join('');
      const final = cps[seq.end - 1];
      out += cps.slice(i, i + introducer).join('');
      i += introducer;
      if (keptSequence(intermediates, final)) {
        out += (csi ? maskCsiParams(params, final) : params) + intermediates + final;
        i = seq.end;
      }
      // Not a sequence NexTerm sends: what follows the introducer is masked as typed text.
      continue;
    }
    const cp = ch.codePointAt(0);
    out += isControl(cp) || isHangul(cp) ? ch : IME_TRACE_MASK;
    i += 1;
  }
  return out;
}

/** A named key ('Backspace', 'Process', 'ArrowLeft', 'F5', 'HangulMode') says nothing typed. */
const named = (key) => typeof key === 'string' && /^[A-Z][A-Za-z0-9]+$/.test(key);

/** A key that is Hangul alone ('ㅎ') says no more than the composition shows. */
const hangulKey = (key) => typeof key === 'string' && key.length > 0 && Array.from(key).every((c) => isHangul(c.codePointAt(0)));

/**
 * keyCodes of keys that type nothing, the only ones kept beside a key that is
 * not Hangul: Cancel, Backspace, Tab, Clear, Enter, Shift, Ctrl, Alt, Pause,
 * CapsLock, the IME keys (한/영 21, Junja, Final, 한자 25, convert, nonconvert,
 * accept, mode change), Esc, PageUp to Down arrow, Select, Print, Execute,
 * PrintScreen, Insert, Delete, Help, the Windows and menu keys, Sleep,
 * F1–F24, NumLock, ScrollLock, the browser and media keys, and 229 (a key the
 * IME took). Anything else (letters, digits, space, the keypad's digits and
 * operators, punctuation, OEM keys such as 223 and 226, 0) is null.
 */
const NON_CHARACTER_KEYCODES = new Set([
  3, 8, 9, 12, 13, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31,
  33, 34, 35, 36, 37, 38, 39, 40, 41, 42, 43, 44, 45, 46, 47, 91, 92, 93, 95,
  ...Array.from({ length: 24 }, (_, n) => 112 + n),
  144, 145,
  ...Array.from({ length: 18 }, (_, n) => 166 + n),
  229,
]);

/** A key that is not named and not Hangul, masked character by character. */
const maskKey = (key) =>
  typeof key !== 'string' || named(key) ? key : Array.from(key).map((c) => (isHangul(c.codePointAt(0)) ? c : IME_TRACE_MASK)).join('');

/** The only fields an entry keeps; any other a caller passes is dropped, never exported. */
export const IME_TRACE_FIELDS = ['kind', 'action', 'inputType', 'isComposing', 'key', 'keyCode', 'data'];

/** The masking applied to every entry, whatever the platform and whether or not a password prompt is up. */
function maskAlways(entry) {
  const out = {};
  for (const field of IME_TRACE_FIELDS) if (field in entry) out[field] = entry[field];
  if ('data' in out) out.data = maskImeTraceText(out.data);
  if ('key' in out) out.key = maskKey(out.key);
  if ('keyCode' in out && out.keyCode !== null && out.keyCode !== undefined) {
    const kept = typeof out.keyCode === 'number' && (NON_CHARACTER_KEYCODES.has(out.keyCode) || hangulKey(entry.key));
    if (!kept) out.keyCode = null;
  }
  return out;
}

/* ---- While the terminal asks for a password (typingHidden): stronger, on top ---- */

const masked = (value) => (typeof value === 'string' ? `${IME_TRACE_HIDDEN}(${Array.from(value).length})` : value);

/** A printable key ('a', 'ㅎ', '1') says what was typed; named keys ('Backspace', 'Process') do not. */
const printable = (key) => typeof key === 'string' && Array.from(key).length === 1;

function mask(entry) {
  const out = { ...entry };
  if ('data' in out) out.data = masked(out.data);
  if (printable(out.key)) {
    out.key = IME_TRACE_HIDDEN;
    out.keyCode = null;
  }
  return out;
}

/**
 * Record `entry` (`{ kind, … }`) for `term`, with the textarea's length and
 * selection and xterm's composing flags. Nothing while the trace is off.
 */
export function recordImeTrace(term, entry) {
  if (!enabled || !entry) return;
  const options = terminals.get(term) ?? {};
  let hidden = false;
  try {
    hidden = Boolean(options.hidden?.());
  } catch (_) {
    hidden = false;
  }
  // Masked always; while a password prompt is up, more strongly on top.
  const always = maskAlways(entry);
  const record = {
    t: Math.round((now() - startedAt) * 10) / 10,
    tab: options.tab ?? null,
    ...(hidden ? mask(always) : always),
    ...textareaState(term),
    xterm: xtermComposing(term),
  };
  if (hidden) record.hidden = true;
  entries.push(record);
  if (entries.length > IME_TRACE_LIMIT) {
    const over = entries.length - IME_TRACE_LIMIT;
    entries.splice(0, over);
    dropped += over;
  }
}

/**
 * JSON.stringify escapes C0, the quote and the backslash only: DEL and C1
 * (U+007F–U+009F) would reach the text as raw bytes, which look like nothing
 * once pasted. Written as `\u00XX`, still valid JSON.
 */
const escapeDelAndC1 = (json) => json.replace(/[\u007f-\u009f]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);

/** The trace as text: a header, then one JSON object per line, oldest first. */
export function imeTraceText({ platform = globalThis.navigator?.platform ?? null, userAgent = globalThis.navigator?.userAgent ?? null } = {}) {
  const header = [
    `# NexTerm IME trace: ${entries.length} entries${dropped ? `, ${dropped} older dropped` : ''} (limit ${IME_TRACE_LIMIT}), trace ${enabled ? 'on' : 'off'}`,
    `# platform: ${platform ?? 'unknown'}`,
    `# userAgent: ${userAgent ?? 'unknown'}`,
    '# t: ms since the trace was turned on; len/selStart/selEnd: the textarea (its text is never recorded); xterm: its composing flags',
    `# masked: letters, digits, symbols, space and other scripts are ${IME_TRACE_MASK} (one per character, never recorded); Hangul (with a Hangul key's keyCode), controls (Ctrl+letter included), the escape sequences NexTerm sends and named keys are kept; ${IME_TRACE_HIDDEN}(n) at a password prompt`,
  ];
  return [...header, ...entries.map((e) => escapeDelAndC1(JSON.stringify(e)))].join('\n');
}

/** Toggle the trace and say so in a toast. Returns whether it is on now. */
export function toggleImeTraceAndConfirm() {
  const on = setImeTraceEnabled(!enabled);
  const text = on
    ? IME_TRACE_ON_TOAST
    : `IME trace off: ${entries.length} ${entries.length === 1 ? 'entry' : 'entries'} kept for Copy IME Trace`;
  try {
    useToastStore.getState().show({ kind: 'confirm', text });
  } catch (_) {
    // No toast store (a test): the state is what matters.
  }
  return on;
}

/**
 * Put the trace on the clipboard now (inside the Enter or click that asked,
 * see copyFeedback.js), and say so. With nothing recorded nothing is copied.
 */
export function copyImeTraceAndConfirm({ copy = copyText } = {}) {
  const text = entries.length === 0 ? '' : imeTraceText();
  const n = entries.length;
  return copyAndConfirm(text, `IME trace copied (${n} ${n === 1 ? 'entry' : 'entries'})`, { copy, nothing: IME_TRACE_EMPTY });
}

const EVENTS = ['keydown', 'keyup', 'compositionstart', 'compositionupdate', 'compositionend', 'beforeinput', 'input', 'focus', 'blur'];

function describe(e) {
  switch (e.type) {
    case 'keydown':
    case 'keyup':
      return { kind: e.type, key: e.key, keyCode: e.keyCode, isComposing: e.isComposing };
    case 'compositionstart':
    case 'compositionupdate':
    case 'compositionend':
      return { kind: e.type, data: e.data ?? null };
    case 'beforeinput':
    case 'input':
      return { kind: e.type, inputType: e.inputType ?? null, data: e.data ?? null, isComposing: e.isComposing };
    default:
      return { kind: e.type };
  }
}

/** The DOM side, as an xterm addon so it is disposed with its terminal. */
class ImeTraceAddon {
  constructor(container) {
    this._container = container;
    this._removers = [];
  }

  activate(term) {
    const fromTextarea = (e) => Boolean(e?.target) && e.target === term.textarea;
    for (const type of EVENTS) {
      const handler = (e) => {
        if (!enabled || !fromTextarea(e)) return;
        recordImeTrace(term, describe(e));
      };
      this._container.addEventListener(type, handler, true);
      this._removers.push(() => this._container.removeEventListener(type, handler, true));
    }
    const data = term.onData?.((d) => {
      if (enabled) recordImeTrace(term, { kind: 'data', data: d });
    });
    if (data) this._removers.push(() => data.dispose());
  }

  dispose() {
    for (const remove of this._removers.splice(0)) remove();
  }
}

/**
 * Install the trace's listeners on a terminal, right after
 * `term.open(container)` and before the IME bindings, so it hears every
 * event they might keep from xterm. `hidden()` says whether the terminal is
 * asking for a password now; `tab` labels its entries.
 */
export function installImeTrace(term, container, { hidden = () => false, tab = null } = {}) {
  if (!term || !container) return null;
  if (terminals.has(term)) return terminals.get(term).addon;
  const addon = new ImeTraceAddon(container);
  terminals.set(term, { hidden, tab, addon });
  term.loadAddon(addon);
  return addon;
}

export default {
  IME_TRACE_LIMIT,
  imeTraceEnabled,
  setImeTraceEnabled,
  clearImeTrace,
  imeTraceEntries,
  recordImeTrace,
  imeTraceText,
  toggleImeTraceAndConfirm,
  copyImeTraceAndConfirm,
  installImeTrace,
};
