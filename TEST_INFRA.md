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

A targeted adversarial run with `CI=1` (`run-one.mjs`, or a runner that did
not start with `cargo test`) therefore fails AH-00 when
`tests/fixtures/agent-history.json` is missing. One cargo test writes it, so
run that first instead of the whole `cargo test`:

```
cd src-tauri && cargo test --locked agent_history::contract_tests::dump_the_backends_answers_for_the_mock_contract_test
```

AH-00's failure message and the AH-01/AH-02 skip messages name this command.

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
- **`terminal_store_surface.test.js`** (TSS-*) pins `src/stores/terminalStore.js`
  as the facade of its sibling modules (`src/stores/terminal*.js`): its export
  names and types, the state keys in order with their types, no sibling
  reaching the facade through its imports, and only the store importing a
  sibling. Moving store code never edits it.
- **`doc_links.test.js`** (DL-*) checks that every relative link and
  `#anchor` in README.md, docs/guide/*.md, TEST_INFRA.md and
  WINDOWS_VERIFICATION.md lands on a file, spelled with the same case, and on
  a GitHub heading slug (or an `<a id>`/`<a name>`). It also runs its checker
  on hand-made documents and on the real README with one link broken, in
  memory.
- **`readme_with_guide.test.js`** (RWG-*) pins the helper
  `tests/e2e/harness/readmeWithGuide.js`. The helper gives back README.md
  with each stub replaced by its docs/guide page, the page's heading shift
  undone and its navigation line dropped, and throws when a stub or a page
  matches no other or two. RWG checks it on a hand-made README with two stubs
  and two pages, and on the real tree, where every page has exactly one
  README stub. A test that reads text README moved to docs/guide reads it
  through this helper; `src-tauri/cli/src/guide.rs` reads README followed by
  the Control page (README first).

### Where the terminal store's code lives (T-20261211-174713-c8f9)

`src/stores/terminalStore.js` is a facade over four sibling modules in
`src/stores/`. The code in them was moved byte for byte, so nothing behaves
differently:

- **`terminalLayout.js`**: the layout model — id counters, the editor bridge
  and waiting editor leaves, tree helpers, selectors and `settle`.
- **`terminalPersistence.js`**: the storage keys, `schedulePersist` and
  `flushPersist`, and saving, loading and migrating the layout.
- **`terminalGroupActions.js`**: `createGroupActions` and
  `createSavedGroupActions` — group, navigation and saved group/workspace
  actions (two factories, so the state keys keep their order around
  `renameRequest`..`takeRenameRequest`).
- **`terminalPaneActions.js`**: `createPaneActions` — split, pane and drag
  actions (`splitPane`..`moveTabInStrip`).
- **`terminalStore.js` keeps** `useTerminalStore` and its closures, the typing
  wait, agents and resume, `writeRaw`/`restartShell`, listeners and bootstrap,
  spawning and focus, notifications and attention, the editor-leaf actions
  (they assign `editorWaitTimer`), the tail subscriptions, and every export.

The rules. `terminal_store_surface.test.js` pins the first two (TSS-04 and
TSS-03); the third rests on ES module semantics and on review:

- **Facade.** Only `src/stores/terminal*.js` import a sibling (TSS-04);
  everything else imports `terminalStore.js`, which re-exports the moved public
  names (TSS-01) and spreads each factory where its actions were (TSS-02). The
  path-based `terminalStore` stubs in palette_mounted, agent_history_palette,
  project_commands_dialog_mounted and explorer_row_menu rely on this.
- **No cycle.** No sibling imports `terminalStore.js` (TSS-03); the store's
  closures reach a factory through its `ctx` argument.
- **A `let` is assigned only in its own module.** Siblings read `editorBridge`
  as a live binding, and `renameRequests` and `editorWaitTimer` stay in the
  store because the store assigns them.

Source pins read the file the code lives in: the nine pins of
program_notifications, pty_output_bus, control_dispatcher, find_and_zoom,
attention, secret_input, prompt_marks, tab_names and batch_job_reply read
`terminalStore.js`, whose pinned code did not move; RC-06 in
reopen_closed_terminal reads `buildPersistedPayload` in `terminalPersistence.js`.
DC and DCS scan every file in `src/`, so a new module is covered without a
change; a DCS row names the file its console site is in.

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

None of these is WKWebView or WebView2. [docs/guide/knowing-what-every-terminal-is-doing.md](docs/guide/knowing-what-every-terminal-is-doing.md) H24 and
WINDOWS_VERIFICATION.md V77 are the human checks on the real engines.

### Quoting checked through real shells

`project_commands.test.js` does not take its own word for how a value is
quoted for a project command ([docs/guide/project-commands.md](docs/guide/project-commands.md) *Run a folder's own commands*). PC-24 to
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

The image and Markdown previews ([docs/guide/folders-files-and-the-editor.md](docs/guide/folders-files-and-the-editor.md#image-and-markdown-previews) *Image and Markdown previews*) are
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

The Program Status channel ([docs/guide/knowing-what-every-terminal-is-doing.md](docs/guide/knowing-what-every-terminal-is-doing.md) *Claude Code's own status report*) is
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
ssh and Windows' ConPTY — is checked by hand: [docs/guide/knowing-what-every-terminal-is-doing.md](docs/guide/knowing-what-every-terminal-is-doing.md) H19–H23 and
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
  terminals `pty_spawn` starts with `auto_typed` ([docs/guide/safety-nets.md](docs/guide/safety-nets.md) *What NexTerm types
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
  live off and on again, with the write count unchanged, each read once
  two screenshots agree. Without the theme re-assign in the registry it
  fails, with bold red drawn 204,0,0 against the plain red's 219,70,70
  (without only `clearTextureAtlas()` it passes in headless Chromium); it
  skips, saying
  so, in a browser without WebGL2. Its own agent-browser session, without
  the variables that attach one to another browser; skips without
  agent-browser. [docs/guide/settings-and-themes.md](docs/guide/settings-and-themes.md) H28 is left for WKWebView and WebView2.

The settings have SET-38 and SET-39 (`settings`) and SW-B7-01 and SW-B7-02
(`settings_window`). What needs a person is [docs/guide/working-in-a-terminal.md](docs/guide/working-in-a-terminal.md) H25 and H26, [docs/guide/safety-nets.md](docs/guide/safety-nets.md) H27, [docs/guide/settings-and-themes.md](docs/guide/settings-and-themes.md) H28 and
[WINDOWS_VERIFICATION.md](WINDOWS_VERIFICATION.md) V79 and V80.

### Follow-up fixes after v0.40.0 (T-20261207-212239-fac5)

- **`separator_focus.test.js` (DV-1 to DV-18, DV-99)** — the divider focus
  release on a fake window and document ([docs/guide/terminals-panes-and-groups.md](docs/guide/terminals-panes-and-groups.md) *Split*). DV-15 to DV-18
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

What needs a person is [docs/guide/terminals-panes-and-groups.md](docs/guide/terminals-panes-and-groups.md) H29 and
[WINDOWS_VERIFICATION.md](WINDOWS_VERIFICATION.md) V81.

### Lines held for the first prompt (T-20261207-212239-c898, items 1 and 5a)

Both new files are registered in `runner.js` right after
`auto_typed_spawn`, `prompt_hold` first.

- **`prompt_hold.test.js` (PH-00 to PH-09)** — item 1, the store's hold
  ([docs/guide/safety-nets.md](docs/guide/safety-nets.md) *Held for the first prompt*). The browser mock reports the first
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

What needs a person is [docs/guide/safety-nets.md](docs/guide/safety-nets.md) H32 and
[WINDOWS_VERIFICATION.md](WINDOWS_VERIFICATION.md) V84.

### OSC 52 write rate limit (T-20261207-212239-c898, item 5b)

- **`osc52.test.js` O52-11 to O52-17** — the limit in `Osc52Addon`
  ([docs/guide/working-in-a-terminal.md](docs/guide/working-in-a-terminal.md#programs-setting-the-clipboard-osc-52) *Programs setting the clipboard*): 4 writes per terminal in any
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

### Copy Diagnostics (T-20261207-212239-a374)

The backend half: the in-memory ring of problems, the panic hook and
`diagnostics_snapshot` (src-tauri/src/diagnostics.rs,
src-tauri/src/commands/diagnostics.rs), and the backend's problem and
lifecycle lines, which now go through `diagnostics::report`.

- **`cargo test diagnostics`** in `src-tauri` — `diagnostics::tests`. The
  ring: at most 200 entries, oldest first, numbered from 1, with the 50
  oldest of 250 counted as dropped; at most 64 KiB of message text (64 of
  100 one-KiB messages kept, and never over the cap after any of 400 pushes
  of mixed sizes, the newest always kept); a 2 KiB message of three-byte
  characters (and one of four-byte characters) cut to 1020 bytes plus `…`
  on a char boundary, a message of exactly 1 KiB kept whole; consecutive
  identical messages (same level, area and text) one entry with a count and
  the last time, while a different level, area or text, or the same text
  later, makes a new entry, and a flood of 10 000 repeats pushes nothing out.
  `stderr_line` is byte for byte the `[NexTerm] <message>` line the sites
  printed before. Retry 2, run 9 (failure-2 sections 1 and 2): `report()`
  takes a `&'static str` summary and the line; the ring keeps the summary
  only (a canary in the line is in no entry) and stderr gets the line. The
  panic hook's body `on_panic` records `panicked at <file>:<line>:<column>`
  and, only for a `&'static str` payload (`panic!("literal")`), that text
  through `panic_summary` (first line, quoted spans `<text>`, 200
  characters); a `String` payload — `panic!` with an argument, `assert_eq!`,
  a char-boundary slice, `unwrap` on an `Err`, `expect` on `None`, a serde
  error, each checked first to carry its canary — is recorded as
  `(formatted message withheld)`, with no canary and no thread name, before
  the previous hook runs once with the same panic; a ring held by someone
  else makes it give up recording rather than hang. A source scan proves
  `set_hook(` appears once (diagnostics.rs) and `install_panic_hook();` is
  called as main's first statement and, besides, only once in the tests,
  right after the child-process gate below.
  `diagnostics_real_panic_hook_records_a_spawned_thread_panic_in_a_child_process`
  re-runs the test binary (`--exact`, this one test) with
  NEXTERM_DIAGNOSTICS_HOOK_CHILD set: only that child installs the real
  hook, panics in a spawned thread three times (a slice, a formatted panic,
  a literal) and prints its ring; the parent checks the entries exactly
  (withheld, withheld, `: a static hook refusal`), each at the line of its
  own panic site, which `line!()` takes on that line before the gate (run
  12, failure-4 C3: the hook is in diagnostics.rs too, so only the line
  tells the panic's place from the hook's), no canary, `é` or thread
  name in them, and that the child's stderr (the previous hook) still shows
  the whole panic. `commands::fs::open_root_tests::a_folder_that_cannot_be_watched_leaves_no_folder_name_in_copy_diagnostics`
  drives the folder-watch site with a real folder `Acme FOLDERCANARY Plan`
  and with `D:\Clients\Acme FOLDERCANARY Secret` and
  `\\server\share\Client FOLDERCANARY X\y z`: no entry has the canary, the
  site's fixed summary is there. Mutations: evidence-run8/mutations-rust.txt
  and evidence-run9/mutations-rust.txt (the ring keeping the line, a
  `String` payload kept, a static one withheld, no column), and
  evidence-run12/mutations-rust.txt (the hook's own line recorded instead
  of the panic's). The OS facts: SystemVersion.plist, os-release(5)
  (quotes, escapes, comments, a key that is a suffix of another) and the
  Windows 11 name from build 22000 are read from invented fixtures, and
  `os_facts()` and `uname`'s release are checked on the machine the suite
  runs on. The mask material dedupes the user names from USER, USERNAME,
  LOGNAME and each home folder's last segment (invented canary values).
  The JSON field names of the snapshot, an entry, the OS facts and the mask
  material are pinned, with `None` sent as null and levels in lower case.
- **`ipc_contract.test.js`, IPC: diagnostics_snapshot** — registered in
  `generate_handler!`, `async` and snake_case, taking nothing from the
  webview, and wrapped by `diagnosticsSnapshot()` with nothing but the
  command name; inside Tauri the call rejects instead of answering with the
  mock's invented facts; the Rust structs' fields are read from the source
  and pinned, and the browser mock answers, for macOS, Windows and Linux,
  with exactly those field names in the kinds serde writes (a kernel on
  Linux alone, a build number off Linux), its ring copied field by field.
- Each of six mutations of diagnostics.rs turns a named cargo test red
  (repeat-collapse removed, the previous hook not called, the stderr format
  changed, the dropped count not counted, the cut not on a char boundary, an
  entry cap of 201), and each of two of the JS side turns an ipc_contract
  case red (the mock renaming `time_ms`, the command left out of
  `generate_handler!`).
- **`diagnostics_backend_sites.test.js`** (DBS-*) — every problem the
  backend prints goes through `diagnostics::report`. A source scan of
  src-tauri/src with comments and string and char literals blanked, test-only
  items found by their braces (any cfg that is false without `test`, and
  `#[test]` functions, an in-function `#[cfg(test)]` block included). DBS-01
  runs the scanner on an invented file first (strings and raw strings with
  braces and the macro's name in them, `'{'`, `'\''`, lifetimes, nested
  block comments, a cfg that is true on Linux without `test`), so a broken
  scanner fails by name. DBS-02: no `eprint!`/`eprintln!` in product code
  except the one in `report()` and program_status's opt-in `debug()` trace;
  DBS-03 pins those two as they are. DBS-04: the 24 sites of F2 each report
  at their level and area with their exact fixed summary and their stderr
  line (the two control lifecycle lines are info; the line is the old one
  minus `[NexTerm] `, which `stderr_line()` adds back), and there are
  exactly 24. DBS-05: the scrollback and agent history log helpers forward
  a `&'static str` summary and their `line`, the scrollback one still
  counts `LOGGED`, and each of their 7 callers passes a literal summary,
  pinned. Run 9: DBS-07, every product `report()` passes a string literal
  summary (a const, `&format!`, `concat!` or a renamed import fails);
  DBS-08, every pinned summary goes through the report word for word and no
  wording of the stderr lines does. DBS-06: the 33 test-only `eprintln!` skip notes are seen and
  left alone (none calls `report()`).
- **`cargo test a_logged_line`** — `scrollback::tests` and
  `agent_history::tests`: a line through either log helper leaves
  its caller's fixed summary in the diagnostics ring as a warning of its
  area, never the line (a canary in it is absent; run 9), and the
  scrollback one is still counted for its folder.
- `diagnostics_report_records_into_the_app_ring` was retargeted when the
  sites were routed: tests running in parallel now report into the same app
  ring, so the two back-to-back calls are one entry with a repeat of 2
  unless a `seq` between them shows that something else came in between.
- Each of nine mutations turns its case red (run 2): the control "listening
  at" line or the Windows "another user" line put back as a bare
  `eprintln!` (DBS-02, DBS-04); a bare `eprintln!` after the in-function
  `#[cfg(test)]` in agent_history.rs (DBS-02); a test skip note sent through
  `report()` (DBS-06); the scanner no longer blanking strings (all six DBS
  cases); either log helper put back as a bare `eprintln!` (its
  `a_logged_line` test); the scrollback helper not counting (the new test
  and three existing refusal tests); repeat-collapse removed (the
  retargeted report test, on its `seq` check).
- Not reached by a test: the two lines that adapt `PanicHookInfo` to
  `PanicFacts` and the closure `install_panic_hook` installs, because only a
  process-wide hook is handed a `PanicHookInfo`. The Windows registry read
  (`DisplayVersion`) and the Linux branch of `os_facts` run only on those
  platforms, in the CI job of each. So do the two Windows-only routed sites
  (the keep-awake thread in power.rs, the "another user" line in
  control/windows.rs): DBS-02 and DBS-04 read them, but they compile only in
  the Windows CI job.

The page half (run 3): the page ring, its capture and the masker
(src/lib/diagnostics.js), installed once from src/main.jsx before the first
render.

- **`diagnostics_capture.test.js`** (DC-*), AC6, on a fake window, console,
  toast store and system store of its own. DC-01: nothing is recorded before
  `installDiagnosticsCapture()` runs, each source is after it, nothing once
  it is removed, and every original (console methods, listeners, the toast
  subscription) is put back. DC-02: window 'error' keeps
  `Uncaught <name> at <script>:line:col` (no query, no path), never the
  message, and 8 frames of stack; an event that says nothing is
  `Uncaught Error`. DC-03: unhandledrejection keeps an error's name and its
  first frame's place, a text reason as `(text, N chars)`, any other value
  as its kind (run 10, failure-2 section 3). DC-04: the original console
  method runs first (the ring is still empty while it runs) with the very
  arguments and its return value handed back; the entry keeps the first
  argument and the errors' names and codes after it, nothing else. DC-05: an error toast is kept
  once when it comes up, a confirmation never, on a store of the suite's own
  and on the app's toast store (shown twice: one entry, repeat 2). DC-06: the
  bounds AC6 names as numbers (200 entries, 65536 bytes, 1024 bytes a
  message, 8 stack lines, 80 characters a toast diagnostic), 250 warnings
  leaving the newest 200 with 50 dropped, words of three-byte characters cut
  on a character boundary with `…`, whole words only. DC-07: repeat-collapse, and a different level between
  starts a new entry. DC-08: a value whose toJSON logs and throws, a Proxy
  that throws on every read, and an original that throws: the console sees
  every call, only the outer one is recorded, the caller sees what it saw
  before. DC-09: a second install wraps nothing twice and hands back the
  same removal. DC-10: an entry is masked as it is kept (any home, a token)
  and with the home, user and host the system store gives once it gives
  them. DC-11: main.jsx imports and calls it once, before `createRoot(`, and
  no other file of src/ calls it. DC-99 tears down.
- **AC15 in the same file** (DC-15a to DC-15c): the terminal store's own
  fallbacks, driven with a notice sink that shows nothing and the capture on
  the global console (its warn and error stubbed silent for the case): a
  project command refused in a terminal that is gone ('this' and 'split'),
  two opencode resumes that continue the folder's most recent conversation
  (nothing listed for its folder; no conversation of its title), and a saved
  terminal whose shell fails both tries. Each has a canary in the user's own
  text (the line, the folder, the conversation title, the terminal title):
  the console still shows it, the ring holds none of it, and holds one
  command-free entry for the event (its fixed message, repeat 2 where the
  event came twice). The report's half (run 4, DC-15d to DC-15f): the same
  three fallbacks, then the full report built as Copy Diagnostics builds it
  (`collectDiagnosticFacts` with the mock backend's snapshot, then
  `buildDiagnosticsReport`) from the real ring and the real stores, with the
  terminals that hold the canary folder and titles still open: no canary in
  the report, and the command-free entry listed under the page's problems
  (repeat 2 where the event came twice). These three read only the report.
- **`diagnostics_masking.test.js`** (DM-*), AC7, the masking half: invented
  canaries only. DM-00 runs the leak check on the identity function first,
  so each case fails if the masker were the identity. DM-01: the home as
  `/Users/…` and `C:\Users\…` in both slash directions, lower case, doubled
  backslashes, the `\\?\` and `//?/` prefixes, file:// URLs, an 8.3 short
  name, and other users' homes under /Users, /home, /var/home and
  C:\Users. DM-02: a home with a space as a file:// URL with %20. DM-03: the
  user name as a whole word in any case, the host and its .local form, the
  name's 8.3 form outside a home. DM-04: ghp_, github_pat_, sk-ant-,
  sk-proj-, AKIA, AIza, xoxb-, npm_, a JWT, `password=`, a Bearer header, a
  URL credential and a PEM block (line by line, the lines around it
  intact), through scrollbackSnapshot.js's masker. DM-05: the backend lines
  run 2 found carrying a path (the opened folder, the agent history file,
  NEXTERM_CLI, the control socket) on macOS, Windows and Linux, with and
  without the home known. DM-06: ESC, C1, NUL, tab and DEL written as `\u`
  escapes, the newline kept. DM-07: a two-letter user name not masked in
  words, its home still masked. DM-08: masking twice gives what once gave,
  for a user called "user" on a host called "host" too. DM-09: the material
  the page notes is the default, a home's last segment counting as a user
  name.
- **The report in the same file** (run 4, src/lib/diagnosticsReport.js).
  DM-10 (AC8): canaries in a terminal's buffer (fields of the tab and of its
  renderer summary), the typed-command history (`recordCommand`), the mock
  clipboard and a navigator clipboard that counts reads, an environment
  variable (in `process.env` and as a stray snapshot field), a file in the
  mock's file system (and as a stray snapshot field), three tabs' titles,
  folders, session ids and agent titles: none reaches the report, no tab or
  session id either, the clipboard is never read, the mask material is not
  printed, and the terminals are exactly `T1:` to `T3:` with shell kind and
  file name, renderer and agent kind. DM-11 (AC7, the report's half): the
  backend ring holding every fixture line raw plus the PEM block, the page
  ring the same lines recorded before the page knew the home: the report
  keeps no canary, masked and not dropped, also when only the snapshot
  carries the mask material. DM-12 (AC10): app version and build, OS name,
  version and build, arch, webview, page language and pixel ratio, terminal
  and group counts, each terminal's line, the changed settings, and both
  rings with their dropped counts; with the page ring filled through
  `recordPageProblem` (300 one-KiB messages of 8-letter words, since run 10)
  and the backend ring at 200 one-KiB messages, the report is at most 65536 bytes yet over 60000, each
  ring lists some and leaves out its oldest, the counts add up, the newest
  of each is kept; a page ring handed in with 200 one-KiB messages and full
  stacks stays within the bound too.
- **`diagnostics_report.test.js`** (RS-*, DR-*), run 4. RS-01 drives the real
  terminalRegistry.js under the WebGL model (webgl/harness.js, xterm's
  double): `rendererSummary()` is a Map by tab id of exactly `renderer`
  (webgl or dom), `lost`, `released`, `attached` and `failures` — a terminal
  shown, one hidden keeping its renderer, one never shown (not "released"),
  a lost context seen at once, then let go on screen with one failure and a
  new renderer after the backoff, a terminal hidden five minutes released and
  given one again when shown, a disposed one gone; booleans and numbers
  only. AC9: DR-01, every key of SETTINGS_DEFAULTS in exactly one of
  `DIAG_SETTINGS_LISTED` and `DIAG_SETTINGS_WITHHELD`, no stale key in
  either, F8's six withheld keys withheld, both lists frozen (a setting added
  with no decision fails here); DR-02, the user commands, the custom start
  folder, the editor command, an imported theme (and its id as the current
  theme), key bindings (an id that is no command counted, never named, no
  chord) and the default shell's path, each with a canary, shown only as
  changed, a count, or the shell's kind and file name; DR-03, a key in
  neither list withheld as a string, a list and a map, a strange key name
  not printed, a key added to the defaults with no decision withheld; DR-04,
  listed values shown, a listed value not of its kind (enum, number, boolean,
  theme id) withheld, the font family cut to 100 characters and masked. The
  builder: DR-05 only changed settings (`{}` and `[]` equal by content, an
  absent key at its default, functions skipped); DR-06 pure (same text twice,
  facts unchanged, the header first); DR-07 T1..Tn from the named fields
  only, a stray title, folder, id or buffer in a fact ignored, past 100
  terminals the rest counted; DR-08 no backend facts said as such (run 11:
  with one of the copy's fixed reasons), the page ring still in; DR-09 the webview engine from the user agent (WebView2,
  WebKit) with the backend's version, the kernel on Linux; DR-10 a backend
  message the ring cut inside a token: the token left out whole (run 10),
  the cut still shown; DR-11 the collector: no
  tab id, title, folder or session in its facts, the system shell for a tab
  naming none, only SETTINGS_DEFAULTS's keys, the IME trace as on/off and a
  count (its Hangul never in the report), the snapshot's mask material noted
  for the page ring, and no renderer read without a page.
- Each of 20 mutations turns its case red (run 4,
  runtime/reports/T-20261207-212239-a374/evidence-run4/mutations.log):
  `released` not asking whether there ever was a renderer, a lost context
  not reported, a text field in the summary (RS-01); externalEditorCommand
  out of the withheld list, a new key added to SETTINGS_DEFAULTS (DR-01); a
  key in neither list shown (DR-03); the user commands shown, key binding ids
  not filtered (DR-02); a listed enum not checked (DR-04); an imported theme
  id shown (DR-02, DR-04); the raw value printed (DR-02 to DR-04); the report
  not masked, the builder ignoring the snapshot's mask material (DM-11); the
  bound removed, the newest left out instead of the oldest (DM-12); a cut
  message masked without its cut end (DR-10); terminals named by tab id
  (DM-10, DM-12, DC-15e); the collector not noting the mask material, the
  IME trace's entries handed in (DR-11); the AC15 filter removed (DC-15a to
  DC-15f — the report's half red on its own).
- Each of 30 mutations turns its case red (run 3,
  runtime/reports/T-20261207-212239-a374/evidence-run3/mutations-*.log): the
  AC15 filter removed (DC-15a, b and c), each of the three terminal store
  lines put back with the user's text in the message (its DC-15 case), the
  entry recorded before the original runs (DC-04), the re-entrancy guard
  removed (DC-08), an entry cap of 201, a value cut at 301, 9 stack lines,
  the byte cap doubled, the cut not on a character boundary (DC-06, and
  DC-02 or DC-04), repeat-collapse removed, the toast subscription removed,
  install not idempotent, no masking when kept, main.jsx not installing, the
  full script URL kept (each its case); the identity masker (every DM case
  but DM-00), and each masking step removed or weakened: the `\\?\` prefix,
  the secret masker, %-escapes, 8.3 names, the three-letter minimum, the
  placeholder guard, control escapes, the any-user home rule,
  case-insensitive homes, the host's .local form, line-by-line secrets.

The copy and the error boundary (run 5): `copyDiagnosticsAndConfirm` in
src/lib/diagnosticsReport.js, the palette's Copy Diagnostics
(`cmd-copy-diagnostics`, src/lib/paletteItems.js, dispatched in
CommandPalette.jsx) and the top-level boundary
(src/components/common/ErrorBoundary.jsx, wrapped round `<App />` in
src/main.jsx).

- **`tests/e2e/tier1-features/commandPalette.test.js`**, AC11. TC-PAL-03's
  exact lists were retargeted from 29 and 30 to 30 and 31 (Copy Diagnostics
  is always listed, right after Copy IME Trace; both states still exact).
  TC-PAL-10: with canaries in a terminal's title and folder, the saved
  commands, another user's home in both rings, a token and a password, the
  palette's Copy Diagnostics (run through the harness's mirror of the
  palette's dispatch) asks the backend for its snapshot and makes exactly one
  `clipboard_write_text` call through the mock, whose text starts with the
  report header and has every section (App, System, Terminals, Settings, IME
  trace, both rings with their counts), both problems masked and no canary;
  the toast is the one confirmation 'Diagnostics copied (2 problems, masked)
  — paste it into your report'. TC-PAL-11: the mock refusing the write, once
  in clipboard.rs's words followed by the whole report and once with the
  report as the whole reason: one error toast, 'Not copied: could not write
  the clipboard' and 'Not copied: the clipboard refused it', quoting no line
  of the report; nothing reached the clipboard. TC-PAL-12 (F10): a refused
  snapshot copies the page part alone, saying 'Backend facts: unavailable
  (the backend refused the request)' — never the refusal's own words, 'the
  backend is busy' (run 11, failure-3 N3) — and listing no backend
  problem, confirmed with '1 problem'; a snapshot that never answers is
  given up after the wait (30 ms in the case) and said as 'the backend did
  not answer within 30 ms'.
- **`palette_mounted.test.js`** PM-22: the mounted palette runs
  `copyDiagnosticsAndConfirm` once, with no argument, for Enter on its row
  (right after Copy IME Trace), closes, and gives the keyboard back. The
  report module is stood in for there (counted), as the command index is.
- **`diagnostics_error_boundary.test.js`** (EB-*), AC12, on react_page.js
  with the boundary bundled (the page ring, report, stores and mock are the
  bundle's own, exported for the cases). EB-01: a component that throws
  while drawing (a home path and a token in its message) leaves the fallback
  in place of the tree: the title, the summary 'Error: could not draw
  /Users/<user>/notes.md with ghp_[hidden]', no stack and no canary on the
  page, a Copy Diagnostics button; the page ring holds one entry, error,
  area 'react', the error's name and where it was thrown (never its
  message, since run 10) and the component stack (Thrower first, as
  `diagnostics_error_boundary.test.js:L:C`, then div and ErrorBoundary; no
  script path or URL). React's own "The above error occurred" note
  is the only console output allowed. Since run 8 (failure-1 B3) EB-01 and
  EB-04 install the page ring's capture on the console React writes to and
  on the page's window, so the one entry is the real set: React's console
  line for the error the boundary takes is not recorded
  (`noteBoundaryCatching`, set in getDerivedStateFromError, cleared after
  componentDidCatch records). React's development build can also replay
  the error as a window 'error' event in a real browser; this page has no
  `document.createEvent`, so that replay is not exercised, and a release
  build has none. EB-04 (run 10, failure-2 section 3): a TypeError with
  code ERR_SPAWN whose message starts `pty_spawn failed: psql -h prod-db`
  with an unquoted canary, a quoted one and one after 200 characters is
  kept as `TypeError ERR_SPAWN at <file>:L:C`; the screen still shows the
  masked message, and no word of it is in the ring or the copied report. EB-02: the button copies the report
  through the mock (the error and its component in it, no canary) and says
  'Diagnostics copied (1 problem, masked) …' in the polite status line
  beside it (the toast host is inside the App the boundary replaced); a
  refusal quoting the report is said as an alert, 'Not copied: could not
  write the clipboard'. EB-03: with nothing thrown the children draw as they
  are and nothing is recorded; main.jsx imports it and wraps `<App />` in it
  inside StrictMode, after `installDiagnosticsCapture()`.
- Each of 13 mutations turns its case red (run 5,
  runtime/reports/T-20261207-212239-a374/evidence-run5/mutations.log): the
  palette entry removed (TC-PAL-03, TC-PAL-10 to 12, PM-22); the palette's
  case doing nothing (PM-22); the report written through
  navigator.clipboard (TC-PAL-10 to 12, EB-02); the refusal quoted in the
  toast (TC-PAL-11, EB-02); a failed snapshot ending the copy (TC-PAL-12);
  no wait limit (TC-PAL-12 never ends); the count not counted (TC-PAL-10,
  TC-PAL-12, EB-02); the boundary without getDerivedStateFromError, not
  recording, not masking the summary, its button not wired, the component
  stack not kept (EB-01 or EB-02); main.jsx without the boundary (EB-03).

- **`diagnostics_fail_closed.test.js`** (DF-*), failure-1 sections 1–6
  (runs 7 and 8), the page ring and the report failing closed, with
  invented canaries. DF-01..03: `scrubDiagnosticText` writes absolute paths
  in every spelling `<path>`, URLs of any scheme `<url>` and quoted spans in
  four quote styles `<text>` (an unclosed quote to the end), and leaves
  apostrophes, `1 / 2`, the AC15 fixed messages and its own placeholders;
  twice is once. DF-04..08: a console call keeps its first argument when it
  is text that starts with one of NexTerm's heads (scrubbed; run 11), an
  error's name and code only, a value's kind; a withheld message alone;
  xterm's exact 'Parsing error: ' with terminal bytes after it, while any
  other xterm line is a library's; two warnings differing in a path
  collapse. DF-09..11: an error
  toast is the fixed words 'error toast' (driven through the terminal
  store's read-only refusal with a title canary). DF-12/13: openExternal's
  refused file:// link and editorStore's unopened file. DF-14/15: backend
  entries scrubbed at report time; the report's own words unchanged.
  DF-16: window errors and rejections keep the name and the place, never
  the message, and frames only. DF-17: strictCwd's refused spawn. DF-18
  (run 10; in run 8 it kept 160 characters): a window error, a rejected
  error and a text reason keep no word of the message — canaries in the
  first words, in quotes and after 160 characters absent from ring and
  report; DF-19, a Windows home under `Users\` with
  a space in the name is one `<path>` to the scrubber and one `<user>` to
  the masker, up to the next separator; DF-20, a secret name's value
  however short, 32+ hex digits (with a digit and a letter) and 40+ base64
  characters (with a capital, a small letter and a digit) are `[hidden]`,
  directly, through `maskDiagnosticText` and through the ring — and words,
  versions, short git hashes, a UUID, relative paths, file:line, a slash
  run, one-letter and all-digit runs and the report's own field lines are
  not; DF-21, a text cut inside a user's name has that start masked; DF-22,
  a report from both rings full of 1 KiB slash runs builds in under 200 ms
  (about 1.3 s before the lookbehind); DF-23, React's console line for the
  error the boundary is taking is not recorded, other lines are, and after
  it the same line is again. Run 10 (failure-2 sections 3, 4 and 6):
  DF-24, quotes — `'Bob's Secret Plan'`, ‘…’, «…», ‹…›, 「…」, 『…』, „…“,
  a quote opened at a word's edge and never closed — through the scrubber,
  the ring and the report; DF-25, `./`, `../`, `~name/`, paths after `<`,
  `>` and `|`, `git@host:repo`, e-mail, IPv4 and IPv6 addresses written
  `<path>`, `<email>` and `<ip>`, while placeholders, versions, times, Rust
  paths, `@types/node` and the report's fields stay and twice is once;
  DF-26, `dropCutWord`, and a 64-hex and a 44-character base64 key across
  the old 160-character cut, the page ring's 4 KiB read and the backend
  ring's 1 KiB cut: no 8 characters of either key left; DF-27, reviewer
  A's `pty_spawn failed: psql -h prod-db -U admin CMDCANARY exited 1` as an
  error rejection, a text rejection and two window errors: exact entries,
  no word of the command in ring or report; DF-28, a thrown string as its
  length, a symbol and a number as their kind, a code or a name that is no
  identifier left out, a stack with no frame kept as none, a
  JavaScriptCore frame's place; DF-29, every stack the ring keeps is
  frames (a script's URL or path as its basename:line:col, the rest
  scrubbed) and the report scrubs each stack line again. Run 11
  (failure-3 N1, N3): the cases that drove the console with a made-up head
  (`[x] `) use a real one (`[Terminal] `, `[EditorStore] `), and DF-24/25
  now also check the ring's lines exactly; DF-30, reviewer A's three
  canaries (`/Users/bob/Clients/Acme CWDCANARY Plan`, `D:\Work\Client
  WINCWDCANARY Folder`, `src/RELCANARY/secret.txt`), a made-up head and a
  line that only mentions a real head, written by a library on the global
  console as warnings and errors: in neither ring nor report, which list
  exactly `console warning from a library (text withheld)` and `console
  error from a library (text withheld) [Error ENOENT]` with their repeats,
  while NexTerm's own line is kept; DF-31, a snapshot refusal quoting a
  folder (as text, as an Error, thrown) is 'the backend refused the
  request', a timeout 'the backend did not answer within 30 ms', and the
  builder prints any other reason as 'reason withheld'. Mutations:
  evidence-run7/mutations*.txt, evidence-run8/mutations-js.txt,
  evidence-run10/mutations-js.txt (each of 20 run-10 mutations turns a
  named case red; the timing case is the R6 one) and
  evidence-run11/mutations-js.txt.
- **`diagnostics_console_sites.test.js`** (DCS-*), run 7: a source scan of
  every `console.warn` / `console.error` call in `src/` (and the scrollback
  modules' forwarded `warn()`), keyed by file, method, the first argument's
  source and a count, each classified `fixed` (a plain literal), `scrubbed`
  (with a reason) or `withheld` (a const built with
  `withholdConsoleDetails`); it fails on an unknown or changed site, a
  wrong count, a stale entry, `console[...]`, a console method passed
  around uncalled, or (run 10, R6) the console reached under another name —
  `console?.warn(…)`, `const c = console`, `const { warn } = console`,
  `(console).warn(…)` — unless that site is classified; DCS-04 runs the
  scan on each of these forms. Run 11 (failure-3 N1): DCS-05 pins
  `CONSOLE_HEADS` (src/lib/diagnostics.js) both ways — every site's head
  (its `[Tag] `, else its whole literal; a withheld site's from its
  constant; a template's fixed words before the first `${`) is listed, and
  every listed head is some site's head — and checks the scan's helpers;
  DCS-06 pins `CONSOLE_LIBRARY_LINES` (xterm's `xterm.js: Parsing error: `)
  against node_modules/@xterm/xterm/lib/xterm.mjs (its `"xterm.js: "`
  prefix and `_logService.error("Parsing error: ",` call), so a changed
  xterm fails the scan.

The new test files of this task, all registered in
`tests/adversarial/runner.js`: `diagnostics_backend_sites.test.js` (DBS-*),
`diagnostics_capture.test.js` (DC-*), `diagnostics_masking.test.js` (DM-*),
`diagnostics_report.test.js` (RS-01, DR-*),
`diagnostics_error_boundary.test.js` (EB-*),
`diagnostics_fail_closed.test.js` (DF-*) and
`diagnostics_console_sites.test.js` (DCS-*). Changed suites: `ipc_contract`
(diagnostics_snapshot), `palette_mounted` (PM-22),
`agent_history_palette` (the report module stood in for, no assertion
changed) and `tests/e2e/tier1-features/commandPalette.test.js` (TC-PAL-03
retargeted, TC-PAL-10 to TC-PAL-12; in retry 1 TC-PAL-10 and TC-PAL-12
expect the canary paths as `<path>`, since every message is scrubbed before
it is masked, still exact). The [docs/guide/copy-diagnostics.md](docs/guide/copy-diagnostics.md#reporting-a-problem-copy-diagnostics) section
*Reporting a problem: Copy Diagnostics* says what the report holds and what
is masked; `copy_feedback` CF-10 still finds its words in the README's
Toasts paragraph, to which a sentence on Copy Diagnostics was added after
the ones it reads.

No suite runs the app, a real webview (WKWebView, WebView2, WebKitGTK), a
production React build or the native clipboard write. What needs a person is
[docs/guide/copy-diagnostics.md](docs/guide/copy-diagnostics.md) H33 (macOS) and H34 (Linux, X11 and Wayland, paste before and after
quitting) and [WINDOWS_VERIFICATION.md](WINDOWS_VERIFICATION.md) V85 (a
release build with no console, `C:\Users\<name>` masked in both slash forms,
the WebView2 version shown).

### Backend and test stability (T-20261207-212239-9704)

**Commands on the blocking pool.** `fs_read_dir`, `fs_search`,
`fs_write_file`, `fs_delete_path` and `git_status` (src-tauri/src/commands/
fs.rs) are `async fn` commands that run their body through
`tauri::async_runtime::spawn_blocking`, as `fs_read_file` and
`fs_read_image` already did. Before, `#[tauri::command(async)]` ran them on
one of the async runtime's worker threads, which every other async command
shares. Their IPC names, argument names, return types and refusals did not
change. Only a panic inside the body (a `JoinError`) gives a new answer, the
command's own error string: "Reading the folder stopped unexpectedly: …",
"The search stopped unexpectedly: …", "Saving the file stopped
unexpectedly: …", "The delete stopped unexpectedly: …" and "Reading the
folder's git status stopped unexpectedly: …". None of them goes to stderr
or the diagnostics ring, so `diagnostics_backend_sites` (DBS) pins no new
site.

- **`cargo test dispatch_tests`** in `src-tauri`.
  `the_copy_and_the_listing_run_on_the_blocking_pool` lists the five names
  beside the eight it had. Each name was turned back into
  `#[tauri::command(async, …)] pub fn` with its old body, one at a time, and
  each time the test failed with "<name> is gone, or no longer an async fn".
- **`cargo test commands::fs`**.
  `entry_tests::a_folder_is_listed_inside_the_open_folder_and_nowhere_else`
  checks that `read_dir_in`, the helper `fs_read_dir` hands to the blocking
  pool, confines paths exactly as `confined` did: a folder inside the open
  folder is listed by a relative path, an absolute path or one through
  `..`, and nested as deep as asked. A folder outside is refused, and so
  is every path while no folder is open.
- **ET-10** (`explorer_trash.test.js`) is retargeted. The reason is written
  next to it: the signature is now `pub async fn fs_delete_path(state:
  State<'_, AppState>, …)` and the body works on a clone of the workspace.
  It still pins the same four parameters and the same flag that chooses
  between the bin and the permanent delete with the same mover. It now
  also pins the snake_case attribute and the `spawn_blocking` that holds
  the branch. Two mutations were each shown to fail it: the old sync form,
  and the bin branch calling `delete_in`.
  - **CRLF (review RB1, run 9).** The first retarget put a literal `\n`
    between the attribute and the signature, and this file's `read()`
    does not normalise line endings. Windows checks the repo out with CRLF
    (there is no `.gitattributes`, and the adversarial runner runs on
    `windows-latest`), where that pin fails; the base pin used only `\s*`.
    The line break is now `\r?\n`, and ET-10 holds both pins against an LF
    and a CRLF copy of fs.rs made in memory, so the check does not depend
    on how this checkout ended its lines. An in-memory check
    (evidence-run9/et10-crlf-check.txt): the run-1 regex matches the LF copy
    and not the CRLF copy; the new one matches both, and still rejects a
    sync `fn` and a blank line between the attribute and the `fn`. With the
    `\n` put back, ET-10 fails on "fs_delete_path pin, CRLF copy" in this
    LF checkout. The other pins this task added or changed were checked for
    the same mistake: none has a literal `\n` against unnormalised source
    (main.rs's exit-arm test reads lines and trims them; the `fs.rs`
    dispatch test reads line by line; DBS normalises CRLF before it scans,
    and DCS is unchanged).

**A known flake: SIGTRAP in `pty::locale`.** A `cargo test` run on macOS
died once (2026-11-22) with `signal: 5, SIGTRAP`. The crash report showed
the faulting thread in `locale_exists` → `newlocale` →
`__time_load_locale`, where the allocator trapped. The next 17 runs
passed. The likely cause is parallel test threads calling
`newlocale`/`freelocale` at the same time, but that is not proven.
`locale_exists` now holds a process-wide `Mutex` (`LOCALE_PROBE`) around
those two calls, in product code. The app probes only during `lang_for`'s
one-time setup, so the lock costs it nothing.

- **`cargo test pty::locale`** in `src-tauri` ran 10 times in a row with
  18/18 passing each time.
  `a_probe_waits_while_another_one_holds_the_c_library` holds the lock
  and starts `locale_exists("C")` on another thread, which reports when it
  has started. The probe has not answered 300 ms later. After the lock is
  released it answers `true`. With the lock taken out of `locale_exists`
  the test fails (`left: Ok(true)`, `right: Err(Timeout)`). The 300 ms is
  only how long the test watches. A held lock can never let the probe
  answer, so a loaded machine cannot make the test fail.
- What this cannot show: the SIGTRAP was seen once in 18 runs, so no number
  of green runs proves it gone. The test shows only that two probes no
  longer overlap. Code elsewhere in the process that calls `newlocale` on
  its own thread (WebKit, say) does not take this lock.

**Races and clocks in the Rust tests.** A test may wait for an event, but
it may not bet on how fast the machine is. The rule used here: an upper
time bound that only stands for "before the end" or "not forever" becomes
an order or event check. A wait that is still needed becomes a hang guard
(30 s, or the child's own end), which only turns a hang into a failure.
Lower bounds stay, and so does a bound that is itself the property.

- **`scrollback::tests::a_sweep_never_lands_in_the_middle_of_a_write`.**
  The 40 writes could end before the sweeper thread first ran, and then
  the test checked nothing. Now the sweeper signals its first finished
  sweep on a channel and counts sweeps in an `AtomicU32`. The writes start
  only after that signal and go on past the 40 until a whole sweep has
  begun and ended among them. The writer also stops if the sweeper thread
  has ended, so a failed sweeper is reported by the join instead of hanging
  the test. A new premise checks that at least 2 sweeps ended during the
  writes. Every old assertion stays. Ran 10 times in a row. With the lock
  taken out of `retain_only`, the write fails and the test fails.
- **`pty::flow_gate`**:
  - `a_silent_page_is_given_the_far_mark_after_the_stall_…` had
    `waited < 3 s`, and `a_word_from_the_page_ends_the_stall` slept 1.5 s
    and then looked. Both only meant "the stall let go of the reader by
    itself". That is now checked as an event under the hang guard, with
    nothing acknowledged and the gate never closed. `waited >= 300 ms` (the
    stall) stays.
  - `while_every_window_is_minimised_…` had `< 1 s`, which only told the
    250 ms poll apart from the 30 s stall. The stall is now beyond the hang
    guard, so being let go at all is the poll's doing.
  - Ran 10 times in a row. With the stall made 1000 times longer, the first
    two tests fail at the guard. With the poll removed, the third does.
  - Left as they are: the "still held" checks (`!is_finished()` after a
    sleep). They are lower bounds. Load can only make them pass where they
    should not; a loaded machine cannot turn them red.
- **`pty::output_batch::tests::held_output_goes_by_its_deadline_…`** had
  `< 1000 ms`, worded "sent by its deadline, not at the end". The end of the
  stream is `drop(tx)`, after the receive, so output kept for the end can
  never arrive there. The receive (under the hang guard) is the order
  check. `>= 15 ms` stays. The deadline's value is pinned without a clock
  by the `Batcher` tests. A sender made to wait an hour past the deadline
  fails the test.
- **`pty::manager::output_path_tests::a_sender_gone_never_holds_the_reader_again`**
  had `< 2 s`, which stood for "not held for good". The only wait in that
  pump is a hold, and `held <= 1` counts every hold. The pump now runs on
  its own thread. The test checks that it drains to the end by itself;
  under the hang guard, the gate is closed so the failure is reported.
  With the stall disabled, the test fails.
- **`commands::agent::tests::a_failing_cli_says_why_and_a_hanging_one_is_given_up_on`**
  had `sleep 5` against `< 3 s`. "The deadline held" is an order: the call
  gave up (the child was still running at the deadline) and returned
  before the child would have ended by itself. The child is now `sleep 60`,
  and its own end is the bound. With `kill_tree` waiting instead of
  killing, the test fails at 60 s.

**What the replaced upper bounds no longer catch (review RB3).** F5 asked
for these replacements, and AC5 records each one, so they stay. The cost:
the old bounds also caught a moderate slowdown, and the new checks do not.

- `pty::flow_gate`: a stall that lets go of the reader at 10 times its
  configured 300 ms (3 s) passes; the old `< 3 s` caught it. Only a stall
  past the 30 s hang guard fails now.
- `pty::output_batch`: an emitter that sends held output 2 s after its
  16 ms-scale deadline passes; the old `< 1000 ms` caught it. The
  `Batcher` unit tests pin the deadline's value, but not that
  `run_emitter`'s `recv_timeout` uses it.
- `commands::agent`: a `run_with_deadline` that gives up at 10 s instead
  of 200 ms passes; the old `< 3 s` caught it, the child's 60 s does not.
- The proofs recorded above are extreme mutations (a stall 1000 times
  longer, an hour late, never killed). No moderate-scale mutation is
  recorded, because these tests no longer claim to catch one.
- `pty::manager`'s `held <= 1` still catches a reader held once per stall,
  so that test lost nothing.

A slowdown of this size is left to the performance runs and to review.
Each test still proves that its event happens and keeps its lower bound.

**Timing cases in the adversarial suites.** OP-25, MP-26 and MW-20 failed
once in task C's run 8 at a load of about 25, then passed alone and in a
second full run.

- **MW-20.** The bound that failed was not the property. The warm-up
  render ('# warm') was `too-complex` because the cold worker's start took
  longer than the 1 s limit. The test assumed that a cold worker answers in
  about 0.1 s. Now `nodeMarkdownWorker()` has a `ready` promise: the thread
  posts `WORKER_READY` once its module has loaded, and the client's
  listener never sees that message. MW-20 gives '# warm' and '# again' a
  worker that has loaded, so the 1 s limit covers a parse only. The
  `took >= 950 && took < 4000` bounds are the limit itself and stay, with
  a comment. With a worker module that takes 1.5 s to load, the base test
  fails with "the worker answers", as in run 8, and the new one passes.
- **OP-25 and MP-26.** Here the budget is the property, so it stays.
  OP-25: a hover runs on the window's thread at every mouse move, and
  10 ms is its budget. MP-26: its name says "in under 2 s", and the worker
  gives up at 5 s. What both measure is the code's own cost, the fastest
  try. OP-25 already took the fastest of 3. It still takes at least 3 and
  goes on, up to 20, while every try so far is over budget. MP-26 times
  one try, as before, and only a try over 2 s is made again, up to 3 in
  all. Every try is in the message. Another process taking the CPU only
  adds to a try. Code whose own cost is over the budget is over it every
  time: with a 12 ms hover OP-25 fails ("12.1 ms"), and with a 2.1 s bound
  MP-26 fails ("2121 ms, 2118 ms, 2118 ms").

**State one suite leaves for the next.** Every adversarial file runs in one
process, so the stores are shared. ASM-22 (agent_sessions_menus) and AT-25
(attention) passed in the full runner but failed when certain files ran
shortly before them, as targeted runs do. Both causes were state a test file
left behind, not product code:

- **ASM-22: an editor leaf.** A case that places files leaves an editor leaf
  above the terminals. When the terminal store is still initialised, the next
  suite keeps that layout. ASM-22 takes the first leaf of the group on
  screen as a terminal pane, splits it and makes it active, so its setup check
  "the other pane is the active one" failed. Run one at a time before
  agent_sessions_menus, seven files made ASM-22 fail: control_dispatcher,
  editor_preview_tabs, workbench_editors, workbench_drag,
  workbench_prompts_mounted, workbench_active and workbench_layout. Each now
  calls `clearEditorLeaves()` (the store's own action, which
  workbench_restore's teardown already used) in its teardown, and then
  asserts that no editor leaf is left. control_dispatcher does it in
  `withEditors` and checks in CD-99, because its `teardown()` runs in a
  `finally`, where an assertion could hide the case's own error.
  In the six teardowns the leaves are read right after
  `clearEditorLeaves()` and asserted at the very end, after `dispose()`,
  `resetSettings()` and the `localStorage` restore (review RB4, run 9):
  asserted where they were read, a failure skipped those restores and
  spread into later suites. workbench_editors' view check is read after its
  restore and asserted last in the same way. With `clearEditorLeaves()`
  taken out again, editor_preview_tabs fails 34 cases and workbench_editors
  9, each on "teardown: no editor leaf is left for the next suite"; with
  the view restore taken out, WE-11 fails on "the views are where the case
  found them" (evidence-run9, M12 to M14).
- **AT-25: the Terminal view moved.** WE-11 (workbench_editors) moves Search
  to the bottom panel and the Terminal view to the right side bar.
  `viewLocations`, `chosenViews` and the region flags are not settings, so
  `resetSettings()` left them as they were. AT-25 then showed the Terminal
  view on the right, and the bottom panel it checks stayed hidden.
  workbench_editors now takes the view layout in `setUp`, puts it back in
  `teardown` and asserts it.
- **Still left behind, harmless today.** Eight more files leave an editor
  leaf: editor_tab_reorder, editor_models, editor_read_failures,
  editor_unsaved, editor_session_restore, editor_windows_paths,
  project_commands_store and unsaved_guard. Each leaves the store
  uninitialised, so the next `init()` builds a fresh layout, and ASM-22
  passed after each of them. activity_bar leaves a moved view, but never
  the Terminal view.
- **How to find such a leak.** Run the suspect file and then the failing
  file alone with `run-one.mjs`. Add a probe file, outside the repo, between
  them that prints the store. Every file that leaves a store as it should
  not is a candidate. The fix goes in that file's teardown, never in the
  order of the runner.

**BH-05 waits for a settled drawing, and its checks change nothing.**
`bold_bright_colors_headless.test.js` reads the WebGL renderer's colours from
screenshots. It used to take one after a fixed wait (the harness's `settle`:
two frames and 300 ms), which could catch a redraw half done on a loaded
machine.

- **Polling.** `inkedRow` takes screenshots a frame apart (`settle` is now
  that one frame wait) and decodes each one until two in a row agree: every
  letter (B, r, b) drawn on at least 20 pixels, each in the same colour as
  the reading before. After 15 s (`SETTLE_DEADLINE_MS`) it fails and shows
  the last two readings. A letter that was never drawn fails with the old
  message, "the WebGL renderer drew no B". A drawing that never settles fails
  with "did not settle". On this machine the row settles after two or three
  screenshots. What settles is then checked against the colours, as before,
  so a redraw that settles on the wrong colour still fails.
- **The probe has no side effects.** `gpu()` in the harness used to call
  `getContext('webgl2')` on every canvas in `.xterm-screen`. There are two
  such canvases, and on one without a context that call creates one. Now
  the WebGL canvas is the one the addon made. It is found through
  `webglInternals` (src/lib/webglLifecycle.js), the app's one reader of
  addon-webgl's private fields. That reader takes `WebglAddon._renderer._gl`
  (addon-webgl 0.19), and the context's own `canvas` is the canvas. It must
  be one of the screen's canvases, and its context must be a live WebGL2
  one. If an addon upgrade renames those fields, `webgl2Canvas` comes back
  false and BH-05 fails; it does not pass unchecked. The availability probe's
  throwaway context is lost on purpose (`WEBGL_lose_context`), and BH-05
  checks that (`probeReleased`).
- **Mutation runs** (evidence-run4). Each mutation was undone afterwards
  and the md5 checked.
  - The registry without its theme re-assign: BH-05 fails, "turned off
    live: B is not drawn in the palette red the plain r gets (B 204,0,0,
    r 219,70,70, b 239,41,41)".
  - The option not set on live terminals: BH-04 and BH-05 fail.
  - The decoder made never to settle: "did not settle within 15000 ms (231
    screenshots)", with the two readings.
  - B drawn on 3 pixels: "drew no B".
  - The addon canvas not found: "no WebGL2 canvas in .xterm-screen".
  - The probe's context kept: "the WebGL2 probe kept its throwaway context".
  - Without only `clearTextureAtlas()` in the registry, BH-05 passes in
    headless Chromium. It passed that way before this change as well (two
    control runs with the base test and harness), so this rewrite did not
    lose that check. The theme re-assign alone already redraws there.
- BH-01 to BH-05 passed 6 times in a row alone.

**The headless browser start holds up under load (RV-01).** RV-01 failed
once in task C's test run at a load of about 25, with "agent-browser could
not start: spawnSync agent-browser ETIMEDOUT" after 40 s. The `open` and then
teardown's `close` each spent their 20 s. That session's daemon (pid 55318,
session `reveal-links-headless-53390`, started 18:06:03, two minutes into
that run) was still running the next morning. Its Chrome was stuck at launch,
with two processes and 0.08 s of CPU. A longer wait would not have saved
that start. A new session, with a new daemon and a new Chrome, does.
`openHarness` (tests/adversarial/headless_browser.js) now starts the browser
through `startWithRetries` with `START_LIMITS`:

- **At most 3 attempts, each in a fresh session.** The first attempt uses the
  caller's session, or `<prefix>-<pid>` when it gave none. Later ones use
  `<session>-retry<k>`, or `<prefix>-<pid>-retry<k>` when the caller gave
  none. (Until run 9 the first attempt without a caller's session took the
  name agent-browser gives the worktree, which two runs in one worktree
  share, so one run's daemon stop could reach the other's daemon: review
  R2. Every caller that passes a session builds it from `process.pid`.) A start that works the first time is exactly what it was. A
  retry prints one line to stderr ("the browser started on attempt 2, …,
  after: …"). `openHarness` returns `session`, the name the page is in;
  `tests/perf/hidden-memory.js` now uses it instead of the name it asked
  for.
- **One budget.** The whole start, retries and teardowns included, has
  60 s. A new attempt begins only if at least 15 s of it are left. Every
  agent-browser and CDP call is cut to what is left: `open` gets at most
  25 s (it launches the daemon and Chrome, 0.8 s on an idle machine), the
  other calls 20 s as before, and `close` 10 s. Once the budget is spent a
  call still gets 1 s (`MIN_CALL_MS`), and only the last attempt can run
  past the deadline: a new attempt needs 15 s left. HBS-10 adds up the
  worst case from the values headless_browser.js exports (`VITE_MS`,
  `READY_MS`, `PS_MS`, `MIN_CALL_MS`, `START_LIMITS`; review RB5, run 9):
  the vite server's 20 s, the 60 s budget, 1 s for each of the 6 calls an
  attempt makes past the deadline (counted by running the attempt itself),
  a close and `ps` (15 s) and the page's 15 s to get ready, 116 s, inside
  the runner's 120 s per case. Not counted, so not covered: the vite poll's
  last request (up to 2 s past its budget), a CDP call that hangs to its own
  15 s at the end of the readiness wait, the `platform` reload, and the
  case body, which shares the runner's 120 s.
- **A failed attempt is torn down.** First its session is closed. If
  `close` does not answer, the session's daemon is sent SIGTERM directly
  (`stopSessionDaemon`), and on SIGTERM it closes its Chrome. This uses an
  agent-browser 0.34 internal: the daemon keeps its pid in
  `~/.agent-browser/<session>.pid`. The signal is sent only when all of
  these hold: the session is one this process named (`namedByThisProcess`:
  this process's pid is one of the name's dash-separated parts; checked
  before any file is read, run 9, R2); the file was written
  no earlier than that attempt (1 s allowed); the pid is alive; and `ps`
  shows it is agent-browser. The final teardown does the same.
- **A real failure still fails.** When no attempt starts, the error is
  `BrowserUnavailable` "agent-browser could not start: attempt 1 of 3
  (session …): … [closed]; attempt 2 of 3 …", on one line. RV-01 does not
  catch it, so RV-01 fails, with or without CI. Suites that skip on
  `BrowserUnavailable` skip, as before.
- **The `--version` probe.** `HEADLESS_AVAILABLE` now gives it 20 s (was
  10 s). A probe that runs out of time found the program, so it counts as
  installed (`installedFrom`). Before, a slow probe made every headless
  case skip as "agent-browser is not installed", even under CI.
- **`headless_browser_start.test.js` (HBS-01 to HBS-13)** checks this logic
  with stand-ins for agent-browser, the clock and `ps`, so CI runs it
  without a browser: the retry, the fresh names, what is released and
  when, the budget, the error that names every attempt, the guards before a
  daemon is signalled, the probe, and that the limits fit the runner.
  - **HBS-11 to HBS-13 run `openHarness` itself** (review RB2, run 9). Its
    start is `startBrowser`: `browserAttempt` (one attempt, every call cut
    by `left()`) under `startWithRetries`. `openHarness` takes a `driver`
    option, used only by these cases, that puts stand-ins in place of
    agent-browser, the CDP socket, the sender and the start's clock; the
    page is served on a real local port through `serve`. HBS-11: a first
    start whose `wait` hangs is released and the page opens in
    `<prefix>-<pid>-retry2`; each call of the second attempt gets exactly
    what was left of the budget (`open`, `wait` and `get cdp-url` are cut);
    teardown closes the page's session and socket once. HBS-12: an attempt
    that fails after its socket opened (no page of the harness's url)
    closes that socket. HBS-13: a browser that never starts makes
    `openHarness` reject with `BrowserUnavailable`; each session is closed
    once, and teardown closes none again.
  - Mutations (run 9, in place, md5 restored; evidence-run9,
    `mutate_run9.py`):

    | mutation | fails |
    | --- | --- |
    | `openHarness` back to a single try (the driver kept) | HBS-11, 12, 13 |
    | `startBrowser` given `attempts: 1` | HBS-11, 12, 13 |
    | `left()` no longer cuts calls to the budget | HBS-10, 11 |
    | a failed attempt keeps its socket | HBS-12 |
    | teardown closes a session after a failed start | HBS-13 |
    | attempt 1 unnamed again (the worktree name) | HBS-03, 05, 11, 12, 13 |
    | no ownership check before the signal | HBS-07 |
    | ownership by substring (`19` taken for pid 9) | HBS-05, 07 |
    | `READY_MS` 20 s | HBS-10 |
    | `MIN_CALL_MS` 2 s | HBS-10 |
- **Shown with a stand-in agent-browser** first on PATH (evidence-run4,
  `fake-ab/` and `rv_proof.sh`). For each "old" run, the base bytes of
  headless_browser.js were put back for that run, and afterwards the new
  bytes were written back and the md5 checked.

  | stand-in | old code | new code |
  | --- | --- | --- |
  | first `open` fails | RV-01 fails at once | 13/13; started on attempt 2 |
  | first `open` hangs (its daemon starting), and its `close` hangs too | RV-01 fails after 40 s with `spawnSync agent-browser ETIMEDOUT`, the flake's own message; the session's daemon and Chrome are left running | 13/13; attempt 1's daemon got SIGTERM; no session or browser left |
  | every `open` fails | — | RV-01 fails, naming all 3 attempts |
  | `--version` hangs | all 13 skipped as "not installed", exit 0 under CI=1 | 13/13 |

  Every suite that uses the starter passed once with the new code against
  the real browser, with no retry needed: reveal_links, ime_composition,
  split_lock, editor_models, prompt_marks, webgl_hidden_release,
  terminal_right_click, preview, workbench_drag, workbench_focus,
  claude_startup, output_path, wheel, osc8_file_links and
  bold_bright_colors (all `*_headless`).
- **Not changed:** `mouse_reporting_headless.test.js` has its own copy of
  the plumbing (20 s per call, no retry).

**The shell-integration folder is removed, and stale ones are swept.**
Every NexTerm process, and every `cargo test` run, made a
`nexterm-<uid>-<pid>-<random>` folder in the temp directory
(`%TEMP%\nexterm-<pid>` on Windows) for the shells' rc files, and nothing
removed it. A Mac that runs these suites had more than 400. Now
`shell_integration::remove_process_dir()` removes the process's own folder
from main.rs's `RunEvent::Exit`, and empties the cache, so a shell started
later gets a new folder. On macOS and Linux, the first time a process asks
for its folder, `ProcessDir::get` starts a sweep of the folders of dead
processes (`sweep_stale`) on a thread of its own, before it takes its lock
(run 8, R3: it used to run inside `make_process_dir`, under the lock, on
`pty_spawn`'s tokio worker; the sweep never takes a folder named for its
own pid, so it can run beside the mkdir). A folder goes only if all of these hold: its name is
exactly `nexterm-<own uid>-<pid>-<12 lowercase hex>`; the pid is not the
process's own; `kill(pid, 0)` says ESRCH (EPERM counts as alive); and
`symlink_metadata` shows a real directory owned by the uid, with mode 0700
exactly. Windows keeps exit-only removal. Nothing goes to stderr, so
diagnostics_backend_sites pins no new site. All tests are in
`cargo test pty::shell_integration`:

- **`cargo test` never sweeps the real temp directory.** The process-wide
  cache is `ProcessDir::new(!cfg!(test))`. Each test that sweeps makes its
  own `ProcessDir`, or calls `sweep_stale` directly, on a private folder it
  makes under a `Scratch` guard. A `cargo test` run still leaves its own one
  folder, as before; the next NexTerm start sweeps it (AC12 allows one per
  run). Ten runs of `cargo test shell_integration` raised the count of
  `nexterm-*` in $TMPDIR by exactly ten.
- **AC10:** `the_process_folder_is_removed_with_everything_in_it` removes a
  `make_process_dir` folder with an rc file in it, and then does the same
  through the cache: the folder is removed, forgotten, and made anew.
  `only_a_real_private_folder_is_removed` checks the refusals: a symlink
  (the link and its target stay) and a folder others can enter.
  `the_exit_event_removes_the_process_folder` reads main.rs's Exit arm, as
  power.rs's `the_quit_path_calls_release` does. The Windows variant,
  `on_windows_the_process_folder_is_removed_with_everything_in_it`, runs
  only on Windows.
- **AC11:** `the_sweep_removes_only_folders_of_dead_processes_of_this_user`
  takes the dead pid from a child it reaped, and checks with `kill` that no
  process has it. These are removed: two folders named for that pid. These
  stay: folders for the test's own pid, its parent's, and pid 1 (EPERM); a
  symlink with a matching name, and its target outside the swept folder; a
  file with a matching name; 16 names that are not exactly the pattern
  (no random part, 11 or 13 digits, capitals, a non-hex digit, a suffix, a
  leading zero, a sign, pid 0, pids beyond `pid_t` and `u32`, another uid,
  other prefixes); modes 0750, 0711, 01700 and 0500; and a matching folder
  outside the swept one. The sweep runs twice.
  `the_sweep_keeps_another_users_folder_and_its_own` sweeps as if it were
  another uid, to check the owner rule: no test can make a folder that
  another user owns without root. It also sweeps as if the dead pid were
  its own. `only_the_first_folder_a_process_makes_sweeps` checks that
  only the first folder asked for starts a sweep, on a thread that is not
  the caller's (the test joins it through `ProcessDir::wait_for_sweep`, a
  test-only method, so it waits for no clock), that later folders and a
  cache made not to sweep start none, and that the next sweeping cache
  sweeps a stale folder and keeps a live one. Until run 8 it checked that
  `make_process_dir` swept before its mkdir; that function no longer
  sweeps (R3).
- **The pid-namespace caveat (R4) has no test.** `kill(pid, 0)` only sees
  the processes of its own pid namespace on its own machine, so a live
  NexTerm in another namespace that shares `/tmp`, or on another machine
  sharing a network `$TMPDIR`, looks dead. No test here can make a second
  pid namespace; the comment on `sweep_stale` and the README paragraph
  say what happens (that NexTerm makes a new folder at its next shell).
- **Mutations** (evidence-run5, `mutate_p6.py`, md5 restored after each).
  Each one fails the test named:
  a random part of 11 to 13 digits, a leading zero, or the uid in the name
  ignored (AC11 test); liveness never alive; EPERM counted as dead;
  `metadata` in place of `symlink_metadata`; the owner check gone (sweep-as
  test); owner-only in place of exactly 0700, or special bits ignored; the
  own-pid skip gone (sweep-as test); a sweep on every folder made, or
  `make_process_dir` not sweeping (sweep-once test); `remove` keeping the
  cache, or `remove_dir_of` without its check (AC10 tests); the Exit
  arm's call moved to start-up or commented out (source test); `Scratch`
  keeping its folder on a panic (`a_scratch_folder_goes_when_its_test_fails`).
- **The real-zsh tests start zsh with `-d`** (NO_GLOBAL_RCS), as d660710 did
  for manager.rs's quiet-start test: Ubuntu's /etc/zsh/zshrc runs
  compinit, which can stop to ask about insecure directories.
  `real_zsh_emits_markers_around_a_command` and
  `real_zsh_reads_each_user_file_once_in_order` pass it. Only
  `real_zsh_on_macos_gets_the_login_path` reads the system files (macOS
  only), because it checks that /etc/zprofile's path_helper runs: with
  `-d` it failed, "/etc/zprofile never ran" (evidence-run5,
  `zsh-d-unconditional.log`).
- **zsh gives ZDOTDIR back at the end of start-up (run 8, R1, the human's
  decision).** Removing the folder broke every zsh started later by a
  process that outlived NexTerm (a tmux server, an editor, a daemon): the
  generated files left `ZDOTDIR` pointing into the folder, and such a zsh
  read none of the user's files once the folder was gone. Now the last
  generated file zsh reads (.zlogin for a login shell, .zshrc otherwise,
  .zshenv for `-c` without `-l` or when the user's .zshenv unsets RCS)
  gives `ZDOTDIR` back and unsets `NEXTERM_ZDOTDIR`,
  `NEXTERM_USER_ZDOTDIR` and `NEXTERM_ORIGINAL_ZDOTDIR`. What it gives
  back is `NEXTERM_ORIGINAL_ZDOTDIR`, the ZDOTDIR NexTerm was started with
  (Rust's `zsh_env`), or, when the user's own .zshenv points ZDOTDIR
  elsewhere, that value, as in any other terminal; with neither, ZDOTDIR is
  unset. A nested `zsh` therefore gets no hooks (README). Tests, all with
  `zsh -d`, a fake HOME and user ZDOTDIRs under a `Scratch` folder (never
  the user's files), and the generated files written by `write_zsh_files`
  into that folder:
  - `after_start_up_zsh_gives_zdotdir_back_and_names_nexterms_folder_nowhere`
    runs nine ways of starting zsh (login or not, ZDOTDIR received or not,
    ~/.zshenv pointing ZDOTDIR elsewhere, `-c` with and without `-l`,
    ~/.zshenv unsetting RCS). In each, `env` started by the shell after
    start-up writes its environment to a file. `ZDOTDIR` is the expected
    folder or absent, no value names the generated folder, and none of the
    three NEXTERM_ variables is there. Where the hooks are in, the C, D and
    A markers come out and `HISTFILE` is `<user folder>/.zsh_history`. A
    login shell reads the user's own `.zlogout` as it exits.
  - `a_zsh_started_after_nexterms_folder_is_gone_reads_the_users_files`
    takes that environment, removes the test's generated folder, and starts
    `zsh -d -i -c` with exactly that environment: it reads the user's
    `.zshenv` and `.zshrc` from the expected folder (the RCS case is left
    out: there the user's own .zshenv stops every zsh).
  - `zsh_is_given_the_zdotdir_nexterm_was_started_with_to_give_back`
    checks `zsh_env`: a received ZDOTDIR is given back; none, or an empty
    one, gives back nothing, and the user's files are in HOME.
  - `a_child_of_bash_inherits_nothing_that_names_nexterms_folder`: bash
    gets the rcfile as an argument, so `env` started by a login and a
    non-login bash shows nothing inside the process folder. pwsh gets its
    script as an argument too; cmd's `PROMPT` names no file. Nothing else
    needed changing.
  - `run_real_zsh` passes an empty `NEXTERM_ORIGINAL_ZDOTDIR`, so the
    existing real-zsh tests do not depend on a ZDOTDIR in the developer's
    own environment.
- **Run 8 mutations** (evidence-run8, `mutate_run8.py`, md5 restored after
  each). Each fails the tests named: the restore made a no-op (both R1
  real-zsh tests); HOME given back in place of an unset ZDOTDIR (nine-ways
  test); the ZDOTDIR the user's .zshenv set not kept (both); no restore at
  the end of .zshrc, of .zlogin, or in .zshenv (both, each); the three
  variables kept (nine-ways test); Rust giving HOME to give back (nine-ways
  test and `zsh_is_given_…`); the HISTFILE fix gone (nine-ways test); the
  first sweep run inline on the caller, a sweep on every `get`, or a sweep
  thread that sweeps nothing (sweep-once test).
- **This file's scratch folders** (`nexterm-si-home`, `-zsh-home`,
  `-bash-home`, `-gitbash`, `-private`, `-names`, `-zdotdir`,
  `-zdotdir-gone` and the new ones) are removed by a `Scratch` Drop guard,
  so a failing assertion no longer leaves them behind.

**A failing Rust test leaves no scratch folder behind.** Each Rust test
that needs files makes a folder of its own in the temp directory, named for
the test and the process (`nexterm-<tag>-<pid>`), because cargo runs the
tests in parallel. The helpers returned a bare `PathBuf` and each test
removed its folder as its last step, so a failing assertion skipped that
step and every failed run left folders behind. Now one shared guard,
`Scratch` in src-tauri/src/test_scratch.rs (a test-only module: the file
carries `#![cfg(test)]`, and main.rs declares it without a cfg, so the
source scans in fs/git.rs and diagnostics_backend_sites need no exception),
removes the folder in `Drop`, which also runs while a panic unwinds:

- **What it removes.** Exactly the one path it made, `<temp>/<name>`, with
  `remove_dir_all`, which removes a link as a link. The name must be one
  plain path component (no `..`, no separator, not absolute, not empty, not
  `.`), checked before anything is removed. Never a pattern and never a
  parent.
- **Path, spelling and freshness are kept.** `Scratch::new(name)` clears
  what a killed run left and makes the folder, as the helpers did.
  `Scratch::canonical(name)` is seen through `dunce::canonicalize`, as the
  helpers that returned an open folder's spelling were.
  `Scratch::at(name)` clears but does not make, for the tests that make the
  folder themselves. `seen_as(path)` keeps the guard and hands the test a
  path inside the folder, or the spelling a helper made of it (`set_root`'s
  answer, fs/mod.rs's `canonical()`). The guard dereferences to that path
  (`&PathBuf`) and compares and prints as it, so the tests' `dir.join(..)`,
  `&dir` and `assert_eq!(.., dir)` did not change.
- **Where.** fs/project_commands.rs (`nexterm-projcmd`),
  fs/external_editor.rs (`-xe`), fs/preview.rs (`-preview`), fs/mod.rs
  (`-smallfile`, `-confine`, `-open-folder`, `-outside`, `-read`,
  `-rename`, `-copy`, `-off-machine`, `-off-chain`, `-rooted`, and the
  `nexterm_test_crud_`, `nexterm_test_tree_` and `nexterm_contract_`
  folders), fs/git.rs (`-branch`, `-git`), commands/fs.rs (`-entry`,
  `-entry-outside`, `-bin`, `-open-root`), claude_conversations.rs
  (`-claude-conversations`), power.rs, fs/reveal.rs, fs/watcher.rs,
  fs/search.rs, fs/trash.rs (`-bin-size`, `-trash-entry`), the ten
  inline folders of commands/agent.rs, pty/manager.rs (`-output-path`,
  `-quiet-start`), commands/clipboard.rs, and control/mod.rs's two inline
  `nxc-cli` and `nxc-inst-cli` folders. shell_integration.rs's own guard
  (run 5) is now this one. Already guarded, and left as they were:
  scrollback.rs and agent_history.rs (their guards also release the
  module's claims), control's socket folders (`nxc-<tag>`, `nxc-cli-<tag>`),
  the cli crate's `TempDir`, and manager.rs's `Probe` file.
- **Tests,** in `cargo test test_scratch`:
  `a_scratch_folder_goes_when_its_test_fails` panics inside each kind of
  guard (`at`, `new`, `canonical`, `seen_as`) under `catch_unwind` and
  checks that the folder is gone. `a_scratch_folder_is_fresh_and_spelled_as_asked`
  covers freshness and spelling. `a_scratch_folder_takes_nothing_but_itself`
  keeps a folder whose name only starts the same, the target of a link
  inside, and the target of a link at the path. `a_scratch_name_is_one_plain_component`
  checks the names that would reach the temp directory or its parent on
  the rule alone, so a broken rule cannot make the test remove either.
- **Mutations** (evidence-run6, `mutate_p7.py`, run with TMPDIR set to a
  private folder reached through the `/tmp` link, md5 restored after each).
  Each fails the test named: `Drop` removing nothing (the panic tests here
  and in shell_integration, and two more); `Drop` removing the path seen
  instead of the folder made (panic test, `seen_as`); `at` without its name
  check, or the rule accepting `..` and a separator (name test); `at` not
  clearing a killed run's leftovers, or `canonical` not canonical
  (freshness test).
- **AC12.** Two full `cargo test --locked` runs in src-tauri raised the
  count of `nexterm-*` in $TMPDIR by one each: the run's own
  shell-integration process folder, which the next NexTerm start sweeps.
  No `nexterm-projcmd`, `-xe`, `-preview`, `-smallfile`, `-branch`,
  `-entry`, `-claude-conversations` or `-si` folder was left. The cli
  crate's tests left nothing.

**Clippy is clean, warnings denied.** main.rs carries `#![deny(warnings)]`,
so under clippy every lint is an error. These four exit 0, in `src-tauri`
and in `src-tauri/cli`:

```
cargo +1.99.1 clippy --locked --all-targets -- -D warnings   # the toolchain CI's clippy and build jobs pin
cargo clippy --locked --all-targets -- -D warnings           # the default toolchain (1.97.1 here)
```

CI runs the first of these in its `clippy` job (see *CI*); run both before
a change lands. The cli crate
was already clean. The app had 24 findings (9 in product code, 15 in tests),
all older than this task; each was fixed without a change in behaviour:
`sort_by_key` with `Reverse` for a descending `sort_by` (both sorts are
stable, so ties keep their order), `is_none_or` for `map_or(true, …)`,
`is_multiple_of`, `Default` for the app's close gate, `assert!` for
`assert_eq!(…, true/false)`, a `const` block for an assertion on a constant,
`\u{0}1` for the octal-looking `\01` (the same two characters), a string for
a `format!` with no arguments, an array for a `vec!`, `slice::from_ref`, a
slice for an index loop, and a type alias in a test. `PtyManager::spawn`
now takes a `SpawnRequest` instead of seven arguments; `pty_spawn` is its
only caller, and every value goes through unchanged. Two `#[allow]`s remain,
each with its reason on the line above:

- `too_many_arguments` on `pty_spawn` (commands/pty.rs). Tauri takes each
  argument from the IPC call by name, so one struct would change what the
  page sends.
- `join_absolute_paths` on `a_name_that_starts_with_a_backslash_is_trashed_as_itself`
  (commands/fs.rs, unix only). On unix `\..` is one relative name, which is
  what that test is about; the lint reads `\` as a root on every platform.

A new lint from a newer toolchain is fixed in the code the same way. An
`#[allow]` is only for a line the lint misreads, with its reason next to it.

### About NexTerm and the build info (T-20261211-234110-9232)

The status bar ends with NexTerm's version, and the in-app About window
(src/components/common/AboutDialog.jsx) shows the icon, the version and the
day of the commit the app was built from. vite.config.js bakes those in as
the define `__NEXTERM_BUILD__` (scripts/build-info.mjs), and
src/lib/buildInfo.js reads it. No node suite has the define, so every older
scenario sees no version; a test sets one with `__setBuildInfo` and sets it
back to null after. `runMenuAction('about')` opens the window, from the
status bar's version, *About NexTerm* in the palette, ☰ Help on Windows and
Linux, and NexTerm ▸ About and Help ▸ About on macOS.

- **`build_info.test.js`** (BI-01 to BI-08, BI-10 to BI-13), new.
  `resolveBuildInfo` with an injected reader: a strict `%cI` date gives its
  own calendar day, marked 'commit'; a reader that throws, prints nothing,
  prints garbage or an impossible day gives the UTC day of the injected
  `now`, marked 'build', and never throws. The version is package.json's.
  The real reader runs git without a shell, with stderr dropped,
  `--no-show-signature` (a `log.showSignature` would print GPG's output
  ahead of the date), `GIT_CEILING_DIRECTORIES` at the root's real parent
  (`dirname(realpathSync(root))`, symlinks resolved) and a time limit of
  at most 2 s, and in a folder that is not a repository gives the build
  date with nothing on stderr. BI-08 builds a temporary
  repository with one commit (2001-02-03), a folder inside it with a
  package.json and no .git, as a source tarball unpacked there would be,
  and a worktree of it: the folder gives the build date, not the outer
  repository's day, and so does a symlink to it read as the root; a root
  that is gone gives the build date too (realpathSync throws), while the
  repository and the worktree (whose .git is a file) still give
  2001-02-03, marked 'commit', read directly or through a symlink (a
  junction on Windows) to each. vite.config.js defines the global once, as
  JSON, and eslint knows it. buildInfo.js without the define, with it, its
  labels and its test hook.
- **`claude_startup_headless.test.js` CS-05**: CS-04's build of the real
  vite.config.js (in memory, the only suite build of it, run on every
  platform) now also bundles src/lib/buildInfo.js as a second entry beside
  xterm's, and CS-05 checks that bundle: it holds package.json's version
  and `updatedSource`, no bare `__NEXTERM_BUILD__`, and evaluates to that
  version with the same source and, from a commit, the same day as
  `resolveBuildInfo()`. xterm's own entry and CS-04's assertions are
  unchanged.
- **`about_dialog_mounted.test.js`** (AB-01 to AB-03, AB-10 to AB-12,
  AB-20 to AB-22, AB-30), new, mounted with react_page.js like
  confirm_dialog. `runMenuAction('about')` opens it with its role, label,
  icon, version and date, and the X has focus; `modalHeld()` is true while
  it is open. Escape closes it and neither it nor its repeats reach a
  listener behind it; the X and a press beside it close it. Focus goes back
  to the terminal it was opened from; from the status bar's version (a
  button, which `focusBack` never refocuses) it goes to the active terminal.
  Tab stays inside. AB-30, with the real settings store: `isAboutOpen` is
  never saved, and a saved `isAboutOpen: true` still starts closed. Its
  assertions compare booleans, not elements: a failing `assert.equal` on a
  React element printed the whole tree and ran node out of memory.
- **`status_bar.test.js` SB-11 to SB-15**: with a version the right side ends
  with `{ id: 'version', text: 'v0.40.0', action: 'about' }` and the
  accessible name `ariaLabel: 'v0.40.0, About NexTerm'`, which begins with
  the visible label (WCAG 2.5.3), the only item on any platform with one,
  which StatusBar.jsx's button renders as `aria-label` (SB-15); with none,
  an empty one or a non-string there is no such item; the other items are the
  same on all three platforms; its action opens About; StatusBar.jsx passes
  the build's version.
- **`palette_results.test.js` PR-16** and **`palette_mounted.test.js`
  PM-23**: one `cmd-about` entry that opens a dialog, found first by
  'about'; Enter on it in the mounted palette opens About and closes the
  palette. The palette harness's lucide stand-in gained `Info`, and its
  settings stand-in `isAboutOpen` and `setAboutOpen`.
- **Render RN-266 to RN-268**: About closed draws no `data-about-dialog`;
  open, it is a labelled modal dialog with the icon (`128x128@2x.png`, 64
  px), 'Version 0.40.0', 'Updated 2026-12-10' and the quiet X, in the
  widget elevation tokens, with no hex colour and no motion; the status
  bar's last item is the version button, left of the bell, named
  `aria-label="v0.40.0, About NexTerm"`, and no other status item
  has an aria-label.
- **`tests/e2e/tier1-features/commandPalette.test.js` TC-PAL-03**: the exact
  lists were retargeted from thirty and thirty-one to 31 and 32 (About
  NexTerm is always listed, last).
- **The menu contract.** `cargo test menu::` in `src-tauri`: the titles end
  with Help on both platforms; Help held only the custom item `about` (since
  in-app updates it holds `about`, then `check-for-updates`; see *In-app
  updates* below);
  macOS's NexTerm menu starts with it and has no predefined About (the
  variant is gone); the id test allows `about` twice on macOS, and only
  that id, as a named exception; `about` is accelerator-less on every
  platform. `tests/fixtures/menu-accelerators.json` therefore lists
  `"about": null`. menu_contract's id regex also reads `menu_only(...)` and
  checks that it found `about`; native_menu NM-01 and NM-02 and
  keybinding_table KB-00 share one named exception, `about`, for a menu
  entry no keybinding serves: it must be in the menu, show no shortcut
  (`null` in the fixture) and have no command. In-app updates made it two,
  `about` and `check-for-updates` (NO_SHORTCUT, NO_COMMAND). MENU_ITEMS, the entries
  with a shortcut, stays at 22. app_menu APPM-09: the keyboard reaches
  Help ▸ About NexTerm, down past the other menus or up once (now also: Help
  holds About NexTerm, then Check for Updates…; APPM-10 and MC-04 below).

Each of these fails with the code it covers taken out: the version item
not pushed, its `ariaLabel` or the button's `aria-label` dropped, git's
ceiling or `--no-show-signature` dropped (BI-08 fails on the reader without
the ceiling, through the symlink on a ceiling taken from the symlink's
own path, and through the symlinks to the repository and the worktree
when realpathSync throws on a link), the define renamed in vite.config.js (CS-05), the dialog's
Escape branch removed, `isAboutOpen` saved with
the settings, the palette entry renamed, the dialog unmounted from App.jsx,
`about` running another action, the Help menu dropped from menu.rs or from
the in-app menu, an accelerator on Help's About, another id on the NexTerm
item, and either exception set or `menu_only` in the regex taken away.
What needs a person is README H36 (macOS: both native About items open this
window, not the native panel) and
[WINDOWS_VERIFICATION.md](WINDOWS_VERIFICATION.md) V87.

### The Settings tree and search (T-20261213-122228-9c68)

The Settings window has a left column (a search field over a tree of 5
categories and 15 pages; the 15th, Workbench ▸ Updates, came with in-app
updates) and shows one page at a time. Where every row
sits, the ranking, and the keys of the tree and of the result list are
plain JS in src/components/common/settingsTree.js, so Node imports them
as they are; `buildItems` and `settingsWindowKey` stay in
SettingsWindow.jsx and are bundled with esbuild, as settings_window does.
Which page the window shows, the search text and the marked row are store
state (`settingsPage`, `settingsSearchQuery`, `settingsHighlight`) and not
settings, so a render scenario picks a page or a query with `setState`.

- **`settings_tree.test.js`** (ST-01 to ST-17; ST-18 and ST-19 came with
  in-app updates, below), new, registered next to
  settings_window. ST-01: every row of `buildItems` on exactly one page on
  macOS and on Windows and Linux, the tree as decided. ST-02: the ranking
  tiers and tree-order ties, and parity: for nine queries the rows and
  commands found are exactly those the old search found, at most 50 with
  the rest counted. ST-03 and ST-04: the page helpers, and
  `matchingCommands` moved into src/lib/keybindings.js. ST-05 and ST-06:
  the result list's and the tree's key reducers. ST-07: Escape in the field
  with text clears it (SW-05 and SW-06 unchanged). ST-08: the focus trap
  leaves out tabindex -1, disabled and not laid out. ST-09: the store's
  place fields are never saved and survive Reset All; the window opens on
  the page it was left on. ST-10: every NexTerm Settings path in README.md
  and docs/guide/*.md (not after *System* or *Windows*, line breaks made
  spaces) is Settings ▸ Category ▸ Page, optionally followed by ▸ and the
  row title in italics, and leads to a category, a page of it and a row on that page (a command
  on Keyboard Shortcuts); it checks its own checker on hand-written lines
  first. ST-11: leaving Terminal ▸ Appearance unmounts the theme gallery,
  whose cleanup puts the chosen theme back. ST-12 to ST-15 read or draw the
  components: the combobox and listbox, the tree with one Tab stop, the
  window wired to the store, and the marked row (its data attributes after
  `className`, the 2000 ms timer and no fade under either reduced-motion
  switch). ST-16: H37 and V88 are written and not performed yet. ST-17:
  every NexTerm Settings path in a string the app can show (src/**/*.js and
  .jsx read by esbuild with every comment dropped; the string literals of
  src-tauri/src and src-tauri/cli/src read by a small Rust lexer that skips
  comments, char literals and lifetimes) leads to a page as ST-10's checker
  reads it; escapes such as `\u25b8` and `\u{25b8}` count as ▸, as the
  control server's refusals and the mock backend's copies spell it. No
  path is let off.
- **Render**: the 22 Settings scenarios set `settingsPage` to the page
  their rows are on; RN-67, RN-68, RN-87, RN-110 and RN-183 were rewritten
  for one page at a time; RN-269 to RN-277 are new (every page drawn in the
  tree, the result list and its limits, the marked row, Custom Directory
  right under Default Directory). `settingRowAt` and SW-15 still find rows
  by their leading `class`.
- **keep_awake KA-40**: its Coding agents table row now pins
  Settings ▸ Agents & Notifications ▸ Agents ▸ *Keep the Computer Awake
  While an Agent Works*, where the row is now; the rest of KA-40 is
  unchanged.
- **The app's messages** (decisions D1 and D3): the thirteen messages that
  named the old flat paths now name the page (Agents & Notifications ▸
  Notifications, Automation ▸ Control, Automation ▸ User Commands),
  among them the control server's two refusals in
  src-tauri/src/control/server.rs and the mock backend's copies in
  src/lib/ipc.js. The tests that pin them moved with them, path text only:
  project_commands_palette, smoke_report, nexterm-cli's
  `nothing_answering_names_both_reasons` and the `NOT_RUNNING` of
  src-tauri/cli/tests/cli.rs.

Each new check fails with the code it covers taken out (the evidence of
the task lists one control per check). What needs a person is
[docs/guide/settings-and-themes.md](docs/guide/settings-and-themes.md) H37
and [WINDOWS_VERIFICATION.md](WINDOWS_VERIFICATION.md) V88.

### Flaky tests before 1.0 (T-20261219-224308-3eaa)

Every test failure on record that was not a defect in the code under test,
what was done about each, and what is still open. The rule is the one in
[Backend and test stability](#backend-and-test-stability-t-20261207-212239-9704):
a test waits for the event it is about and does not bet on how fast the
machine is. No test was removed, skipped or given a longer timeout.

| Test | Where it failed | Status |
| --- | --- | --- |
| `pty::manager::canonical_limit_tests::raw_mode_takes_far_more_than_the_canonical_limit` | CI run 42358264744 (main, macOS, 2026-11-07) | Fixed in this task |
| `pty::output_batch::tests::a_steady_stream_goes_out_a_window_at_a_time` | CI run 42480217336 (main, macOS, 2026-11-08) | Fixed in this task |
| `pty::manager::canonical_limit_tests::resource_usage_lists_the_processes_once_a_call` | CI run 48305840245 (PR, macOS, 2026-12-09) | Fixed before this task (010e076) |
| SIGTRAP inside `pty::locale` | a local macOS run (2026-11-22), no CI run | Mitigated by `LOCALE_PROBE` (bfc924e); root cause unproven |
| The scrollback lock tests (`scrollback::tests`) | none | Inspected in this task, no race found |

- **`raw_mode_takes_far_more_than_the_canonical_limit`** failed with
  `left: 4098, right: 4097`. The probe slept 150 ms, sent Ctrl-D and took
  `cat`'s file size as soon as it passed `n`. In raw mode Ctrl-D is data
  that `cat` writes, so the size was `n + 1` or `n + 2` depending on timing.
  - Now `Probe::deliver` measures once the input is known to have ended. In
    raw mode it waits until `cat` has written the Ctrl-D and counts only the
    bytes before it. In canonical mode it sends Ctrl-U, then Ctrl-D, and
    waits for `cat` to exit. The 300 ms sleep after `stty` became a wait for
    `cat`'s file, which appears once `stty` has returned. Every assertion
    keeps its meaning.
  - `cargo test --locked canonical_limit_tests` passed 20 runs in a row on
    macOS.
  - The canonical path (Ctrl-U, Ctrl-D, wait for the exit) was run on macOS
    only. On Linux it is reasoned from the kernel's line discipline, not
    run. The first real Linux run is CI after the push: watch
    `canonical_limit_tests` there.
- **`a_steady_stream_goes_out_a_window_at_a_time`** failed with "no batch
  held far past its window: 85.048042ms" against a 60 ms bound. It ran a
  flood through `run_emitter` and timed the gaps between batches with the
  real clock.
  - Now it drives `Batcher` with the test's own `Instant`s, a read every
    0.2 ms for 120 ms. Every batch leaves at most a window after the first
    of it was held, at least one batch leaves per window of the flood, and
    nothing is lost, sent twice or reordered.
  - A new test, `a_steady_stream_through_the_emitter_arrives_whole_and_in_order`,
    keeps `run_emitter` and its thread in the loop with order checks only,
    under a hang guard. No assertion of either test compares a measured
    duration with a fixed bound.
  - `cargo test --locked output_batch` passed 20 runs in a row.
- **`resource_usage_lists_the_processes_once_a_call`** read
  `memory_bytes: 0` for its session on a macOS runner. It measured `cat`
  just after its exec, before `cat` had pages of its own. Since 010e076
  (T-20261207-212239-e15b) it writes a line and waits until `cat` has
  written it back, under a 20 s hang guard, before it measures.
- **SIGTRAP inside `pty::locale`** is described under *A known flake* in
  [Backend and test stability](#backend-and-test-stability-t-20261207-212239-9704).
  `locale_exists` holds `LOCALE_PROBE` around `newlocale` and `freelocale`
  (bfc924e). The root cause is still unproven.
  - Inspected again in this task: `locale_exists` is the only place in
    src-tauri that calls `newlocale` or `freelocale`, and `lang_for` and
    every test probe through it, so no two probes in this process overlap.
    `a_probe_waits_while_another_one_holds_the_c_library` checks a lower
    bound and a hang guard only. No race is left in this crate's code.
  - What the lock cannot cover is unchanged: code outside this crate that
    calls the C library's locale functions on its own thread.
- **The scrollback lock tests** were inspected, and no race was found. These
  are `a_nexterm_refused_the_folder_at_first_use_is_refused_until_it_ends`,
  `the_first_nexterm_to_use_the_folder_keeps_it_for_good`,
  `a_lock_file_that_is_a_link_refuses_the_folder_for_good` and
  `a_logged_line_is_kept_for_copy_diagnostics_and_still_counted`, with the
  process-wide `CLAIMS` and `LOGGED`. Nothing was changed. The reasons:
  - `CLAIMS` and `LOGGED` are keyed by the app data folder. Each test makes
    its own (`Scratch::new` with a tag of its own, 21 tags, all different,
    and the process id), and only scrollback.rs's own tests reach the two
    lists. A test reads, counts and releases only its own folder's entry.
  - The three locks are always taken in one order: `LOCK`, then `CLAIMS`,
    then `LOGGED`. `claim` logs while it holds `CLAIMS`, and the tests'
    `release` takes `CLAIMS` and `LOGGED` one after the other, never one
    inside the other. So they cannot deadlock.
  - A child that another test forks (the pty tests) holds a copy of the
    lock file's descriptor until it execs. A copy can only keep a lock
    longer, so it cannot fail a check that a lock is held
    (`the_first_nexterm…`) or that one was never taken (the link test). The
    one check that a lock is free (`a_nexterm_refused…`) comes after
    `other.unlock()`, which ends the lock for every copy at once. That was
    the race this test did have under the whole crate's load, fixed in
    e7de3c9.
  - `a_logged_line_is_kept_for_copy_diagnostics_and_still_counted` finds
    its entry in the app's diagnostics ring, which other tests write to and
    which keeps 200 entries. The entry would be pushed out only if 200
    entries from other tests landed between two adjacent statements of the
    test. That is not treated as a race, and no run has failed on it.
  - Runs support the reading but do not prove it:
    `cargo test --locked -- scrollback pty::locale` passed 10 times (46 of
    46 each), and `cargo test --locked -- scrollback pty::manager` passed 3
    times (84 of 84 each) with the pty tests forking alongside.
- **Not a test failure: a macOS runner-capacity cancel.** A macOS job
  cancelled about 15 minutes in, with an empty runner name and no step run,
  never got a runner: GitHub's macOS queue had no capacity. Rerun the job.
  It says nothing about the code.

### The 1.0 compatibility contract (T-20261219-224308-3eaa, T-20261220-192319-d037)

[docs/guide/compatibility.md](docs/guide/compatibility.md) says what stays
the same in every 1.x release. `tests/adversarial/compat_contract.test.js`
(CC-01 to CC-08, CC-90) reads the page and the code and fails when they
disagree: nexterm-cli's commands, flags and exit codes (CC-01, CC-02), the
control API's version, keys, commands, variables and error codes (CC-03,
CC-04), OSC 7501's answer, keys, values and body limit (CC-05),
SCHEMA_VERSION and .nexterm/commands.json (CC-06), the page's shape (CC-07),
and CC-90, one change at a time made in memory and reported under its area.
Values are found in the code by pattern, never by line number.

Added by T-20261220-192319-d037 (each shown red with the wording it pins
taken out of a scratch copy of the page):

- **CC-07, F-A6:** the OSC 7501 section says its sizes (the body limit and
  the sizes of `app`, `id`, `msg` and `title`) are today's values that may
  change; the control API section says `wait` asks for `list` today once a
  second, a rate that may change; the unstable limits name the OSC 7501
  report sizes (program_status.rs:55-64) and wait's poll (wait.rs:29).
  CC-05 still pins the page's "at most 4087 bytes (`MAX_BODY_BYTES`)" to
  the code.
- **CC-07, F-A8:** the control API section says an earlier 1.x refuses with
  `bad_request` a request key, or a key of a command's `args`, that a later
  1.x adds.
- **CC-07, F-A7:** Saved settings says that a renamed key or a changed type
  needs a migration in the same release, and names CC-08.
- **CC-08, F-A7:** every SETTINGS_DEFAULTS key (59) and the kind of its
  value (boolean, number, string, array, object) against the frozen
  SETTINGS_SHAPE. `settingsShapeProblems` is also run on changed copies: a
  renamed key, a removed key, a type change (terminalFontSize as a string,
  terminalCustomThemes as an object) and a new key, each with a message
  naming the key and what to do (a migration in the same release; for a new
  key, only the pin, no SCHEMA_VERSION change).
- **guide.rs `settings_paths_name_the_pages_of_the_settings_tree`** (F-A5,
  `cargo test --locked guide` in src-tauri/cli): `guide read-screen` names
  Settings > Automation > Control, `guide wait` names Settings > Agents &
  Notifications > Notifications, no help or guide text still puts the
  Control page or the OSC 7501 switch under Terminal, and settingsTree.js
  still has the pages the texts name. usage.rs's help test asserts the new
  Control path.

Added by T-20261223-114647-7593 (each shown red with the wording it pins
changed in a scratch copy of the page):

- **CC-07, F-C5:** the control API section says that a request refused
  before the check of its `args` keys gets that refusal's code, such as
  `unauthorized`, `rate_limited` or `disabled`; the page never says that the
  keys are "checked for every request".
- **CC-07, F-C6:** the nexterm-cli section has the format of
  `wait --timeout`, with `0` for no limit, and says that its longest value is
  today's, not a promise; no `24h` in the stable part. The unstable limits
  name the longest `wait --timeout`, and its hours are compared with
  `MAX_WAIT_TIMEOUT` read from src-tauri/cli/src/args.rs. Their last sentence
  says how NexTerm refuses a request over a limit.

### Windows line endings in source-reading tests (T-20261220-192319-d037)

A Windows checkout has CRLF line endings (git's autocrlf). A test that
reads a source, doc or workflow file and matches across lines with `\n`
fails there and passes on macOS and Linux. PR #75's Windows job failed this
way. `include_str!` and `std::fs::read_to_string` keep the CRLF, and so
does `readFileSync`. A source-reading test turns `\r\n` into `\n` where it
reads the file:

- update.rs: `update_the_plugin_is_reached_only_through_the_gate_and_the_hook_reuses_the_exit_cleanup`
  (its `include_str!` of update.rs and main.rs; the one edit to that test's
  body) and `update_install_panicking_after_the_hook_is_never_ready_again`
  (the JoinError branch).
- guide.rs: `settings_paths_name_the_pages_of_the_settings_tree` (its read
  of settingsTree.js; its checks are single-line today).
- `update_store.test.js`: the shared `source()` reader (US-21, US-22,
  US-31). `updater_manifest.test.js`: LJ-02's read of
  src-tauri/src/updater/mod.rs.
- Already safe: compat_contract (`disk()`), ci_workflow (`read()`),
  ipc_contract, update_restart, settings_tree and toast_store normalise when
  they read; menu_contract MC-04 matches across lines with `\s*`;
  updater_config's updates.md check folds all whitespace; power.rs's
  `the_quit_path_calls_release` and shell_integration.rs's
  `the_exit_event_removes_the_process_folder` find `\n` + text, which a
  CRLF file also has, and compare lines through `lines()`; both passed in
  PR #75's Windows run.

How to check a change on CRLF without Windows: copy the tree without
node_modules, the target folders and .git, turn every tracked text file to
CRLF, link node_modules back and run `CI=1 node tests/adversarial/runner.js`
in the copy (copy tests/fixtures' generated JSON along, or BT-00, NM-01 and
AH-00 fail for want of `cargo test`). For a Rust test, turn the files it
reads to CRLF in place, run it, and put them back, checking each file's
sha256.

### In-app updates (T-20261219-224308-9456)

NexTerm checks for, downloads and installs its own updates
([docs/guide/updates.md](docs/guide/updates.md)): the setting Off / Check /
Install (Check by default), Help ▸ Check for Updates…, the palette and the
About window, the toasts and the bell's entry, the status bar's *Update
ready*, the restart warning, and the signed release files. The updater runs
in Rust (tauri-plugin-updater 2.12.0); the page holds no permission of its
own for it and no npm package. No suite makes a network request, and no key is written
anywhere: the signature tests make throwaway Ed25519 pairs in memory with
node:crypto.

**Rust** (`cargo test --locked` in src-tauri; `cargo test --locked updater`
and `cargo test --locked update_` run them alone):

- `src-tauri/src/updater/mod.rs` (`updater_*`): the install kind for every
  bundle type with and without the `NexTerm.portable` marker, the marker
  winning over NSIS and MSI, only app/nsis/msi/appimage installing in the
  app, the kinds in lower case, a build from source being unknown, the .app
  bundle and the marker found by path, the latest.json key for every kind,
  OS and architecture (MSI and NSIS keys never swapped), an unconfigured or
  broken configuration and an unsupported platform asking nothing, a
  configured build checking with the exact key, and
  `updater_shipped_config_starts_the_plugin_but_is_not_configured`: the
  shipped tauri.conf.json, with its empty key, is not configured.
- `src-tauri/src/commands/update.rs` (`update_*`): not-configured and
  unsupported-platform without a request
  (`update_check_with_the_shipped_config_asks_nothing` reads the shipped
  file), download and install refused for manual kinds and before a
  download (`manual-install`, `no-update`, `not-downloaded`, `busy`), check →
  download → install → restart in order, a failed install restarting
  nothing, failures going back where they started, a check while ready
  asking nothing, dropped work not stuck busy, the error codes named and
  distinct, a signature failure as `bad-signature`, the restart after an
  install except on Windows (the installer exits there), progress per
  percent, the status in snake_case, and the plugin reached only through
  the gate with the Windows exit hook reusing the exit cleanup.
  `update_install_failing_after_the_hook_ran_ends_the_process_not_ready` and
  `update_install_failing_before_the_hook_stays_ready_and_ends_nothing`
  (review A-R1): an installer that fails after the hook ran ends the process
  (injected, never `ready`); one that fails before it stays `ready`.
  `update_install_panicking_before_the_hook_goes_back_to_ready`
  (T-20261220-192319-d037, F-B4): an install that panics before the hook is
  not left `installing` (busy for good); a drop guard in `install()` puts
  back `ready` with the same offer and download, and nothing restarts or
  ends. `update_install_panicking_after_the_hook_is_never_ready_again`: a
  panic after the hook ran leaves `installing`, a second install is `busy`,
  and `update_install_and_restart`'s JoinError branch still ends the process
  (read from the source, as the gate test reads it).
  `update_install_with_an_offer_that_cannot_be_copied_stays_ready` and
  `update_download_with_an_offer_that_cannot_be_copied_stays_available`
  (T-20261223-114647-7593, F-C2): an offer whose nth clone panics, for each n
  until the step goes through: the session is still `ready` (`available`),
  nothing was installed or fetched, and a retry succeeds.
  `update_install_panicking_in_the_restart_stays_installing` (F-C4): a panic
  in the restart, after the install went through, leaves `installing`, with
  nothing ended and another install `busy`. It pins what was there already.
- `release_on_exit` in main.rs: power.rs's `the_quit_path_calls_release` and
  shell_integration.rs's `the_exit_event_removes_the_process_folder` now
  follow the exit arm into it.
- menu.rs: `help_is_the_last_menu_and_holds_about_nexterm_then_check_for_updates`
  (was `help_is_the_last_menu_and_holds_only_about_nexterm`) and
  `check_for_updates_is_listed_once_and_only_in_help`. `cargo test menu::`
  writes `tests/fixtures/menu-accelerators.json` with
  `"check-for-updates": null`.

**Adversarial** (new files registered in tests/adversarial/runner.js):

- **`updater_config.test.js`** (UC-01 to UC-06, UC-90): plugins.updater is
  exactly the one endpoint, `pubkey: ''` and `windows.installMode:
  'passive'`; `createUpdaterArtifacts` only in the tag-only overlay
  `src-tauri/tauri.updater.conf.json`, which holds nothing else (UC-02); no
  `updater:` or `process:` permission in any capability (UC-03); package.json
  gains no dependency (UC-04); the CSP's connect-src is unchanged (UC-05);
  UC-90 puts one change at a time into each check in memory. Pasting the
  real key means changing UC-01 and the two shipped-config Rust tests above
  in the same change. UC-06 pins docs/guide/updates.md: the key is
  permanent, what a lost or new key does, the whole tag build sees it, and
  NexTerm quits when the Windows installer cannot start.
- **`ipc_contract.test.js`** UP-01 to UP-06: every `update_*` command in
  `generate_handler!` is in the browser mock and takes nothing from the
  page; the error codes are the backend's, in order, and the mock rejects
  with each; the status, the progress event and the states carry the Rust
  names; refusals before anything is asked; the mock's latest.json key is
  `target_key`'s; inside Tauri the backend answers, never the mock.
- **`update_mode.test.js`** (UM-01 to UM-10): src/lib/updateMode.js with a
  clock moved by hand: the three modes and their labels, Off making no
  `update_check` in 48 h, Check checking at 30 s and 24 h without
  downloading, Install downloading only for in-app kinds, every mode, kind,
  state and event (install-and-restart only for Restart Now with an update
  ready), every sequence of up to three steps restarting nothing, the
  table, mode changes (never a burst), and the scheduler's start, stop and
  early or late timers.
- **`settings.test.js`** SET-40: Updates is Check by default, saved only once
  changed, and a saved value that is not a mode falls back to Check.
  **`settings_tree.test.js`** ST-18 ('update', 'updates', 'auto-update' and
  the settingKey find the row first) and ST-19 (the row, its three options,
  each mode's description and the line about this build from
  `update_status`). settings_window's buildItems signature check now
  includes `{ updates }`.
- **`update_store.test.js`** (US-01 to US-11, US-20 to US-35):
  src/stores/updateStore.js through every state against the mock: idle,
  checking, available, downloading, ready, error, not-configured and
  manual; told once per version; "NexTerm is up to date" only when asked;
  the modes; one scheduler; progress; the download page only ever the
  release tag over https; `runMenuAction('check-for-updates')` and the
  palette entry as the user's check; only `confirmRestart` calls
  `update_install_and_restart`, after the restart preparer resolved true;
  Cancel in the unsaved prompt is Later; a rejected install shown with
  nothing restarted; Install mode over 48 h stopping at ready. US-11 holds
  `compareVersions` to semver §11 (beta.10 after beta.2, build metadata
  ignored); US-21 pins the palette line, true in every mode; US-30: the same
  entry posted again (Later, Cancel, the same version) keeps its read mark.
  US-31 (T-20261220-192319-d037, F-B5): `canInstallUpdate` is the one rule
  Restart Now goes by: true when ready, false after a `not-downloaded`
  refusal leaves the update idle, and `confirmRestart` then answers
  `not-ready` without running the restart preparer or the install; its
  source check pins that `confirmRestart` asks `canInstallUpdate`.
  US-32 to US-35 (T-20261223-114647-7593, F-C1): the ready entry and the
  "Restart to finish updating" toast do not outlive a ready update. After a
  refusal that leaves the update available the entry is its download offer,
  with no toast added, and acting on it gets back to ready (US-32); after one
  that leaves it idle the entry is gone, and the next scheduled check that
  finds the version tells of it once (US-33); in both only the ready toast is
  taken down, by its id. Both stay while the update is ready or installing
  and when the status cannot be read; a user's check that finds nothing drops
  a stale one (US-34). When a failed check has put its error in the ready
  entry's place, the next status that is not ready still takes the ready
  toast down, leaves the error entry alone, and with no version on offer
  lets the schedule tell of the version once more (US-35).
- **`update_restart.test.js`** (UR-01 to UR-04, UR-10 to UR-13, UR-20 to
  UR-23): src/lib/updateRestart.js counting terminals, agents working,
  waiting and idle, and unsaved tabs from store fixtures (an agent only
  offered back, an exited shell and a preview tab not counted); the words,
  which promise only what the two Restore settings bring back; and
  `prepareRestart` (src/hooks/useUnsavedGuard.js): the unsaved prompt
  (kind 'restart') first, the flush only after it, nothing flushed on
  Cancel. UR-13 (T-20261223-114647-7593, F-C3): `restartNotReadyText`, why
  Restart Now is off, for each status.
- **`update_restart_dialog_mounted.test.js`** (UD-01 to UD-08): the warning
  mounted with the real store and `prepareRestart`: the counts, Later
  focused and the app held; Escape, Later and the ✕ never reach the
  command; Restart Now only after the prompt and the flush; Cancel installs
  nothing; a rejected command shown with Restart Now offered again; a click
  in the first moment after opening does not count. UD-07
  (T-20261220-192319-d037, F-B5): after a `not-downloaded` refusal leaves
  the update idle, the refusal is shown, Restart Now is disabled with the
  reason (download it again), a key on it sends nothing and Escape is
  Later. The stand-in `update_status` answers what the test sets
  (`ready` by default, reset for each test). UD-08 (T-20261223-114647-7593,
  F-C3): after a refusal that leaves the update installing, or downloading,
  Restart Now is disabled with that as the reason, and Escape is Later.
- **`about_dialog_mounted.test.js`** AB-40 and AB-41: the status line for
  each state, as a polite live region, and Check for Updates running the
  user's check once and keeping the keyboard in the dialog (the second Tab
  stop, after Close).
- **`toast_store.test.js`** TO-16: a toast's `action` is drawn as a button
  after its words; a click runs it once, takes the toast down and keeps
  focus; a confirmation with an action is not timed (it stays until chosen
  or dismissed) and only fades in, as an error does, while a plain one
  still fades out; an action without a label or a function is left out.
- **The menus.** app_menu APPM-09 (Help holds About NexTerm then Check for
  Updates…, neither with a shortcut) and APPM-10 (the keyboard reaches
  Check for Updates… and running it closes the menu); menu_contract MC-04
  (Help the same in both menus, by id and label) and NO_SHORTCUT; native_menu
  and keybinding_table's NO_COMMAND exception now `about` and
  `check-for-updates`; palette_mounted's lucide stand-in gained `Download`.
- **`diagnostics_console_sites.test.js`**: the five `[updates] …`
  console.warn sites of updateStore.js are listed, and `[updates] ` is one
  of the report's known prefixes.
- **`updater_manifest.test.js`** (LJ-01 to LJ-08): scripts/updater-manifest.mjs
  on fixture asset names and .sig texts writes exactly the expected
  latest.json (keys as `target_key` asks), and refuses a missing .sig, an
  unknown asset, an empty or malformed signature and a tag/version
  mismatch, writing nothing; its command line, exit codes and URLs.
- **`updater_signatures.test.js`** (VS-01 to VS-11):
  scripts/verify-updater-signatures.mjs against minisign's own test vectors,
  prehashed and legacy signatures over fixture files, a tampered file, a
  wrong key, a tampered signature, bad public keys, a whole release in a
  temporary folder, and `--check-pubkey` (the tag preflight). VS-10: text
  that is not UTF-8 in a signature or the key is refused, as the app
  refuses it; VS-11: a `--manifest` holding null, false, 0, '' or no
  platforms object fails the run.
- **`ci_workflow.test.js`** CW-40 to CW-48 and CW-80 to CW-86: see *CI*.

**e2e**: `tests/e2e/tier1-features/commandPalette.test.js` TC-PAL-03's
exact lists went from 31 and 32 to 32 and 33 (Check for Updates… is always
listed).

**Render** (tests/render/runner.js): RN-278 (About with an update found),
RN-279 (the bell with the update entry; the ready entry has no ✕), RN-280
(Settings ▸ Workbench ▸ Updates: exactly Off, Check and Install, Check
chosen), RN-281 (the restart warning with its counts and the status bar's
*Update ready*), RN-282 (the warning while installing and after a refused
install) and RN-283 (the update-available toast with its button, fading
in only). RN-284 (T-20261220-192319-d037, F-B5): the warning after a
refusal that left the update idle, Restart Now drawn disabled with its
reason. The
Settings tree scenarios count 15 pages and 20 tree items.

Each new check was shown red with the code it covers taken out (the task's
evidence lists one control per check). What needs a person is
[docs/guide/updates.md](docs/guide/updates.md) H38 to H42 and
[WINDOWS_VERIFICATION.md](WINDOWS_VERIFICATION.md) V89: no release has been
signed yet, so no real update has run.

## Adding a test

Write the test first and **watch it fail**. A test added after the fix, that
has never been red, has not been shown to test anything.

A Rust test that needs a folder in the temp directory takes a
`crate::test_scratch::Scratch`, so a failing run leaves nothing behind.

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
app and Settings ▸ Automation ▸ Control on (the default). It types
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

S7 is also **CI's smoke check** (*CI* below). `tests/smoke/smoke.js` starts a
built app with `NEXTERM_PERF_SCENARIOS=S7` and `NEXTERM_PERF_REPEAT=1`. Then
`tests/smoke/checkReport.js` reads the report and passes it only when:
- the report has no `error` (for example, the tools were not found);
- it has an S7 run with no `error` (for example, "the terminal never showed
  its prompt": the typed `echo ready` never appeared);
- that run did not time out;
- 200 calls were made and none failed.

Timings and `cpuError` do not count. `node tests/smoke/checkReport.js
<report.json>` checks one report by hand. The script's other branches (no
report within the time limit, the app exiting first, a report still being
written, the stop, the screenshot default, the off-CI refusals and their
opt-in) are covered by `tests/adversarial/smoke_report.test.js` (SR-*) with
an injected spawn, clock and file system.

**The smoke check by hand.** Use a build with an identifier of its own, as for any measuring run, so the
app's settings, WebView storage and session files are not a real install's.
Off CI (`CI` unset, empty, `0` or `false`) the script refuses to start an
app whose data could be a real install's. It exits 1 with a one-line reason
in `smoke-result.json`, and nothing is started:
- **the real identifier**, `com.nexterm.ide` in any letter case, which it
  reads on macOS from the bundle's `Contents/Info.plist`;
- **on macOS, an executable outside a .app bundle**, such as the bare
  `src-tauri/target/release/nexterm`: nothing beside it names its
  identifier, so pass the `.app`;
- **any app whose identifier cannot be read**: a bundle whose Info.plist has
  no `CFBundleIdentifier`, and every Linux and Windows executable. Tauri
  compiles the identifier into the executable there, and no file beside it
  (as Info.plist is on macOS) names it.

`--allow-unknown-identifier` lets the last two through and never the first.
Give it only for a build you made with an identifier of its own (as below),
which the script cannot see. **Never give it for a build of
`com.nexterm.ide`**, and a plain `tauri build` or `cargo build` is one: that
run would use the real install's settings, WebView storage and sessions. On
Linux and Windows a run by hand therefore always needs the flag, and keeping
it off real data rests on the `--config` identifier of the build.

Also give the app a throwaway `HOME`, so that:
- the shell it starts reads none of your dotfiles;
- the typed `echo ready` lines do not land in your shell history.

```sh
npx tauri build --bundles app --config src-tauri/tauri.sidecar.conf.json \
  --config '{"identifier":"com.nexterm.ide.smoke"}'
home=$(mktemp -d /tmp/nxs.XXXXXX)      # short on purpose, see below
env -u ZDOTDIR HOME="$home" node tests/smoke/smoke.js \
  --app src-tauri/target/release/bundle/macos/NexTerm.app \
  --out /tmp/nexterm-smoke
```

- **The sidecar overlay** puts `nexterm-cli` beside the app, and S7 needs it
  there.
- **No screenshot off CI.** A failure captures your desktop only when you
  pass `--screenshot`. On CI a failure takes one unless `--no-screenshot` is
  given.
- **No `defaults write`** for App Nap is needed: the smoke check ignores
  timings.
- **Keep that `HOME` short.** On macOS the control socket is
  `$HOME/Library/Application Support/<identifier>/control/<16 hex
  digits>.sock`, and a socket path may have at most 103 bytes
  (src-tauri/src/control/unix.rs refuses a longer one). With
  `com.nexterm.ide.smoke` that leaves 23 bytes for `HOME`. A longer one
  leaves the app without a control socket, and every S7 call fails. On
  Linux the socket goes to `$XDG_RUNTIME_DIR/nexterm` when that is set.
- **What stays behind.** Whatever the app writes under its own identifier
  stays after the run (the throwaway `HOME`, and anything WebKit puts in the
  real `~/Library` for `com.nexterm.ide.smoke`). Delete it yourself. It is
  never `com.nexterm.ide`'s.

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

**Node** is the version in `.nvmrc` (24) in both the test and the build job:
`actions/setup-node` with `node-version-file: .nvmrc`, the file nvm and fnm
read locally too. Node 24 has a global `navigator` (since Node 21) and a
global `WebSocket` (since Node 22). So the platform helpers
(src/lib/platform.js) read each runner's real platform, and the Windows test
job runs the suites' Windows branches (the right-click default, the palette's
chord labels, the Settings note); the *_headless suites still skip on CI, but
only because agent-browser is not installed there.

**Clippy** has a job of its own, `clippy`, on Ubuntu, macOS and Windows:
`cargo clippy --locked --all-targets -- -D warnings` in `src-tauri` and in
`src-tauri/cli`, on Rust 1.99.1 with the clippy component. `-D warnings`
matters most for the CLI, which has no `#![deny(warnings)]` of its own. The pin
is the build job's, so locally `cargo +1.99.1 clippy` with those flags, in both
folders, is exactly CI's check; the default toolchain's clippy is not. It is
pinned because clippy's lints change with every Rust release, and it is a
separate job because the test job uses unpinned stable, where a lint failure
would also stop the suites after it.

- All three platforms block: no `continue-on-error` on the job or its
  steps, and no `report_only` switch in the matrix. Clippy passed on macOS,
  Linux and Windows, the cfg(windows) code included, in PR run 48311324328.
  Windows had only reported until then.
- The tag-only release job needs `[build, clippy]`, so a tag cannot publish
  while clippy is red on any platform.
- To bump the pin: `rustup toolchain install <version> --component clippy`,
  make the command above exit 0 in both folders with `cargo +<version>`, then
  change the clippy job's and the build job's `toolchain:`, README.md and this
  file in the same change.

**`cargo test --locked`.** The test job's *Cargo test* (src-tauri) and *CLI
test* (src-tauri/cli) steps run `cargo test --locked`, as the clippy job runs
clippy. A Cargo.lock that no longer matches its Cargo.toml fails the step
instead of being rewritten on the runner, so CI tests the versions that are
committed. A change to a Cargo.toml has to come with its Cargo.lock.

**The smoke check** starts the app the build job has just built, on all three
platforms, after the bundle checks and before the installers are collected:
`node tests/smoke/smoke.js --app <app> --out "$RUNNER_TEMP/smoke" --tools
"$GITHUB_WORKSPACE/tests/perf"`. The script starts the executable itself (on
macOS the .app's `Contents/MacOS` program, never `open`, so the environment
reaches it) in the app's performance mode with scenario S7 (`NEXTERM_PERF=1`,
`NEXTERM_PERF_SCENARIOS=S7`, `NEXTERM_PERF_REPEAT=1`, `NEXTERM_PERF_TOOLS`,
`NEXTERM_PERF_OUT`; see *Performance mode* below). It waits up to 240 s for
the page's `report-*.json` and checks it with `tests/smoke/checkReport.js`.
Then it stops the process it started, and nothing else.

- **What a green smoke step proves:**
  - the release binary starts and its page mounts (performance mode is
    started from the page, so a page that never mounts writes no report);
  - the restored terminals come up;
  - a real shell, started through the PTY layer, answers a typed
    `echo ready`, and `ready` appears in xterm's buffer;
  - `nexterm-cli` sits beside the app and makes 200 `set-status` calls
    through the socket or pipe, the token, the backend, the page and the
    store, none failing;
  - the app is still running when it is stopped.
- **What it does not prove:**
  - **Pixels.** The screen is read from xterm's buffer, not from what was
    drawn. Nothing compares or reads a screenshot (one is only kept when the
    check fails). On Linux the WebKitGTK DMA-BUF renderer is off (see below).
  - **Real user input.** The page's runner writes the keys into the terminal
    itself. Nothing goes through the OS keyboard, an IME or the mouse, and no
    menu, dialog or Settings page is opened.
  - **The installed app.** It starts the binary in `target/release` (on macOS
    the .app in the bundle folder, unsigned), not an installer's copy.
  - **A normal start.** Performance mode loads its probe and opens groups of
    its own.
  - **Speed.** Timings and `cpuError` are ignored; a CI machine is not held
    to a number.
- **Per platform:** the step blocks on all three, so a build whose app does
  not start fails and never reaches the release. No smoke step, and not the
  build job, has `continue-on-error`. The check passed on macOS, Linux and
  Windows in PR run 48311324328; Linux and Windows had only reported until
  then.
  - **macOS** starts the .app's `Contents/MacOS` program.
  - **Linux** runs under `xvfb-run -a` (`xvfb` comes with the build job's apt
    packages) with `WEBKIT_DISABLE_DMABUF_RENDERER=1`. The runner has no GPU
    and no DRM device, and WebKitGTK's DMA-BUF renderer is reported to leave
    the page blank without one. With the variable set, the check is known to
    work on ubuntu-22.04 (it passed there in that run); a run without it was
    not tried.
  - **Windows** starts NexTerm.exe from `target/release`. S7 types into
    the default shell and quotes for it (perfRunner's `shellKindFor`).
- **What `CI` changes.** GitHub sets `CI=true` on every runner, and the
  smoke steps pass no switch of their own. With `CI` set:
  - the script makes no identifier check. A runner is fresh and has no
    one's data, so CI starts the build of `com.nexterm.ide` on macOS and
    the bare executables on Linux and Windows;
  - a failure takes a screenshot (`--no-screenshot` would turn that off).
  
  Off CI the same command refuses all three builds: the real identifier,
  and executables whose identifier cannot be read, unless
  `--allow-unknown-identifier` is given. It also takes no screenshot unless
  `--screenshot` is given (*Performance mode*, "The smoke check by hand").
- **What is kept:** each platform uploads `$RUNNER_TEMP/smoke` as the
  artifact `smoke-<platform>`, with `if: always()` and kept 7 days:
  - `app.log`, the app's stdout and stderr;
  - the report, when one was written;
  - `smoke-result.json`, with the verdict, the reason, the problems, how the
    app was stopped and the `NEXTERM_PERF*` values;
  - `screenshot.png` (Linux: `.png` or `.xwd`) when the check failed and a
    screenshot tool was there. On Windows, PowerShell gets the file's path
    through the `NEXTERM_SMOKE_PNG` variable, not inside its command.
  
  The name is never `nexterm-*`. The release job downloads every artifact
  that matches `nexterm-*` and publishes what it finds, so a smoke artifact
  under that name would become a release asset.
- **Where the tools come from.** `NEXTERM_PERF_TOOLS` is the checkout's own
  `tests/perf`, which holds `flood.js`, `control.js`, `cpu.js` and
  `summarize.js`. These are plain Node scripts with nothing to build. They
  run with the Node from setup-node, which the app's shells inherit.
  `control.js` imports `../../src/lib/perf`, so the folder cannot be copied
  out of the repository.

To run the smoke check by hand, see *Performance mode*, "The smoke check by
hand".

`tests/adversarial/ci_workflow.test.js` (CW-*) reads build.yml line by line
(no YAML package) and fails when a setup-node step names its own version or
.nvmrc is not one major version of 22 or later; when the clippy job loses its
pin, the clippy component, `-D warnings`, `--all-targets`, a crate or a
platform; when any clippy platform stops blocking (`continue-on-error` on the
job or a step, or a `report_only` matrix key); when the clippy
pin, the build job's pin and the version README.md and this file name differ;
when an action is not pinned to a commit SHA; or when the release stops
needing clippy or running on tags only. It fails when the test job's *Cargo
test* or *CLI test* step runs `cargo test` without `--locked`, or any
`cargo test` in the workflow does (CW-30). For the smoke check (CW-20 to CW-24)
it fails when a build platform has no smoke step or one outside *Build
bundles* … *Collect installers*; when the step of any platform, or the build
job, gets `continue-on-error`; when Linux's runs without
`xvfb-run -a` or without xvfb installed; when the output is not uploaded as
`smoke-<platform>` with `if: always()`; or when any artifact but the build's
bundles matches the release's `nexterm-*`, or the release downloads without a
pattern. CW-90 to CW-98 run each check on the real file with one such
regression put in, in memory, so a reader that finds nothing cannot pass
everything. One of them is AC3's rename of the smoke artifact to
`nexterm-smoke-…`; CW-94 and CW-97 put `continue-on-error` back on each
clippy step, the clippy job (also through the old Windows `report_only`
switch), each platform's smoke step and the build job. CW-98 puts each
cargo test step back on a plain `cargo test`, and moves `--locked` after
`--`, where it goes to the test binary instead of to cargo. CW-25 fails when the
Windows portable zip's packaging step does not copy docs/guide, the pages
README's stubs link to, recursively into `$name/docs/guide` right after the
README copy and before Compress-Archive, or copies it with
`-ErrorAction SilentlyContinue`; it has no CW-9x case of its own.

**Signed updater files, on tags only** (in-app updates,
[docs/guide/updates.md](docs/guide/updates.md#for-maintainers-signing-the-updates)).
A `v*` tag build runs *Updater signing preflight (tags)* (fails on an empty
`TAURI_SIGNING_PRIVATE_KEY` or an app without a readable public key) and
*Build bundles (tag, signed updater artifacts)* with
`src-tauri/tauri.updater.conf.json` on top; branch and PR builds run the old
*Build bundles* with no secret. *Collect installers* takes the four `.sig`
files and, on a tag, refuses an updater file without one; the portable zip
carries `NexTerm.portable`. The release job writes latest.json
(scripts/updater-manifest.mjs), checks every signature again
(scripts/verify-updater-signatures.mjs) and expects exactly 13 assets.
CW-40 to CW-47 pin this: the overlay on tags only, the two secrets only in
tag-gated steps, the preflight's place and checks, the .sig collection,
latest.json and the re-check before the draft, the 13 assets and the
allow-list, the marker, and a branch build unchanged. CW-48 runs the
preflight, the collect step and the asset check as written on fixtures
(bash; not on Windows). CW-80 to CW-86 put one regression of each into the
real file in memory. Until the maintainer sets up the key, every tag build
fails at the preflight by design.

**Vulnerable dependencies** are reported by GitHub's Dependabot alerts, which
are on for the repository. They cover `package-lock.json`,
`src-tauri/Cargo.lock` and `src-tauri/cli/Cargo.lock` and appear under the
repository's **Security** tab ▸ **Dependabot**. Alerts only: Dependabot opens
no pull requests, there is no audit workflow, and an alert is not a CI gate, so
a newly published advisory never turns an unrelated PR or a release red.
Look at the list before a release.
