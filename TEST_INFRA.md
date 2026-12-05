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

## CI

`.github/workflows/build.yml` runs all three suites on Ubuntu, Windows and
macOS, then builds on all three, and publishes only from a `v*` tag. The
Windows build job also reads the PE header of the binary it just produced and
refuses anything but `Subsystem=2` — a release once shipped as a console
application and users got an empty black terminal window beside the app, which
no source-level test can catch.
