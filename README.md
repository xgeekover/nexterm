# NexTerm

A desktop terminal workspace for running several shells and coding agents side
by side: a VS Code-style window — explorer, editor, command palette — around
Warp-style terminals. Native [Tauri 2](https://tauri.app) window, real PTYs,
React 18 UI — macOS, Windows and Linux from one codebase.

![NexTerm in use](docs/nexterm-demo.gif)

> Two groups — `app` and `tests` — each with their own arrangement; switching
> between them, saving the whole session, and putting it back after it was taken
> apart. This is the Windows chrome (NexTerm draws its own title bar there);
> macOS keeps its traffic lights and the system menu bar.
>
> The recording is driven through the app's UI in a browser preview, so the shell
> output in it is simulated. In the packaged desktop app the same panes run real
> `zsh` / `bash` / `pwsh` / `cmd` processes.

Terminal multiplexing usually means memorising tmux bindings, and web-based
"AI terminals" cannot reach your local shell at all. NexTerm gives you a real
local PTY per pane with a layout you rearrange by dragging, and it remembers
that layout the next time you open it.

## Highlights

- **Panes and groups, arranged by dragging.** Drop a tab on an edge of a pane
  to split it, on another group's chip to move it there. Each group is a whole
  screen of its own, and `⌘⇧Enter` zooms one pane, tmux-style.
- **Every terminal can call you.** A long command finishing, a bell or an
  agent's notification puts an orange ring and a count on that terminal, and
  `⌘⇧U` takes you there. The TERMINALS side bar shows each terminal's agent,
  state, git branch and last message.
- **The session comes back.** Groups, layouts, folders, each terminal's last
  output, the open editor tabs, and the conversation each agent terminal had —
  offered back, never run again by itself.
- **A whole layout starts at once.** Layout templates start the dev server,
  the watcher and the agent together. A folder's `.nexterm/commands.json` puts
  its own commands in the palette, with blanks to fill in, once you have read
  and trusted them.
- **Made for coding agents.** OpenCode and Claude Code notifications,
  `Shift+Enter` (modifyOtherKeys, and the kitty keyboard protocol's first
  level), resuming a conversation, an `@` reference to a file or the lines
  you selected typed into the agent's terminal, several agents printing at
  full speed without freezing the window, and `nexterm-cli` for their hooks.
- **Guards a terminal usually lacks.** A lock marks a password prompt and
  nothing is typed for you into it (macOS, Linux), a terminal can be made
  read-only, a multi-line paste that would run line by line asks first,
  Delete goes to the Trash, secrets are hidden before output is saved, and
  file commands stay inside the open folder.
- **A real terminal on macOS, Windows and Linux.** xterm.js with WebGL over a
  native PTY, ConPTY's quirks handled, OSC 133 and OSC 7 shell integration, 9
  dark themes and your own imported ones.
- **An editor and an explorer when you need them.** Monaco tabs above the
  terminals, search across files and git status in the Explorer — and a pure
  terminal window again when the last file is closed.

## Contents

- [Install](#install)
- [Quick start](#quick-start)
- [The window at a glance](#the-window-at-a-glance)
- [Using NexTerm](#using-nexterm)
  - [Folders, files and the editor](docs/guide/folders-files-and-the-editor.md#folders-files-and-the-editor)
  - [Terminals, panes and groups](docs/guide/terminals-panes-and-groups.md#terminals-panes-and-groups)
  - [Working in a terminal](docs/guide/working-in-a-terminal.md#working-in-a-terminal)
  - [Knowing what every terminal is doing](docs/guide/knowing-what-every-terminal-is-doing.md#knowing-what-every-terminal-is-doing)
  - [Sessions: what comes back](docs/guide/sessions-what-comes-back.md#sessions-what-comes-back)
  - [Project commands](docs/guide/project-commands.md#project-commands)
  - [Coding agents](docs/guide/coding-agents.md#coding-agents)
  - [Control NexTerm from a terminal](docs/guide/control-nexterm-from-a-terminal.md#control-nexterm-from-a-terminal)
  - [Compatibility: what stays the same in 1.x](docs/guide/compatibility.md#compatibility-what-stays-the-same-in-1x)
  - [Safety nets](docs/guide/safety-nets.md#safety-nets)
  - [Settings and themes](docs/guide/settings-and-themes.md#settings-and-themes)
  - [Keyboard shortcuts](docs/guide/keyboard-shortcuts.md#keyboard-shortcuts)
  - [Updating NexTerm](docs/guide/updates.md#updating-nexterm)
- [Platform notes](#platform-notes)
- [Reporting a problem: Copy Diagnostics](docs/guide/copy-diagnostics.md#reporting-a-problem-copy-diagnostics)
- [Troubleshooting](#troubleshooting)
- [Develop](#develop) · [Build](#build) · [Test](#test) ·
  [Verify on Windows](#verify-on-windows) ·
  [How it fits together](#how-it-fits-together) · [License](#license)

## Install

Grab a build from the [Releases](../../releases) page:

| Platform | File | Notes |
| --- | --- | --- |
| macOS (Apple Silicon) | `NexTerm_<version>_aarch64.dmg` | Unsigned — first launch needs right-click → Open, or `xattr -dr com.apple.quarantine /Applications/NexTerm.app` |
| Windows — installer | `NexTerm_<version>_x64-setup.exe` / `_x64_en-US.msi` | Installs WebView2 if missing (needs internet on first run) |
| Windows — portable | `NexTerm-windows-x64-portable.zip` | Unzip and run `NexTerm.exe`, no installation |
| Linux (x86_64) | `.AppImage` / `.deb` / `.rpm` | Built on Ubuntu 22.04 |
| For the in-app updater | `NexTerm.app.tar.gz`, four `.sig` files, `latest.json` | Read by NexTerm when it updates itself; not needed to install |

A release has 13 files: the 8 installers (the table's, with the macOS
`NexTerm.app.tar.gz`), the signature (`.sig`) of each of the 4 files NexTerm
updates itself from, and `latest.json`, which tells an installed NexTerm the
newest version.

**Updates.** NexTerm looks for a newer version 30 seconds after it starts
and then once a day, and tells you; nothing is downloaded until you choose
it, and it never restarts without asking. Settings ▸ Workbench ▸ Updates ▸
*Updates* is **Check** by default, **Install** to download in the
background, or **Off** to make no automatic request at all; Help ▸ Check
for Updates… asks at any time. Whether an install updates itself:

| Installed from | Updates in the app |
| --- | --- |
| macOS `.dmg` (NexTerm.app) | yes |
| Windows `setup.exe` or `.msi` | yes (NexTerm closes and the installer runs) |
| Linux `.AppImage` | yes |
| Linux `.deb` / `.rpm`, the Windows portable zip, a build from source | no: told, with *Open Download Page* |

**Privacy.** The update check downloads one public file,
`latest.json` from this repository's latest release on github.com, the same
for everyone. NexTerm sends nothing about you with it: no identifier, no
usage data, not even its version; GitHub sees your network address, as with
any download. Off makes no automatic request. See
[Updating NexTerm](docs/guide/updates.md#updating-nexterm).

There is no Intel macOS build yet — CI runs on `macos-latest`, which is Apple
Silicon. Build one locally with `npm run bundle -- --target x86_64-apple-darwin`.

## Quick start

Keys are written the macOS way. On Windows and Linux press `Ctrl` for `⌘` and
`Alt` for `⌥`; `⌃` is `Ctrl` everywhere.

1. **Open a folder.** *Open Folder* in the Explorer, or `⌘⇧O`. The Explorer,
   the title bar and new terminals follow it; until a folder is open,
   terminals start in your home directory.
2. **Open and split terminals.** The window starts as one group holding one
   terminal. `` ⌃⇧` `` adds a tab. `⌘D` / `⌘⇧D` splits the active pane right /
   down (`Ctrl+Alt+D` / `Ctrl+Shift+D` on Windows and Linux, because `Ctrl+D`
   is the shell's end of input), or drag a tab onto an edge of any pane.
3. **Make a second group.** `+` beside the group chips makes one — say one for
   the app and one for its tests. Clicking a chip swaps the whole arrangement;
   the terminals you left keep running.
4. **Start an agent.** Type `opencode` or `claude`, or right-click the empty
   part of a tab strip → *New opencode Terminal* / *New Claude Code Terminal*.
   Turn on its notifications once — [how](docs/guide/knowing-what-every-terminal-is-doing.md#notifications-from-programs).
5. **Let the terminals call you.** When a terminal you are not looking at
   finishes a long command, rings its bell or sends a notification, its pane
   gets an orange ring and a count. `⌘⇧U` goes to it.
6. **Find any command.** `⌘K` opens the command palette; `⌘P` goes straight to
   its files, and `⌘⇧P` to its commands, which show their shortcuts.
7. **Close NexTerm and open it again.** Groups, layouts, folders and each
   terminal's last output come back; an agent's conversation is offered back,
   not restarted.
8. **Make it yours.** `⌘,` opens Settings: fonts, themes, what a right-click
   does, and every shortcut.

## The window at a glance

| Part | What it holds | Show or hide |
| --- | --- | --- |
| Activity bar | Explorer, Search, and the Settings gear | |
| Side bar | the Explorer — the open folder's files, a filter, git status — or Search | `⌘B` |
| Editor | Monaco tabs above the terminals, only while a file is open | |
| Terminal panel | the group chips, then the active group's panes, each with its tab strip | `` ⌃` `` |
| TERMINALS side bar | every group and terminal with what it is doing, saved groups (SAVED) and saved workspaces (WORKSPACES) | `⌥⌘B` |
| Status bar | the open folder, its git branch, the active terminal's folder, shell and size, the last exit code, the text size when it is not the default, NexTerm's version (click it for About NexTerm), and the bell | |
| Title bar | on Windows and Linux NexTerm's own, with the ☰ menu; macOS keeps its traffic lights and menu bar | |

**Drag any boundary.** Every line between the side bars, the editor, the
terminal panel and the split panes resizes what is on either side of it. The
line turns violet under the pointer and while it is dragged, and it can be
grabbed a few pixels either side of it; Tab also reaches it, and the arrow keys
move it. Nothing gets too small to use:
the window is at least 960×640, the side bars keep 170px (left) and 220px
(right), the editor keeps its tabs and three lines, and the terminal panel its
header, the pane strip and three rows. A long folder name in the title bar or
the status bar is cut short with its whole path in the tooltip, so the search
box and the bell always stay in view.

**More tabs than fit.** A strip of tabs or chips — a side bar's view tabs, a
pane's terminals, the group chips, an editor pane's files — that holds more
than its width scrolls sideways with the wheel or the trackpad, with no scroll
bar, and fades out on the side that has more. While you drag a tab or chip over
a strip the fade goes away, so the marker where it will land is drawn whole.

**Toasts.** A short confirmation of something that shows nowhere else appears
as a toast in the bottom right corner, above the status bar, and fades after
about 3 seconds; an error shown there stays until you dismiss it. At most three
are up, the newest at the bottom, and the same message twice is shown once,
for its full time again. A toast never takes focus, so you keep typing in the
terminal, and it sits beside the notices in that corner, never over them (in
a window too narrow for that, just above them). A screen reader says a
confirmation when it is next idle and an error at once. With *Reduce Motion*
on (Settings ▸ Workbench ▸ Accessibility, or the system setting), toasts appear and go without
fading.

Four copies say they are done this way: Copy Path (a TERMINALS row's menu,
a tab chip's menu and the Explorer) shows "Path copied", Copy Context (those
two terminal menus and the command palette) shows "Copied 200 lines (secrets
masked)" with the number of lines it copied, Copy Last Command Output names
the command, and Copy Session ID (AGENT SESSIONS) shows "Session ID copied".
If the clipboard refuses, or there is nothing to copy, an error says so and
stays. The other copy actions, such as Copy Relative Path in the Explorer or
copying a terminal's selection, do not show a toast yet; that is later work.
*Copy Diagnostics* in the command palette confirms the same way, with
"Diagnostics copied (3 problems, masked) — paste it into your report"; see
[Reporting a problem](docs/guide/copy-diagnostics.md#reporting-a-problem-copy-diagnostics).
Send to Agent says what it typed and where, and a read-only terminal says
why it dropped what you typed, the same way. A toast with a button (an update's
*Download and Install…*) stays until you choose it or dismiss it.

An error toast can be dismissed from the keyboard too. **Escape** takes down
the newest one, one per press, when nothing else wants the key: not in a
terminal (Claude Code, vim and the shell keep their Escape), and not while the
command palette, a dialog, a menu or the notification bell's list is open, or
a field such as the Explorer's
filter or a terminal's find bar is using it, since those close on Escape
themselves. *Dismiss Error Toasts* in the command palette, listed only while
an error toast is up, takes down every error at once. Neither touches a
confirmation, and neither moves the keyboard. The suites check this through
the keyboard table with the context the app builds (`toast_store` TO-13,
TO-14, TO-15) and in the palette mounted on a stand-in page (`palette_mounted`
PM-21). What none drives is the app's own web view and its editor, so that
needs a person, and none has checked it yet:

- **H30** — in the app on macOS (WKWebView), make an error toast appear (for
  example, make a terminal read-only from the command palette and type a
  letter in it: a toast says why nothing was typed), then click an empty
  part of the status bar, so no terminal has the keyboard, and press Escape:
  the error goes. Make two, press Escape twice: the newer goes first. Make one, click
  into the editor and press Escape: it goes, and the editor keeps the
  keyboard. Make one, click into another terminal (not read-only) running
  `vim` (or Claude Code) and press Escape: the error stays and the program gets the Escape. Make one,
  open the command palette and press Escape: the palette closes and the error
  stays. Make one, open the bell's list in the status bar and press Escape: the
  list closes and the error stays. With an error and a confirmation up, run *Dismiss Error Toasts* from
  the palette: the error goes, the confirmation fades as usual, and the
  keyboard is back where it was. **Not performed yet.**

The words this README uses:

- **Terminal** — one shell, shown as one tab.
- **Pane** — one box of a split, holding one or more terminal tabs.
- **Group** — a whole arrangement of panes. One group fills the terminal panel
  at a time; the terminals of the others keep running.
- **Saved group** — a group's layout and folders, kept under SAVED. One whose
  terminals have startup commands is a **layout template**.
- **Workspace** — every group at once, saved under a name.

**Use the menu.** On Windows and Linux, ☰ at the left of the title bar opens
File, View, Terminal and Help. Hover or use the arrow keys to step into a menu,
`Enter` to run an item, `Esc` to back out; keys typed while it is open never
reach the terminal behind it.

**About NexTerm.** Help ▸ About NexTerm (in ☰ on Windows and Linux; on macOS
NexTerm ▸ About NexTerm too), *About NexTerm* in the command palette and the
version in the status bar open a small window with the icon, the version and
the day of the commit the app was built from ("(build date)" when the build
had no git), and where an update is, with a *Check for Updates* button.
Escape or the X closes it. It has no shortcut. Help also holds *Check for
Updates…*, after About NexTerm, with no shortcut either
([Updating NexTerm](docs/guide/updates.md#check-for-updates)). The suites
mount it on a stand-in page; the app's own menus need a person:

- **H36** — on a macOS release build, NexTerm ▸ About NexTerm and Help ▸ About
  NexTerm each open the in-app About window (icon, NexTerm, Version, Updated
  with the commit day), not the native About panel, and so does a click on
  the status bar's version. Escape and the X close it, and the keyboard goes
  back where it was; from the status bar's version it goes to the active
  terminal. **Not performed yet.**

## Using NexTerm

### Folders, files and the editor

Open a folder, edit and preview its files beside your terminals, and find the layout as you left it. See [Folders, files and the editor](docs/guide/folders-files-and-the-editor.md).

### Terminals, panes and groups

Open terminals in the shell you choose, split them into panes, work in groups, and switch or reopen tabs. See [Terminals, panes and groups](docs/guide/terminals-panes-and-groups.md).

### Working in a terminal

Select, copy and paste, find in the scrollback, jump between prompts, and click what the output names. See [Working in a terminal](docs/guide/working-in-a-terminal.md).

### Knowing what every terminal is doing

Spot busy and failed terminals, be told when a command or an agent is done, and read the status board. See [Knowing what every terminal is doing](docs/guide/knowing-what-every-terminal-is-doing.md).

### Sessions: what comes back

Get groups, layouts and editor tabs back on the next launch, save groups and templates, and pick agent conversations back up. See [Sessions: what comes back](docs/guide/sessions-what-comes-back.md).

### Project commands

Run a folder's own commands from `.nexterm/commands.json` once you have read them, and keep your own for every folder. See [Project commands](docs/guide/project-commands.md).

### Coding agents

Where to find what NexTerm has for OpenCode and Claude Code, and how to send a file or a selection to an agent. See [Coding agents](docs/guide/coding-agents.md).

### Control NexTerm from a terminal

Let programs in a terminal notify you, set its status, title or progress, and read or wait for other terminals. See [Control NexTerm from a terminal](docs/guide/control-nexterm-from-a-terminal.md).

### Compatibility: what stays the same in 1.x

What a script, a hook or another program can rely on from NexTerm 1.0 on (`nexterm-cli`, the control API, OSC 7501, your saved settings and `.nexterm/commands.json`), and what may still change. See [Compatibility: what stays the same in 1.x](docs/guide/compatibility.md).

### Safety nets

How NexTerm marks a password prompt, keeps a read-only terminal read-only, asks before a multi-line paste, and waits for the prompt before it types. See [Safety nets](docs/guide/safety-nets.md).

### Settings and themes

Change fonts, the cursor, scrollback and the rest in the settings window, and pick or import a terminal theme. See [Settings and themes](docs/guide/settings-and-themes.md).

### Keyboard shortcuts

Every shortcut in one table, how to change one, which keys the shell gets, and `Shift+Enter` for a newline in OpenCode and Claude Code. See [Keyboard shortcuts](docs/guide/keyboard-shortcuts.md).

### Updating NexTerm

Off, Check or Install: when NexTerm looks for a newer version, which installs update themselves, the restart warning, what is asked of github.com, and how a maintainer signs the updates. See [Updating NexTerm](docs/guide/updates.md).

## Platform notes

### macOS

- The window keeps its traffic lights and the system menu bar, and the menu
  shows the key that actually runs each command.
- Builds are for Apple Silicon and unsigned: the first launch needs
  right-click → Open (see [Install](#install)).
- `⌘` never reaches the shell, so no shortcut takes a key away from a terminal.
  The four [text-editing keys](docs/guide/working-in-a-terminal.md#macos-text-editing-keys) (`⌘←`, `⌘→`,
  `⌘Backspace`, `⌘Delete`) are sent as the shell's own `Ctrl+A`, `Ctrl+E`,
  `Ctrl+U` and `Ctrl+K` unless that setting is off.
- A lock marks a password prompt ([Safety nets](docs/guide/safety-nets.md#safety-nets)).
- Quitting with `⌘Q`, the Dock or a logout does not wait for the last output
  to be saved ([Output after a restart](docs/guide/sessions-what-comes-back.md#output-after-a-restart)).
- *Keep the Computer Awake While an Agent Works* runs `caffeinate -i` tied to
  NexTerm's process, so it ends with NexTerm; `pmset -g assertions` lists it
  while it holds.

### Windows

**Built for Windows' ConPTY.** The backend answers ConPTY's start-up cursor
query (without it `cmd.exe` shows no prompt), and tells xterm.js the Windows
build so a pane that is resized — a split, a maximised window — is not
re-wrapped twice and does not lose lines.

- `Ctrl+C` copies while text is selected, and a right-click copies or pastes,
  as in Windows Terminal ([Keyboard shortcuts](docs/guide/keyboard-shortcuts.md#keyboard-shortcuts)).
- NexTerm keeps `Ctrl+B` (side bar) and `Ctrl+F` (find) for itself, so tmux's
  default prefix and readline's forward-char need another key.
- Desktop notifications need the installed app, not the portable one
  ([Notifications from programs](docs/guide/knowing-what-every-terminal-is-doing.md#notifications-from-programs)).
- There is no password lock: Windows does not let NexTerm see that a program
  is reading hidden input. `nexterm-cli send` reads the prompt line instead.
- The taskbar button shows progress, and flashes when a program asks for your
  attention.
- *Keep the Computer Awake While an Agent Works* asks Windows itself
  (`SetThreadExecutionState`, no extra process and never the display); an
  elevated `powercfg /requests` lists NexTerm under SYSTEM while it holds.
- Dropped files arrive as `C:/…` in Git Bash and `/mnt/c/…` in WSL; from WSL
  the control tool is `nexterm-cli.exe`.
- Files copied in Explorer paste as their paths, quoted as a drop quotes
  them ([Working in a terminal](docs/guide/working-in-a-terminal.md#working-in-a-terminal);
  [WINDOWS_VERIFICATION.md](WINDOWS_VERIFICATION.md) V79).
- A program's `file://` link (OSC 8) opens in the editor when it names a
  drive path (`file:///C:/…`). Git Bash's and WSL's own spellings (`/c/…`,
  `/mnt/c/…`, `/home/…`) are not translated. Whether ConPTY passes these
  links on at all, and whether a WSL shell gets the variables that keep
  Oh My Zsh's update question away, has not been checked:
  [WINDOWS_VERIFICATION.md](WINDOWS_VERIFICATION.md) V80.
- **Korean (and other IME) input** goes through xterm.js's own composition
  handling, with a guard in front of it. In headless Chromium the guard
  fixes two bugs. A Backspace in the middle of a syllable that reaches the
  terminal with keyCode 8 is left to the IME (if no IME answers it, the
  browser deletes the syllable you have not finished), so xterm should no
  longer send the half-built syllable and a DEL. A syllable you are still
  composing when the terminal loses focus should be sent once. None of this
  has been checked on a real Windows PC yet: that is
  [WINDOWS_VERIFICATION.md](WINDOWS_VERIFICATION.md) V78. If Korean typing
  still loses or doubles text, record an IME trace
  ([Troubleshooting](#troubleshooting)).
- What has been checked on a real Windows PC, and how, is in
  [WINDOWS_VERIFICATION.md](WINDOWS_VERIFICATION.md).

### Windows and Linux

**One title row.** On Windows and Linux the window is frameless and NexTerm
draws its own compact title bar — a ☰ application menu, the folder name,
command centre, layout toggles and window buttons in a single 35px row, VS
Code style, instead of a native title bar with a native menu bar under it.
macOS keeps its traffic lights and the system menu bar.

### Linux

- Builds are made on Ubuntu 22.04: AppImage, `.deb` and `.rpm`.
- The input method (IBus) may take `Ctrl+Shift+U`; give *Go to Latest Unread
  Notification* another key in Settings ▸ Workbench ▸ Keyboard Shortcuts.
- Desktop notifications need a running notification service.
- A lock marks a password prompt, as on macOS.
- Files copied in a file manager paste as their paths only from the X11
  file list (`text/uri-list`); under Wayland only through XWayland. Not
  tried on Linux yet ([Working in a terminal](docs/guide/working-in-a-terminal.md#working-in-a-terminal)).
- **Korean (and other IME) input:** the composition guard described under
  Windows is also active on Linux. It has not been checked with WebKitGTK
  and IBus or fcitx. If Korean input misbehaves, record an IME trace
  ([Troubleshooting](#troubleshooting)).
- *Keep the Computer Awake While an Agent Works* needs `systemd-inhibit` and
  GNU coreutils `tail` on the PATH: the sleep lock lasts as long as
  `tail --pid` waits on NexTerm, so it ends with NexTerm. Without either one
  the setting says *Not available on this system*. A `tail` with no `--pid`
  (busybox's) ends the lock as soon as it is taken; NexTerm reports the hold
  as failed when the helper has already ended by the time it looks, but it
  may end a moment later. `systemd-inhibit --list` shows the lock while it
  holds.
- Paste a *Copy Diagnostics* report before you quit NexTerm: the clipboard
  goes with the program that copied, unless a clipboard manager keeps it
  ([Reporting a problem](docs/guide/copy-diagnostics.md#reporting-a-problem-copy-diagnostics)).

## Reporting a problem: Copy Diagnostics

Run *Copy Diagnostics* to put a masked report of recent problems on the clipboard for a bug report; nothing is sent. See [Reporting a problem: Copy Diagnostics](docs/guide/copy-diagnostics.md).

## Troubleshooting

**Something went wrong and you want to report it.** Run *Copy Diagnostics*
in the command palette and paste the report into your bug report — see
[Reporting a problem](docs/guide/copy-diagnostics.md#reporting-a-problem-copy-diagnostics).

**macOS will not open NexTerm.** The build is unsigned. Right-click the app →
*Open* once, or run `xattr -dr com.apple.quarantine /Applications/NexTerm.app`.

**OpenCode or Claude Code never notifies.** Neither does until you turn it on
— see [Notifications from programs](docs/guide/knowing-what-every-terminal-is-doing.md#notifications-from-programs).

**There is a bell entry but no desktop notification.** Allow notifications for
NexTerm in the operating system's settings. On Windows, use the installed
build (`setup.exe` or `.msi`); the portable `NexTerm.exe` may never show one.

**Korean typing disappears, doubles or misbehaves (Windows, Linux).** Record an IME
trace and attach it to your report:

1. Open the command palette and run *Toggle IME Trace (Korean Input
   Diagnosis)*. A toast says it is on, and that it records Hangul,
   passwords too. While it is on, it records **every terminal**, not only
   the one you test in.
2. Reproduce the problem: for example, type a syllable, press Backspace in
   the middle of it, and keep typing.
3. Run *Copy IME Trace* and paste the text into your report. Then run
   *Toggle IME Trace* again to turn it off.

What it records, for each event: keydown and keyup (`key`, `keyCode`,
`isComposing`); the IME's compositionstart, compositionupdate and
compositionend with their text; input and beforeinput (`inputType`, `data`,
`isComposing`); the focus and blur of xterm's input field; what the
composition guard did (`guard` lines); and the bytes sent to the program.
Every entry also has a timestamp (milliseconds since the trace was turned
on, so it shows your typing rhythm), the tab id, the length and selection
of xterm's input field (never its text) and xterm's composing state. The
copied text starts with the platform and the userAgent header. It keeps
the last 300 entries.

Where it lives: in memory only. It is off at every start, and it is never
saved or sent. It stays in memory after you copy it and after you turn it
off, until you turn it on again (which starts a new trace) or restart
NexTerm. There is no Clear command.

What is masked: letters, digits, symbols, spaces and other scripts are
never recorded, on any platform. In the keys and the bytes each is
replaced by `•`, one per character, so only their count is kept; a
character key's keyCode is left out (`null`). Kept,
because the diagnosis needs them: Hangul, control keys (Backspace, Enter,
the arrows), the escape sequences NexTerm sends for them, and control
bytes, including the byte of a Ctrl+letter (0x01 is Ctrl+A). **Hangul typed
in Korean mode is recorded, a password typed in Korean mode included, and
it can be mapped back to the keys** (the 2-set layout is public, and a
Hangul key keeps its keyCode). Switch the IME to English before you type a
password, or do not type secrets while the trace is on. On macOS and Linux
a password prompt hides the Hangul too; Windows cannot tell NexTerm about a
password prompt. Read the text before you share it.

**A background tab never said anything.** A terminal is read only once it has
been on screen: a tab of the restored session that you have not opened since
launch stays quiet until you first show it. Claude Code's *Working* and *Idle*
and its completion entry are the exception: they come from the terminal's
title, which NexTerm reads even before the terminal is first shown.

**`Ctrl+Shift+U` does nothing (Linux).** IBus takes it. Bind *Go to Latest
Unread Notification* to another key in Settings ▸ Workbench ▸ Keyboard Shortcuts.

**tmux's `Ctrl+B`, or readline's `Ctrl+F`, does not reach the shell (Windows,
Linux).** NexTerm uses them for the side bar and for find. Rebind either row in
Settings ▸ Workbench ▸ Keyboard Shortcuts, or tmux's prefix.

**`Ctrl+D` closed my shell instead of splitting (Windows, Linux).** `Ctrl+D` is
the shell's end of input; split right is `Ctrl+Alt+D` there.

**Text inside vim, htop or tmux will not select.** A full-screen program that
asked for the mouse gets it. Hold `Shift` while dragging (on macOS `⌥` works
too), or turn off *Mouse Reporting in Full-Screen Apps*.

**Oh My Zsh still asks to update in a terminal NexTerm types into, and the
first character goes missing.** Your `.zshrc` sets
`zstyle ':omz:update' mode prompt`, which Oh My Zsh obeys over
`DISABLE_AUTO_UPDATE`. Change it to `reminder` (or `auto`, or `disabled`),
or remove the line; see [Safety nets](docs/guide/safety-nets.md#safety-nets).

**A pasted command asked before it ran.** On purpose: a program that did not
ask for bracketed paste — cmd never does — would run each line as it arrives.
Settings ▸ Terminal ▸ Clipboard ▸ *Multi-Line Paste Warning* sets when it asks.

**`nexterm-cli` says NexTerm is not running (exit 5).** The control setting is
off, the terminal was started while it was off (restart that terminal), or
NexTerm is busy — try again. See
[Control NexTerm from a terminal](docs/guide/control-nexterm-from-a-terminal.md#control-nexterm-from-a-terminal).

**`nexterm-cli send` is refused.** Typing into and reading terminals is off
until you turn it on, and it never types into a password prompt, into a
program running as another user or elevated, or into a terminal you have not
opened since NexTerm started.

**In Git Bash, an argument starting with `/` becomes a Windows path.** MSYS
rewrites it. Prefix the command with `MSYS_NO_PATHCONV=1`.

**Restored output shows something private.** Only strings shaped like
credentials are hidden. Settings ▸ Terminal ▸ Scrollback ▸ *Clear Saved Scrollback* deletes
every saved file; turning *Restore Scrollback* off stops saving altogether.

## Develop

```sh
npm install
npm run tauri dev        # native window, hot-reloaded frontend
npm run dev              # frontend only, in a browser, on :1420
```

Node is the version in `.nvmrc` (24): `nvm use` or `fnm use` picks it up,
and CI's `actions/setup-node` reads the same file in every job, so the suites
run on the same major version here and on all three CI platforms.

Anything new in the UI follows [STYLEGUIDE.md](STYLEGUIDE.md): the palette
and its tokens, the accent, focus, corners, elevation, motion and reduced
motion, sizes, wording and in-flight feedback, plus the decisions that were
made on purpose. The render suite (RN-234) checks that it still matches
`src/styles/index.css`.

## Build

```sh
npm run bundle
```

That is `tauri build` with `src-tauri/tauri.sidecar.conf.json`, which builds
`nexterm-cli` (src-tauri/cli) and puts it in every bundle beside the app; a
plain `npm run tauri build` makes installers without it. `cargo test` and
`cargo check` of the app need neither.

CI (`.github/workflows/build.yml`) runs the test suite on every push and builds
macOS, Windows and Linux bundles. Beside them, a `clippy` job lints the app
and `nexterm-cli` on all three platforms with
`cargo clippy --locked --all-targets -- -D warnings`, on Rust 1.99.1, the build
job's pin, so the toolchain to match locally is that one (`cargo +1.99.1 clippy`,
under *Test*). It is pinned because clippy's lints change with every Rust
release, and an unpinned one would turn unrelated PRs red on the day a new
toolchain ships. It blocks on all three platforms: it passed on macOS, Linux
and Windows (the Windows-only code included) in PR run 48311324328, so
Windows no longer only reports. To bump the pin, make `cargo +<new version> clippy` with
those flags clean in `src-tauri` and in `src-tauri/cli`, then change the clippy
job's and the build job's `toolchain:`, this file and TEST_INFRA.md together;
`tests/adversarial/ci_workflow.test.js` holds them equal.

The build job also starts the app it has just built, on all three platforms:
the **smoke check**, `tests/smoke/smoke.js`. It uses the app's own
performance mode with scenario S7 (TEST_INFRA.md, *Performance mode*), and
the step fails unless all of this happens:
- the page comes up;
- a real shell in a terminal answers a typed `echo ready` on the terminal's
  screen;
- `nexterm-cli` makes 200 calls through the control API without a failure;
- the app is still running when it is stopped.

It blocks on all three platforms (Linux's runs under Xvfb), so a build whose
app does not start never reaches a release: it passed on macOS, Linux and
Windows in PR run 48311324328, and Linux and Windows no longer only report.
Each platform keeps the app's log, the report and, when the check
failed, a screenshot as the artifact `smoke-<platform>`. The release never
publishes that artifact, because it only takes `nexterm-*`. The smoke check
does not look at pixels and sends no real keyboard or mouse input.
TEST_INFRA.md, *CI*, says what it proves and what it does not, and how to run
it by hand with an identifier and a `HOME` of its own.

Publishing is a separate, tag-only job that waits for the bundles and for
clippy: pushing a `v*` tag creates the release as a **draft**, checks that all
13 expected assets are present and non-empty (the 8 installers, the 4 updater
signatures and `latest.json`, written and every signature checked again
first), uploads them, reads them back from
the API to confirm the sizes match, and only then makes the release visible.
A tag build signs the updater files, so it fails at its first step until the
signing key is set up
([For maintainers](docs/guide/updates.md#for-maintainers-signing-the-updates)).
A build that loses a platform leaves a draft behind instead of a half-finished
public release.

CI runs the tests on all three platforms, not just Linux. That matters because
the Rust suite spawns real shells, opens real PTYs and reads real directories,
so it behaves differently on each: ConPTY is not a unix pty, and
`C:\Users\me\project\src` is not a path that any `/`-shaped assumption
survives. The Windows job also reads the PE header of the binary it just built
and refuses anything that would open a console window beside the app.

Vulnerable dependencies are reported by GitHub's **Dependabot alerts**, which
are on for this repository. GitHub reads `package-lock.json`,
`src-tauri/Cargo.lock` and `src-tauri/cli/Cargo.lock` and lists every advisory
that affects a locked version under the repository's **Security** tab ▸
**Dependabot** (visible to the owner and to anyone given access to security
alerts). They are alerts only: Dependabot opens no pull requests, there is no
audit workflow, and an alert is not a CI gate, so a newly published advisory
never turns an unrelated PR or a release red. Look at the list before a
release and update an affected dependency as an ordinary change.

## Test

```sh
cd src-tauri && cargo test    # PTY, ConPTY start-up, OSC parsing, fs confinement, native menu
cd ..
node tests/e2e/runner.js      # store + UI flows against a mock IPC bridge
node tests/adversarial/runner.js
```

Run `cargo test` **first**: it reads a real directory tree and writes what the
backend returned to `tests/fixtures/backend-tree.json`, which the adversarial
suite then pushes through the real explorer code. That pair is how a Windows
path is checked against the explorer on Windows rather than against a
hand-written string. Without the fixture those cases report as `SKIPPED`
rather than passing, so a run that checked nothing cannot look like a run that
checked everything.

Lint the Rust code in `src-tauri` and in `src-tauri/cli` with
`cargo +1.99.1 clippy --locked --all-targets -- -D warnings`; the default
toolchain's `cargo clippy` with the same flags is clean too. CI runs the
pinned one in its `clippy` job (see *Build*), blocking on macOS, Linux and
Windows.
[TEST_INFRA.md](TEST_INFRA.md), *Backend and test stability*, covers how the
suites stay reliable on a loaded machine: `pty::locale` probes one at a time
behind a lock, a targeted `CI=1` run needs the agent-history fixture that
AH-00 checks (one `cargo test` writes it), BH-05 polls until the drawing
settles, RV-01's headless browser start gets three attempts, each in a
fresh session, and a Rust test's temp folder is a `Scratch` guard that
removes it even when the test fails.

## Verify on Windows

NexTerm is built on a Mac and used on Windows, and the suites cannot close
that gap on their own. Three consecutive releases fixed bugs that appear
**only on Windows**, and each shipped with every test on every platform
green — a title bar drawn twice, a folder dialog holding the event-loop
thread, a default shell that never reported its directory, a console window
flashing on every save. None of them returns an error; they are appearances,
and the code is correct on the machine that wrote it.

So a release is checked by hand on Windows, against a written list, with
evidence. [**WINDOWS_VERIFICATION.md**](WINDOWS_VERIFICATION.md) has the
procedure: the twelve checks, what each one is pinning and why it was not
caught, and the PowerShell helpers that make them evidence rather than
impressions — a screen capture (which works there and does not on the build
machine), the window's frame read as style bits rather than pixels, and a
`conhost.exe` count that catches a console flash too brief to see.

Two rules from it are worth repeating here, because both turn a real check
into a vacuous one:

- **Do not clear `%APPDATA%\com.nexterm.ide\.window-state.json` first.**
  Whether the app is right *with that file still in place* is exactly what is
  being checked; the fix was to stop reading the value so that nobody has to
  delete anything.
- **"Could not check" is a result.** The failure this guards against is a
  green report that nobody looked at, so a check that was not made is never
  written down as one that passed.

## How it fits together

```
src-tauri/src
  pty/            PTY manager, ConPTY start-up query, OSC 133/7 filter, shell integration,
                  flow control (flow_gate.rs) and output batching (output_batch.rs)
  perf.rs         performance mode: counters and knobs read only when NEXTERM_PERF is set
  fs/             folder-confined file commands + watcher; project_commands.rs reads
                  .nexterm/commands.json without following links or leaving the machine
  menu.rs         native menu described as data, so it is testable off-thread
  commands/       the #[tauri::command] surface; nothing that touches the disk runs on the
                  event-loop thread, and folder reads and searches, whole-file reads and
                  saves, deletes and git status run on the blocking pool, so a big folder or a
                  slow drive never holds the threads every other command shares
src
  stores/         zustand stores (terminal tree, editor, settings, system info)
  components/     layout, terminal, editor, explorer, command palette
  lib/            persistence, paths, terminal compatibility rules, themes, IPC wrapper,
                  the output bus (ptyOutputBus.js) and pacing (outputPacing.js); perf/ for measuring
                  project commands: the file's rules, blanks and quoting per shell (projectCommands.js)
tests/perf/       load generator, CPU sampler and report table for performance mode
```

The terminal layout is a tree: every leaf is a *group* holding an ordered list of
tab ids, and every branch is a horizontal or vertical split. Dragging a tab
rewrites that tree, and `src/lib/persistence.js` versions it into local storage.

## License

MIT — see [LICENSE](LICENSE).
