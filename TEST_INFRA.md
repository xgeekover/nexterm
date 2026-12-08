# How NexTerm is tested

A lint pass and four suites, run in this order:

```sh
npm run lint
cd src-tauri && cargo test && cd ..
node tests/e2e/runner.js
node tests/adversarial/runner.js
node tests/render/runner.js
```

The order matters — see [The fixtures](#the-fixtures) below.

| Suite | Cases | What it is for |
| --- | --- | --- |
| `cargo test` (`src-tauri/`) | 105 | The backend against the real machine: PTYs, real shells, the real filesystem, OSC parsing, path confinement, the native menu |
| `tests/e2e/` | 44 | The app's own stores and flows, through the browser IPC mock |
| `tests/adversarial/` | 430 | Everything that has ever gone wrong, plus the invariants that keep it from going wrong again |
| `tests/render/` | 16 | Whether the app DRAWS — the only suite that mounts a component |

Counts are what the suites reported on macOS at the time of writing; they are
here to make a large discrepancy obvious, not to be kept to the digit.

## The two nets nothing else provides

**`npm run lint` is not a style check.** Three rules are there because each one
caught a real bug:

| rule | the bug |
| --- | --- |
| `no-undef` | `GroupSwitcher` read the `tabs` binding of a DIFFERENT component in the same file; `FileExplorer` used `cn` without importing it. Both built cleanly, passed every suite, and took the whole React tree down on sight. |
| `react/no-unstable-nested-components` | a component declared inside another's render is a new type every render, so React remounts it — and a real click needs mousedown and mouseup on the SAME element. The buttons rendered perfectly and did nothing; a scripted `.click()` still worked, which is why no test noticed. |
| `react-hooks/rules-of-hooks` | not yet, but a conditional hook reorders state between renders and the symptom is nonsense somewhere else. |

Formatting rules are deliberately absent, so a lint failure always means
something is actually wrong. `--max-warnings 3` is a ratchet over the three
hook-dependency advisories that predate the config; it stops them growing.

**`tests/render/` is the only suite that mounts a component.** Node cannot
parse JSX, which is the whole reason this did not exist: `tests/render/
jsxLoader.mjs` transforms it with esbuild (already present via Vite) and stubs
`@xterm/*`, which touches a canvas at import time. Cases are STATES, not
components — a component rendered with no props proves very little, while
putting the stores into a state a user reaches and rendering the whole tree is
what catches the empty-state and split-pane branches that a smoke-open never
touches. `renderToString` runs each body but no effects, which is the right
depth; effects need the real backend, and that is what driving the app is for.

Both nets were checked by REINTRODUCING the `GroupSwitcher` bug: lint reported
`'tabs' is not defined`, and all twelve render cases failed.

## What each suite can and cannot tell you

**`cargo test` is the only suite that touches the real machine.** It spawns
real shells, opens real PTYs and reads real directories, so it behaves
differently on each platform — ConPTY is not a unix pty, and
`C:\Users\me\project\src` is not a path that any `/`-shaped assumption
survives. Some cases are `#[cfg(unix)]` or `#[cfg(windows)]`, so the totals
differ per platform by design.

**The JS suites run against `BrowserMockBridge`** (`src/lib/ipc.js`), an
in-memory stand-in for the Rust backend. There is no real PTY and no real
filesystem. That makes them fast and deterministic, and it means **a JS suite
passing tells you nothing about the platform it ran on** — with one exception,
below.

When the mock and the real backend disagree, the mock wins the test and the
user loses. That has happened twice and both times the mock was the bug:
`fs_read_dir` returned a flat list where the backend nests, and `pty_write`
emitted `pty-exit` after every command where the backend emits
`pty-command-done`. **If you change the mock, check it against
`src-tauri/src/` first.**

**And there is a third thing neither suite can see: what the app looks like.**
A window drawn twice, a thread that is busy rather than wrong, a console that
opens for a hundredth of a second — none of these returns an error, and all
three shipped on Windows with every job on every platform green. Two partial
answers live in the source: tests that read the dispatch back out of
`commands/fs.rs` and scan the backend for a `Command::new` without
`CREATE_NO_WINDOW`, because those properties are decided by one word in an
attribute that no runtime assertion can reach. The rest is checked by hand,
against a written list — see
[WINDOWS_VERIFICATION.md](WINDOWS_VERIFICATION.md).

## The fixtures

`cargo test` writes `tests/fixtures/backend-tree.json`: what `fs_read_dir`
actually returned for a directory tree that really exists, on the platform the
tests just ran on. `tests/adversarial/backend_tree_contract.test.js` reads
those exact bytes back and pushes them through the real explorer code.

That pair is the one place a JS suite says something about the platform: run on
Windows, it shows that a Windows filesystem listing produces explorer rows. It
exists because the explorer rendered **empty on Windows for two releases** —
the Rust tests ran only on Linux and the JS tests fed themselves hand-written
paths. Neither half was wrong on its own; nothing checked them against each
other.

`cargo test` writes `tests/fixtures/menu-accelerators.json` the same way — the
accelerator `src-tauri/src/menu.rs` gives each menu item on this platform.
`tests/adversarial/native_menu.test.js` checks that what the frontend computes
from the default keybindings is exactly that, item for item. The two halves are
in different languages and either one can be edited alone, and the symptom of
drift is a menu that shows one key at launch and another a moment later, once
the frontend pushes its own down.

`cargo test` also writes `tests/fixtures/agent-history.json`: a set of
scenarios run against the real agent session history
(`src-tauri/src/agent_history.rs`). Each scenario records the commands, what
each returned, the file's bytes after each one, and the `.bad-*` copies it
moved aside. The scenarios cover the 200-entry cap, the 1 MiB size cap, moving
damaged files aside (keep 3), refusing a newer version, and clear deleting the
copies. They also cover every refusal case of the Rust unit test, both as a
write and inside an otherwise valid file (dropped on read), and the text
`JSON.parse` reads but serde_json does not (an escaped lone surrogate, nesting
past 128 levels, `-0`). `tests/adversarial/agent_history_contract.test.js`
(AH-*) replays each scenario against the browser mock's `agent_history_*`
commands (`src/lib/ipc.js`) and requires the same results, the same bytes and
the same copies. AH-02 checks that the scenarios the frontend relies on are
present. Change one side and the replay fails until the other side matches.
One difference is known and accepted: the backend refuses a time or version
written as `5.0` or `1e3`, which the mock cannot tell from `5` and `1000`
(see the note above `MOCK_AGENT_HISTORY_KEY` in `src/lib/ipc.js`).

The fixtures are gitignored: they are per-platform output, not source. Run the
JS suites without them and those cases report `SKIPPED`, never `passed`. In CI
they fail outright, because there `cargo test` always runs first and a missing
fixture means the contract went unchecked.

## Skipped is not passed

The harness (`tests/e2e/harness/testFramework.js`) has `skip(reason)`. A case
that cannot run calls it, and both runners print

```
○ BT-01: … — SKIPPED: no tests/fixtures/backend-tree.json
Skipped:  5   <- checked nothing
```

This exists because four cases used to begin `if (!available) return;` and an
early return counted as `passed`: with no fixture the suite reported 276/276
and had verified none of it. **Never return early to avoid a failure.** Either
the case can run, or it says out loud that it did not.

## `tests/e2e/` — the app's flows

Four tiers, by intent rather than by feature:

```
tier1-features/      one feature at a time: terminal, editor, explorer, palette, theme
tier2-boundary/      empty input, non-zero exits, huge output, missing files, clamped sizes
tier3-combinations/  two features meeting: edit → save → run, palette → editor → save-all
tier4-scenarios/     a whole user journey end to end
```

```sh
node tests/e2e/runner.js --tier=1        # or -t 1
node tests/e2e/runner.js --filter="palette"
node tests/e2e/runner.js --bail --verbose
node tests/e2e/runner.js --help
```

`tests/e2e/harness/appEnvironment.js` is a **façade over the real stores**
(`useTerminalStore`, `useEditorStore`, `useSettingsStore`) and the real mock
bridge — not a re-implementation. It used to be one, and deleting
`src/stores/terminalStore.js` outright left the whole suite green. Tabs and
blocks are handed out as live views that re-read the store by id, because the
stores update immutably while the tests hold a reference and read it after
awaiting.

## `tests/adversarial/` — the regression net

One file per defect or invariant, registered in `tests/adversarial/runner.js`.
The suites share one process and one set of module singletons, so:

- **Register a new file at the end of `runner.js`**, and finish it with a
  teardown case that puts the store back the way the next suite expects.
- **Do not swap `globalThis.localStorage` at module scope.** With top-level
  `await`, a module that yields mid-evaluation comes back to find another file
  has replaced the global underneath it — that broke the terminal-groups suite
  twice. Borrow it inside `beforeEach` and hand it back.
- **Do not `import()` a store from inside a test body.** You get a different
  module instance from the one the app is using, with an empty state, and the
  test then measures nothing.

### WebGL renderers: the rule, the engine model and the built app

Four files cover when a terminal holds a WebGL renderer, including the
release of one hidden for 5 minutes (B10-A):

- **`webgl_lifecycle.test.js`** (GL-01..GL-37) holds the pure rules of
  `src/lib/webglLifecycle.js`. These are the cap of 16 contexts, loss and
  backoff, and the synchronous create on show. GL-29..GL-37 are the
  5-minute rule: `GPU_HIDDEN_RELEASE_MS` is 300000. A terminal hidden T − 1
  ms keeps its renderer and one hidden T releases it. An attached terminal
  is never released. A missing `hiddenSince` keeps the renderer, and so
  does a recent one, which is the flapping case. Aged ones are the room
  before the cap. `releaseAt` is independent of `retryAt`. An aged terminal
  shown in the same pass is not released. An aged and lost one is released
  without a create.
- **`webgl_engine_model.test.js`** (WM-01..WM-16, each on webkit and
  chromium) runs the real registry against a model of the engines.
  WebKit's released contexts keep their slots until GC. Time is fake
  (`webgl/harness.js`, with `app.wait` for minutes without frames).
  WM-12..WM-16 cover these cases:
  - release at T by the timer alone, and none at T − 1 s;
  - flapping, which releases nothing and makes nothing;
  - 20 switches among aged tabs beside an idle pane, with one context per
    first show and none on screen evicted;
  - group switches after aging;
  - 20 terminals through one pane past the cap.
- **`webgl_hidden_release_headless.test.js`** (HR-00..HR-99) runs the built
  `dist/` with `?debug` in agent-browser's Chromium, where WebGL is live.
  The rule is run through `window.__nexterm.lab.ageHidden`.
  - 20 group switches within T make and release nothing.
  - Aging releases every hidden renderer (`releasedHidden`), and the lab's
    own release then finds none.
  - 20 switches after aging make one context per aged terminal's first show
    and none after.
  - A released terminal shown again keeps its columns and rows, its new
    renderer's grid equals that size, and no `pty_resize` is sent for its
    session.
  - Its ink sample, taken with `gl.readPixels` right after the lab draws it,
    is within 5 % of the one taken before the release.
  - Its markers and decorations are unchanged.

  agent-browser runs without the attach variables, through `openHarness`'s
  opt-in `env`. The file skips without agent-browser, a build, a global
  WebSocket or live WebGL.
- **`atlas_repair.test.js`** covers the shared glyph atlas.

None of these is WKWebView or WebView2. README H24 and
WINDOWS_VERIFICATION.md V77 are the human checks on the real engines.

### Quoting checked through real shells

`project_commands.test.js` does not take its own word for how a value is
quoted for a project command (README *Run a folder's own commands*). PC-24 to
PC-30 and PC-40 hand every value of a table — spaces, quotes, `$`, `%`, `!`,
backslashes, Hangul, emoji — through each shell found on the machine, as
`node -e … <index> <quoted value>`, and compare what node received with what
was typed: sh, bash and zsh here and on macOS CI, fish and zsh on Ubuntu CI
(installed by the workflow for this), cmd (`cmd /d /s /c`), Windows PowerShell
5.1 and PowerShell 7 (`-EncodedCommand`) and Git Bash on Windows CI. node
writes what it got to a file rather than to its output, because Windows
PowerShell re-encodes a program's output in the console code page. Which
values each shell refuses is a fixed list per shell, so a quoting that refused
everything cannot pass. These run a shell with `-c`, where history expansion
is off: what only an interactive prompt does (`!!`, `!"`, `^a^b`) is checked
by reading the command line instead (PC-38), and was measured once through a
pty.

### The previews: the mock, the worker, the built app and a browser

The image and Markdown previews (README *Image and Markdown previews*) are
checked at five levels, each covering what the one before it cannot:

- `image_preview` and `markdown_preview` test the pure modules
  (`imagePreview.js`, `markdownPreview.js`). The mock's `fs_read_image`
  is held to the backend's shape and words.
- `editor_preview_tabs` tests the store (preview tabs never dirty, saved or
  modelled), and `markdown_preview_live` tests the 300 ms live update, the
  image cache and the palette command, on a fake clock.
- `markdown_render_worker` tests the worker pipeline. The client's 5 s limit
  is tested against a fake worker, a fake clock and a real worker thread.
  MW-60 and MW-61 test the drawing cap of 100,000 elements.
  MW-40 checks that only the worker imports the parser. MW-50 builds the
  worker with Vite inside the test and loads the output in a worker-only
  scope with no `document`, so the worker chunk is checked with no `dist/`
  and no scratch build.
- `markdown_preview_mounted` mounts the component against a fake worker:
  the external-link confirmation, file links, anchors, and images read 4 at
  a time. MV-12 checks the window's own count of an answer past the cap.
  `markdown_preview_live` ML-11 holds image reads while changes on disk
  restart the preview, and checks that no more than 4 are out at once and
  never two of one path. ML-12 records every image box written while one
  image changes on disk, and checks that the others never become one, not
  for a frame; ML-13 and ML-14 check that a folder's change asks the sizes
  again and reads only an image whose size changed. ML-15 answers a read with
  more bytes than the size said and checks that the image it pushes past
  50 MB is a box; ML-16 checks that a picture the plan leaves out is read
  again before it is drawn again, and that its over-budget box keeps its
  reason while an earlier size is asked. ML-17 answers a held read in the
  same tick as a second change of its image, or of its folder, before the
  preview's round stops, and checks that the answer is not kept: the image
  is sized again, read again and drawn new; it also checks that a plan short
  of a forgotten size prunes no picture. ML-18 checks that an image a grown
  read lets back under 50 MB is read and drawn in the same round. ML-19
  answers a grown read while another image's size is still to come and
  checks that only its size is kept, not its picture: it is read again once
  every size is in. ML-21 answers, in that window, the read of an image the
  last full plan left out, and checks that its picture is not kept: it is
  read again once a plan lets it back in. ML-22 checks that a round whose
  size answers come after a change on disk forgot another size plans and
  reads nothing. The rule they check: a picture is kept only while the last
  full plan reads it, none bigger than the size that plan counted, so what
  is kept never passes 50 MB. MP-15
  checks that whoever asked before a read was marked stale gets
  `{ status: 'stale' }`, never its answer. The render suite (RN-247 and later) draws every element and
  state with `renderToStaticMarkup`; RN-264 checks that only an SVG's image
  tab has *Open as Text*, in words.
- `editor_preview_tabs` EP-27 sends a folder's `modify`, as the watcher
  reports a rename: each preview under it has its size asked and, the file
  gone, is read once and *Deleted on disk*. EP-31 sends a folder's `modify`
  every 100 ms and checks that the file's own change still shows 300 ms
  after it, that the folder reads nothing, and that a file changed every
  100 ms shows within `PREVIEW_FOLLOW_MAX_MS`; EP-32 checks that a folder's
  change reads an image only when its size changed or it is gone. EP-34
  checks that a folder's look does nothing while a read of the file's own
  change waits; EP-35 that a refused image tab, with no size known, is read
  once per folder burst; EP-36 that a Markdown preview with its text tab
  open is read only after that tab closes; EP-37 that a tab closed or
  renamed while its look asks the size changes nothing and reads nothing.
  EP-33
  checks that *New File* opens a new `.svg` as text. EP-28 to
  EP-30 cover an SVG's text tab: `openFileAsText`, `openFileAt` with a line,
  a terminal link `path:line[:col]`, the session, Send to Agent, and the
  button clicked against the real store. MP-21 holds `sizeLabel`
  (`src/lib/sizeLabel.js`) to the backend's own table in
  `src-tauri/src/fs/mod.rs`.
- `preview_headless` is the only one that sees a browser. It serves the
  built app from `dist/`, once with the production CSP from
  `tauri.conf.json` as a response header and once with no CSP, in the
  Chromium agent-browser drives. A listener on another port counts what
  reaches it, and controls show that the listener and the hostile SVG are
  live. The suite also checks that the built `markdownWorker-*.js` comes
  from the page's own origin, and that it is stopped after 5 s.

`preview_headless` and `monaco_chunk` (MC-C1, MC-C2) read what `npm run
build` wrote to `dist/` (ignored by git), and skip, saying so, when there is
none. A `dist/` older than the sources tests the older code, so build first:

```sh
NODE_OPTIONS=--max-old-space-size=4096 npm run build
node tests/adversarial/runner.js
```

`preview_headless` serves `dist/` from a child process, because
`headless_browser.js` drives agent-browser with `execFileSync`. That blocks
the test's own event loop, and a server living there could not answer the
page while `agent-browser open` waits for it. Any suite that brings its own
server through `openHarness`'s `serve` option needs to do the same.

### Claude Code's status reports (OSC 7501)

The Program Status channel (README *Claude Code's own status report*) is
tested in three places, none of which runs Claude Code:

- **The backend** — `cargo test` in `src-tauri`. `pty::program_status`
  holds the grammar, the limits, base64 and control characters, the reply
  constant, the once-a-second answer, the setting, and a log that gives only
  lengths. `pty::osc` feeds the reader's scanner a question ended by BEL and
  by ST, a report split at every byte, bodies at, over and far over the
  4087-byte cap, and the carry bound, and checks the bytes still go to xterm
  unchanged. `pty::manager` checks one answer per question, written before
  the rest of that read is queued, none within 1 s and none with the
  setting off, and the JSON of `pty-program-status` and
  `pty-program-status-reset`.
- **The page** — `tests/adversarial/program_status.test.js`, registered
  after `agent_activity` in `runner.js`. PS-01 to PS-05 test the pure
  module (`src/lib/programStatus.js`): the mapping, the trust gate, the
  message cleaning and the conversation title. PS-10 to PS-31 test the
  store: refusals, done at once, writes and their throttle, the title path
  as the fallback and every way back to it, and the setting and its push to
  the backend. PS-40 to PS-44 test the notes: the bodies, once per turn and
  kind, who is told, and the separate rate limit. `agent_activity.test.js`
  is unchanged and still passes, so the title path is as it was. The
  consumers have their own cases: TS-40 and TS-41 (`terminal_status`),
  HC-B6-1 and HC-B6-2 (`tab_hover_card`), KA-50 (`keep_awake`), CD-90
  (`control_dispatcher`), SW-B6-01 (`settings_window`) and RN-265 in the
  render suite.
- **The CLI** — `cargo test` in `src-tauri/cli`: `wait.rs` ends on a
  reported block with exit 7 and the kind, and `guide.rs` and `usage.rs`
  check the words.
- **What the real Claude Code sent** — `tests/fixtures/claude-2.1.332-osc7501.json`
  holds every title and OSC 7501 sequence Claude Code 2.1.332 wrote in one
  scripted session with its probe answered, in order, with its times and
  terminators (recorded 2026-11-28 outside NexTerm, with a pty recorder that
  played the terminal); `claude-2.1.332-titles-unanswered.json` holds the
  titles of the same run unanswered. `pty::osc`'s `claude_2_1_332_*` tests
  rebuild the bytes and read them as one read, cut in two at every byte up
  to the question, and one byte at a time: every report decoded into the
  fields the recorder wrote down, the probe as the query, titles unchanged,
  and the prompt after `/exit` sent on as the reset. PS-50 to PS-53 in
  `program_status.test.js` replay the same sequences into the store in time
  order, and PS-54 tests the one report believed with no `app`, the root
  `clear` Claude Code sends as it quits. To update the fixtures for a newer
  Claude Code, record a session the same way, keep the order, times and
  bytes, and replace the chat with test text.

What Claude Code does in NexTerm itself — the answer reaching it, tmux,
ssh and Windows' ConPTY — is checked by hand: README H19–H23 and
[WINDOWS_VERIFICATION.md](WINDOWS_VERIFICATION.md) V76.

### Korean IME on Windows (IC, IG, IT)

Korean input on Windows goes through xterm 6.0's own CompositionHelper.
The macOS inline IME (`src/lib/hangulInlineIme.js`, HI-*) is not installed
there. The composition guard (`src/lib/imeCompositionGuard.js`) and the
opt-in IME trace (`src/lib/imeTrace.js`) cover that path. They are tested
in three files, all registered in `runner.js`:

- **`ime_composition_headless.test.js` (IC-01 to IC-13, IC-99)** — real
  xterm 6.0.0, made by `getOrCreateTerminal`, so the registry installs the
  guard and the trace as it does in the app. It runs in headless Chromium
  on a page opened with `openHarness(…, { platform: 'Win32' })`, so
  `navigator.platform` is `Win32` from the first script on. The driver is
  `tests/adversarial/fixtures/ime_composition_harness.html`.
  - IME input comes through raw CDP: `Input.dispatchKeyEvent` (keyCode 229,
    `Process`), `Input.imeSetComposition` and `Input.insertText`.
  - The terminal is put in OpenCode's state: its start-up queries are
    answered by NexTerm's code (IC-02 pins the answers), with
    modifyOtherKeys 1, focus reporting and bracketed paste on, with and
    without a kitty flag.
  - Each case asserts the exact bytes at `onData` and at the mock
    `pty_write`.
  - On 3959127 (before the guard), IC-08a/b, IC-09a/b (a Backspace with
    keyCode 8 mid-syllable) and IC-10 (focus taken mid-syllable) failed.
  - IC-11c/d: a Backspace after Enter or Ctrl+C ended a composition (Blink
    drops it with no compositionend) reaches xterm as one DEL. IC-13: a
    keyCode-8 Backspace no IME answers; Blink deletes the syllable and drops
    the composition silently, and the guard's one `compositionend` ends
    xterm's (no bytes for the syllable, its composition view hidden).
  - Every case asserts how many `compositionend` events the guard
    dispatched and that none landed in a live composition (the harness
    tags events a script dispatches on the textarea; `isTrusted` cannot
    tell, since this Chromium marks CDP's own `Input.insertText` commit
    untrusted too).
  - IC-12 checks the trace on the real terminal, its masking of an ASCII
    key, and the registry's `hidden` wiring (the store's secret-input state
    for the tab gives `[hidden](n)`).
  - The test skips without agent-browser. Never send
    `nativeVirtualKeyCode` 229 on a Mac host: it stalls the page's timers.
- **`ime_composition_guard.test.js` (IG-01 to IG-25)** — the guard's rules,
  in Node. Synthetic Windows/Chromium event streams go through the real
  guard addon, ahead of a stand-in for xterm 6.0.0's CompositionHelper,
  its blur handler and its keys (Backspace, Enter, Ctrl+C, Delete, the
  arrows, a printable key), which prevents the default of every key it
  sends, as xterm does. The browser is modelled as headless Chromium
  behaved: a Backspace nobody prevented deletes the uncommitted syllable
  and drops the composition with no compositionend, a script setting the
  textarea drops it silently, and the IME's cancel sends an `input` that
  says not composing before its compositionend. The stand-in's timeouts
  and the guard's run from one queue. IG-01 checks the stand-in: with no
  guard, it must send what real xterm sent for IC-08, IC-09 and IC-10 on
  3959127. IG-24 models an engine whose composition edits always say
  `isComposing:false` (the WebKitGTK risk): typing 한 sends exactly 한 and
  the guard dispatches nothing, because its drop rule acts only after a
  composing edit of the same composition. IG-25 runs the orphaned path
  (the textarea emptied by a script, keydown 229 not composing, then a
  trusted `insertText`) on the DOM side.
- **`ime_trace.test.js` (IT-01 to IT-18)** — the trace is off as loaded,
  records the listed fields, keeps 300 entries, masks more strongly while
  `typingHidden`, appears in the palette, toggles, copies, and is disposed
  with its terminal. IT-11 to IT-14 check the masking that applies always,
  on every platform, and so on Windows, which has no `typingHidden`. A
  password-like `hunter2!`, typed or pasted, is masked in `key`, `keyCode`,
  `data` and the `onData` bytes, and never reaches the export. Hangul,
  controls and complete CSI/SS3 sequences are kept. A kitty or
  modifyOtherKeys key code that names a character is masked. A missing or
  throwing `hidden()` still masks. IT-15 to IT-17: only listed fields are
  recorded, `keyCode` is an allowlist of keys that type nothing, and only
  escape sequences ending in a final byte NexTerm sends are kept (the
  kitty keypad's digits and operators are masked).

The main rules each have a mutation that fails their cases, recorded in
the T-20261205-073945-8a18 evidence; each file was restored by md5:

- run 2: M1 (no Backspace hold), M2 (no send on blur), M3 (no self-heal),
  M4 (no `onData` check), M5a/M5b (installed on macOS or beside the inline
  IME), M6 (the registry does not install the guard); T1 (trace on by
  default), T2 (not masked at a password prompt), T3 (not bounded);
- run 3: R1 (always-on masking off), R2 (kitty/modifyOtherKeys key codes
  kept), R3 (character keyCode kept), R4 (password-prompt masking not on
  top), R5 (Hangul not kept);
- run 4: G1 (no stop on a key xterm ends its composition for), G2 (no stop
  on a let-through keydown that says isComposing false), G3 (no
  `compositionend` for a dropped composition), G4 (an `input` after a
  composing `beforeinput` counts as a drop); T4 (keyCode denylist instead
  of the allowlist), T5 (every complete sequence kept), T6 (the kitty
  keypad kept), T7 (no field allowlist);
- run 5: G5 (the drop rule acts without a composing edit seen), G6 (the
  drop rule ignores an orphaned xterm); T8 (the disclosure moved out of
  the subtitle's first 60 characters), T9 (the turn-on toast without the
  disclosure), T10 (DEL and C1 left raw in the export).

Not covered by a mutation: the listeners' removal on dispose (IT-10), their
check while the trace is off, and the clearing of the trace when it is
turned on (IT-08); those cases still test them. HI-* are unchanged. What
the Microsoft IME and WebView2 really send has not been checked on a real
Windows PC: [WINDOWS_VERIFICATION.md](WINDOWS_VERIFICATION.md) V78. The
guard is installed on Linux too, and has not been checked there with
WebKitGTK and IBus or fcitx; IG-24 only models an engine whose edits never
say composing.

### Quiet start, file links, pasted files and bold colours (bundle 7)

Five files, all registered in `runner.js`: `paste_files` right after
`paste_warning` (it imports @xterm/headless statically, as that file does,
before later files register their module hooks), the other four at the
end, each with its teardown case.

- **`auto_typed_spawn.test.js` (ATS-01 to ATS-15, ATS-99)** — which
  terminals `pty_spawn` starts with `auto_typed` (README *What NexTerm types
  is not taken by a start-up question*): every path where NexTerm types into
  a new shell, and no other. Each typed line must go into a flagged shell.
  ASM-22 in `agent_sessions_menus` checks the same on the mounted launcher.
  The backend half is `cargo test`: pty::manager `quiet_start_tests` (the
  variables, inherited values, `WSLENV` on Windows) and
  `quiet_start_zsh_tests`, which runs NexTerm's real zsh start-up against a
  stand-in `.zshrc` in a temporary HOME and ZDOTDIR, never the user's, and
  skips without `/bin/zsh`.
- **`osc8_file_links_headless.test.js`** — OSC 8 links. OX-01 to OX-07 run
  in Node: the registry's handler on the URI @xterm/headless stored, read
  through its internal `_oscLinkService` (xterm 6.0.0), and the hostname in
  the system store. OL-01 to OL-06 and OL-99 click real xterm 6 links in
  headless Chromium through `fixtures/osc8_file_links_harness.html`, and
  skip without agent-browser. The file-link rules themselves are FL-01 to
  FL-11 in `terminal_links.test.js`.
- **`paste_files.test.js` (PF-01 to PF-16, PF-99)** — copied files pasted as
  paths through the right-click and the DOM paste: zsh, pwsh and cmd, the
  setting, the `Files` gate and its fallbacks, read-only. The macOS read is
  `cargo test` commands::clipboard, on a pasteboard made with
  `pasteboardWithUniqueName`, never the user's clipboard, and released
  even when an assertion fails. PF-99 disposes the headless terminals.
- **`bold_bright_colors.test.js` (BB-01 to BB-04, BB-99)** — the setting,
  the constructor option and the live change, SGR 1;31 in @xterm/headless,
  and the installed renderers' redraw hooks. BB-02 also checks that each
  terminal whose option changes, and only that one, gets its theme
  re-assigned (a new object, same colours) and its glyph atlas cleared, in
  that order: xterm's minimum-contrast cache ignores the option.
- **`bold_bright_colors_headless.test.js` (BH-01 to BH-05, BH-99)** — the
  colour as drawn (AC-F3-3): a terminal from the app's
  `getOrCreateTerminal` in headless Chromium through
  `fixtures/bold_bright_colors_harness.html`. BH-01 to BH-04 use xterm's
  DOM renderer (no pane shows it, so no WebGL renderer is made; BH-01
  checks that). Bold red is compared with the plain and the bright red the
  same terminal drew, by `xterm-fg-N` class and computed colour: bright
  with the setting on, the palette red with it off (coloured inline under
  the minimum contrast of 4.5), and a live change redraws the cell with no
  new output. BH-05 does the same in the app's real WebGL renderer, given
  to a 40px terminal by the registry's `ensureGpuRenderer` (harness
  `gpu()`): the pixels come from a CDP `Page.captureScreenshot` decoded in
  the page (harness `inked()`), each cell's most common inked colour. On,
  live off and on again, with the write count unchanged. Without the theme
  re-assign and `clearTextureAtlas()` in the registry it fails, with bold
  red drawn 204,0,0 against the plain red's 219,70,70; it skips, saying
  so, in a browser without WebGL2. Its own agent-browser session, without
  the variables that attach one to another browser; skips without
  agent-browser. README H28 is left for WKWebView and WebView2.

The settings have SET-38 and SET-39 (`settings`) and SW-B7-01 and SW-B7-02
(`settings_window`). What needs a person is README H25 to H28 and
[WINDOWS_VERIFICATION.md](WINDOWS_VERIFICATION.md) V79 and V80.

### Follow-up fixes after v0.40.0 (T-20261207-212239-fac5)

- **`separator_focus.test.js` (DV-1 to DV-18, DV-99)** — the divider focus
  release on a fake window and document (README *Split*). DV-15 to DV-18
  are follow-up item 5: the keyboard goes back to the element focused
  before a press on a divider, with `preventScroll` (DV-15); only to one
  still in the document that is not the body, a separator or a BUTTON, and
  never over what a blur handler focused (DV-16); a right or middle press
  that the engine focuses natively is released like a main one (DV-17,
  review-c3 R1); presses are counted per pointerId, the release waits for
  the last pointer, and a lost end cannot hold it off (DV-18, R2). DV-1 and
  DV-10 were retargeted from the body to the textarea and DV-5's title from
  "arms nothing", each with the reason in the test. DV-15, DV-17 and DV-18
  fail with v0.40.0's `separatorFocus.js`.
- **`workbench_focus_headless.test.js` WF-13** — a real CDP mouse drag of
  the split divider in headless Chromium after a click into the terminal:
  the divider moved, the keyboard is back in that terminal's own xterm
  textarea, and what is typed reaches the PTY. The harness
  (`fixtures/workbench_harness.html`) installs the release on its document
  as PanelLayout does, and has `xtermHasKeyboard(tabId)`. It fails at
  v0.40.0 (the keyboard on the page body) and skips without agent-browser,
  like WF-01.
- **`markdown_preview.test.js` MP-16** — follow-up item 3, the pure walk
  `imagePathsToSize` (markdownPreview.js) that picks the image paths whose
  size the preview asks. Unknown and shown images count per occurrence. A
  refused size (none, negative, not an integer, past IMAGE_MAX_BYTES or past
  the bytes left) counts nothing and makes room for the next path. It stops
  at 50 counted or `MARKDOWN_MAX_SIZE_ASKS` (200) paths. Settled round by
  round as the preview settles it, the paths only grow in each of its five
  documents (one of them near the 50 MB cap). Asked again, with
  only their own sizes kept or with every size known, they are the same,
  and planned from their sizes alone they read what a plan with every size
  known reads.
- **`markdown_preview_live.test.js` ML-23 to ML-26** — the preview mounted
  with many images. ML-23 (the 10th image's size rejected) and ML-24 (the
  10th past IMAGE_MAX_BYTES): the 51st image is sized in the same round,
  read and drawn from its data: URI. ML-25 (120 images, every size fine):
  only the first 50 are sized, and 51 to 120 are 'count' boxes from the
  first frame, never 'loading'. ML-26 (300 images, every size rejected):
  exactly the first 200 paths are sized, each once, and the rest are 'count'
  boxes, never 'loading'. With v0.40.0's MarkdownPreview.jsx all four fail,
  ML-23 and ML-24 with "the 51st image: loading". ML-22 still pins the
  full-plan guard, which is now inside the size loop.
- **`toast_store.test.js` TO-13 and TO-14** — follow-up item 2. TO-13: the
  store's `dismissNewestError` takes down the newest error only, says
  whether it did, and leaves a confirmation and its timer alone;
  `dismissAllErrors` takes down every error and keeps the confirmations.
  TO-14: Escape through `dispatchKeydownCapture` and `dispatchKeydown` with
  the context useKeybindings builds (its lines for `isInTerminal`,
  `defaultPrevented`, `dismissNewestErrorToast`, the dialog and menu checks
  are pinned): the newest error goes outside a terminal and in the editor,
  never from a terminal, nor over the palette (which closes instead, whether
  its own Escape, played first, already closed it or not; CommandPalette's
  `preventDefault` on Escape is pinned), a dialog or a menu, nor once
  another handler took the key; the command never calls `preventDefault`.
  TO-14 fails with v0.40.0's 'escape' command, and with each of its checks
  taken out.
- **`toast_store.test.js` TO-15** — follow-up item 2, the bell's list. With
  the list open, Escape closes it and takes no error down, with the list's
  own window listener (NotificationCenter `onKey`, played by `bellListener`)
  and the hook's in both orders, and the list either still in the page or
  already gone when the second one runs (React 18 commits `setOpen(false)`
  in a microtask, which a real keypress runs between listeners). The list
  closed, the next Escape takes the newest error. `bellListOpen` (in
  `src/lib/keybindings.js`, beside the 'escape' command; workspaceFocus.js is
  as v0.40.0 had it) is asked directly: the list in the page, not, `null`,
  no document. Pinned: the hook's `isBellListOpen` line and its import from
  keybindings.js, NotificationCenter's `preventDefault` before it closes, its
  bubble-phase listener and `data-bell-list`. Fails with the 'escape'
  command's bell-list check taken out, with the `preventDefault` taken out,
  with the hook's line taken out, and with `bellListOpen` always false or
  asking the wrong selector.
- **`palette_mounted.test.js` PM-21** — the palette mounted with the real
  toast store: *Dismiss Error Toasts* is not listed with only a
  confirmation up, is listed with errors up, and Enter on it takes down
  every error, keeps the confirmation and its timer, closes the palette and
  gives the keyboard back to the terminal it was opened from. The row goes
  from the open list when the last error goes.
- **`elapsed_time.test.js` MIN-14 to MIN-16** — follow-up item 4, the minute
  clock after a sleep. The fake clock gained `sleep(ms)` (the wall clock
  and every pending timer moved on together, nothing fired) and
  `fakeTargets` (a document and window to listen on). MIN-14: after a
  5-minute sleep, `visibilitychange` (to visible), `focus` or `pageshow`,
  alone or all three, tells the subscriber once of the new minute at once
  and leaves one timer set afresh; to hidden tells nobody. MIN-15: the
  three listeners (none in capture) come with the first subscriber and go
  with the last, none when the clock is made, and a wake in the same minute
  tells nobody. MIN-16: with no event, the sleep is noticed by the next
  look, within `MINUTE_CHECK_MS` (10 s), and a normal minute with a look
  every 10 s is told exactly once at its boundary. MIN-8 is retargeted from
  the boundary-only delays to the exact delays with the 10 s look (reason in
  the test), and MIN-11 also checks that the global document and window are
  looked up at the first subscribe, never when the clock is made. MIN-8,
  MIN-11, MIN-14, MIN-15 and MIN-16 fail with v0.40.0's `minuteClock.js`.
- **`tests/e2e/tier1-features/commandPalette.test.js` TC-PAL-03** — the
  palette's exact list is now pinned in both states, since *Dismiss Error
  Toasts* is listed only while an error toast is up: the twenty-nine
  built-ins with no toast or a confirmation alone, the same thirty with an
  error up (the new entry right after Mark All Notifications Read), and the
  twenty-nine again once the errors are dismissed. The harness's
  `searchPalette` reads `errorToasts` off the toast store, as
  CommandPalette does.

What needs a person is README H29 and
[WINDOWS_VERIFICATION.md](WINDOWS_VERIFICATION.md) V81.

### Lines held for the first prompt (T-20261207-212239-c898, items 1 and 5a)

Both new files are registered in `runner.js` right after
`auto_typed_spawn`, `prompt_hold` first.

- **`prompt_hold.test.js` (PH-00 to PH-09)** — item 1, the store's hold
  (README *Held for the first prompt*). The browser mock reports the first
  prompt only when a case sets `mockBridge.reportsPrompt` (PH-00 checks
  that it is off by default, since its `/bin/zsh` would otherwise hold in
  every suite that types). The prompt wait is shortened to 80 ms, every
  `pty_write` is caught, and each case ends with no wait still subscribed
  (`__typingWaitCount()`). PH-01: past the wait with no D, none of the five
  callers (startAgent, resumeAgent, typeStartupCommand, typeProjectCommand,
  forkConversation) types, `tab.promptHold` names each, and a later D types
  each once, the agent watched. PH-02 and PH-03: Type Now types unwatched,
  and never into a password prompt. PH-04: Cancel on all five (nothing
  typed, no agent recorded, the resume offered again, the fork untyped, the
  'cancelled' notices with the line). PH-05: close, shell exit with two
  waiters, and restartShell. PH-06: `typeForProgram` never holds. PH-07:
  two lines on one tab released by one Type Now. PH-08: after Type Now,
  Resume's second look does not hold again. PH-09: a shell that does not
  report is typed at the wait. Each of nine mutations of the store and the
  mock turns at least one case red.
- **`prompt_wait_strip_mounted.test.js` (PW-01 to PW-06)** — item 1, the
  strip (`PromptWaitStrip.jsx`), rendered with real React on react_page.js
  and bundled with esbuild with its own store and mock, as
  `agent_sessions_rename_mounted` is. PW-01: no strip without a hold; during
  one, only the holding terminal's strip, a thin row in the flow (not
  `absolute`), with the words and every label as one cleaned line, gone
  with the hold. PW-02: Type Now and Cancel call
  `typeHeldNow` and `cancelHeldTyping` (stood in for) with their own tab id,
  and the keyboard goes back to that pane's terminal. PW-03: Type Now is
  disabled while that terminal's typing is hidden, with
  `TYPING_HIDDEN_LABEL` as its tooltip, and enabled again after; Cancel
  stays. PW-04: the strip coming, changing and going leaves focus in the
  terminal. PW-05: on the real store, a held startup command is named,
  Cancel drops it with its notice, and Type Now types the next. PW-06: the
  source order in TerminalSplitContainer.jsx, as `read_only` RO-18 reads
  it: mounted once, after the read-only strip, above the terminal's box.
  Each fails with its part of the strip broken: the mount removed or moved
  below the terminal (PW-06), the strip never shown or showing another
  tab's hold, the strip laid over the terminal, Type Now never disabled,
  the buttons swapped, Type Now with `autoFocus` (PW-04), the labels
  dropped.
- **`secret_input.test.js` SI-28** — item 5a: a password prompt that comes
  up during Resume's Claude transcripts check is looked for again before
  the line is typed, as the fork does (FK-09). The mock says
  `pty_input_hidden` only after `claude_conversations`: nothing is typed,
  the offer is back, and the terminal says why. SI-25 still counts five
  store writers.
- **`cargo test`** — pty::shell_integration
  `exactly_the_shells_whose_hooks_print_a_d_report_their_first_prompt` and
  `on_windows_only_a_bash_outside_the_windows_directory_reports` (System32,
  `\Microsoft\WindowsApps\` and a plain `bash` do not report), run on every
  platform; `on_windows_the_wsl_launcher_never_reports_and_git_bash_does` is
  `cfg(windows)`, first run by the Windows CI job; models
  `a_session_says_whether_its_shell_reports_its_first_prompt`.

What needs a person is README H32 and
[WINDOWS_VERIFICATION.md](WINDOWS_VERIFICATION.md) V84.

### OSC 52 write rate limit (T-20261207-212239-c898, item 5b)

- **`osc52.test.js` O52-11 to O52-17** — the limit in `Osc52Addon`
  (README *Programs setting the clipboard*): 4 writes per terminal in any
  2 s, extra writes merged into one pending write that the latest replaces,
  and more than 50 requests in 10 s stopping writes until 10 s of quiet,
  with one `OSC52_RATE_NOTICE`. A `manualClock` in the file passes `now`,
  `setTimeout` and `clearTimeout` to `installOsc52`, and its `advance(ms)`
  runs each due timer at its own time. O52-11: a burst of 4 is written at
  once; writes 5 to 10 within 2 s give one more write, the last text, at
  exactly the moment the window has room; the window slides; refusals take
  no room; another terminal has its own window. O52-12: 50 requests in 10 s
  do not flood, the 51st does (the pending write and its timer dropped, one
  notice); every request while stopped starts the 10 s over (9999 ms is too
  short, 10000 ms resumes); a second flood stops writes without a second
  notice; refusals never count. O52-13: the notice waits for the normal
  screen, once per tab id for the session, as a kind of its own next to the
  'disabled' notice; neither notices nor the console carry the text.
  O52-14: dispose drops the pending write and clears its timer, and a timer
  that fires anyway writes nothing. O52-15: a pending write is dropped,
  silently, when writes were turned off, the output became kept history, or
  the setting throws before it is due; left alone it lands. O52-16: a copy
  that comes once the window has room goes at once and the older pending one
  is never written after it; a timer that fires early waits again. O52-17:
  without a clock passed in (as terminalRegistry.js installs it, which
  O52-10 pins) the real clock and timers hold the 5th write and land it
  about 2 s later, and dispose cancels the real timer.
- **The retarget of O52-01 to O52-10 (AC11).** Their `terminal()` helper
  now passes a clock that steps past the 2 s window at every read, with a
  timer that never fires, so none of their writes is held, and one that
  were would never land and fail the test. Their test bodies are
  byte-identical to before; without the retarget O52-01 (11 writes in a
  row) fails on the limit.
- Each of twelve mutations of `osc52.js` turns at least one of O52-11 to
  O52-17 red: the limiter removed (O52-11 to O52-17 all fail), the first
  held copy kept instead of the latest, no second look before the late
  write, dispose keeping the pending write, flooding at 50, the quiet not
  restarted by requests, the flood keeping the pending write, the notice
  said directly instead of through `_tell`, a 1 s window, an immediate
  write leaving the older pending one, an early timer writing anyway, and
  refusals counted.

## Adding a test

Write the test first and **watch it fail**. A test added after the fix, that
has never been red, has not been shown to test anything.

Then mutate: undo the fix, or break one rule of the thing under test, and
check that the covering case turns red. Every case in the adversarial suite
was added this way, and the practice has repeatedly found tests that passed
while checking nothing — most recently one whose name claimed it covered the
Windows path bug and which passed with the path handling completely broken.

If a mutation survives, it means one of two things, and it is worth deciding
which: the mutation changed no behaviour (fine — say so), or the behaviour is
untested (not fine).

## The control API — three places to test it

`nexterm-cli` and the socket or pipe behind it (stage 7) are tested where each
part lives, because no one suite can hold all three:

- **The backend** — `cargo test` in `src-tauri`: the protocol parser (fuzzed
  lines, oversize, split and slow frames, invalid UTF-8, a depth bomb), caps
  and timeouts on tokio's paused clock, the connection cap, tokens (issue,
  revoke on kill/exit/retain_only), rate limits, the folder and socket modes
  and link refusal, the peer-uid check on a socketpair, and an end-to-end run
  over a real temporary socket with a fake page. Five tests are Windows-only
  and run in CI's windows-latest job: the pipe's DACL read back, a second
  first-instance server refused, a foreign client turned away, `WSLENV`, and
  the end-to-end run over a real pipe.
- **The CLI** — `cargo test` in `src-tauri/cli` (its own crate; run it from
  that folder so its `.cargo/config.toml` applies, as CI does): argument
  parsing for every command, request building, answer decoding, exit codes,
  the server-owner checks, and the real binary against a tiny fake server.
- **The page** — `tests/adversarial/control_*.test.js`: key and text encoding
  per terminal mode (`control_keys`), argument and target rules
  (`control_scope`), every command through the dispatcher with the store and
  backend mocked (`control_dispatcher`), and the browser mock's refusals
  (`control_backend_mock`). A test there reads `controlScope.js` against the
  backend's error codes and commands so the two cannot drift.

The bundles are checked in CI's build job: every installer and the portable
zip is opened and must contain `nexterm-cli`, and the Windows one must be a
console program that does not need `VCRUNTIME140.dll`.

## Performance mode — measuring the output path

Several agents printing at once is a load no suite produces, and timings are
not something a CI machine can be held to. So the app measures itself, on
purpose and from the environment only (never a setting: left on, it would
slow every later session without saying so):

```sh
NEXTERM_PERF=1 NEXTERM_PERF_SCENARIOS=S1,S2,S3,S4,S5 NEXTERM_PERF_REPEAT=3 \
  NEXTERM_PERF_TOOLS=$PWD/tests/perf NEXTERM_PERF_OUT=/tmp/nexterm-perf \
  path/to/NexTerm.app/Contents/MacOS/nexterm
```

```bat
set NEXTERM_PERF=1& set NEXTERM_PERF_SCENARIOS=S1,S2,S3,S4,S5& set NEXTERM_PERF_TOOLS=%CD%\tests\perf& NexTerm.exe
```

Once its terminals are up the app runs each scenario in groups of its own,
closes them, and writes `report-<stamp>.json` to `NEXTERM_PERF_OUT` (the
temporary folder's `nexterm-perf` by default); the table,
`report-<stamp>.md`, is printed in the *perf: cpu* group it leaves open.

| | Load (`tests/perf/flood.js`) | What it is for |
| --- | --- | --- |
| S1 | one terminal, 50 MB at once | how long until it is all drawn |
| S2 | four terminals flooding for 10 s | frames, CPU and memory under the heaviest load |
| S3 | four full-screen programs redrawing at 60 fps (alternate screen, DEC 2026) | what four OpenCodes cost |
| S4 | typing beside three flooding terminals | latency where the user is |
| S5 | typing while a hidden group of four floods | what work nobody can see costs |
| S6 | typing beside four terminals of 5000 lines that keep printing (`rate --fill 5000`, 30 s) | what saving their scrollback costs (stage 6) |
| S7 | `nexterm-cli set-status` from a terminal, 200 times (`tests/perf/control.js`) | the control API's round trip as an agent's hook pays it (stage 7) |

S6 is not in the list above on purpose: it runs only when named
(`NEXTERM_PERF_SCENARIOS=S6`, or appended to the list), as every scenario
does — nothing runs by default — and it takes 30 s a repeat rather than 10,
long enough for each terminal to be saved at the saver's 10 s ceiling three
times. Restore Scrollback must be on (it is by default); with it off the run
says so instead of measuring nothing.

What each figure means:

- **Events/s, Chars/event, Reads/emit** — how finely the output reached the
  page; every event is a script the page evaluates.
- **Readers held s** — flow control holding PTY readers for a page behind
  (summed over readers).
- **Frame p50/p95/max** — time between animation frames while the scenario
  ran; **Write lag** — how long a chunk waited between `term.write` and
  xterm having read it (one sample per terminal per 50 ms).
- **Typing** — from when a key was due to the frame after its echo was read;
  a key with no echo in 3 s is *lost*.
- **CPU app/webview** — `tests/perf/cpu.js`, from outside: the app's process,
  and the web view's (macOS: the WebKit processes that started with it;
  Windows: every `msedgewebview2.exe` under it). Shells and the load are not
  counted.
- **Lost lines** — every generated line is numbered; a number not following
  the one before in what the terminal kept is a loss or a reordering.
- **S6 only, in a table of its own** — *Saves* and *Serialize p50/p95/max*:
  each scrollback snapshot of the four loaded terminals, timed on the page's
  main thread, which is what the keyboard waits behind (src/lib/
  scrollbackSaver.js serializes one terminal per task); *Largest save*: the
  biggest file written, in MB and lines; *Restore all*: once the load ends,
  the four files read back through the backend and written into four fresh,
  never-shown terminals of the same size at once — as a restored group of
  four is — from the reads to xterm having parsed the last one (the slowest
  of the four in brackets); *Typing*: as in S4.

S7 (stage 7, spec D9) runs only when named, as S6 does
(`NEXTERM_PERF_SCENARIOS=S7`), and needs a build with `nexterm-cli` beside the
app and Settings ▸ Terminal ▸ Control on (the default). It types
`node tests/perf/control.js --count 200 --interval 60` into a terminal of its
own, which calls `$NEXTERM_CLI set-status "perf i/200"` 200 times and clears
the status at the end; the runner reads the script's summary back from the
screen. Each call is timed by the script, from before the CLI is started to
after it has exited — starting the process, connecting to the socket or pipe,
the token, the backend's queue, the page's round trip, the store write and
the answer: everything a hook pays. In a table of its own:
*Calls (failed)*; *Round trip p50/p95/p99/max* in ms; *p95 under 20 ms*, the
spec's target; and, when a call failed, the first failure's exit code and
first line (`refused`, `not_responding` …). The calls are 60 ms apart on
purpose: one token may make 20 requests a second (burst 40), and calls back
to back would measure the rate limit instead. The frame and CPU columns of
the main table are those of the same run — a status set 16 times a second
must redraw one side-bar line, not the panel. To time a CLI by hand, outside
the app: `node tests/perf/control.js --count 50 --cli path/to/nexterm-cli`
from a NexTerm terminal.

Rules that keep the numbers honest:

- **Measure release builds**, built with their own identifier so a run
  touches nothing of a real install:
  `npx tauri build --bundles app --config '{"identifier":"com.nexterm.ide.qa-perf"}'`.
  A dev build has no optimised Rust and goes through Vite's dev server.
- **On macOS, switch App Nap off for that identifier**:
  `defaults write com.nexterm.ide.qa-perf NSAppSleepDisabled -bool YES`
  (`defaults delete …` afterwards). An app whose window is behind another
  app's is napped — timers coalesced, priority lowered — and the same build
  measured 2.9 s and then 7.6 s for S1 an hour apart. Measure the same build
  twice before comparing two builds.
- **Compare in one build.** `NEXTERM_PERF_FLOW_KB=0` (no flow control),
  `NEXTERM_PERF_BATCH_MS=0` (an event per read) and `NEXTERM_PERF_PACE_MS=0`
  (no pacing of terminals without focus) switch this branch's three changes
  off, in a measuring run only — which is how Windows compares before and
  after (WINDOWS_VERIFICATION.md V43).

### What a hidden terminal costs in memory (`tests/perf/hidden-memory.js`)

A terminal in a group not shown keeps its xterm, its scrollback and (up to
sixteen contexts) its WebGL renderer until its tab closes. This tool measures
what that costs, for deciding whether any of it should be freed (B10). It
needs neither the installed app nor its data, runs no shell, and is wired into
no runner: it is a measurement, not a test. `--help` lists every option.

```sh
node --expose-gc tests/perf/hidden-memory.js node --cols 120,200 --lines 0,5000,20000
npm run build && node tests/perf/hidden-memory.js browser --terminals 1,8,20 --lines 5000 --cols 160
node tests/perf/hidden-memory.js selftest
```

- **`node`**: xterm's buffer alone, through `@xterm/headless` (the same xterm
  as the app's): JS heap plus ArrayBuffers per terminal after a forced GC, for
  columns × lines written × content (plain, SGR colour with Hangul and emoji,
  agent-like with OSC 133 prompts). Fast and deterministic. It cannot see the
  renderer, the DOM or WebGL.
- **`browser`**: the built app in `dist/`, served from 127.0.0.1 and opened
  with `?debug` in agent-browser's headless Chromium over raw CDP (the
  plumbing of `tests/adversarial/headless_browser.js`). Every run (each
  `--terminals` value, and `--worst`) gets a fresh agent-browser session,
  so no run reads memory another one freed. Through `window.__nexterm`
  (the stores, the browser mock and `lab`) it makes N terminals in groups
  of their own at `--cols` × `--rows` and `--dpr` (set through the
  viewport), fills each with agent-like output (every prompt reported as
  the backend would, so prompt marks are made), and reads seven states:
  baseline, hidden-empty, visible, hidden-webgl (hidden for less than the
  5 minutes, renderers kept), hidden-aged, hidden-no-gl (every hidden
  renderer still held given back by the lab) and closed. Each reading
  follows `HeapProfiler.collectGarbage` and 3 s to settle: JSHeapUsedSize,
  heap plus ArrayBuffer backing store, DOM counters, the app's GPU stats,
  and for the page's renderer process and the GPU process their macOS
  `footprint` (read with `-f bytes`, the median of three readings, with
  their spread) and their RSS. `--worst N` adds one terminal of N lines, with the scrollback raised
  to match. Bounded to 20 terminals of 5000 lines plus that one; without
  agent-browser it says so and exits 0.
- **`hidden-aged`** shows the app's own 5-minute rule (B10-A) at work: every
  hidden terminal aged past the limit, so the rule has given its renderer
  back. `--age` picks how:
  - `--age lab`, the default, calls `lab.ageHidden(lab.hiddenReleaseMs)`.
    The real rule runs in the real reconcile pass, and only the clock moves.
  - `--age real` waits the limit plus 10 s with no lab call. The app's own
    wake timer has to do it, which adds about 5 minutes per run.

  The run fails if the rule did not release every hidden renderer held in
  hidden-webgl, if one is still held, or if the lab release that follows
  finds one. **"after A"**, the rule's saving, is footprint (hidden-webgl −
  hidden-aged), in total and per renderer the rule released. It is printed
  beside R and is in the JSON (`derived.afterA`, `gate.afterA`). R's divisor
  is every renderer given back between hidden-webgl and hidden-no-gl, by the
  rule and the lab together. A build without the rule prints "this build has
  no hidden-release rule" and skips the state.
- **Before/after comparisons use the default 20 × 5000 run** (20 terminals ×
  5000 lines at 160 × 40, DPR 2: `--terminals 20` with the other defaults),
  the reference workload of the decision. With few renderers released, a GPU
  drift of about 50 MB can flip D and A. Any other run prints "indicative
  only: not the reference workload" under the gate, and its JSON has
  `gate.referenceWorkload: false`. The reference run has `true`.
- **A run fails** rather than report skewed figures when a hidden state has
  other than the one terminal on screen (`gpuStats().shown` is not 1), when a
  filled terminal or the one on screen is not `--cols` × `--rows` (each
  terminal's size is in the JSON), or when the page's renderer process
  changed during the run.
- **What it derives**: B, the buffer of one full hidden terminal without its
  renderer (heap plus ArrayBuffers); R, what one hidden renderer holds (page
  renderer plus GPU process footprint, released minus kept); T20, 20 full
  hidden terminals over 20 empty ones, by footprint. The gate of the B10
  decision (D, A, B-idle; the thresholds are in the tool) is decided by
  footprint, the metric the decision rests on. The same rules by RSS follow
  as a secondary reading, marked unreliable, and are not the gate.
- **Why footprint and not RSS**: on macOS, RSS counts only the pages
  resident at the moment. Pages the allocator freed stay resident and are
  reused, so RSS lags what was allocated or freed: a renderer that once
  held a large buffer keeps those pages, and later growth reuses them
  without raising RSS. Compressed pages drop out of RSS, and the GPU's
  Metal (IOAccelerator) memory is never in it. `footprint` counts dirty and
  compressed memory plus IOAccelerator. By RSS, R comes out near 0 mainly
  because what a released renderer gives back is Metal memory in the GPU
  process, which RSS never counts. RSS-based T20 swings from run to run:
  24, 275 and 195 MB were observed. (The first version of this tool reused
  one renderer for every run, and its baseline renderer RSS climbed from 177
  to 499 MB across runs.)
- **`window.__nexterm.lab`** exists only where `window.__nexterm` does, in a
  dev build or with `?debug` (`src/App.jsx`). It is `terminalLab` from
  `terminalRegistry.js`: `gpuStats()` (with `releasedHidden`, the renderers
  the 5-minute rule let go), `releaseHiddenRenderers()`, `terminalInfo(tabId)`,
  `hiddenReleaseMs`, `ageHidden(ms)` (every hidden terminal counted as hidden
  `ms` longer, then the pass runs; resolves with how many it released) and
  `rendererInfo(tabId, { sample })` (renderer, grid, size, markers,
  decorations and, with `sample`, an ink count read back with
  `gl.readPixels`). A normal build never calls it.
- **Teardown**: everything the tool starts (the static server, each session's
  Chromium) is stopped on exit, on error and on SIGINT, SIGTERM or SIGHUP,
  and then it checks that no process of its browsers is left. A leftover
  gets SIGTERM only when its start time and command (`ps -o lstart=,comm=`)
  still match what was recorded when its browser first reported it; a pid
  since reused by another process is reported and left alone. Every `ps`
  runs under `LC_ALL=C`, because lstart follows the locale (under
  `ko_KR.UTF-8` it is `2026년 12월  5일 토요일 06시 14분 14초`). A pid ps
  reports alive but cannot identify is warned about and listed in the JSON
  (`recordedPids`, `unidentifiedPids`, `leftoverCheck`). The closing line
  then says UNKNOWN, as it does when no process was recorded at all. It
  says "nothing" only together with the number of recorded processes it
  checked.
- **Only its own browser**: the tool's agent-browser calls run without
  `AGENT_BROWSER_AUTO_CONNECT`, `AGENT_BROWSER_PROVIDER`,
  `AGENT_BROWSER_CONFIG` or any `AGENT_BROWSER_*CDP*` variable. They are
  unset in the tool's own process only.
  - **Config files (R2).** A config file can hold the same attach settings.
    So `AGENT_BROWSER_CONFIG` then points at an empty config of the tool's
    own, in a temporary folder removed at the end. agent-browser loads it
    "instead of the defaults". A probe confirmed that this skips
    `./agent-browser.json`; skipping `~/.agent-browser/config.json` is known
    only from `--help`. A missing or invalid `--config` file makes
    agent-browser exit 1.
  - **The tool also refuses to start (exit 2)** while either default file
    has an `autoConnect`, `provider` or `cdp…` key. It checks only that the
    key name exists, and it never reads out or prints a value.
    `AGENT_BROWSER_AUTO_CONNECT=false` is not set, because whether it is
    honoured was not verified.
  - `tests/adversarial/headless_browser.js` is unchanged for its other
    callers. Its `env` option is opt-in, and only the HR suite passes one.
    Hardening every headless suite against config files is a follow-up.

  A session is
  used only when the `browser` process SystemInfo lists started at or after
  the moment noted before the session was opened (2 s allowed, as lstart
  has whole seconds). Otherwise the run stops before anything of that
  browser is recorded, so nothing of it is signalled. Pids that started
  before their session are never recorded either.
- **`selftest`** checks that logic with no browser and no options: identity
  mismatch (start time, command), a dead pid, `processIdentities` under
  `LC_ALL=ko_KR.UTF-8`, a live pid that cannot be identified, session
  ownership (a browser older than its session is refused), the `--out`
  guard (`<repo>/..cache`, symlinks, a case variant) and the argument
  refusals, including the tool's own exit code. It also checks these:
  - `--age`;
  - `AGENT_BROWSER_CONFIG` as an attach setting;
  - attach keys found by name in fixture config files, with no value
    printed;
  - an unreadable or non-object config refused;
  - the tool refusing a `./agent-browser.json` with `autoConnect`;
  - the reference-workload flag;
  - "after A" and the hidden-aged soundness checks on made-up states.

  It signals only `sleep`
  processes it starts, stops them all, and exits 1 if any check fails. It
  is wired into no runner.
- **Limits**:
  - Chromium is not WKWebView. xterm's buffer is typed arrays, so it should
    cost about the same in JavaScriptCore, but that is not verified.
  - The page renderer's and the GPU process's footprints are added, so
    memory both map (shared buffers) may be counted twice.
  - The GPU process's footprint drifts between states with no renderer
    made or released (by about 50 MB, for example from visible to
    hidden-webgl, or a baseline caught high soon after launch). The spread
    covers only the three readings within a state, which agree closely, so
    it does not show that drift. Divided over 15 released renderers, the
    drift moves R by a few MB; over one renderer it can swamp it.
  - Which renderer process serves the page is found by its CPU time rising
    while the page spins for 1.5 s; the probe allocates nothing.
  - The JSON goes to `--out`, the OS temporary folder by default, and never
    into the repository (symlinks resolved, and a case variant of its path
    on a case-insensitive volume).

## CI

`.github/workflows/build.yml` runs all three suites on Ubuntu, Windows and
macOS, then builds on all three, and publishes only from a `v*` tag. The
Windows build job also reads the PE header of the binary it just produced and
refuses anything but `Subsystem=2` — a release once shipped as a console
application and users got an empty black terminal window beside the app, which
no source-level test can catch.
