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
  - [Folders, files and the editor](#folders-files-and-the-editor)
  - [Terminals, panes and groups](#terminals-panes-and-groups)
  - [Working in a terminal](#working-in-a-terminal)
  - [Knowing what every terminal is doing](#knowing-what-every-terminal-is-doing)
  - [Sessions: what comes back](#sessions-what-comes-back)
  - [Project commands](#project-commands)
  - [Coding agents](#coding-agents)
  - [Control NexTerm from a terminal](#control-nexterm-from-a-terminal)
  - [Safety nets](#safety-nets)
  - [Settings and themes](#settings-and-themes)
  - [Keyboard shortcuts](#keyboard-shortcuts)
- [Platform notes](#platform-notes)
- [Reporting a problem: Copy Diagnostics](#reporting-a-problem-copy-diagnostics)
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
   Turn on its notifications once — [how](#notifications-from-programs).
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
| Status bar | the open folder, its git branch, the active terminal's folder, shell and size, the last exit code, the text size when it is not the default, and the bell | |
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
on (Settings ▸ Workbench, or the system setting), toasts appear and go without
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
[Reporting a problem](#reporting-a-problem-copy-diagnostics).
Send to Agent says what it typed and where, and a read-only terminal says
why it dropped what you typed, the same way.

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
File, View and Terminal. Hover or use the arrow keys to step into a menu,
`Enter` to run an item, `Esc` to back out; keys typed while it is open never
reach the terminal behind it.

## Using NexTerm

### Folders, files and the editor

**Open a folder.** NexTerm starts with no folder, like VS Code. Click *Open
Folder* in the Explorer, or ☰ → File → *Open Folder…*. The Explorer, the title
bar and new terminals then follow that folder; until one is open, terminals
start in your home directory.

**Go back to a folder you had open.** `⌥⌘O`, File → *Open Recent…*, or the
list the Explorer shows when nothing is open. A folder that has since been
moved or deleted is refused by the backend and drops out of the list rather
than staying as a row that fails every time it is clicked.

#### Editors and terminals in one layout

**Open a file.** Click a file in the Explorer. It opens in the same area as the
terminals, in an editor pane above them (about 60/40) — there is no separate
editor area and no Maximize Panel button. Close the last file and you are back
to a pure terminal window. Monaco is loaded the first time a file is shown, not
at launch, and it and its workers are bundled locally — nothing is fetched from
a CDN at runtime.

**One active pane.** Panes of both kinds sit side by side, and one of them is
the active pane, drawn with the accent line. The pane commands act on it:
`⌘S`/`Ctrl+S` saves the file the active editor pane shows; `⌘W`/`Ctrl+W` in an
editor pane closes its file tab (asking first when it is unsaved), and on its
last tab the pane goes; in a terminal pane it closes the pane, as before.
`⌘F`/`Ctrl+F` is Monaco's find in an editor pane and the terminal's find bar in
a terminal pane. Split Right/Down from an editor pane makes an empty editor
pane; `⌘D` inside Monaco is still Monaco's "add next match", and `Ctrl+Alt+D`
splits. Toggle Pane Zoom, Equalize Splits and Swap Pane With… work across both
kinds; inside Monaco the zoom chord is left to Monaco (`⌘⇧Enter` is its Insert
Line Above), so an editor pane is zoomed from its ⤢ button, Terminal → *Toggle
Pane Zoom* or the command palette. Focus Next/Previous Pane (`⌥⌘→`/`⌥⌘←`, `Ctrl+Alt+→`/`Ctrl+Alt+←`)
goes through editors and terminals in screen order, and the keyboard goes with
it: what you type next lands in the pane that is now active. New Terminal,
Clear Terminal and the prompt jumps always act on the group's terminal.

#### Moving editors

Drag a file tab onto the left, right, top or bottom edge of any pane — a
terminal included — to split there, or onto another editor pane's strip to move
it in. A terminal tab can be dragged onto the edge of an editor pane the same
way. Across kinds only the edges are offered: dropping on the other kind's
strip or middle changes nothing. Drop a file tab on another group's chip to move
it to that group. "Move Editor to New Pane Right/Down" (a file tab's right-click
menu, or the command palette) splits the file out beside its pane. Moving a file
keeps its text, undo history and caret; moving a terminal keeps its program and
scrollback.

#### Image and Markdown previews

**Open an image.** A `.png`, `.jpg`, `.jpeg`, `.gif`, `.webp` or `.svg` file
opens in an image tab instead of the text editor, wherever it is opened from:
the Explorer, Go to File, a terminal link or a search result. An SVG opened at
a line, and a new one made with *New File*, open as text instead (see *An
SVG's source*, below). The file is judged by its first bytes, not its name,
so a text file called `logo.png` is
refused, saying why. An SVG is only ever drawn as a picture, an `<img>` made
from the file's bytes, never as part of the page, so its scripts, event
handlers and links do nothing and it loads nothing from the network. The
limits are 20 MB per file and 32,768 pixels per side, with 32 Mi pixels
(33,554,432) in all. A GIF is measured by its first frame as well as by its
canvas, since a browser grows the canvas to fit that frame. Anything larger
is refused before it is decoded, with the size or the dimensions and the
limit in the message. An image tab is
never modified, never saved and closes without asking. Its picture is
reloaded when the file changes on disk; if the file is deleted, the last
picture stays, with *Deleted on disk* under it.

**An SVG's source.** An SVG is text as well as a picture. Its image tab has
an *Open as Text* button, which opens the file in the text editor, or shows
its text tab if it is already open. The picture and the text are two tabs of
one file: the text opens in another tab, and the picture stays open. An open
that names a line opens the text at that line: a search result in an SVG, or
a terminal link such as `icons/logo.svg:12` or `icons/logo.svg:12:5`. A new
`.svg` made with *New File* is empty, with no picture yet, so it opens in the
text editor; every other new file opens as it would from the Explorer. The
text tab is an ordinary text tab: it can be edited and saved, is sent by
*Send to Agent*, and comes
back after a restart. PNG, JPEG, GIF and WebP files have no *Open as Text*,
and a line asked for on one of them is ignored: the picture opens.

**Zoom.** An image starts at *Fit*: as large as the pane allows, never
enlarged past its own size. The toolbar above it has *Fit*, *100%*, and
*Zoom Out* and *Zoom In*, which step from 10% to 800%. The mouse wheel and
trackpad scroll the image and never zoom it. The status line under the image
gives its size, for example `1920 × 1080 · 2.4 MB`. An SVG has no pixel
size, so its line reads `SVG · 3.1 KB`.

**Preview a Markdown file.** A `.md` or `.markdown` file still opens as text.
The preview is a tab of its own, opened in a split to the right of the
source tab, and both stay open side by side. There are three ways to open it:

- the eye button (*Open Preview*) at the right of the breadcrumb row of a
  Markdown text tab;
- *Open Markdown Preview* in the command palette, listed only while a
  Markdown text tab is the one Save would save;
- *Open Preview* in the Explorer's right-click menu on a `.md` or `.markdown`
  file. A click on the file in the Explorer still opens its text.

There is no default shortcut. You can set a key for *Open Markdown Preview*
in Settings ▸ Keyboard Shortcuts, and the palette then shows it. Opening it
again shows the preview that is already open.

**What it draws.** GitHub-flavoured Markdown: headings, paragraphs, emphasis,
strikethrough, inline code, fenced code (plain monospace, no highlighting),
lists and task lists (the boxes cannot be ticked), quotes, tables, rules,
footnotes, links and images. Raw HTML in the file is never turned into
elements. It is shown as the literal text it is, dimmed, so you can see it is
there. A document nested deeper than the preview allows is flattened past
that depth rather than drawn.

**Links.**

- `http` and `https` links ask first, in NexTerm's own confirmation (*Open
  External Link?*), which shows the address that will be opened. Its scheme
  and host are always shown whole; only a long path is cut, with `…`. Only
  *Open* hands it to your browser; *Cancel* and `Esc` do nothing.
- `#anchor` links scroll the preview to that heading or footnote.
- A relative link to a file inside the open folder opens that file in
  NexTerm without asking. A Markdown file opens as text.
- Everything else is plain text with no link: `javascript:`, `data:`,
  `vbscript:`, `file:`, `mailto:`, `//host`, paths that lead out of the
  open folder, and `http` or `https` addresses whose host is longer than
  the 253 characters a DNS name can have.

No click in a preview can take the window away from the app.

**Images in Markdown.** A relative image inside the open folder is read
from disk and drawn inline, at most 50 images and 50 MB of them per
document. Each image also has the image-tab limits above. Images past the
first 50 shown are drawn as boxes. An image that is missing or too large is
a box that does not count toward the 50, and the next image is shown in its
place. The preview checks the size of at most 200 image files per document;
any image after those is a box too. Remote images
(`http`, `https`) are **never fetched**. They, and images given as an
absolute path, `file:` or `data:`, or a path out of the folder, are drawn as
a dimmed box with their alt text and address. When an image changes on
disk, only that image is read again; the others stay on screen. When a
folder above images changes (for example it is renamed in a terminal), their
sizes are checked again, and only an image that is gone or changed size is
read again.

**Live update.** While the file's text tab is open, the preview follows what
you type, unsaved edits included, 300 ms after you stop. With no text tab
open it follows the file on disk, 300 ms after a change, and within a second
however often the file changes; a change in a folder above the file only has
its size checked, and reads it again if the size changed or the file is gone.
If you close the text tab without saving, the preview goes back to the file
as saved.

**Limits.** A file over 2 MB is not previewed: *Too large to preview (X; the
limit is 2 MB)*, with *Open as Text*. Markdown is parsed in the background,
never in the window's own thread, and a document that takes longer than 5 s
to parse is stopped and shows *Too complex to preview*, with *Open as Text*.
So does a document that would draw more than 100,000 elements, since the
window draws what the parse gives.
A preview with nothing to show yet after 1 s says *Rendering preview…*.

**Not kept.** Preview tabs are never modified or saved, Send to Agent does
not see them, and they are not restored after a restart. The files they show
are.

These checks still need a person, and none has been made yet:

- **H14** — on macOS, Windows and Linux, a PNG, a JPEG, an animated GIF, a
  WebP and an SVG open from the Explorer; a transparent PNG reads well on the
  dark theme; *Fit*, *100%* and the zoom buttons work (AC-B4-H1;
  [WINDOWS_VERIFICATION.md](WINDOWS_VERIFICATION.md) V75).
- **H15** — a hostile SVG (`<script>alert(1)</script>`, `onload=`, an
  `<image href>` to a local listener) shows no dialog and makes no request,
  in WKWebView, WebView2 and WebKitGTK (AC-B4-H2). Chromium, the engine
  WebView2 is built on, is checked by
  `tests/adversarial/preview_headless.test.js`.
- **H16** — a tiny PNG declaring 20000 × 20000 is refused with the
  dimensions message, and a 25 MB photo with the size message; NexTerm's
  memory stays stable after opening and closing ten large images (AC-B4-H3).
- **H17** — this README previews legibly on the dark theme on all three
  platforms, its relative images load, an `https` link opens the system
  browser after *Open*, and the window never leaves the app (AC-B3-H1).
- **H18** — a hostile `.md` (raw HTML, `javascript:` links,
  `<img src=http://127.0.0.1:PORT>`, `../../` image paths, a link out of the
  folder; on Windows also backslash paths and a junction, V75) shows no
  dialog, makes no request to the listener, and no click leaves the app
  (AC-B3-H2).

#### Restoring the layout

**Open files belong to a terminal group.** A file opens in the terminal group
on screen, where it is already open if it is open somewhere, else in the last
editor pane you used. Switch groups and you see the other group's files and
terminals; nothing has closed. Closing a group that holds unsaved files asks
first (Save / Don't Save / Cancel). A relaunch puts back every pane of both
kinds — the split sizes, the files in each pane, the active pane and the active
group. Saved templates and workspaces stay terminal-only. Files from a version
before this come back in the active group, above its terminals. A group that
holds files keeps one terminal pane after its last terminal closes: it shows
"No terminal in this pane" with a New Terminal button and no Close button, and
it comes back that way after a relaunch. Any empty terminal pane also offers a
New Claude Code Terminal and a New opencode Terminal button, which open a
terminal in that pane and start the agent in it once the shell's prompt is up,
and up to three recent agent sessions from AGENT SESSIONS, newest first
(archived ones are left out). Clicking one resumes it in that pane; if a
terminal of this window already has it, NexTerm switches to that terminal
instead. Nothing runs until you click. Unsaved edits are not kept across a
restart (there is no hot exit): quitting with unsaved files asks first.

**Search across the files.** `⇧⌘F`, or the magnifying glass in the activity
bar, opens a search over the open folder — match case, whole word, regular
expressions — grouped by file, and clicking a result opens that file with the
caret on the line. It skips exactly what the Explorer skips (`node_modules`,
`.git`, `target`, `dist`), so the results and the tree agree about what is in
the project; `.gitignore` itself is not read. Searching happens on `Enter`, not
on every keystroke: a grep of a real repository is not something to fire on the
`e` of `error`.

**Narrow the Explorer.** The funnel in the Explorer header opens a filter: type
part of a name and the tree keeps only what matches, plus the folders that lead
to it, opened. It counts the matches, `Esc` clears it, and clearing puts your
own expanded folders back exactly as they were. This is a different question
from ⌘P — "what is in here that looks like X, and where does it sit".

**See what git sees.** When the open folder is a repository, the status bar
carries the branch, how far it is from upstream and how many files have
changed, and the Explorer colours the ones that have — modified, added,
deleted, untracked — with a letter beside each, so the row still says something
where the colours do not. It shells out to your own `git`, which is what makes
worktrees, submodules and your own `core.*` behave here the way they behave in
the terminal below. There is no staging or committing: that is a second
application, and this one has git in it already.

**Delete to the Trash.** Delete in the Explorer moves files and folders to the
Trash — the Recycle Bin on Windows — where they can be restored. Where that is
not possible or cannot be checked — a network drive, a USB stick, an item too
big for the Recycle Bin, a drive whose Recycle Bin is turned off — nothing is
deleted until a second question, *Delete Permanently?*, opens with Cancel
focused. On Windows and Linux a link is removed as a link and what it points to
stays; on macOS it goes to the Trash. Settings ▸ Files ▸ *Enable Trash* turns
it off.

**Reveal a file, or open a terminal there.** Right-click a row in the
Explorer, or the space below the rows for the open folder itself. *Reveal in
Finder* (*Reveal in File Explorer* on Windows, *Reveal in File Manager* on
Linux) shows it in the file manager: a file is selected in its folder, a folder
is opened (on Linux it is selected in its parent), and a macOS package such as
an `.app` is shown, never launched. Nothing is opened with its default
application. *Open Terminal Here* starts a new terminal in that folder — for a
file, in the folder it sits in — beside the ones in the active pane, and gives
it the keyboard. It starts there or not at all: when the shell cannot start in
that folder, the Explorer says so instead of opening a terminal somewhere else.

**Open a file or folder in an external editor.** Off by default: set
*Settings ▸ Files ▸ External Editor* to a program and its arguments, for
example `code` or `subl -w`, and the Explorer's menu gains *Open in External
Editor* for files, folders and the space below the rows (the open folder
itself). While the setting is empty, or only spaces, the item is not there, and
nothing is ever opened with the system's default application instead. What
runs is exactly the setting, split into words without a shell — words are
separated by spaces, `'…'` and `"…"` keep spaces inside one word, a backslash
is an ordinary character so `"C:\Program Files\…\code.cmd"` works, and an
unclosed quote is refused — followed by the path as one last argument. Nothing
is expanded or substituted: `*`, `$HOME`, `;`, `|` and `&&` are passed as they
are. The program is refused when it is a shell, a program that opens files
in their default application, or a wrapper that runs its arguments as a
command or a script, by name, in any case, with or without `.exe`: `sh`,
`bash`, `zsh`, `fish`, `dash`, `ksh`, `csh`, `tcsh`, `nu`, `cmd`,
`powershell`, `pwsh`, `open`, `xdg-open`, `gio`, `kde-open`, `kde-open5`,
`gnome-open`, `exo-open`, `wslview`, `start`, `explorer`, `rundll32`, `env`,
`nohup`, `xargs`, `osascript`, `cscript`, `wscript`, `mshta`, `wsl` and
`conhost`. This list guards against a mistake in the setting; it is not a
sandbox. Whatever else you set runs, with the path as its last argument: an
interpreter such as `python` or `node` is not refused, and neither is a shell
copied or linked under another name. The path must be inside the open folder (the same confinement as every other file
command) and must exist; with no folder open nothing runs. A program given as
a relative path (`bin/editor`, `.\editor.exe`) is refused, because it would be
looked up inside the open folder: give a name found on `PATH` or a full path.
The editor runs in the open folder with `PATH` set to your login shell's `PATH`
followed by NexTerm's own, so on macOS `code` is found even when NexTerm was
started from the Finder or the Dock; relative entries on `PATH` (`.`, `bin`, an
empty one) are ignored for the same reason. NexTerm does not wait for the
editor, and its input and output go nowhere. On Windows a bare name is looked
up on `PATH` as `.exe`, `.com`, `.cmd` or `.bat`, so VS Code's `code` runs as
`code.cmd`; batch files are run because the Rust toolchain NexTerm is built
with escapes their arguments (Rust 1.77.2 and later, CVE-2024-24576), and no
console window opens. A `.cmd` or `.bat` editor runs through `cmd.exe`, which
would otherwise look a bare command name up in the open folder before `PATH`,
so a `node.bat` in a cloned repository could run in place of `node`: NexTerm
starts the editor with `NoDefaultCurrentDirectoryInExePath=1`, which turns
that lookup off, and the editor and what it starts inherit it. A refusal or a failure to start is shown in red at the
top of the Explorer, in words that say why.

**Filesystem confinement.** Every file command is resolved against the open
folder, with the deepest existing ancestor canonicalised so symlinks cannot
escape it. With no folder open, file commands are refused outright.

### Terminals, panes and groups

**Open a terminal.** The window starts as one group holding one terminal.
`` ⌃⇧` `` adds a tab to the current group; the `+` in the tab bar does the same.

**Pick a shell per terminal.** Right-click a group in the TERMINALS panel →
*New Terminal With ▸* lists the shells this machine actually has — found on the
real box rather than guessed, so it names Git Bash and WSL when they are there
and does not offer PowerShell 7 when they are not. Terminals in one window may
differ, the status bar names the one you are looking at, and *Duplicate* keeps
a terminal's shell as well as its directory. Settings ▸ Terminal ▸ Default
Shell picks what a plain new terminal opens, and still takes a typed path.

**Split.** Use the split buttons in the panel header, `⌘D` (right) / `⌘⇧D`
(down) — `Ctrl+Alt+D` / `Ctrl+Shift+D` on Windows and Linux — or drag a tab
onto the left, right, top or bottom quarter of any pane. While dragging, the
target quarter lights up so you can see where it will land before you let go;
drop the tab in the middle of a pane to move it into that pane instead. Splits
nest arbitrarily and every divider is draggable, and where you drag a divider
is where it stays — across a group switch and across a restart. A split carries
on from the terminal being split: it opens in that terminal's current folder,
in the same shell — a Git Bash split stays Git Bash, in the same directory.
Settings ▸ Terminal ▸ *Split Directory* makes splits start like any new
terminal instead (VS Code's `terminal.integrated.splitCwd`).

Dragging a divider does not take the keyboard away: once you let go, what
you type goes where it went before the press, the terminal or the editor
you were typing in, with no click needed. That holds for a right or middle
press on a divider too, and for a drag with two fingers, which ends when the
last one lifts. A program that asked to be told about focus sees the
terminal lose it for the drag and get it back after. A divider you reached
with Tab keeps the keyboard and its ring, even when you drag it. The suites
check this on a stand-in page (`separator_focus` DV-15 to DV-18) and with a
real mouse drag in headless Chromium (`workbench_focus_headless` WF-13).
What none drives is the app's own web views, or whether they focus a
divider on a right or middle press, so that needs a person, and none has
checked it yet:

- **H29** — in the app on macOS (WKWebView), click into a terminal and type
  a few letters, drag a divider of the split and let go, and type again
  without clicking: the letters reach the same terminal, and the divider's
  highlight is back to the plain line. Then right-click a divider (and
  middle-click it, if the mouse has a middle button) and type again: the
  letters still reach that terminal, and the divider shows no focus ring.
  Then drag that divider with the main button: the highlight follows the
  pointer across its whole hit area. Do the same after typing in the
  editor: the keys go back to the editor. **Not performed yet.**

**Even out and rearrange panes.** *Equalize Splits* in the command palette
gives every pane of the group the same share, nested splits included, and
Settings ▸ Terminal ▸ *Equal Splits* does it on every new split. *Swap Pane
With…* in the palette, or in a pane's menu, lists the other panes of the group
and trades places with the one you pick: the terminals move as they are,
programs and scrollback included, and the cursor stays in yours. It is
unavailable while a pane is zoomed, since the other panes are hidden.

**Zoom a pane.** In a split group, `⌘⇧Enter` (`Ctrl+Shift+Enter` on Windows
and Linux), the ⤢ button in a pane's tab strip, Terminal → *Toggle Pane Zoom*
or the command palette makes that pane fill the whole group. The other panes
are hidden, not closed: what runs in them keeps running, a program that asked
is told its terminal lost focus, and the pane's tab strip carries a *Zoomed*
chip — click it, or press the chord again, and the split comes back exactly as
it was, sizes and all. The terminal that grows or shrinks is told its new size,
so a full-screen program redraws for it. A zoom ends by itself when it would
stop making sense: the zoomed pane closes, you split, you move to another pane
(`⌥⌘←` / `⌥⌘→`, or a hidden terminal in the TERMINALS panel), or a terminal is
moved into a pane the zoom hides — the way tmux unzooms. Each group keeps its
own zoom while you switch between them (its chip shows ⤢); a restart comes back
with every pane in view.

**Hide a lone tab strip.** With Settings ▸ Terminal ▸ *Hide the Tab Strip of a
Single Terminal* on, a pane with one terminal shrinks its strip to a thin
handle along the top, and the terminal gets the rest of the row. The handle
marks an unread entry, progress and a password lock, and says which in its
tooltip. Click it and the strip opens just below it, over the terminal; click
the handle again, click elsewhere, or press Escape while the strip has the
keyboard to close it. Escape typed in the terminal is the program's, as it
always is: it does not close the strip. The opened strip has no close buttons,
so a click that misses the handle cannot end a terminal: close it from the
handle's right-click menu, the command palette or `⌘W`. The strip also opens
while you drag a tab, so you can still drop one there, and while its menu or
rename is open. Pointing at the pane never opens it, so a click meant for the
terminal's first row always reaches the terminal, and the terminal is never
resized by it. A second tab brings the full strip back.

**Work in groups.** The chips above the terminals are your groups; `+` makes a
new one. Each group owns its own arrangement of panes, and the active one fills
the terminal area; clicking a chip swaps the whole arrangement to that
group's — the terminals you left behind keep running. Set up one group for the app and another for tests, and switch
between them instead of cramming both onto one screen: several desks rather
than one crowded one.

**Move a terminal to another group.** Drag its tab onto the target group's chip,
or right-click it in the TERMINALS panel → *Move to Group*.

**Rename.** Double-click a terminal tab, or right-click it → *Rename*. Groups
rename the same way, from their chip or from the TERMINALS panel.

**Hover a tab for the whole story.** Rest the pointer on a terminal tab for
600 ms, or move the keyboard onto it, and a card opens below it: the full
name (the tab cuts long ones), what it is doing with the same glyph, agent
and words as its TERMINALS row (*Claude Code · Working for 3 minutes*,
*Exited (code 1)*), its folder with the middle cut out of a long one, its
shell, with *Show CPU and Memory* on what its programs use (*Usage 12% ·
340 MB*, see [CPU and memory of each terminal](#cpu-and-memory-of-each-terminal)),
whether typing is hidden, it is read-only, a program in another terminal
just controlled it (*Controlled by Terminal 2 (send)*) or it has unread
notifications, its last notification, dimmed, and how to use the tab — drag
to reorder or move, double-click to rename. It goes 100 ms after the pointer
leaves, switches at once when you move to the next tab, and `Escape` closes
it with the keyboard staying on the tab. It never opens during a drag, a
rename or an open menu, nor after you press the tab, and it takes no clicks:
a click where it is lands on the terminal under it. It shows nothing of the
terminal's screen and not the command running in it, and someone else's text
in it (a title a program set, a folder, a notification) is shown without
control, bidirectional or invisible characters. With reduced motion it
appears without fading in. If it grows while open (its CPU and memory
arriving, a notification), it is placed again, so it never covers the tab
or runs off the window. It goes when the tab strip it was opened on moves,
as when closing a pane's other terminal hides the strip. The tab has no
other tooltip, nor do its ✕, its unread count and its badges; a screen reader
reads its name and state, and the card's words while it is open.

**When a shell exits.** A terminal whose shell has ended says so once —
`[process exited with code …]`, with Windows' crash and Ctrl+C codes also in
hex (`0xC000013A, ended by Ctrl+C`) — and **Enter** starts a new shell in its
place: same pane, its last directory, the shell it ran, at the top of the pane
with what was on screen moved up into the scrollback. Other keys go nowhere
instead of each printing an error, and whatever the last program had switched
on (mouse reporting, the full-screen view) is switched off, so a drag selects
text again. On Windows this is how a terminal comes back when quitting
OpenCode with Ctrl+C took cmd down with it, as has been seen; the code it
prints says how cmd ended.

#### Switching tabs

The tab commands act on the tabs of the active pane, in the order its tab
strip shows them, and leave the keyboard in the terminal they switch to.

| | Next / previous tab | Tab 1 to 8 | Last tab |
| --- | --- | --- | --- |
| macOS | `⌃PageDown` / `⌃PageUp`, or `⌘⇧]` / `⌘⇧[` | `⌘1` … `⌘8` | `⌘9` |
| Windows and Linux | `Ctrl+PageDown` / `Ctrl+PageUp` | not bound | not bound |

On a Mac keyboard without PageUp and PageDown keys, `⌃PageUp` is `fn+⌃↑` and
`⌃PageDown` is `fn+⌃↓`. Next and previous wrap around at both ends. `⌘9` is
always the last tab, as in browsers and VS Code, however many tabs the pane
holds. A number past the pane's last tab does nothing. With an editor pane active, or the keyboard in
a file, none of these switch anything. Inside the editor, `Ctrl+PageUp` and
`Ctrl+PageDown` are left to the editor. The commands have no menu entry; the
keys work wherever the keyboard is in the window.

They work while a terminal has focus, also over vim, tmux or OpenCode, as in
GNOME Terminal and VS Code. On macOS that costs a program nothing, because `⌘`
never reaches the pty. `Ctrl+PageUp` and `Ctrl+PageDown` are the exception:
xterm would send them on as `CSI 5;5~` and `CSI 6;5~`, which vim reads as its
own previous and next tab page. vim's `gT` and `gt` still do that. Emacs in a
terminal loses the same two keys, which it reads as `C-<prior>` and
`C-<next>`. If you need the chords in a program, rebind the commands in
Settings ▸ Keyboard Shortcuts.

**Why there is no Go to Tab chord on Windows and Linux.** The obvious
candidates already mean something there. `Alt+1` … `Alt+9` is readline's
digit argument (`Esc 1` … `Esc 9`) in bash and zsh, and switches windows in
irssi and weechat. `Ctrl+Alt+` a digit is `AltGr` on Windows keyboard layouts,
which type characters with it: on a German layout `AltGr+7` … `AltGr+0` type
`{ [ ] }`. The `⌘` defaults do not carry over to the Windows or Super key,
which the desktop mostly keeps for itself: `Win+1` opens the first taskbar
app. Any of these can still be bound to Go to Tab 1 … 8 or Go to Last Tab in
Settings ▸ Keyboard Shortcuts, and a chord you record with the Windows key
works.

#### Reopening a closed terminal

`⌘⇧T` on macOS, `Ctrl+Shift+T` on Windows and Linux (*Reopen Closed
Terminal*), brings back the terminal you closed last. Press it again for the
one before, up to the last 10, newest first. It counts every terminal you
close: a tab's ✕ or *Close Terminal*, *Close Others in Pane* and *Close
Terminals to the Right*, *Close Pane*, and *Close Group*. Closing a pane or a group brings
its terminals back one per press, in their old tab order.

**`Ctrl+Shift+T` is not New Tab here.** In GNOME Terminal, Konsole and Windows
Terminal `Ctrl+Shift+T` opens a new tab. In NexTerm it reopens the terminal you
closed last, as it does in the browsers and VS Code. If your fingers expect a
new tab, rebind *Reopen Closed Terminal* in Settings ▸ Keyboard Shortcuts.

What comes back is a **new shell**, not the old one:

- in the folder the terminal was in when you closed it, with the shell it ran
  (a Git Bash terminal comes back as Git Bash). A folder that no longer exists
  falls back to where a new terminal starts, as *Copy Tab* (*Duplicate*) does;
- with the name you gave it; a terminal that still had its default
  `Terminal N` name gets a fresh one;
- in its old pane at its old place in the tab strip, if that pane is still
  open. Otherwise it goes in the active terminal pane of its old group, and if
  that group is gone, where a new terminal goes. It becomes the active tab
  and gets the keyboard.

**No scrollback comes back**, and nothing is typed into the new shell. An agent
that was running there is not restarted: AGENT SESSIONS in the TERMINALS panel
resumes its conversation. The list lives in memory only. It is never saved,
holds only each terminal's name, folder, shell and place, and is empty after a
restart. Restarting a shell that exited, loading a workspace and the start-up
of the app add nothing to it. Loading a workspace or opening another folder
does not empty it either: reopening is something you ask for, and it brings a
terminal back to where it was, in its own folder. With nothing to reopen the
key does nothing.

The key works while a terminal has focus. `⌘` never reaches the pty, and xterm
sends nothing for `Ctrl+Shift+T`, so no program loses a key; `Ctrl+T` stays the
shell's. The command has no menu entry, and Settings ▸ Keyboard Shortcuts can
rebind it.

#### Recent tabs (Ctrl+Tab)

`Ctrl+Tab` switches between the terminals you used most recently, across every
group, as in VS Code, Windows Terminal and the browsers. It is literal `Ctrl`
on every platform, macOS included (`⌃Tab`, as in Terminal.app and Safari).

- Press `Ctrl+Tab` and let go: you are back in the terminal you were in
  before, even if it is in another group. Press it again to come back.
- Hold `Ctrl` and press `Tab` again to walk further down the list, which
  opens in a small overlay at the top of the window. `Ctrl+Shift+Tab` walks
  the other way. Both wrap around. While the list is open, `↑` and `↓` move
  the selection too.
- Let go of `Ctrl`, press `Enter` or click a row to switch to the selected
  terminal. It becomes the active tab and gets the keyboard.
- `Esc`, or switching to another app, closes the list without switching.

Each row shows the terminal's name, its group and the last part of its
folder. The list holds terminal tabs only: files are not in it. It lives in
memory only, is never saved, and starts again with the terminal on screen
after a restart. Terminals you have not used since then come after the ones
you have. With fewer than two terminals the keys do nothing, and they do not
open the list over a dialog, an open menu or the command palette. The overlay
does not animate, so there is nothing for *Reduce Motion* to turn off.

The keys work while a terminal has focus, also over vim, tmux or OpenCode. A
program gives nothing up: xterm sends `Ctrl+Tab` as a plain `Tab` and
`Ctrl+Shift+Tab` as `Shift+Tab` (`CSI Z`), and those two keys still reach it.
The commands (*Switch to Recent Terminal* and *Switch to Recent Terminal
(Backwards)*) have no menu entry. Settings ▸ Keyboard Shortcuts can rebind
them; with a chord like `Alt+Q`, letting go of `Alt` picks the terminal.

### Working in a terminal

**A real terminal.** xterm.js over a native PTY, with OSC 133 shell
integration (command start/end + exit status) and OSC 7 so the status bar and
new splits follow the shell's actual working directory. Terminals draw with
xterm's WebGL renderer, so block and box-drawing characters — TUI logos,
borders — fill their cells at any line height, and fall back to the DOM
renderer where WebGL is unavailable. A terminal that has been on no pane for
5 minutes gives its WebGL renderer back, which frees the memory the renderer
holds on the GPU. Its text, scrollback history and marks stay, it keeps
reading what its program prints, and it gets a new renderer the moment it is
shown again, at the same size. Showing it within the 5 minutes starts the
count again. This is always on, with no setting.

**Where the shell integration's files go, and when they go away.** For zsh
and bash, NexTerm writes small rc files that read yours first and then add
its hooks; PowerShell gets a script. They are kept in a folder of the
running NexTerm's own in the temp directory. On macOS and Linux that is
`nexterm-<uid>-<pid>-<random>` in `$TMPDIR` (`/tmp` when it is not set): only
you can enter it, and nobody can make one with its name first. On Windows it
is `%TEMP%\nexterm-<pid>`. The folder is removed when NexTerm quits. zsh
finds its files there through `ZDOTDIR`, which points at the folder only
while zsh starts: the last of the files gives `ZDOTDIR` back (the one
NexTerm was started with, the one your `~/.zshenv` sets, or none). So a tmux
server, an editor or a daemon started from a NexTerm terminal that keeps
running after NexTerm quits still starts zsh with your own dotfiles, and a
login shell reads your `.zlogout` when it exits. The price: a `zsh` you
start inside a NexTerm terminal (typing `zsh`, or `exec zsh`) reads your
files directly and gets no shell integration, so it shows no command blocks,
exit codes or directory changes until you `exit` back to the outer shell or
open a new terminal. bash and PowerShell get their file as an argument, which
nothing they start inherits. A NexTerm that crashed, was killed or lost
power leaves its folder behind. On macOS and Linux the next NexTerm removes
those, in the background, the first time it starts a shell. It removes a
folder only when all of these hold: the name is exactly that pattern, with
your user id; it is a real folder, not a symlink; you own it; its mode is
0700; and no process has the pid in its name any more. That last check sees
only the processes on the same machine and in the same pid namespace. On
Linux, a NexTerm of yours that runs in a container or sandbox with a pid
namespace of its own (toolbox without `--pid host`, for one) and shares your
`/tmp`, or one on another machine that shares a `$TMPDIR` on a network
drive, looks dead, and its folder can be removed while it runs. It makes a
new one the next time it starts a shell, so at worst a shell starting at
that very moment comes up without the integration. Give such setups a
`$TMPDIR` of their own. Earlier versions removed none, and left one folder
per start, so the first start of this version clears all of those at once. On Windows a crashed
NexTerm's folder stays until Windows' own clean-up (Storage Sense, Disk
Cleanup) takes it. `cargo test pty::shell_integration` checks the removal
and the sweep in private folders of its own, and never sweeps the real temp
directory. A run leaves its own one folder, as before, and the next NexTerm
start sweeps it. No test quits the real app, so that needs a person, and
nobody has checked it yet (Windows:
[WINDOWS_VERIFICATION.md](WINDOWS_VERIFICATION.md) V86):

- **H35** — on macOS, in Terminal.app, run
  `ls -d "$TMPDIR"nexterm-$(id -u)-* | wc -l` and write down the number. Start
  NexTerm and open a terminal. In Terminal.app, `ls -d "$TMPDIR"nexterm-$(id -u)-*`
  now lists one folder whose middle number is NexTerm's pid
  (`pgrep -x nexterm`), plus one for each other NexTerm that is still
  running; the folders of NexTerm processes that have ended are gone. Quit
  NexTerm with `⌘Q` and list again: its folder is gone too. **Not performed
  yet.**

**Select, copy and paste — the way Warp does it.** Drag over any text to
select it; double-click takes a word, triple-click a line. The selection is on
the clipboard the moment you let go (Settings ▸ Terminal ▸ *Copy on Select*
turns that off). This works inside Claude Code too: a program writing into the
scrollback never gets the mouse, even when it asks for it, so a drag there
selects. A **full-screen** program — vim, htop, tmux, `less --mouse`, anything
on the alternate screen — does get the mouse when it asks; hold **Shift** while
dragging to select inside it anyway (on macOS **⌥** works too). *Mouse
Reporting in Full-Screen Apps* in the same section takes the mouse away from
every program. Paste with `⌘V` on macOS, `Ctrl+V` on Windows — see the table in
[Keyboard shortcuts](#keyboard-shortcuts). A program that asked for bracketed
paste gets the text bracketed, so a
multi-line paste into a shell or an agent is not run line by line. Files
copied in Finder or Explorer paste as their paths (see *Paste copied files
as their paths* below).

**Copy the last lines of a terminal, secrets masked.** Right-click a
terminal's tab, or its row in TERMINALS, and pick *Copy Last 200 Lines (Secrets
Masked)*; the Command Palette has the same command for the active terminal.
The clipboard gets the terminal's last 200 lines as plain text, with no colours
or escape codes, a wrapped line joined back into one and the blank rows under
the last output left out. Strings that look like secrets (API keys, tokens,
passwords after `NAME=`) are replaced with `[hidden]`, by the same masking as
`nexterm-cli read-screen`. While a full-screen program is up, its screen is
what is copied. Nothing is written to a file. The number is Settings ▸
Terminal ▸ *Copy Context Lines* (1 to 10000), and the menu names it. Very
long output is cut at `read-screen`'s 512 KiB cap, so the oldest of those
lines are dropped, without a notice. A terminal that has never been on
screen has no screen to copy: the item is greyed out and says so, and the
palette does not offer it. What is copied is what the terminal has drawn, so
output NexTerm still holds back for a busy background terminal is not
included.

**Copy what the last command printed, secrets masked.** *Copy Last Command
Output (Secrets Masked)* sits beside *Copy Last N Lines* in a tab's menu, a
TERMINALS row's menu and the Command Palette. It puts the output of the most
recent command that finished in that terminal on the clipboard: from where
its output starts to where the shell's next prompt begins, as plain text,
wrapped lines joined, blank lines at either end left out, and masked as
*Copy Last N Lines* and `read-screen` mask it. The toast names the command
(its secrets hidden too, shortened past 60 characters) and how many lines
it copied. It needs the shell to say where a command's output starts and
where it ends (OSC 133 C and D): PowerShell, zsh, bash and Git Bash do.
cmd marks its prompts but never where output starts, so for cmd the item
is greyed out and says to use *Copy Last N Lines*. It is greyed out, with
its reason, too: while a command is still running (so while Claude Code,
OpenCode or a dev server started at the prompt runs), before any command
has finished, in a shell that sends no such marks (fish, sh, WSL, ssh), and
for a terminal never shown. The Command Palette lists it whenever the
active terminal has been shown, and greys its row out the same way, with
the reason, while it cannot copy. What a full-screen program
drew (vim, `less`, a TUI on the alternate screen) is not in the scrollback
and is not copied. After *Clear Terminal* or `clear`, or once the output has
left the top of a full scrollback, it says the output is no longer in the
scrollback; when only its start has gone, the rest is copied and the toast
says the start is missing. Output over `read-screen`'s 512 KiB cap loses
its oldest lines, and the toast says so.

**Find something in the scrollback.** `⌘F` opens a find bar over the focused
terminal — incremental as you type, `Enter` / `Shift+Enter` to walk the matches,
`Esc` to close. Match case, whole word and regular expressions are there, every
match is highlighted at once, and the bar counts them ("3 of 17"). The buffer is
5000 lines deep by default, so this is how you get back to the error that
scrolled past.

**Know which command you are scrolled into.** Scroll back through a long build
and a small header appears at the top of the pane naming the command whose
output you are looking at. It is gone at the bottom, where the header would
only repeat what is on screen, and never appears over a full-screen program
like vim or htop. Settings ▸ Terminal ▸ *Sticky Command Header* turns it off —
it covers the top row, which is occasionally the row you scrolled up to read.

**Prompt marks on the scrollbar.** The terminal's scrollbar is a map of the
scrollback: a violet mark at every shell prompt, a blue mark at every message
you sent to Claude Code, and a translucent box for the part on screen. The
thin scrollbar and its box are always visible on a terminal's normal screen,
faintly, also with the pointer elsewhere and with nothing to scroll yet (then
the box fills the track); over the box it is a little brighter. A full-screen
program (vim, less, OpenCode, Claude Code in fullscreen) has no scrollback,
so there the scrollbar stays hidden, as before. The marks stay. Click a mark
of either kind and that row scrolls to the top of the pane, without
hovering first; a click anywhere else on the scrollbar, and dragging the box,
work as before. `Ctrl+Shift+↑` / `Ctrl+Shift+↓` (`⌘⇧↑` / `⌘⇧↓` on macOS), or
*Terminal: Go to Previous Prompt* / *Go to Next Prompt* in the palette, step
through both kinds in buffer order; past the last mark, next goes to the
bottom. On a terminal's normal screen these keys belong to NexTerm, also where there
are no marks (fish, ssh, WSL), so the shell does not get them; they can be
given other keys in Settings ▸ Keyboard Shortcuts. A mark comes from the "a
prompt is here" signal (OSC 133 D) the shell integration prints in front of
every prompt, the first one included: **cmd**, **PowerShell** (Windows
PowerShell and pwsh), **zsh**, **bash** and **Git Bash** all send it, so every
prompt gets a mark, an empty Enter included. The signal comes in front of the
prompt (in cmd and PowerShell it starts the prompt string; zsh and bash print
it just before they draw the prompt), and NexTerm places it exactly where it
came in the output, so where the output reaches NexTerm in the order the
shell wrote it, the mark is on the row the prompt starts on: the first line
of a two-line prompt (starship, powerlevel10k) or the empty line above a
prompt that begins with one. On Windows that order is ConPTY's, which redraws
the screen it hands on: whether it keeps the signal in front of the prompt's
first line has not been verified (WINDOWS_VERIFICATION.md V48, H13). A
one-line prompt is marked on its row. A batch file run with
`echo on` marks each line cmd prints its prompt for; cmd's `More?` gets none.
A shell or program that sends no such signal — fish without its own OSC 133,
sh, nushell, WSL, a shell on the far end of ssh — shows the box and no marks:
the only other clue, the line where Enter was pressed, cannot tell a prompt
from a REPL, a password prompt or an agent's input box.

**Claude Code's messages on the scrollbar.** Every message you send to
Claude Code gets a blue mark on its `❯` row in the conversation: a short one,
one that wraps over several rows (Korean included), a pasted block, and a
slash command that Claude Code echoes as a `❯ /…` row. The input box at the
bottom never has one, nor has an empty Enter. NexTerm reads what the box
holds when you press Enter and marks the row once Claude Code has drawn that
text above the box, so a message you send while Claude Code is still working
is marked when it shows in the transcript. For that Claude Code must draw on
the normal screen, where its conversation goes into the scrollback: every
terminal NexTerm starts gets `CLAUDE_CODE_DISABLE_ALTERNATE_SCREEN=1`, unless
the variable is already set (any value you set wins, also one exported in a
shell rc file), and on Windows its name is added to `WSLENV`. Per Claude
Code's documentation the variable wins over `CLAUDE_CODE_NO_FLICKER` and its
`tui` setting, so `/tui fullscreen` and `tui: fullscreen` do not bring the
fullscreen renderer back in NexTerm's terminals. The trade: the classic
renderer may flicker a little more in long streamed answers and has no mouse
scrolling of its own, and in return the conversation scrolls with the wheel
and the scrollbar and has its marks. Settings ▸ Terminal ▸ *Claude Code on
the Normal Screen* (on by default) turns this off for terminals started or
restarted afterwards; so does setting the variable yourself. Fullscreen
Claude Code has no marks: with the setting off, background sessions (agent
view, `claude attach`), Claude Code over ssh or on another machine, or a
version that ignores the variable, it draws on the alternate screen, where
there is no scrollback, the map is hidden and the keys go to Claude Code.
Marks also need NexTerm to know Claude Code runs there: started or resumed
from NexTerm, or `claude` typed at an integrated shell prompt (cmd,
PowerShell, zsh, bash). `npx`, an alias, a path to the binary, a shell
without the prompt signal (fish, sh, WSL) and ssh get no message marks.
Conversation history that a resumed Claude Code prints is not marked. The
rules were measured on Claude Code 2.1.327; a later version that draws its
messages differently gets no marks rather than wrong ones. A message may also
go without a mark, never with a wrong one, when it is sent while a todo list
or tool progress shows above the box, or when the pane is resized while it
waits for its echo.

**OpenCode on the alternate screen.** OpenCode's full TUI draws on the
alternate screen, which has no scrollback, so while it is up the scrollbar is
hidden and OpenCode's messages get no marks; the keys go to OpenCode. New
OpenCode Terminal types `opencode`, and Resume types `opencode -s <id>` or
`opencode --continue`. Versions 0.32.0 to 0.35.x could start OpenCode in a
mini mode instead; that mode and its setting are gone, and a value of the
setting saved by one of those versions is ignored.

Marks leave with their text — the
oldest lines leaving a full scrollback, `clear` / `cls` / Ctrl+L, a redraw of
Claude Code's screen, and *Clear Terminal*, after which the prompt you are at
keeps its mark and every message mark goes. When Claude Code exits its marks
stay. At most 500 of each kind per terminal, kept apart, so neither pushes the
other out. A tab never shown has no marks for what it printed before it
first appeared. Settings ▸ Terminal ▸ *Prompt Marks on Scrollbar* turns both
kinds of marks off without changing the terminal's width; a click on the
scrollbar is then the scrollbar's own everywhere, and the keys work either
way. In Windows High Contrast prompt marks are drawn in the Highlight colour
and message marks in the LinkText colour, and the box keeps an outline,
also at rest; with reduced motion nothing fades.

**Run something again.** `⌘⇧H` opens the command history: every command line
this machine has run, newest first, with the directory it ran in. Typing
narrows it by plain substring — a command line is not a filename — and `Enter`
types the chosen one into the active terminal without pressing return, so a
command from yesterday can be edited before it runs. The history outlives the
window. It is **not** on `Ctrl+R`: that is reverse-i-search in every shell, and
a history palette that costs you the shell's own is a bad trade.

**Command suggestions.** An inline, oh-my-zsh-style ghost-text suggestion as
you type, ranked from the commands this session has run plus a curated index
of common ones. It is an app-side layer, not real shell completion — it never
reads `PATH` or the filesystem.

**Click what the output names.** A stack trace's `src/app.js:42:13`, a
compiler's `--> src/main.rs:10:5`, a Python traceback's `File "x.py", line 9` —
click it and the file opens in the editor above with the caret on that line.
Relative paths are read against the terminal's current directory, not the
workspace root, so a `cargo` run inside `src-tauri/` lands on the right file.
`http://` and `https://` addresses open in your browser; no other address
printed as text is offered as a link, and a path without a line number is
left as plain text so ordinary output does not fill up with underlines. The
file must be inside the open folder, as for every file NexTerm opens: a
missing file, a folder, or a file outside the open folder leaves the notice
`could not open <path>` in the terminal, and nothing else happens.

**Links a program draws (OSC 8).** A program can print a name over an
address it does not show: `ls --hyperlink` does it for every file it lists,
and gcc, ripgrep and delta can. An `http://` or `https://` link opens in your
browser, as above. A `file://` link opens in NexTerm's own editor, never in
the operating system or another app, when it names a file on this machine.
Its host must be empty (`file:///…`), `localhost`, or this computer's own
name in any letter case, which is what `ls --hyperlink` writes. NexTerm asks
the system for that name once at start; until the answer comes, only the
first two count. A `#L10` at the end puts the caret on line 10, `#L10C5` on
line 10, column 5, and `#L10-20` on the first line of the range. Any other
fragment, and a query, are ignored, and the file opens at the top. A Windows
drive path (`file:///C:/…`) opens as `C:/…`. Pointing at a file link shows
the local path it opens. As with the names above, the file must be inside
the open folder; otherwise the click leaves `could not open <path>` in the
terminal. These links open nothing:

- a link to another host or to a share (`file:////server/…`);
- a link with a malformed `%` escape, or one that decodes to a control or
  bidi character;
- every other kind of address: `mailto:`, `javascript:`, `vscode:`.

xterm.js still underlines them when the pointer is over them. It offers
links of every scheme or of `http` and `https` only, with nothing in
between, and file links need every scheme. They get no tooltip, and a click
does nothing. On Windows, a link that spells its path the way Git Bash or WSL
does (`/c/…`, `/mnt/c/…`, `/home/…`) is not translated to a Windows path, so
it does not open
([WINDOWS_VERIFICATION.md](WINDOWS_VERIFICATION.md) V80).

**Show a listed file or folder in Explorer or Finder.** Hold `Ctrl` (`⌘` on
macOS) and point at a name in the output — from `ls`, `ls -l`, `dir`, `find`
or `git status` — and it is underlined if it exists; click and Explorer or
Finder opens that folder, or the file's folder with the file selected (on
Linux a folder is shown selected in the folder above it). A file is never
opened or run, and an app bundle is shown, not launched. A name is read
against the directory the terminal was in when the line was printed, and
against `dir`'s ` Directory of …` heading above it. Where NexTerm knows the
command — zsh, bash and PowerShell report it, and cmd's prompt line shows it
— it also follows an `ls -R` heading and the one folder an `ls` or `dir` was
given, and offers no names at all in output from `ssh`, `docker exec` or
`wsl`, which are another machine's. Nothing is looked up until the key is
held, and plain clicks and selection work as before.

**Drop a file to type its path.** Drag files or folders from Windows Explorer
or Finder — or a row from NexTerm's own Explorer — onto a terminal, and their
full paths are typed into that pane's active terminal: quoted only when
needed and the way its shell reads them (`"…"` for cmd, `'…'` for PowerShell
and bash), one space between them, no trailing space, nothing run. Git Bash
and Cygwin get `C:/…`, WSL gets `/mnt/c/…`. It arrives as a paste, so a
program that asked for bracketed paste — OpenCode, Claude Code — gets one
paste, not keystrokes. The pane lights up while something is over it;
dropping anywhere else does nothing, and nothing is ever moved or copied. A
name holding a newline or another control character is left out rather than
typed, because in a shell without bracketed paste it would run whatever
followed. In a shell NexTerm does not recognise, only paths that need no
quoting are typed.

**Paste copied files as their paths.** Copy files or folders in Finder or
Explorer and paste them into a terminal with `⌘V`, `Ctrl+V` or another paste
key, *Edit ▸ Paste*, or a right-click paste. Their paths go in exactly as a
drop of the same files would type them: quoted for that terminal's shell,
one space between them, as one paste (bracketed when the program asked),
never held by the multi-line question, and nothing run. The files win over
any text the clipboard holds beside them. A path that cannot be written for
the shell, such as one with a control character in its name, is left out,
and the terminal says how many were left out, never which. A read-only
terminal refuses the paste before the clipboard is read. Settings ▸
Terminal ▸ *Paste Copied Files as Paths* is **on by default**. With it off,
a paste is text, exactly as before.

- **macOS and Windows.** NexTerm reads the file URLs on the macOS
  pasteboard and the file list Explorer puts on the Windows clipboard
  (CF_HDROP).
- **Linux.** NexTerm reads the X11 file list (`text/uri-list`) through the
  clipboard library it already uses (arboard). Under Wayland this works only
  through XWayland, as text paste does. It has not been tried on Linux, and
  whether each file manager offers that list when it copies has not been
  checked.
- **Which paste asks.** A right-click paste always reads the clipboard
  through NexTerm. A paste key asks only when the webview says the paste
  holds files (`Files` among its types), so a text paste is never slowed
  down. WebKit's source says it does so for Finder's copies. Whether WebView2
  does for Explorer's is checked by hand
  ([WINDOWS_VERIFICATION.md](WINDOWS_VERIFICATION.md) V79). WebKitGTK has not
  been checked.
- **A Finder copy with the setting off.** WebKit's source shows that WebKit
  empties a paste's text whenever the pasteboard holds file names. So `⌘V`
  of files copied in Finder pastes nothing, as it did before this setting
  existed; a program that asked for bracketed paste gets an empty one. That
  is what the source shows; it has not been watched happen in NexTerm (H26).
  Explorer puts no text beside copied files, so on Windows a paste with the
  setting off pastes nothing either.

**Make the text bigger.** `⌘=` and `⌘-` step the terminal and editor font
together, `⌘0` puts them back. While the size is not the default, the status bar
says so and clicking it resets.

The suites test the file-link rules, real xterm 6 links clicked in headless
Chromium, and both paste paths against the browser mock
(`terminal_links`, `osc8_file_links_headless`, `paste_files`); macOS's own
webview, Finder and real programs' links are not in them. These checks still
need a person, and none has been made yet:

- **H25** — the macOS app, with a folder open and a zsh terminal at its
  root. GNU `ls --hyperlink=always` (`gls` from Homebrew's coreutils; macOS's
  own `ls` has no such option): pointing at a file's name shows its path, and
  a click opens it in the editor; a folder's name leaves `could not open
  <path>`. This command (any file of the folder in place of `README.md`)
  draws a link that opens that file with the caret on line 10:
  `printf '\e]8;;file://%s%s/README.md#L10\e\\line 10\e]8;;\e\\\n' "$(hostname)" "$PWD"`.
  The same with `otherhost` in
  place of `$(hostname)`, and a `mailto:` link: underlined under the
  pointer, no tooltip, and a click does nothing and opens nothing outside
  NexTerm. An `https` link still opens the browser (on Windows,
  [WINDOWS_VERIFICATION.md](WINDOWS_VERIFICATION.md) V80).
- **H26** — the macOS app (WKWebView), a zsh terminal. Copy in Finder one
  file; then three at once, one with a space in its name and one with a
  Hangul name (`한글 파일.txt`); then a folder. Paste each with `⌘V`, with
  *Edit ▸ Paste* and with a right-click (Settings ▸ Terminal ▸ *Right Click*
  at *Copy or Paste*). Each gives the quoted paths on one line, the Hangul
  composed, nothing run and no multi-line question; into Claude Code or
  OpenCode it is one paste. If the right-click pastes the paths and `⌘V`
  pastes nothing, WKWebView did not report `Files`: write that down with the
  macOS version. Then turn *Paste Copied Files as Paths* off and write down
  what `⌘V` and the right-click paste for the same copies (by WebKit's
  source, `⌘V` pastes nothing). Two things to expect, not findings: with
  the setting on, a paste whose clipboard lists files waits for the
  backend's answer, so keys typed in that moment land before the paste;
  and a screenshot copied with `⌘⌃⇧4` is listed as `Files` too, so it takes
  the same wait and pastes what it pasted before (on Windows,
  [WINDOWS_VERIFICATION.md](WINDOWS_VERIFICATION.md) V79).

#### macOS text-editing keys

On macOS the keys that move and delete in every text field work at a shell
prompt too. Settings ▸ Terminal ▸ *macOS Text-Editing Keys* is **on by
default**:

| Key | Sent as | Does, in zsh, bash and fish |
|---|---|---|
| `⌘←` | `Ctrl+A` | go to the start of the line |
| `⌘→` | `Ctrl+E` | go to the end of the line |
| `⌘Backspace` | `Ctrl+U` | delete to the start of the line |
| `⌘Delete` (`Fn+Backspace`) | `Ctrl+K` | delete to the end of the line |

Only `⌘` and the key: with `⇧`, `⌥` or `⌃` as well it is a different chord
(`⌥⌘←` still focuses the previous pane), and a key an input method is
composing stays the input method's. A command suggestion drawn after the
cursor takes `⌘→` as it takes `→`, and accepts it.

- **Full-screen programs keep their keys.** On the alternate screen — vim,
  htop, `less`, a full-screen TUI — the four keys go to the program exactly as
  before, because there `Ctrl+A` or `Ctrl+U` is a command of that program's,
  not "start of line". So does a program that turned on xterm's
  *modifyOtherKeys* (OpenCode does) or the kitty keyboard protocol (see
  [Keyboard shortcuts](#keyboard-shortcuts)): it reads its keys itself.
- **At a password prompt only `⌘Backspace` works.** While the lock shows
  ([Safety nets](#safety-nets)), `⌘Backspace` sends `Ctrl+U`, which the
  terminal itself reads as "erase the line" and so clears what was typed of
  the password. `⌘←`, `⌘→` and `⌘Delete` are left alone there, because their
  control characters would become part of the password.

Turn the setting off to give all four back to the terminal as before (xterm
sends nothing for `⌘←` and `⌘→`). Windows and Linux are unchanged: there is
no `⌘`, and `Ctrl+←` / `Ctrl+→` still move a word.

#### Option as Meta

On macOS, Settings ▸ Terminal ▸ *Use Option as Meta* makes `⌥` act as the
Meta key: `⌥` and a key send `Esc` and that key, so `⌥B` and `⌥F` move a word
in zsh and bash, `⌥D` deletes one, `⌥.` inserts the last argument, and Emacs
gets its Meta. It is **off by default**, because it costs something: while it
is on, `⌥` no longer types the characters your keyboard layout puts on it —
`™`, `€`, and on many non-US layouts `@ [ ] { } | ~` — and no longer starts
dead keys such as `⌥E` then `E` for `é`. Both `⌥` keys act alike; there is no
left/right split. A change applies to every open terminal at once.

The other `⌥` keys are the same with it on or off:

- **`⌥`-drag still selects** over a full-screen program that has the mouse
  ([Select, copy and paste](#working-in-a-terminal)): that is a mouse
  modifier, not a key.
- **`⌥Enter` still sends `Esc Enter`**, which OpenCode and Claude Code read as
  a newline. The one exception: with the setting on, a program that turned
  on the kitty keyboard protocol gets it as `CSI 13;3u`, the protocol's
  Alt+Enter, as it does on Windows and Linux. With the setting off, `⌥`
  chords are never encoded that way.
- **`⌥←` / `⌥→` still move a word**: NexTerm sends `Esc b` / `Esc f` for them
  itself, ahead of the terminal.

Windows and Linux have no such setting: there `Alt` already acts as Meta.

#### Programs setting the clipboard (OSC 52)

tmux, vim, Neovim and a shell over ssh can copy text to your clipboard by
printing an OSC 52 sequence: the program cannot reach the clipboard of the
machine you sit at, and the terminal can. Settings ▸ Terminal ▸ *Let Programs
Set the Clipboard (OSC 52)* lets them. It is **off by default**, because
anything that can print to a terminal could then set your clipboard — a file
shown with `cat`, a log line, a server you ssh'd into — and your next paste
would run whatever it put there. Turn it on if you copy from tmux or a remote
vim.

With it on, the rules are:

- **Writes only.** A program asking to *read* the clipboard (`?`) is refused,
  and nothing is sent back to it: otherwise anything you ssh into could read
  the password you copied last. A request to *clear* the clipboard (empty or
  not valid base64) is refused too.
- **The one system clipboard.** Whichever selections the program names (`c`,
  `p`, `q`, `s`, `0`-`7`, or none), the text goes to the system clipboard; a
  request naming anything else is ignored.
- **At most 128 KiB.** More than 131072 bytes of text, or bytes that are not
  UTF-8 text, are refused whole — never cut short to fit. The first such
  refusal in a terminal prints one notice saying so.
- **Live output only.** Output a terminal received before you first looked at
  it, and restored scrollback, is ignored: what a program copied an hour ago
  in a background tab is not what you want on the clipboard now.
- **At most 4 copies in 2 seconds per terminal.** A program that copies
  faster does not make the clipboard flicker: the copies beyond that are
  merged, and only the latest is put on the clipboard once the 2 seconds
  allow it, so the clipboard still ends with the program's last copy — up to
  2 seconds late. Anything you copy yourself in that gap can be overwritten
  by it. Just before that late copy, NexTerm checks again that the setting
  is still on; if you turned it off meanwhile, the copy is dropped.
- **A flood stops copies.** More than 50 copy requests within 10 seconds is
  not copying — it is output nobody meant as copies, such as a replayed log
  or a file shown with `cat`. NexTerm then takes no copies from that
  terminal, the waiting one included, until it has gone 10 seconds without a
  request. The first time, it prints one notice in that terminal saying so
  (it never says what the text was); it does not repeat in that terminal
  until NexTerm restarts, and like the other notices it waits for a
  full-screen program to leave the screen.
- **Nothing is logged.** What a program copies is never written to the log,
  kept in notifications, or saved with the scrollback.

With it off, the first time a program in a terminal tries to copy, NexTerm
prints one notice in that terminal naming the setting, so you know why the
copy did nothing; it does not repeat in that terminal until NexTerm restarts.
If a full-screen program (vim, tmux) has the screen, the notice waits until
the program leaves it, rather than drawing over it.

### Knowing what every terminal is doing

**See what the other terminals are doing.** A tab shows a pulsing violet dot
while a command is running in it and a red circled cross when the last command
failed, and a group's chip shows the same for every terminal inside it: two
shapes, so the two still differ for anyone who cannot tell the colours apart
and in Windows High Contrast. The point is the ones you are not looking at:
switching groups replaces the whole arrangement, so without this a build
finishing — or failing — in another group is invisible. Hovering says it in
words. Nothing flashes for an empty prompt line.

**Be told when something finishes.** A command that runs for more than ten
seconds in a terminal you are NOT looking at puts an entry in the status bar's
bell — name, exit code, how long it took — and clicking it takes you to that
terminal. Nothing is said about a command you watched finish, and nothing is
said about a quick one; the threshold is Settings ▸ Terminal ▸ Notify After,
and 0 turns it off.

**Be told when Claude Code is done.** Claude Code puts a spinner (◐ ◑ ◒ ◓) in
front of its terminal's title while it works and ✳ while it waits for you.
When a turn of at least ten seconds ends in a terminal you are NOT typing
into, NexTerm puts one entry in the bell — *Waiting for you after 2m 5s of
work*, and the conversation's title — and, while NexTerm is in the
background, shows a desktop notification. It reads the title, so it needs no
Claude Code setting. The turn has to stay idle for one and a half seconds
before it counts, so a stray ✳ between two frames is not taken for the end.
When Claude Code also notifies or rings the bell itself as it finishes, you
still get one entry for that moment, not two. Until Claude Code starts working
again, NexTerm's entry also takes what that terminal says next: a further
note from it — Claude Code's own, a hook's or any other program's — updates
that entry instead of adding one or a desktop notification, and an entry you
have read stays read; a ring there is not listed. Once that entry is gone
from the bell, such a note shows nothing. The threshold is Settings ▸
Terminal ▸ *Notify When an Agent Is Done*, and 0 turns it off.

**Claude Code's own status report (OSC 7501).** Claude Code 2.1.295 and
later ask the terminal, as they start, whether it reads their status
reports (OSC 7501, the Program Status channel). NexTerm answers, and
Claude Code then says itself when it is working, when it is blocked and
when its turn is done or ended with an error. While it does, it no longer
puts its status mark (◐ ✳) in front of the title, and NexTerm reads the
title only for the conversation's name. Settings ▸ Terminal ▸ *Read Agent
Status from the Program (OSC 7501)* is on by default; off, NexTerm does not
answer, ignores every report and reads the title as described above,
exactly as v0.37.0 did.

- **Which one counts.** Once the Claude Code you started in a terminal has
  sent a report, its reports alone decide that terminal's state until it
  exits, a new one starts, the shell's prompt comes back or the terminal is
  reset. A done report ends the turn at once, without the one and a half
  seconds. A Claude Code that never asks (older than 2.1.295), any other
  agent, and a terminal whose Claude Code has not reported yet are read
  from the title, as above. A report is believed only from a Claude Code
  NexTerm knows runs in that terminal, and only its own (not a subagent's);
  any other is ignored. Claude Code names itself in every report but the
  *clear* it sends as it quits, so a clear is believed without the name: it
  only hands the terminal back to the title, as a new prompt does.
- **Blocked.** When Claude Code reports that it is blocked, its row in the
  TERMINALS side bar shows why, in the waiting group: *Needs approval*,
  *Question* or *Sign-in needed* (*Blocked* if it does not say). The tab's
  hover card shows Claude Code's message under it; the side bar row never
  does. In a terminal you are not typing into, NexTerm also adds one entry to
  the bell and, while NexTerm is in the background, a desktop notification:
  the kind and the message, the moment it asks, with no time threshold, once
  per turn and kind. *Notify When an Agent Is Done* turns this note on and
  off with the done note: 0 turns both off. `nexterm-cli list` and `wait`
  see it too (see [Control NexTerm from a terminal](#control-nexterm-from-a-terminal)).
- **What a notification says.** A done or error entry, and its desktop
  notification, end with Claude Code's message when its report carries one;
  Claude Code 2.1.332 sends its done report with none, so that entry reads
  as it does from the title. An error reads *Stopped with an error after …*.
  Every message NexTerm shows is cleaned first: control and bidi characters
  taken out, kept to one line, anything that looks like a secret masked, and
  cut at 200 characters. It is shown as text only, never typed into
  anything, and never logged.
- **tmux and ssh.** Inside tmux none of this reaches NexTerm: tmux passes
  on neither Claude Code's question nor, with its default settings, any
  window title (checked with Claude Code 2.1.332). So NexTerm neither answers
  nor reads a report there, and sees no title mark either, as in v0.37.0.
  Over ssh the question and the answer pass through, so a Claude Code on
  another machine drops its title mark too. NexTerm does not track a Claude
  Code over ssh, so nothing it shows changes; to keep the mark there, turn
  the setting off.
- **Diagnostics.** Start NexTerm with `NEXTERM_DEBUG_PROGRAM_STATUS=1` to
  log each question (answered, off or too soon after the last), each report,
  each reset and each title to stderr, with the time, the terminal, the
  state, the kind and the app. A message or a title is logged only as its
  length, never as text; a title also gives the code point of its first
  symbol (`U+2733` for ✳), which tells whether the status mark is there.

What Claude Code 2.1.332 itself sends was recorded once, outside NexTerm,
and the tests replay it (`tests/fixtures/claude-2.1.332-osc7501.json`):
once its question is answered it reports idle, then working with a message
such as *Waiting 12 seconds*, a question to you as blocked, done with no
message and, as it quits, a clear; while it reports, its titles carry the
conversation's name with no mark. These checks of NexTerm itself still need
a person, and none has been made yet:

- **H19** — Claude Code 2.1.332 in a background tab on macOS: a turn of
  10 s or more ends with the done entry and a desktop notification, with no
  message after the time, as Claude Code sends none with done; the
  TERMINALS row shows *Working* during the turn; Claude Code's title shows
  no status mark; with `NEXTERM_DEBUG_PROGRAM_STATUS=1` the log shows the
  question answered and the reports (AC-B1-H2).
- **H20** — a permission prompt and an AskUserQuestion: the row shows
  *Needs approval* and *Question* in the waiting group; the hover card shows
  the message, cleaned; a terminal you are not typing into gets one entry
  each, and a desktop notification while NexTerm is in the background;
  `nexterm-cli list` shows `activity` `blocked` with its `activity_kind`,
  and `nexterm-cli wait` exits 7 naming the kind (AC-B1-H2).
- **H21** — the conversation's title still reaches the hover card and
  AGENT SESSIONS while Claude Code reports (AC-B1-H2).
- **H22** — with the setting off and Claude Code started again, its title
  mark is back and everything behaves as in v0.37.0: *Working* and *Idle*
  from the title, the done entry after the one and a half seconds, and no
  answer in the debug log (AC-B1-H2).
- **H23** — `claude` inside tmux behaves as in v0.37.0, and the debug log
  shows that no question reached NexTerm; a Claude Code over ssh: write
  down whether its title mark goes; OpenCode is unchanged (AC-B1-H2;
  on Windows, [WINDOWS_VERIFICATION.md](WINDOWS_VERIFICATION.md) V76).

A hidden terminal giving its WebGL renderer back after 5 minutes (B10-A) is
checked by the suites in headless Chromium and in a model of WebKit and
WebView2 (`webgl_hidden_release_headless`, `webgl_engine_model`). The real
engines need a person; this check does not block a release:

- **H24** — the macOS app (WKWebView): fill a terminal with output (a long
  `ls -la` or a `git log`), split the window so an idle terminal sits in the
  pane beside it, switch the filled one's pane to another tab, and wait more
  than 5 minutes. Then show it again. It comes back drawn on the first
  frame, with no blank or flash, and with the same number of columns (the
  text wraps at the same place; `tput cols` gives the same number before
  and after). The idle pane beside it never goes blank, during the wait or
  on the show. Then switch 20 times between it and another tab within a
  minute: nothing flashes and the idle pane stays drawn (on Windows,
  [WINDOWS_VERIFICATION.md](WINDOWS_VERIFICATION.md) V77).

#### Notifications from programs

A program can ask its terminal to tell you something: OpenCode when a session
is done, needs permission, has a question or fails; Claude Code when it needs
permission or is waiting for you. NexTerm understands the three ways programs
ask — OSC 9 (iTerm2's), OSC 99 (kitty's) and OSC 777 (Ghostty's) — and puts
what they say in the status bar's bell, unless it came from the terminal you
are typing into. While NexTerm is in the background it also shows a desktop
notification. Clicking the entry in the bell takes you to that terminal. One
terminal is heard at most once every two seconds and ten times a minute; the
rest is dropped. Settings ▸ Terminal ▸ *Notifications from Programs* turns it
all off.

Neither program does this until you tell it to:

- **OpenCode** — in `~/.config/opencode/tui.json`:

  ```json
  { "attention": { "enabled": true } }
  ```

  It notifies only while its terminal is not the one you are typing into, and
  plays its own sound. NexTerm sets `OPENTUI_NOTIFICATION_PROTOCOL=osc99` in
  every terminal, unless you set it yourself, so OpenCode sends OSC 99 even
  where the answer to its start-up question cannot get back to it.
- **Claude Code** — `/config` → notifications → *Kitty (OSC 99)*, which is the
  `preferredNotifChannel` setting (`kitty`). *iTerm2 (OSC 9)* and *Ghostty (OSC
  777)* work too. The default, *Auto*, picks by the terminal's name and has
  nothing for NexTerm, so it stays silent.
  *Terminal Bell* works as well, but only inside the app: a bell rings the
  terminal for your attention (see below) and never makes a desktop
  notification.

  This channel is no longer needed to hear that Claude Code is done: NexTerm
  reads that from its title (*Notify When an Agent Is Done*, above), with no
  Claude Code setting. It is still how a Claude Code older than 2.1.295
  says it needs permission in the middle of a turn; a newer one reports that
  itself (*Read Agent Status from the Program*, above), with no Claude Code
  setting. With both on, a turn's end makes one entry: what Claude Code sent
  itself, or NexTerm's own entry taking Claude Code's words when they arrive
  after it. A permission prompt is not merged that way: NexTerm's blocked
  entry and Claude Code's own notification can both be listed.

A desktop notification needs the operating system to allow it — on macOS
System Settings ▸ Notifications, on Windows Settings ▸ System ▸ Notifications,
on Linux a running notification service. On Windows, Windows notifications
are for the installed app (the `setup.exe` or `.msi`): Tauri's notification
plugin, which shows them, documents its Windows support as working only for
installed apps. The portable `NexTerm.exe` is not installed, so do not count on
a Windows notification from it.
The bell works everywhere either way.

#### Which terminal wants you

Every entry in the status bar's bell belongs to a terminal, and stays unread
until you look at that terminal: it is the active one while the NexTerm window
has focus. While it is unread you can see it from anywhere:

- **An orange ring** around the pane that holds the terminal. It pulses unless
  motion is reduced (Settings ▸ Workbench, or the operating system's own
  setting).
- **A count** on the terminal's tab, on its group's chip and on its rows in the
  TERMINALS side bar.
- **The bell's number** is how many entries are unread. Unread ones are bold,
  read ones are dimmed, and the bell turns red when an unread one is a failed
  command. *Mark all read* and *Clear all* are at the top of the list.

`⌘⇧U` (`Ctrl+Shift+U` on Windows and Linux) goes to the newest unread entry's
terminal, in whatever group or pane it is, and puts the cursor there.
*Go to Latest Unread Notification* and *Mark All Notifications Read* are in the
command palette too, and both can be given other keys in Settings ▸ Keyboard Shortcuts.
On Linux the input method (IBus) may take `Ctrl+Shift+U` for itself; bind
another key if it does nothing.

Four things make an entry: a long command finishing (see *Be told when
something finishes*), a Claude Code turn ending (see *Be told when Claude
Code is done*), a program's notification (above), and the terminal bell
— the `BEL` character a program prints, which Claude Code's *Terminal Bell*
channel sends. Repeated bells from one terminal add up in one entry, and a bell
is never a desktop notification. Settings ▸ Terminal ▸ *Terminal Bell* turns
bells off. Nothing is recorded for the terminal you are typing into; with
*Flash the Terminal You Are In* on, its ring flashes once instead.

**Progress.** A program can report how far along it is with OSC 9;4, the
sequence Windows Terminal and ConEmu understand. NexTerm draws it as a thin bar
under the terminal's tab — violet while it runs, red for an error, yellow when
paused, a sliding segment when the program cannot say how far. The group's
chip, and on Windows the taskbar button, show one bar for several terminals: an
error wins over a pause, a pause over normal progress, and among equals the one
furthest behind is shown. The bar goes when the program says so, when the
command ends or when the shell exits. A shell that never reports its prompt,
like fish or sh, or one inside ssh, cannot say that a command ended, so there a
bar the program leaves behind stays until the next one replaces it or the shell
exits. Some programs send OSC 9;4 only when they believe they are in Windows
Terminal, so not every program that shows progress there will show it here.
Settings ▸ Terminal ▸ *Progress Bars* turns it off. To try it:

```sh
printf '\033]9;4;1;40\033\\'; sleep 5
```

One limit applies to all of this: a terminal is read only once it has been on
screen. A background tab of a restored session that you have not opened since
launch raises nothing until you first show it, and what it printed before that
is replayed as history, without bells or progress. Claude Code's *Working* and
*Idle* and its completion entry are the exception, as they come from the
terminal's title, which NexTerm reads even before the terminal is first shown;
so do its status reports (OSC 7501), and NexTerm answers its question there
too, but never a question in replayed history;
what Claude Code itself printed while it waited after a turn is still read
only when you show the terminal, and then goes into that turn's entry instead
of being listed a second time.

#### The TERMINALS panel as a status board

Each terminal's row in the TERMINALS side bar has two lines. The first is the
one it always had: its name, its unread count and its folder. The second says
what it is doing right now:

- **The agent and its state.** *Claude Code* or *OpenCode* when one runs in
  the terminal, then a state, always as a symbol and a word: *Waiting* when it
  has an unread entry in the bell (that, or Claude Code's own report that it
  is blocked, is the only thing that means waiting — nothing is guessed),
  *Needs approval*, *Question* or *Sign-in needed* in the waiting group when
  Claude Code reports it is blocked on that (OSC 7501, see
  [Knowing what every terminal is doing](#knowing-what-every-terminal-is-doing);
  above an unread entry, below *Exited*), *Error*, *In progress 40%*, *Paused 40%* and *Working*
  from the program's progress report, *Running* while a command runs,
  *Failed* when the last one exited with an error, *Exited* when the shell is
  gone. For Claude Code, its own title says more than *Running*: *Working*
  while it shows a spinner (◐ ◑ ◒ ◓) and *Idle* (○) once it shows ✳ and waits
  for you. Until its title says either, the row shows what it would for any
  command. *Waiting* still comes first, then a progress report's *Error*,
  *In progress* or *Paused*, then Claude Code's *Working* or *Idle*, then the
  rest. An idle Claude Code is not *Waiting*: a finished turn's entry in the
  bell is what makes it wait, until you have seen it.
- **How long, on an agent's row.** When the row names an agent, its state
  says how long it has held: *Working 3m* and *Idle 12m* since Claude Code
  started working or went idle, *Waiting 12m* since it went idle,
  *Needs approval 2m* since it asked, and
  *Running 4m* since the agent's command started (OpenCode, whose title says
  nothing of its state). In whole minutes — *3m*, *59m*, *1h 0m*, *2h 5m* —
  never in seconds, and nothing under a minute: a state that just began says
  only *Working*. Hovering says it in words (*Working for 3 minutes*), and
  that is also what a screen reader says. Every row moves on together, once a
  minute on the minute, from one clock that runs only while a row has a time
  to count; a plain shell's row, and every row with Show Agent and Status
  off, shows no time and is not redrawn for it. After the computer wakes from
  sleep, or a window that was in the background comes to the front, the time
  is right within 10 seconds: the clock reads the wall clock again when the
  window shows or gets focus, and looks at it every 10 seconds while a row
  has a time to count, still redrawing a row only when the minute changed.
  The suites check it on a fake clock (`elapsed_time` MIN-14 to MIN-16). What
  none drives is a real sleep, and whether the app's web view tells the
  window it is back, so that needs a person, and none has checked it yet:
  - **H31** — in the app on macOS, start Claude Code in a terminal and give
    it work so its row says *Working*; close the lid or choose Sleep for at
    least 5 minutes, wake the Mac, and read the row at once: within 10
    seconds it says the minutes that really passed (sleep included), not
    the number from before the sleep. Do it once with NexTerm in front and
    once with another app in front, switching back after the wake. **Not
    performed yet.**
- **The git branch of its folder**, or *detached* and the commit when the head
  is detached.
- **The last notification**, dimmed once read. Hover it for the whole text
  and how long ago it came.
- **What its programs use**, with *Show CPU and Memory* on (off by default):
  *12% · 340 MB* at the end of the line, dimmed like the rest of it. See
  [CPU and memory of each terminal](#cpu-and-memory-of-each-terminal).

Each group's row counts its terminals that are waiting, running and failed,
and a group chip says the same when you hover it. A working Claude Code counts
as running; an idle one is not running and counts nowhere, and sorts with the
quiet terminals; a blocked one counts as waiting.

The branch is read from the folder's `.git/HEAD` file. No git program runs
for it, so nothing a repository configures can run, and there is no process
per terminal. It is read again when the terminal changes folder, when a
command ends in any terminal of the same repository, when the open folder's
git status changes, when the terminal's program sends a notification or rings
the bell, and when you switch to the terminal; it is never polled. There is
no branch for a folder on another machine (a network share or a mapped network
drive, including one reached through a link), for a WSL terminal (Windows
reaches WSL's files over the network), for a repository in git's newer
reftable format, for a `.git` that cannot be read, or for a branch whose name
hides invisible characters. A lookup that takes longer than three seconds
shows no branch, and that folder is not asked again until the first answer
has come back.

**Sort by Attention**, the button in the panel's header or Settings ▸
Terminal, lists waiting terminals first, then failed ones, then running ones,
in each pane and across groups. It only changes what is shown: turn it off and
your own order is back, and menu items that act on your order, such as *Close
Terminals to the Right*, are unavailable while it is on. The order holds still
while you aim: while the pointer is on a row, from a press until its click and
a possible double-click are done, while a menu from the list is open and while
you rename a row. A dot on the sort button says the list is waiting to
re-sort; moving the pointer off the rows or switching to another app lets it
catch up at once.

Settings ▸ Terminal has *Show Folder*, *Show Git Branch*, *Show Agent and
Status*, *Show Last Notification* and *Show CPU and Memory*. With the last
four off, rows are one line again. *Show CPU and Memory* is off by default;
on, it measures each terminal's programs every 5 seconds (and once more
1 second after the first answer), only while the window is not minimised
and the TERMINALS panel or a tab's hover card is showing.

#### CPU and memory of each terminal

Turn on Settings ▸ Terminal ▸ *Show CPU and Memory* and each terminal's row
in the TERMINALS panel ends its second line with what the terminal's
programs use, *12% · 340 MB*, and a tab's hover card has the same on a
*Usage* line. It is the shell and every process started under it, counted
together: a build, a dev server and an agent running in one terminal are
one figure.

- **CPU** is a percent of **one core**: *100%* is one core kept busy, so a
  program using two cores shows *200%*. It is the CPU time the terminal's
  processes used between two samples over the time between them, the same
  on every platform. Hover the figure and it says so in words (*CPU 12% of
  one core, memory 340 MB, in 3 processes.*); that is also what a screen
  reader reads.
- **Memory** is the resident memory of each process added up: memory two of
  them share is counted once for each, so the figure can be more than
  Activity Monitor or Task Manager shows for the same programs. Shown in
  MB under 1 GB and in GB with one decimal from it, where 1 MB is
  1024 × 1024 bytes, as those two count.
- **The first sample** of a terminal says *measuring* for its CPU (*measuring
  · 340 MB*): a percent needs two samples, so NexTerm takes the second one
  1 second later and the figure follows. The same each time sampling starts
  again after a pause: a tab's hover card opened with the TERMINALS panel
  hidden shows its CPU about 1.6 seconds after the pointer came onto the
  tab (0.6 s for the card, 1 s for the second sample). Until a start's
  first sample comes, no figure shows — never one from before the pause.
- ***partial*** after the figures means a process of the terminal could not
  be read — one run as another user (`sudo`) or a protected one — and the
  figures leave it out.
- **A WSL terminal** shows *not measurable*: its Linux programs run inside
  WSL, where Windows, and so NexTerm, cannot see them.

How each platform measures it, with no program run for it: on **Linux**
from `/proc` (CPU time and `rss`); on **macOS** with the system's process
calls (`proc_pidinfo`: CPU time and resident size); on **Windows** from a
process snapshot, `GetProcessTimes` and the working set. All the processes
are looked at once per sample, however many terminals there are, and only
numbers come back: never a process's name, its arguments or its path.

It costs a little, so it is off by default, and while it is on it samples
only while something shows the figures: the window is not minimised or
hidden, and the TERMINALS panel or a tab's hover card is on screen. Each
time that starts, it samples at once, once more 1 second after that answer,
then every 5 seconds; when it stops, every figure is forgotten. Turned off,
nothing is measured and every figure is forgotten.

What it does not count:

- processes that left the terminal's tree: a server that daemonises itself
  (forks into the background and leaves its parent), a `nohup` program
  still running after the shell that started it has ended, and the
  containers `docker` starts, which run under Docker's own service and not
  under the terminal;
- a process that started and ended between two samples, which is never seen;
- anything in a WSL terminal (above).

The figures are not available to `nexterm-cli`: `list` does not include
them.

These checks still need a person, and none has been made yet:

- **H8** — on macOS, a terminal running `yes > /dev/null` shows about *100%*
  within one or two samples, and a node dev server's memory is close to what
  Activity Monitor shows for it (AC-B8-H1).
- **H9** — on Windows, cmd and PowerShell terminals running a busy loop show
  about *100%* and memory close to Task Manager's; a WSL terminal shows *not
  measurable* (AC-B8-H2;
  [WINDOWS_VERIFICATION.md](WINDOWS_VERIFICATION.md) V73).
- **H10** — on Linux, the figures are plausible against `top` (AC-B8-H3).
- **H11** — with 20 terminals open, NexTerm's own CPU with *Show CPU and
  Memory* on and off differs by less than 1% of a core over 60 seconds
  (AC-B8-H4).

#### Many terminals printing at once

Nothing to set up; what you notice is what does *not* happen any more.

- **No lost output, no frozen window.** When a program prints faster than
  its terminal can draw — a build log, `yes`, an agent dumping a file — NexTerm
  stops reading from it until the screen catches up, about a megabyte later.
  The program simply waits in its own write, as it would on any terminal that
  cannot keep up. Ctrl+C, typing and pasting are never held: they go straight
  to the program, and its answer shows once what was printed before it has
  been drawn.
- **The terminal you type in comes first.** Every other terminal — a pane
  beside it, another tab, a group you are not looking at — is written about
  30 times a second (cmux draws unfocused panes the same way): what arrives
  in between is drawn in one go. Click a pane or switch to it and everything
  held for it is drawn at once. Notifications, the bell and progress bars
  from those terminals arrive at most a frame or two later.
- **Out of sight is not slowed down.** A build or an agent keeps its pace
  while NexTerm is minimised or behind another app: a hidden or minimised
  window takes output as fast as it comes — up to 32 MB a terminal — and
  draws it when you come back, and on macOS the app is never napped.
- **The order is always the order printed.** A command's mark, the folder and
  branch in the side bar, the window title an agent sets and cmd's *Terminate
  batch job (Y/N)?* answer still match the output around them.

To measure it yourself, see *Performance mode* in
[TEST_INFRA.md](TEST_INFRA.md).

**Several agents at full speed.** Four terminals flooding at once no
longer freeze the window or lose output: a terminal is read no faster than
it can be drawn, its output reaches the page in batches, and terminals you
are not typing in are drawn about 30 times a second. On a Mac, typing
beside three floods echoes within 0.2 s (p95) instead of 10 s.

### Sessions: what comes back

**Session restore.** Groups, layouts, names and each terminal's `cwd` are
written to local storage and restored on next launch, without being asked.

**Save a group.** Right-click a group in the TERMINALS panel → *Save Group…*.
It lands under SAVED with its terminal count and age; right-click it to *Load
in New Group* or *Load into Current Group*.

**Save the whole session.** The 💾 on the WORKSPACES section (or *Save All
Groups…* from the empty-area menu) snapshots every group — layouts and
directories included. Double-click a saved workspace to put the session back
the way it was, or right-click → *Add Its Groups to This Session* to bring them
in alongside what you already have.

**Layout templates.** A saved group whose terminals have startup commands is a
layout template: open it and each terminal types its command the moment its
shell has drawn its first prompt — the same wait NexTerm uses before typing an
agent, so nothing is typed ahead of the prompt and echoed twice (a shell that
never reports its prompt, like fish or sh, gets it after three seconds; one
that reports it but is slow, or asks something first, keeps the command
waiting for as long as it takes, with a strip above the terminal to type it
now or cancel it: see *Held for the first prompt* under *What NexTerm types is
not taken by a start-up question*). It is
typed as you would type it, with `Enter`, in zsh, bash, PowerShell or cmd
alike — in the default shell, since a saved group does not remember which
shell each terminal ran. Right-click the saved group → *Edit Startup
Commands…* lists its terminals with their directories and a command field
each; empty means just a shell. Saving a group fills these in for you from
what is **running** in each terminal at that moment — `npm run dev`, a test
watcher, `claude` for Claude Code, or `opencode -c` for OpenCode, which
continues the folder's latest conversation — and leaves a terminal sitting at
a prompt empty: the last command of an idle shell is what
it did, not what it is for, and opening the template would run it again. A
saved row with startup commands shows ▶ and how many, and its tooltip lists
what opening it will run.
Each command is one line — join several with `&&` or `;` — and a multi-line
paste is refused with a message rather than run line by line; control
characters are stripped. Saved workspaces work the same way (the workspace bar
→ *Edit Startup Commands of a Saved Workspace…*), and restoring one starts
every group's commands. Restoring the session at launch never runs anything: it
brings the shells back, as it offers an agent back rather than starting it.

**Editor tabs come back too.** Each folder remembers its open files — the
editor groups, which tab each shows, which is active — and reopens them at
launch or when you open that folder again (up to 50 tabs, 12 folders).
Files reopen as they are on disk; unsaved edits are not kept. A file that
has gone, grown past 50 MB or stopped being text is dropped; one that
cannot be read just then — locked, not allowed, a drive that does not
answer — is left out but remembered and tried again, for up to three
launches. Nothing waits for the tabs: they appear once their files are read
(15 seconds at most), and if you open or type in a file before then they
join its group instead of rearranging the editor. Settings ▸ Text Editor ▸
*Restore Open Editors* turns it off and forgets what was saved.

**Pick an agent conversation back up.** Quit NexTerm while OpenCode or Claude
Code runs in a terminal, and that terminal comes back offering the
conversation: *Resume* types the command that continues it. Nothing starts by
itself — an agent spends tokens — and the terminal's scrollback is not
restored, only the conversation inside the agent. *Resume* types once the
shell has drawn its first prompt; a shell that is slow to start, or asks
something first, holds the command, with *Type Now* and *Cancel* on a strip
above the terminal (see *Held for the first prompt*), and *Cancel* leaves the
offer up. It works for an agent you
typed yourself (`opencode`, `opencode -c`, `claude`, `claude --resume <id>`) as
well as one started from a pane's menu (right-click the empty part of its tab
strip → *New opencode Terminal* / *New Claude Code Terminal*); a line that
does more than start the agent (`cd x && opencode`, a pipe) is not followed.
Claude Code's conversation is always the exact one. OpenCode chooses its own
ids, but names the conversation it shows in the terminal's title; NexTerm looks
that title up with `opencode session list`, run in the terminal's own folder
(so conversations in a git repository are found), while it runs — again if
that fails — and when *Resume* is pressed. *Resume* then types
`opencode -s <id>`, never a conversation another terminal has. When NexTerm
cannot tell which conversation a terminal had — two terminals showing the same
title before either knew its id, for instance — it types nothing, says why,
and opens *Choose…* in the active pane, where conversations other terminals
hold are greyed out; the list opens without taking the keyboard from the
terminal. `opencode --continue` (the most recent conversation in the folder or
below — a whole repository from its root) is typed only when the list cannot
say which and no other OpenCode terminal is open, offered or resumed (and
still open) in the same folder, a folder above it or one below it; if the list
cannot be read at all, the offer shows OpenCode's own reason.

#### Agent sessions: every conversation run here

The offer above covers the terminals that were open when NexTerm quit. Every
OpenCode and Claude Code conversation run in a NexTerm terminal is also kept
in a list, so one from last week can be picked up too.

**AGENT SESSIONS** sits in the TERMINALS panel, below SAVED, with its count in
the header (archived entries are not counted). Each row shows the
conversation's name (the one you gave it; else the title OpenCode or Claude
Code gave it; else the start of its id; else *most recent in folder* for one
whose id was never known), which agent ran it, the folder (the full path is in
the tooltip) and when it was last used. *offered* marks one that a terminal in
this window is offering to resume. One that a terminal in this window has
open says what that terminal's row in TERMINALS says — *Working*, *Idle*,
*Waiting*, *Running* and so on, with the same symbol — or *open* when that
says nothing. From top to
bottom the section shows:

1. **Pinned** entries, newest first, each with a pin. A pinned entry in a
   group names its group on its second line.
2. Each **group**, in the order they were made, as a header with its name and
   the number of rows under it; a click folds or unfolds it, and NexTerm
   remembers that across restarts. Under the header, one level deeper, are its
   members that are neither pinned nor archived, newest first. An empty group
   shows 0.
3. The **other** entries, newest first. The first 15 are listed; *Show all
   (N)…* opens every entry in the palette.
4. **Archived (n)**, when anything is archived: closed each time the
   TERMINALS view opens, which is when NexTerm starts and also when you go to
   another side-bar view and come back; a click opens it and lists the
   archived entries, newest first.

The hint about how the list fills shows when there is no group and no entry
outside *Archived*.

- A click selects a row. A double-click or `Enter` resumes it in a **new
  terminal** in the active pane, started in the entry's folder. Once the shell
  shows its first prompt, NexTerm types `claude --resume <id>` or
  `opencode -s <id>`. An entry without an id follows the rules of *Resume*
  above, `opencode --continue` included.
- Right-click a row for its menu:
  - *Resume in New Terminal*, or *Show Its Terminal* when a terminal in this
    window has it — the same as a double-click.
  - *Fork Conversation* (Claude Code only) continues the conversation as a
    **new** one and leaves the original as it was. It always opens a new
    terminal in the entry's folder, even when another terminal has the
    original, and once the shell shows its first prompt it types
    `claude --resume <id> --fork-session --session-id <new id>`. The fork gets
    its own row, and its tooltip says *Forked from* the original's name (or
    its short id when the original is no longer listed). If Claude Code never
    saved the original, a new conversation is started instead and the
    terminal says so. Nothing is typed into a password prompt. It is off for
    OpenCode entries and for an entry whose id NexTerm never learned, and it
    stays on for a list a newer NexTerm wrote. A `--fork-session` line you type
    yourself is recorded the same way.
  - *Copy Session ID* copies exactly the conversation's id, ready for
    `claude --resume <id>` or `opencode -s <id>` in any terminal. It is off for
    an entry whose id NexTerm never learned.
  - *Pin* / *Unpin* moves the entry into or out of the pinned area.
  - *Rename…* edits its name in place: `Enter` or clicking away keeps it,
    `Escape` leaves it as it was. Your name beats every title the agent
    gives it; the agent's titles keep being recorded underneath (the tooltip
    shows the agent's own), and renaming it to nothing brings back the newest
    one. A name is kept the way a title is (see *Privacy*).
    If the session leaves the list or its row is hidden while you type (an
    OpenCode session learning its id, or another NexTerm changing the list),
    the editor closes without saving and a notice in the bottom corner shows
    the name that was not saved.
  - *Move to Group ▸* lists every group with its count (the entry's own is
    off), *New Group…* — a group named *New Group* (or *New Group 2*, …) with
    the entry in it, its name ready to type — and *Remove from Group*.
  - *Archive* hides the entry from the lists above and puts it under
    *Archived*, keeping its name, pin and group; *Unarchive* puts it back as
    it was. Resuming an archived entry — from the list, the palette or a
    restored terminal's *Resume* — unarchives it, and so does the same
    conversation starting again in a terminal (for an entry without an id, its
    agent started again in its folder); a new title or the agent exiting does
    not. Archiving alone does not keep a session: an archived session that is
    not pinned, named or in a group leaves the list like any other once 200
    newer sessions that are not pinned, named or in a group are listed (at the
    next recorded session event), so pin it, name it or put it in a group to
    keep it.
  - *Delete…* asks, then removes the entry from NexTerm's list only. The
    conversation stays with Claude Code or OpenCode, and NexTerm deletes none
    of their files. It is off while a terminal in this window is running that
    conversation, which would only list it again.
- Right-click a group's header for *Rename Group…* (an empty name keeps the
  old one) and *Delete Group…*, which asks, then deletes only the group: its
  sessions go back to the list.
- Right-click the AGENT SESSIONS header for *Resume Agent Session…*, *New
  Group…* (an empty group, its name ready to type; at most 50 groups) and
  *Clear Agent Session History…*, which asks first and empties the whole list,
  archived entries and every group included. Clearing only changes NexTerm's
  list, and a conversation that is still running is listed again when it next
  does something.
- In the command palette, *Resume Agent Session…* lists the pinned entries
  first, then the rest newest first, then *archived agent sessions*. A grouped
  row names its group after the folder. Type to filter by name, title, group,
  agent, folder or the start of an id; `Enter` resumes. In the ordinary
  palette, typing also shows up to five matching entries under *agent
  sessions*, never an archived one. *Clear Agent Session History…* is a
  palette command too. So is *Fork Conversation*, listed while the active
  terminal runs or offers back a Claude Code conversation: it forks that
  conversation into a new terminal, as the row menu does. It has no default
  shortcut.
- When NexTerm cannot change the list (for instance a 201st entry pinned,
  renamed or put in a group), a notice in the bottom corner says why, and the
  list is read again.

**Already open: switch, don't open twice.** If a terminal in this window
already has that conversation, running or offered, NexTerm switches to that
terminal and says so instead of opening a second one into the same
conversation. This also applies to an entry without an id when a terminal has
the same agent, folder and title. When a folder no longer exists, nothing is
opened, a notice says why, and the entry stays in the list. A terminal that
cannot start in the entry's own folder is not opened somewhere else instead:
nothing is typed, and a notice says so. Notices appear in the bottom corner of
the window until you dismiss them. If the new terminal turns out to be asking
for a password, nothing is typed into it and the offer to resume stays on
screen (the entry is marked *offered*); the history records the conversation
as ended again, not as running.

**Claude Code titles.** A Claude Code entry is named the way Claude Code names
the conversation in its own list: by the title Claude Code generated for it,
or, before it has one, by the last prompt sent. While Claude Code runs in a
NexTerm terminal, the row follows the title Claude Code puts in the terminal's
title (`✳ <title>` while waiting, `◐ <title>` while working), as soon as that
text changes and with no quit needed; its default *Claude Code* is not a
title, and a working spinner writes nothing. NexTerm also reads titles from
Claude Code's own transcript (`projects/<folder>/<id>.jsonl` in
`CLAUDE_CONFIG_DIR` when NexTerm's own environment sets it, otherwise in
`~/.claude`, `%USERPROFILE%\.claude` on Windows). It does so when the list is
loaded (at start-up and when *Resume Agent Session…* opens) and when a Claude
Code agent exits or its terminal closes. The transcript is only read, never
changed, and only its last 256 KiB. A transcript or folder that is a link is
not followed. Only the title is kept, masked like an OpenCode title (see
*Privacy* below). Once kept, a title stays, even after the transcript is gone.

**A Claude Code session that never saved a conversation.** Claude Code saves a
conversation only once its first message is sent. A New Claude Code Terminal
that was closed or quit before that has an id but no conversation, and
`claude --resume <id>` would only print `No conversation found with session
ID`. So before NexTerm types a resume, whether from this list or from a
restored terminal's *Resume*, it checks Claude Code's transcripts:

- If Claude Code's `projects` folder can be read, none of its folders holds
  that conversation, and Claude Code's own `session-env/<id>` folder shows
  that the session did start, NexTerm starts a **new** Claude Code
  conversation in that terminal instead (`claude --session-id <new id>`, as
  New Claude Code Terminal does), says so in the terminal (and, for a pick
  from this list, in a notice), and drops the old entry from the list.
- In every other case NexTerm cannot tell, and types `claude --resume <id>`
  as before: no `projects` folder, no `session-env/<id>` folder (NexTerm may be
  looking at another config folder than your shell's, for instance when
  `CLAUDE_CONFIG_DIR` is set only in your shell profile), something unreadable
  or a link, or no answer within about 2 seconds.

Because the check can take that long, NexTerm looks again right after it for a
password prompt that came up meanwhile (sudo in a shell startup file, an ssh
key's passphrase). If there is one, nothing is typed into it, the offer to
resume stays on screen, and the terminal says why.

When the list is loaded, an entry whose conversation was never saved, by the
same test, is removed from it, unless a terminal in this window is running or
offering it, or it is pinned, renamed or in a group. When a resume starts a
new conversation in place of such an entry, the new one takes over its name,
pin and group.

**Where it is kept.** `agent-sessions.json` in NexTerm's local data folder:

| Platform | Folder |
| --- | --- |
| macOS | `~/Library/Application Support/com.nexterm.ide/` |
| Windows | `%LOCALAPPDATA%\com.nexterm.ide\` (local, not the roaming profile: the conversations exist only on this machine) |
| Linux | `$XDG_DATA_HOME/com.nexterm.ide/` (usually `~/.local/share/com.nexterm.ide/`) |

The list keeps the **200** most recently used sessions, plus up to **200** that
are pinned, renamed or in a group, which are never dropped for the count. An
older session that is unpinned, has its name cleared or is taken out of its
group (also by *Delete Group…*) leaves the list the next time NexTerm records a
session event, if it is then beyond the 200 most recent. Archiving does not
count: an archived session that is not pinned, named or in a group leaves the
list like any other once 200 newer sessions that are not pinned, named or in a
group are listed (at the next recorded session event); pin it, name it or put
it in a group to keep it. The file is also kept
under **1 MiB**, the most NexTerm will read, by dropping the least recently
used entries that are not pinned, renamed or grouped first, never the one just
written.

While there is no group and no entry is pinned, renamed, grouped or archived,
the file has format version 1, exactly as NexTerm 0.26.0 writes it. Anything
of these makes it version 2; once none is left (or after *Clear Agent Session
History…*), it is version 1 again.

**When the file is lost or damaged.** If the file was deleted, the list starts
empty again. If it cannot be read (not valid JSON, cut short, over 1 MiB), it
is moved aside as `agent-sessions.json.bad-<time>` and a new, empty list is
started. Only the three newest copies are kept. *Clear Agent Session History…*
deletes those copies too. If a newer NexTerm wrote the file, this one reads it
but changes nothing: the list is shown, and *Pin*, *Rename…*, *Move to Group
▸*, *Archive*, *Delete…*, *New Group…*, *Rename Group…*, *Delete Group…* and
*Clear Agent Session History…* are off and say why; the palette's *Clear Agent
Session History…* then asks nothing and only shows a notice saying why. A click
on a group header still folds or unfolds it, but only on screen: whenever the
TERMINALS view opens again (as for *Archived* above), each group is shown as
the file has it.

**Going back to an older NexTerm.** NexTerm 0.26.0 reads a version 2 file as
one written by a newer NexTerm: it shows the newest 200 entries, without their
names, pins, groups or archive; the others stay in the file, which it does not
change. It records no new sessions until NexTerm is updated again, so nothing
curated is lost. A list with nothing curated stays version 1 and keeps working
in 0.26.0 as before.

**Privacy.** A title, OpenCode's or Claude Code's, and a name you give an
entry, is kept as one line of at most 200 characters (a group's name, at most
100), after the same secret masking as saved scrollback, so a token in a title
is stored as `[hidden]`. Of Claude Code's transcript, NexTerm
reads only the title records described above, and nothing else from it is
kept, logged or shown. On macOS and Linux the file can be read only by you
(`0600`). It holds folder paths, conversation ids, titles and times, and
nothing from the terminal's output.

#### Output after a restart

Reopen NexTerm and every terminal of the session you closed starts with
what it printed last time, under a dim line:

```
── Previous output · Nov 7, 2026, 10:42 AM ──
```

- **Text, not programs.** The output comes back with its colours and styles;
  the shell is a new one and nothing in it runs. A full-screen program's
  screen — OpenCode, vim, less — is not kept, only what the shell printed
  around it. On Windows 10, which does not pass the full screen on, its last
  frames may come back as text.
- **On Windows it sits just above the screen.** ConPTY clears the screen and
  draws the prompt by position as a shell starts, so the restored lines go
  into the scrollback: the prompt starts at the top, and the separator is
  one line up.
- **It reads like any output.** It rewraps when the pane is resized, ⌘F /
  `Ctrl+F` finds in it, and file names and URLs in it can be clicked
  (resolved from the terminal's folder). Links a program sent as OSC 8,
  command marks, the sticky command line and the prompt marks on the
  scrollbar do not come back, nor do the marks of messages sent to Claude
  Code; marks start again at the new shell's first prompt, below the
  separator, and new messages are marked again. Each restart
  adds its own separator; the oldest lines leave as the scrollback fills.
- **Only the session's own terminals.** Opening a saved group, a layout
  template or a workspace, a new tab or a split starts empty.
- **When it is saved.** A second after a terminal stops printing (but not
  sooner than five seconds after its previous save), every ten seconds while
  it keeps printing, at once when it is cleared (⌘L / *Clear Terminal*, or
  `clear`, Ctrl+L, `reset` in the shell — at most every two seconds), and when
  the window is closed — the ✕, File ▸ Exit,
  `Ctrl+Shift+W`, Alt+F4, the taskbar — which waits for it (at most a second
  and a half; the window is not brought forward for it). Quitting a Mac with
  ⌘Q, the Dock or a logout does not wait: a logout must never be held up by
  it. Then, and after a crash, Task Manager or Windows shutting down, what
  changed since the last save is missing: at most the last five seconds, or
  ten of a terminal that never stopped printing. A terminal of the restored
  session that you have not opened since keeps what it had, and so does one
  whose file could not be read in time at the start.
- **Where.** One file per terminal, in the app's local data folder:
  `~/Library/Application Support/com.nexterm.ide/scrollback` on macOS,
  `%LOCALAPPDATA%\com.nexterm.ide\scrollback` on Windows (local, so a roaming
  profile does not carry it), `~/.local/share/com.nexterm.ide/scrollback` on
  Linux, readable only by you on macOS and Linux, and left out of Time
  Machine. At most 2 MB and the *Scrollback* setting's lines per terminal,
  50 MB in all (the oldest files go first). Closing a terminal deletes its
  file; at start, files of terminals that are not coming back are deleted. A
  second NexTerm started while one is open neither saves nor restores output
  until it is started again with the first one closed.
- **Secrets.** Before a file is written, strings shaped like credentials are
  replaced with `[hidden]`:
  - keys and tokens by their prefix: OpenAI and Anthropic (`sk-…`), GitHub
    (`ghp_…`, `github_pat_…`), Slack (`xoxb-…`, webhook URLs), AWS (`AKIA…`,
    and a bare secret access key), Google (`AIza…`, `ya29.…`), GitLab, npm,
    Stripe, Hugging Face, Groq, SendGrid, Vault, DigitalOcean, Shopify, PyPI,
    age, JWTs, Discord webhooks;
  - values by their name — `NAME=value`, `NAME: value`, `"name": "…"` (spaces
    and all) — where the name holds `PASSWORD`, `SECRET`, `API_KEY`,
    `PRIVATE_KEY`, `CREDENTIAL`, or a part `PASS`, `TOKEN`, `AUTH`, `DSN`,
    `COOKIE`, `SIG`, or is an `APP_KEY`-style key;
  - the password in `scheme://user:password@host`, `Authorization: Bearer …`,
    and passwords on command lines (`--password X`, `mysql -pX`, `7z -pX`,
    `sshpass -p`, `docker login -p`, `mongosh -p`, `redis-cli -a`,
    `sqlcmd -P`, `zip -P`, `openssl -k`, `smbclient -U user%X`,
    `curl -u user:X`, `pass:X`, `.netrc`);
  - private keys — PEM, PGP, PuTTY — and base64 of a PEM block (`kubectl get
    secret`), also with a line number, a file name or a time stamp in front
    of each line, and when the top of the block has already scrolled away;
  - a token a program broke onto the next line at the pane's edge.

  A secret with no recognisable shape — a base64 value under an ordinary
  name, a password typed as prose — is not caught: the file is as private as
  your shell history.
- **Off.** Settings ▸ Terminal ▸ *Restore Scrollback* (on by default) turns
  it off and deletes every saved file; *Clear Saved Scrollback* deletes them
  and keeps saving from then on.

### Project commands

**Run a folder's own commands.** Put the commands a project is worked with in
`.nexterm/commands.json` at the top of the folder:

```json
{
  "version": 1,
  "commands": [
    { "name": "Run the tests", "command": "npm test" },
    {
      "name": "Run one test file",
      "description": "The file is asked for, with this one filled in",
      "command": "npm test -- {{file}} --reporter {{reporter}}",
      "placeholders": {
        "file": { "label": "Test file", "default": "src/app.test.js" },
        "reporter": { "choices": ["dot", "spec"], "default": "spec" }
      }
    }
  ]
}
```

*Open Project Commands File* in the command palette opens it, and writes this
example first when the folder has none. Each command has a `name` (one per
file), an optional `description` and a `command` — **one line**: join several
with `&&` or `;`, or put them in a script, because a second line typed into a
shell goes to whatever the first one started. `{{name}}` is a blank (letters,
digits, `_` and `-`); anything else in double braces, `{{.Names}}` or
`{{ x }}`, is text, so Docker and Go templates pass through. A blank may be
declared under `placeholders` with a `label`, a `description`, a `default` and
`choices`; one that is not declared is a plain field. A blank stands where a
word starts, because NexTerm quotes the value itself: not inside quotes
(`"note: {{m}}"` — the value's quotes would be literal there, or close the
command's), not right after `\`, `^`, `` ` `` or `$`, not after PowerShell's
`--%`, and not touching another blank. An empty value types nothing, so a
blank can stand for an optional argument. A `!` followed by text (`!!`,
`!$`, `!word`) outside single quotes is refused, and so is a line starting
with `^`: at an interactive bash or zsh prompt those are replaced by earlier
commands before the line runs.

**Nothing in that file runs until you have read it.** A folder's commands
are somebody else's text that ends up in your shell, so the palette first
offers *Review This Folder's Commands…*: every command's full line, and every
entry NexTerm refused with the reason — a key it does not know (a typo such as
`comand` is never ignored), a second line, a control character, a space that is not a
plain space, or a bidi or invisible character that would make the line read
as something it does not run. Lines are shown in the order they are typed,
right-to-left letters included. *Trust* remembers that content in that folder; change one byte — a
`git pull` — and it is asked again. *Stop Trusting This Folder's Commands*
forgets it. A `.nexterm` or `commands.json` that is a link is not followed,
and a folder on another computer or a network drive is not read at all.

**Picking a command never runs it straight away.** It opens its blanks, the
terminal it goes to — the one you are in, or a new split — and the exact line
that will be typed, quoted for that terminal's shell and named (cmd,
PowerShell, zsh): `"…"` for cmd, `'…'` for PowerShell and the POSIX shells,
bare when nothing needs quoting. A value that shell cannot be given safely is
refused with the reason instead of typed: in cmd a `"` (it cannot be written
inside quotes), a `%` (cmd expands `%…%` even inside quotes) or a `!`; in
PowerShell a `"`, which Windows PowerShell hands to programs unescaped, and
`--%`, which it takes as "stop parsing" even in quotes; in
both, a character Windows turns into `"` or `\` for programs that read their
command line in the system code page (`₩`, `¥`, the fullwidth quote and
backslash). In a WSL terminal a `\` or `'` is refused, since NexTerm cannot
see whether the distribution starts bash or fish; in Git Bash a value that
starts with `/`, which it rewrites into a Windows path. *Run*
types the line and Enter into a **new split** — a fresh shell, where nothing
is typed yet; the keyboard moves there once the line is in. Into the terminal
you are in, the line is only typed (*Type Only*) and left for you to press
Enter: from outside a shell NexTerm cannot be sure its prompt is empty — keys
typed while a command ran, the rest of a paste, an open quote — and whatever
is there then shows in front of the line instead of running with it. That
terminal is not offered at all while something runs in it (an agent, a
server), while NexTerm knows text is typed at its prompt or that the shell is
still waiting for the rest of a line, or when its shell does not report its
prompt (fish, sh, a WSL terminal). The terminal is the one the dialog was
opened for: while it is open, NexTerm's shortcuts and menu do nothing, and if
that terminal closes, the dialog says so rather than picking another. A
terminal asking for a password is never typed into.

**Your own commands, everywhere.** Settings ▸ Terminal ▸ *User Commands* takes
the same JSON and lists them in the palette in every folder, marked *User*
(a project's are marked *Project*). What is wrong with them is said under the
field as you type.

### Coding agents

NexTerm runs any program, and has a few things for OpenCode and Claude Code
in particular. Where to find each one:

| To | Where |
| --- | --- |
| start one in a new terminal | type it, or right-click the empty part of a tab strip → *New opencode Terminal* / *New Claude Code Terminal* |
| hear when it is done or needs you | [Notifications from programs](#notifications-from-programs) — each agent needs one setting turned on |
| see that Claude Code needs your approval, an answer or a sign-in | Claude Code 2.1.295 or later reports it itself: Settings ▸ Terminal ▸ *Read Agent Status from the Program (OSC 7501)* (on by default) — see [Knowing what every terminal is doing](#knowing-what-every-terminal-is-doing) |
| see what each one is doing | [The TERMINALS panel as a status board](#the-terminals-panel-as-a-status-board) |
| type a newline in OpenCode or Claude Code | `Shift+Enter` — see [Keyboard shortcuts](#keyboard-shortcuts); in Claude Code not yet checked by hand |
| point it at a file, a folder or the lines you selected | *Send to Agent* — see [Send a file or a selection to an agent](#send-a-file-or-a-selection-to-an-agent) |
| copy what the last command printed | *Copy Last Command Output* — see [Working in a terminal](#working-in-a-terminal) |
| watch it work with no stray key reaching it | read-only — see [Safety nets](#safety-nets) |
| select text inside Claude Code | just drag — see [Working in a terminal](#working-in-a-terminal) |
| paste an image (Windows) | `Alt+V` in Claude Code; a right-click in OpenCode — see [Keyboard shortcuts](#keyboard-shortcuts) |
| have its hooks tell NexTerm things | [`nexterm-cli`](#control-nexterm-from-a-terminal) |
| keep the computer from sleeping while Claude Code works | Settings ▸ Terminal ▸ *Keep the Computer Awake While an Agent Works* (off by default; never the display) — see [Settings](#settings-and-themes) |
| pick its conversation up after a restart | *Resume* — see [Sessions](#sessions-what-comes-back) |
| go back to any conversation run here | AGENT SESSIONS in the TERMINALS panel, or *Resume Agent Session…* in the palette — see [Agent sessions](#agent-sessions-every-conversation-run-here) |
| try another direction without losing a Claude Code conversation | *Fork Conversation* in an AGENT SESSIONS row's menu or in the palette — a new conversation in a new terminal; see [Agent sessions](#agent-sessions-every-conversation-run-here) |
| start several at once | a [layout template](#sessions-what-comes-back) with `opencode -c` or `claude` |
| run several without freezing the window | [Many terminals printing at once](#many-terminals-printing-at-once) |
| leave OpenCode with `Ctrl+C` in cmd | [Safety nets](#safety-nets) — cmd's *Terminate batch job* question is answered |

#### Send a file or a selection to an agent

Right-click in the editor and pick *Send Selection to Agent* or *Send File
to Agent*, run either from the Command Palette, or right-click a file or a
folder in the Explorer and pick *Send to Agent*: NexTerm types an `@`
reference to it into the terminal running Claude Code or OpenCode, for you
to finish the message. A file or a folder is `@/Users/me/app/src/auth.js `,
a selection `@/Users/me/app/src/auth.js (lines 10-20) ` — `(line 12)` for
one line, and with nothing selected the line the caret is on. The path is
always absolute: the terminal's folder is the shell's, and the agent may not
be working in it. It goes in as a paste, bracketed when the program asked
for bracketed paste, and **Enter is never pressed**: what is sent, and when,
is yours. The space after it lets you type your question straight on. Once
it is typed, that terminal is shown with the keyboard in it, and a toast
says what was typed and where.

- **Which terminal.** Only a terminal whose TERMINALS row names Claude Code
  or OpenCode as running is typed into. With one, it goes there; with
  several, the Command Palette lists them, the one used last first, to
  choose from; with none, the items are greyed out: "No terminal is running
  Claude Code or OpenCode".
- **The agent reads the file on disk.** The editor's two items refuse a file
  with unsaved changes and an untitled one ("Save the file first"); the
  Explorer sends a file or a folder as it is on disk.
- **Refused, with an error toast saying why, and nothing typed:** a target
  terminal that is read-only, asks for a password (the lock, or a password
  prompt on screen), has something running as another user in the
  foreground (sudo, su), has exited, no longer runs the agent, or has not
  been shown since NexTerm started; and a path holding a space, another
  blank or a control character, because quoting inside an `@` reference is
  not documented and a blank would end it early.
- **Where an item says why.** The Command Palette and the Explorer grey an
  item out and give the reason. Monaco's menu cannot say why an entry is
  off, so the editor's two entries are always there and say it in an error
  toast. None of them has a key of its own; Settings ▸ Keyboard Shortcuts
  can give *Send Selection to Agent* and *Send File to Agent* one.

What the agent makes of it is the agent's. Claude Code's documentation says
`@` includes a file or a directory and that "file paths can be relative or
absolute"; it documents no syntax for a range of lines, so NexTerm invents
none (no `#L10-20`) and names the lines in plain words after the
reference, typed as part of your message. These checks
still need a person, and none has been made yet:

- **H6** — Claude Code reads a pasted `@<absolute path> (lines A-B)` as
  that file and those lines, on macOS and with Windows paths (`C:\…`;
  [WINDOWS_VERIFICATION.md](WINDOWS_VERIFICATION.md) V71).
- **H7** — what OpenCode does with an `@` reference typed this way: its own
  `@` file references were not tried.

### Control NexTerm from a terminal

Programs running in a NexTerm terminal — an agent's hooks, a build script —
can talk to NexTerm with `nexterm-cli`, which comes with the app and is on the
`PATH` of every shell NexTerm starts, from a folder that holds nothing else
(its full path is in `$NEXTERM_CLI`):

```sh
nexterm-cli notify "Tests" "All 412 passed"     # a notification from this terminal
nexterm-cli set-status "Running migrations"     # this terminal's line in the side bar
nexterm-cli set-title "Deploy staging"         # what this terminal's tab is called
nexterm-cli set-title --clear
nexterm-cli set-progress 40                     # the progress bar on its tab
nexterm-cli set-progress --clear
nexterm-cli list                                # the terminals in this window
nexterm-cli new-split --down -- npm run dev     # a split of this terminal (its folder and shell)
nexterm-cli focus child:tab-term-7              # point the user at a terminal
nexterm-cli wait child:tab-term-7               # until that terminal is idle (or blocked, or gone)
```

A Claude Code hook that says when it is done, in `.claude/settings.json`:

```json
{ "hooks": { "Stop": [{ "hooks": [{ "type": "command", "command": "nexterm-cli notify 'Claude Code' 'Done'" }] }] } }
```

NexTerm now tells you when Claude Code is done without any hook (see *Be told
when Claude Code is done*). A hook like this one that runs more than 1.5
seconds after Claude Code shows ✳ can be refused as rate-limited, because
NexTerm's own completion entry used that terminal's allowance first (see
`notify` below).

More hooks for the same file. `PermissionRequest` runs at once, when Claude
Code asks for your permission, so you hear about it without waiting for the
turn to end; `StopFailure` runs when a turn ends on an API error instead of
finishing; `UserPromptSubmit` clears the line when you send your next
message:

```json
{
  "hooks": {
    "PermissionRequest": [
      {
        "hooks": [
          { "type": "command", "command": "nexterm-cli notify \"Claude Code\" \"Needs your permission\"" },
          { "type": "command", "command": "nexterm-cli set-status --tone warn Waiting for permission" }
        ]
      }
    ],
    "StopFailure": [
      { "hooks": [{ "type": "command", "command": "nexterm-cli set-status --tone error Stopped by an API error" }] }
    ],
    "UserPromptSubmit": [
      { "hooks": [{ "type": "command", "command": "nexterm-cli set-status --clear" }] }
    ]
  }
}
```

Merge these entries into the `"hooks"` object your settings already have.
JSON writes a double quote inside a string as `\"`; the command the shell gets
has plain double quotes, and bash, PowerShell and cmd all read each quoted
text as one argument. `set-status` joins its words, so its text needs no quotes at all.
Each command is an entry of its own rather than two joined with `;` or `&&`,
which cmd and PowerShell read differently, so `notify` being refused as
rate-limited (exit 5) does not stop the status line. `nexterm-cli` prints
nothing when it succeeds. Writing `$NEXTERM_CLI` (its full path, see above)
instead of `nexterm-cli` is optional — for a hook whose `PATH` finds another
one first.

- **NexTerm never edits your Claude Code settings.** It does not write
  `.claude/settings.json`, in your project or your home folder, nor any other
  Claude Code file: these hooks are there only if you add them yourself.
- **`CLAUDE_CODE_SUBPROCESS_ENV_SCRUB=1` turns these hooks off.** With it
  set, Claude Code removes `NEXTERM_CONTROL_TOKEN` from the environment its
  hooks run in, so every `nexterm-cli` call in a hook exits 3 ("Not inside a
  NexTerm terminal") and nothing is shown or set. NexTerm's own completion
  entry (*Be told when Claude Code is done*) needs no token and still comes.
- **When a status and a title go.** A status line (`set-status`) and a title
  (`set-title`) stay until `--clear`, until the shell exits or a new shell
  starts in that terminal, or until the terminal closes. And what a program
  said while an agent ran goes when that agent ends: at the first command
  end (OSC 133 D) the shell reports while the agent is running, NexTerm
  drops the status and the title set since the agent was started — by
  NexTerm (New Claude Code Terminal, Resume, Fork) or typed by hand at the
  prompt — and marks that terminal's notes from then on read (`notify`, and
  what its programs printed as OSC 9, 777 or 99), so its row no longer says
  *Waiting*. NexTerm's own completion entry stays unread, and anything set
  before the agent started stays. Two limits: Ctrl+Z suspending
  the agent counts as it ending, and an agent NexTerm cannot watch — typed
  before the shell drew its first prompt, in a shell without OSC 133 (fish,
  sh), or offered back after a restart and never resumed — never ends this
  way, so what it reported stays until one of the others.

`nexterm-cli help <command>` explains each one; `--json` prints NexTerm's
answer for scripts. It exits 0 when done, 2 for wrong usage (found by the
tool or by NexTerm — nothing was done), 3 outside a NexTerm terminal, 4 when
refused (not allowed, no such terminal, `send` to a read-only terminal), 5
when NexTerm is busy (a rate limit), not running, not answering, or has its
control turned off — try again later. `wait` adds three of its own: 6 when
it timed out, 7 when the terminal is blocked on a person, and 8 when the
terminal exited or was closed before it was idle (see *Waiting for another
terminal* below).

`nexterm-cli guide` is a short guide for agents and scripts: which command
to use when (`notify` when the user is needed, `set-status` and
`set-progress` while the agent works, `set-title` once per task,
`new-split` for a server, `read-screen` and `send` with the switches they
need below, `wait` for work handed to a split), with examples and what each
exit code means for the caller.
`nexterm-cli guide <topic>` prints one of `notify`, `set-status`,
`set-title`, `set-progress`, `new-split`, `read-screen` and `wait`; another
word exits 2 and lists them. Like `help`, it comes from the tool itself: it
needs no NexTerm and no `NEXTERM_CONTROL`, sends nothing and writes no
file, so it works in any console, and you can tell an agent to run it
instead of pasting the flags into its instructions. It is plain ASCII
text, the same in cmd and PowerShell.

- `notify` counts against the one allowance a terminal's notes have, which
  what its programs print uses too: once every 2 seconds, 10 times a minute.
  NexTerm telling you that Claude Code is done there uses it as well, so a
  `notify` from that terminal within 2 seconds of that completion is refused
  as rate-limited (exit 5). One that gets through later, before Claude Code
  works again, only updates NexTerm's entry for that completion, if it listed
  one.
- `list` gives each terminal's `status`, the state its TERMINALS row shows:
  `exited`, `waiting`, `error`, `progress`, `working`, `idle`, `running`,
  `failed` or `none`. A Claude Code terminal reports `working` or `idle`
  once its title says which, where it used to report `running`. Each row
  also has `activity`: Claude Code's own `working` or `idle`, which stays
  readable while the row says `waiting`, and null for any other terminal —
  or `blocked` when Claude Code's own status report (OSC 7501) says it waits
  for you, the row then saying `waiting`; and `activity_kind`: what a
  `blocked` one waits for, `permission` (your approval), `question` or
  `auth` (a sign-in), else null. `wait` reads them all.
- `set-title` names the caller's own terminal: its tab, its TERMINALS row,
  the handle of a hidden tab strip and its `title` in `list`. A name you gave
  the tab yourself (Rename) always wins — the program's title shows only on a
  tab you have not named, and clearing your name (an empty Rename) shows it
  again. It lasts until `set-title --clear`, until the shell exits, until a
  new shell starts in that terminal, or until the agent that was running
  when it was set ends (see *When a status and a title go* above); each of
  those brings back `Terminal N`.
  One line, control characters dropped and secrets such as `*_TOKEN=...`
  masked. A text over 200 characters is refused — `nexterm-cli` exits 2
  (wrong usage, found by NexTerm) and nothing is set — and NexTerm may
  shorten a title further when masking made it longer. It is never saved: a
  restored workspace, a saved group and a saved workspace come back with
  their own names. The mark of a terminal a program controlled and the
  control log name the caller and the target by NexTerm's own names — yours,
  else `Terminal N` — never by a title a program set, so a program cannot
  pass as another terminal.
- A new split opens beside the terminal that asked, in its folder and shell,
  and the keyboard stays where you are. At most 8 open at a time per
  terminal, 32 in all, 10 a minute.
- `focus` points you at a terminal and never moves the keyboard: it flashes
  that terminal and marks it, and with NexTerm in the background asks for
  your attention (Dock, taskbar). It never switches tabs or pulls the window
  over other apps — a program cannot catch what you type next.
- From WSL the tool is `nexterm-cli.exe`, and `--cwd` takes a Windows path.
  In Git Bash, a text starting with `/` (an agent's `/help`) is rewritten into
  a Windows path by MSYS; prefix the command with `MSYS_NO_PATHCONV=1`.

**Waiting for another terminal.** `nexterm-cli wait TARGET` returns when
another terminal is done, so a script or an agent can hand work to a split
and go on when it ends. TARGET is a tab id from `list`, or `child:<id>` for
a split the caller opened; it is required, and `self` is wrong usage (exit
2). It asks for `list` once a second, each time on a new connection, and
never reads a screen, so like `list` it needs only the first switch below.

- **`--for idle`** (the default) exits 0 once the terminal has stayed
  settled — `idle`, `failed`, `none`, or `waiting` while Claude Code's
  `activity` is `idle` (a finished turn) — for 1 second after it was seen
  busy (`working`, `running`, `progress` or `error`), or for 3.5 seconds if
  it was never seen busy. It exits 7, *blocked*, when the terminal is
  `waiting` (an unread notification) while its agent is not idle: a question
  or a permission prompt that only a person can answer — and at once when
  Claude Code reports it is blocked (`activity` `blocked`), saying on what:
  `needs approval`, `asks a question` or `sign-in needed`. That is the same
  exit 7, which already meant blocked on a person, not a new code. It exits
  8 when the terminal exited or was closed first.
- **`--for exit`** exits 0 once the terminal's shell has exited or the
  terminal was closed.
- **`--timeout`** gives up with exit 6: `90` (seconds), `30s`, `5m` or `1h`,
  at most `24h`, `0` for no limit; 10 minutes by default. `Ctrl+C` stops it.
- **Output.** One line: `tab-term-7 is idle after 2m 5s` on stdout for 0;
  for 6, 7 and 8 a line on stderr that starts with `nexterm-cli: `. With
  `--json`, one object on stdout for 0, 6, 7 and 8 —
  `{"target", "outcome", "status", "waited_ms"}`, the outcome being `idle`,
  `exited`, `closed`, `blocked` or `timed_out`, and a `blocked` one adding
  `"kind"` (`permission`, `question`, `auth` or null) — and nothing on stderr.
- **When it cannot wait.** A busy NexTerm (rate-limited, not answering) is
  asked again, up to 5 seconds apart. NexTerm not running, or its control
  turned off, is exit 5. A refusal (`unauthorized`, `disabled`, `forbidden`,
  `not_found` or `refused`) is exit 4, and so is a target missing from the
  first answer: no such terminal, or a `child:` the caller did not open.

A script that starts Claude Code in a split below and waits for its turn to
end (typing the command needs the second switch below):

```sh
id=$(nexterm-cli new-split --down -- 'claude "fix the failing test"')
nexterm-cli wait "child:$id" --timeout 30m
case $? in
  0) echo "Claude Code is done" ;;
  7) nexterm-cli notify "Claude Code" "Needs you in $id" ;;
  6) echo "Still busy after 30 minutes" ;;
  8) echo "It ended before its turn did" ;;
esac
```

What it cannot see:

- **Blocked is only what NexTerm hears**: an unread notification, and
  Claude Code's working or idle title. A permission prompt is exit 7 only
  when a notification reached NexTerm — Claude Code's notifications set to
  Kitty (OSC 99), or a `PermissionRequest` hook like the one above — while
  the title does not say idle. With neither, wait reads the prompt as idle
  (exit 0) if Claude Code's title shows idle there, or as busy until the
  timeout (exit 6) if it shows working. For another agent (OpenCode) or a
  plain shell, which report no activity, any unread notification counts as
  blocked. All of this is for a Claude Code that does not report its state:
  one that does (Settings ▸ Terminal ▸ *Read Agent Status from the Program
  (OSC 7501)*, on by default) is exit 7 the moment it asks, with no
  notification needed.
- **A split that has just opened** shows nothing going on until the shell
  reports that its command started (or Claude Code's title says working),
  so wait started right after `new-split` calls it idle if that takes more
  than 3.5 seconds.
- **`list` gives at most 200 terminals**, so a target past the 200th looks
  absent: exit 4 at first, or *closed* later.

These checks still need a person, and none has been made yet:

- **H12** — Claude Code in a child split: `nexterm-cli wait child:<id>`
  exits 0 after a turn ends; with Claude Code's notifications set to Kitty
  (OSC 99), or the `PermissionRequest` hook, a permission prompt makes it
  exit 7; and what it does with neither, written down (AC-B2-H1;
  [WINDOWS_VERIFICATION.md](WINDOWS_VERIFICATION.md) V74).
- **H13** — on Windows, `wait` works from cmd, from PowerShell and from WSL
  through `nexterm-cli.exe`; `Ctrl+C` stops it; a short `--timeout` exits 6
  (AC-B2-H2; [WINDOWS_VERIFICATION.md](WINDOWS_VERIFICATION.md) V74).

**Typing and reading** are off until you turn them on:

```sh
nexterm-cli send "npm test" --keys Enter        # type into this terminal
nexterm-cli send --to child:tab-term-7 --keys Ctrl+C
nexterm-cli read-screen --lines 200             # what a terminal shows, secrets masked
```

Keys follow what the program there asked for (application cursor keys,
Shift+Enter for OpenCode, and the kitty keyboard protocol's keys for a
program that turned it on, the same bytes the keyboard sends). One line break at the end is Enter, so
`echo npm test | nexterm-cli send -` types the command and runs it; several
lines go as one paste where the program asked for bracketed paste and are
refused elsewhere unless you pass `--raw`. Keys cannot spell an escape
sequence (Escape then `[`, also across two calls). Nothing is typed into a
password prompt (the terminal says when input is hidden on macOS and Linux;
NexTerm also reads the prompt line — `Password:`, `pass phrase`, `PIN`,
`암호:`, `비밀번호:`), into a terminal where anything in the foreground runs
as another user or elevated (sudo, su, gsudo — NexTerm looks at every
process there), or into a terminal you have not opened since NexTerm
started. A terminal you made read-only ([Safety nets](#safety-nets)) takes
nothing from `send`: it is refused with exit 4 ("that terminal is
read-only"), whatever the switches below say, until you turn read-only off
there; `read-screen` still reads it.

**Who can do what.** Settings ▸ Terminal ▸ *Control*:

| Setting | Default | Opens |
| --- | --- | --- |
| Let programs in terminals control NexTerm | on | notify, status, title, progress, list, new split, focus |
| Let programs type into and read terminals | off | `send`, `read-screen` and a `new-split` that types a command (`-- …`) |
| Let programs control other terminals | off | any terminal, not only the caller and the splits it opened; an unmasked `read-screen` |

- **Only from NexTerm's own terminals.** Each shell NexTerm starts gets a token
  of its own (`NEXTERM_CONTROL_TOKEN`) that dies with it; a call without one is
  refused. A terminal acts on itself and on the splits it opened; any other
  terminal needs the third setting.
- **Only as you, only on this computer.** No network port: a Unix socket in a
  folder only you can open (macOS, Linux), a named pipe only your account can
  open that refuses other computers (Windows). NexTerm checks who connected,
  and `nexterm-cli` checks it is talking to a NexTerm of yours before it sends
  the token. A web page cannot reach either.
- **The token is in the environment.** Any program in that terminal can use
  it, and `env` prints it — it is masked in the saved scrollback, but do not
  paste such output elsewhere. ssh, docker and sudo do not pass it on unless
  told to; off this computer it is useless.
- **You see it.** A terminal typed into, read, focused or opened by a
  program — another terminal's or its own — flashes and shows a small mark
  naming the caller for ten seconds (on the tab, or on the strip's handle
  when the tab strip is hidden); the
  palette's *Show Control Log* lists the last 500 calls (what, who, which
  terminal, how much — never the text typed or the screen read). The same
  `list` asked again and again by one terminal, with the same answer, is one
  row with a count (*list × 12*, at the last call's time) and one of the 500;
  a call that types, reads, focuses or opens a split is always a row of its
  own. Calls are rate-limited.
- **Off.** Turning the first setting off closes the socket or pipe and voids
  every token; terminals started while it was off have none until restarted.

### Safety nets

Three guards are described where they belong: file commands stay inside the
open folder and Delete goes to the Trash
([Folders, files and the editor](#folders-files-and-the-editor)), secret-looking
strings are hidden before output is saved
([Output after a restart](#output-after-a-restart)), and packaged builds refuse
the reload keys, which would end every shell
([Keyboard shortcuts](#keyboard-shortcuts)). The rest are here.

**A lock marks a password prompt.** On macOS and Linux, while a program in a
terminal reads input without showing it — `sudo`, `ssh`, `read -s`, a
password prompt — its tab, its row in the TERMINALS panel and, with the tab
strip hidden, the pane's handle show a lock: "Typing is hidden (password
prompt)". NexTerm tells this from the terminal's own settings: input that is
neither shown nor read a line at a time is how every shell's line editor and
every full-screen program works, so only hidden input read line by line
counts. While the lock is on, nothing NexTerm types for you goes into that
terminal — a layout's startup command, an agent's start or resume, the answer
to cmd's batch-job question. It waits for the prompt to be answered, and if
the terminal is still asking when the wait runs out, it is not typed and the
terminal says why. What you type and paste is never held back, so a password
manager still works. Windows gives no way to read this from outside a console
program, so there is no lock on Windows.

**A read-only terminal takes nothing you type.** For a terminal you are
watching — a build, a server, an agent at work — where a stray key would do
harm: *Turn On Read-Only* in its tab's menu or its TERMINALS row's menu, or
*Terminal: Toggle Read-Only* in the Command Palette for the active terminal.
From then on nothing you type reaches its program: keys (`Ctrl+C` and the
kitty keyboard protocol's keys included), pastes, dropped files, Korean and
other input-method text, an accepted command suggestion and mouse reports.
The wheel still scrolls the scrollback, but over a pager such as `less` or
`man`, which gets the wheel as arrow keys, it does nothing. What the
terminal answers its program by itself still goes — device and cursor
position reports, focus reports, the answers to the kitty keyboard and
modifyOtherKeys questions — so a program waiting for one does not hang.
Selecting and copying, scrolling (`Shift+PageUp` / `Shift+PageDown`), `⌘A`
on macOS and NexTerm's own shortcuts still work. Input it drops is said in
a toast, at most once every 3 seconds. On macOS a Korean syllable being
composed may be drawn in the terminal for a moment while you type; it is
never sent.

- **You can see it.** The tab chip has a small badge, a keyboard with a
  stroke through it, under the lock's corner; the TERMINALS row has the same
  mark after the lock; the pane has a strip above the terminal, "Read-only:
  what you type does not reach this terminal", with a **Turn Off** button.
  The handle of a hidden tab strip has no mark of its own; the strip in the
  pane is there either way. The tab menu, the row's menu and the palette
  command turn it off too.
- **Nothing is typed for you either.** `nexterm-cli send` is refused with
  exit 4 and types nothing; a layout's startup command and a project command
  are not typed, and the terminal or the run dialog says why (a project
  command offers a new split instead); an agent is not started or resumed
  in it, and a notice there says so; Send to Agent refuses it.
- **A key of your own.** *Terminal: Toggle Read-Only* has no key out of the
  box. Give it one in Settings ▸ Keyboard Shortcuts and that key works inside
  the read-only terminal too, so you can turn it off from the keyboard.
- **Not saved.** Read-only lasts until you turn it off or NexTerm quits:
  after a restart every terminal is writable again, restored or not.
- **Fails closed.** NexTerm tells your input from the terminal's own replies
  by a signal inside xterm.js. Should a future xterm.js not give it,
  read-only cannot be turned on at all, and says so, rather than either
  block the program's replies or let your keys through. A terminal never
  shown since NexTerm started cannot be made read-only until it has been
  shown once.

**Pasting several lines asks first.** A paste of two or more lines into a
program that has not asked for bracketed paste — cmd never does, so each line
would run as it arrives — asks *Paste*, *Paste as One Line* or *Cancel*, with
Cancel focused so a habitual Enter does not run it. Lines of only spaces do
not count, and a paste that carries an escape sequence is always asked about;
bracketed-paste markers are stripped from everything pasted, so a pasted
`ESC[201~` cannot end the bracket early and run what follows. Settings ▸
Terminal ▸ *Multi-Line Paste Warning*: Auto, Always or Never.

**cmd's "Terminate batch job (Y/N)?" is answered for you.** OpenCode runs in
cmd through `opencode.cmd`, so Ctrl+C out of it makes cmd ask that question,
and a second Ctrl+C at it can end cmd itself. In a cmd terminal, after your
Ctrl+C, NexTerm types `Y` for you — only for cmd's own question (its `^C` beside
it, or its English or Korean wording), only one that appeared after the Ctrl+C,
and only until you type something else. Settings ▸ Terminal turns it off.

**What NexTerm types is not taken by a start-up question.** NexTerm types
into some new terminals by itself: a new OpenCode or Claude Code terminal,
the startup commands of a layout template or a saved workspace, a resumed or
forked conversation, *Resume* in a restored terminal that offers its
conversation back, `nexterm-cli new-split` with a command, and a project
command run in a new split or a new tab. It types once the shell has drawn
its first prompt; a shell that never reports its prompt gets the line after
3 seconds (see *Held for the first prompt* below). Oh My Zsh's "Update Oh My
Zsh? [Y/n]" and powerlevel10k's configuration wizard come up while `.zshrc`
runs, before that first prompt. Before NexTerm held the line for that prompt,
the wait ran out and the question took the first character of the line as
its answer: `codex` ran as `odex`, and a command starting with `y`
(`yarn dev`) started an update. The line now waits for the answer, but the
question would still stop every such terminal until it is answered. So
NexTerm starts:

- **every terminal** with `POWERLEVEL9K_DISABLE_CONFIGURATION_WIZARD=true`:
  powerlevel10k's wizard does not start by itself in NexTerm (run
  `p10k configure` to set it up);
- **a terminal it will type into** also with `DISABLE_AUTO_UPDATE=true`: Oh
  My Zsh does not check for updates in it. Every other terminal checks, and
  asks, as it would anywhere.

NexTerm leaves either one alone when the shell would inherit a variable of
that name: any value of yours wins, the empty one too. On Windows the names
NexTerm sets are added to `WSLENV`, so a WSL shell gets them too
([WINDOWS_VERIFICATION.md](WINDOWS_VERIFICATION.md) V80). They stay in that
shell for as long as it runs, and whatever it starts inherits them: a `zsh`
started inside it skips the same question. `DISABLE_UPDATE_PROMPT` is never
set, because Oh My Zsh reads it as "update without asking". **The limit:**
Oh My Zsh honours `DISABLE_AUTO_UPDATE` only while `.zshrc` sets no
`zstyle ':omz:update' mode`. With none, which is how Oh My Zsh's template
ships, it would ask, and the variable stops it; the modes `auto`, `reminder`
and `disabled` never ask. But a `.zshrc` that says
`zstyle ':omz:update' mode prompt` still asks in every terminal. NexTerm
holds what it would type until the question is answered, but *Type Now*
pressed while it asks gives the question the line's first character. Use
`reminder` there to be told about updates without being asked. bash, fish
and a zsh without Oh My Zsh or powerlevel10k are not affected.

A Rust test runs NexTerm's real zsh start-up against a stand-in `.zshrc`
that asks the way Oh My Zsh does, and shows the first character lost without
the variable and kept with it; Oh My Zsh and powerlevel10k themselves were
not run. This check still needs a person, and none has been made yet:

- **H27** — on a test account, where Oh My Zsh may really update, with zsh
  as the default shell. Make an update due (`LAST_EPOCH=0` in
  `$ZSH_CACHE_DIR/.zsh-update`) and leave `zstyle ':omz:update' mode` unset.
  Save a group whose one terminal has the startup command
  `yes nexterm | head -n 1`, and open it: the terminal prints `nexterm`,
  asks nothing and updates nothing, while a plain New Terminal beside it
  still asks (answer `n`). Then add `zstyle ':omz:update' mode prompt` to
  `.zshrc`, make the update due again and open the group: write down what
  happens. Expected since the line is held (below): it asks, the strip above
  the terminal names `startup command: yes nexterm | head -n 1`, and nothing
  is typed; answer `n`, and `nexterm` is printed after the prompt. *Type
  Now* pressed while it asks gives it the `y` as its answer: it updates, and
  zsh then reports `es` as not found; that is the known limit. With
  powerlevel10k and no `~/.p10k.zsh`, neither a new terminal nor the group's
  starts the wizard, and `p10k configure` still does.

**Held for the first prompt.** zsh, bash, PowerShell and cmd tell NexTerm
each time they draw a prompt, the first one included. In those, NexTerm
waits for that first prompt as long as it takes before it types a line of
its own, so a slow `.zshrc`, or one that asks something first (compinit's
"Ignore insecure directories and continue [y] or abort compinit [n]?", a
`read`), no longer gets the line as its answer. While a line waits, a thin
strip above the terminal says *Waiting for the shell's first prompt to
type:* and names what waits: *Claude Code*, *opencode (resume)*, *Claude
Code (fork)*, `startup command: npm run dev`, `project command: make test`.
It has two buttons:

- *Type Now* types the line at once, as NexTerm used to after 3 seconds.
  It is greyed out while the terminal asks for a password, since the line
  would not be typed into that anyway. A later line NexTerm types into the
  same shell does not wait again.
- *Cancel* types nothing. A new agent terminal stays a plain shell, a
  restored terminal offers *Resume* again, a fork's terminal is left as it
  is, and a startup or project command is reported in the terminal as not
  typed (`startup command not typed — cancelled: npm run dev`).

The strip never takes the keyboard. Answer the question in the terminal and
the line follows the prompt. The strip goes when the line is typed, when you
cancel, or when the terminal closes or its shell exits or restarts. There is
no time limit. A program's `nexterm-cli send` never waits for it.
**The limits:** an rc file that execs tmux or another shell never lets the
outer shell report its first prompt, so the line waits until you pick *Type
Now* or *Cancel*. fish, sh, WSL, any other shell, and a shell whose NexTerm
integration could not be set up still get the line after 3 seconds. On
Windows, a `bash` in the Windows folder (System32's `bash.exe`), one
in a `\Microsoft\WindowsApps\` folder (the Store's WSL alias) and a plain
`bash`, whichever one `PATH` finds, count as WSL and keep the 3 seconds; Git
Bash, given by its full path, is held.

The suites check the hold on the browser mock (`prompt_hold` PH-00 to PH-09),
the strip mounted with real React (`prompt_wait_strip_mounted` PW-01 to
PW-06), and which shells report (`cargo test` pty::shell_integration). None
runs a real slow rc file in the app, so that needs a person, and none has
checked it yet:

- **H32** — in the app on macOS, with zsh as the default shell, on a test
  account or with a `.zshrc` you have a copy of. (1) Put `sleep 8` at the
  top of `.zshrc`, save a group whose one terminal has the startup command
  `echo held`, and open it: for about 8 seconds the strip names
  `startup command: echo held` and nothing is typed, then `held` is printed
  once, after the prompt, and the strip goes. (2) Make compinit ask: create
  a folder, make it group-writable (`chmod g+w`), and add it to `fpath`
  before `compinit` runs in `.zshrc`. Open a New Claude Code Terminal:
  compinit asks whether to ignore insecure directories, the strip names
  *Claude Code*, and the question gets no letter; answer `y`, and `claude`
  is typed after the prompt. (3) Do (2) again and click *Type Now* while it
  asks: the line goes in at once, and the question takes its first letter.
  (4) Do (2) again and click *Cancel*: nothing is typed, the strip goes, and
  the terminal stays a plain shell. Each time, the keyboard stays in the
  terminal: what you type after a click reaches it. **Not performed yet.**

### Settings and themes

**Change settings.** The gear in the activity bar opens a VS Code-style settings
window — editor font, terminal font/size/line-height, cursor style and blinking,
scrollback, colour theme, command suggestions, copy on select, what a
right-click does, mouse reporting, *Prompt Marks on Scrollbar* (the marks
at each shell prompt and each message sent to Claude Code on the terminal's
scrollbar; on by default), and *Claude Code on the Normal Screen* (starts
terminals with `CLAUDE_CODE_DISABLE_ALTERNATE_SCREEN=1` unless it is set
already; on by default), and *Kitty Keyboard Protocol* (answers a program
that asks for the kitty keyboard protocol and sends its first level's keys;
on by default, see [Keyboard shortcuts](#keyboard-shortcuts)), and *Paste
Copied Files as Paths* (files copied in Finder or Explorer paste as their
paths; on by default, see [Working in a terminal](#working-in-a-terminal)),
and *Draw Bold Text in Bright Colors* (on by default, below), and *Copy Context Lines* (how many lines *Copy Last N Lines (Secrets
Masked)* copies; 200 by default, 1 to 10000; very long output is cut at
`read-screen`'s 512 KiB cap, the oldest lines dropped), and *Keep the Computer Awake
While an Agent Works* (off by default: while a Claude Code terminal is
Working in the TERMINALS panel, the computer is kept from going to sleep on
its own, and let go as soon as none is — the turn ends, the agent or the shell
exits, the terminal closes or the setting is turned off. OpenCode terminals
and progress bars do not count. The display may still turn off and lock, and
closing the lid still sleeps as the system is set to. Where the system offers
no way to do it, the setting says *Not available on this system*; see
[Platform notes](#platform-notes)).

**The colours.** NexTerm has one dark palette, ActionMacro's bluish greys with
a violet accent: the side bars, the terminal and the title and status bars are
the darkest, the editor a step lighter, menus and dialogs lighter again, and
fields lighter still. Violet marks what is active (the selected tab's line, the
active pane, the activity bar, the selection in a list, progress bars and drop
targets) and fills the button to press. A text field shows that it has the
keyboard by its own border turning violet, with no outline around it. Buttons,
tabs, chips and theme cards show a light-violet ring only when you reach them
with Tab or the arrow keys, never after a click. Every pair of colours is held
to WCAG contrast (4.5:1 for text, 3:1 for lines and marks) by the test suite.

**9 terminal themes, all dark.** NexTerm Dark (the default, drawn in the
app's own colours), Monokai, Material, Dracula,
Solarized Dark, Nord, One Dark, Gruvbox Dark and Tomorrow Night — and up to 20
of your own, imported (below).

**Pick or import a terminal theme.** Settings ▸ Terminal shows every terminal
theme as a card with its colours. Point at a card, or move to it with the arrow
keys, and every terminal shows it at once; Escape, moving away or closing
Settings puts your theme back, and a click or Enter chooses it. *Import
Theme…* reads a theme you pick and switches to it: a Ghostty theme file, a Windows Terminal colour scheme
(`.json`, one scheme or a `schemes` list to choose from) or an iTerm2
`.itermcolors` file. Up to 20 imported themes sit beside the built-in ones and
can be deleted (with an undo); colours a file leaves out come from NexTerm's own. A theme with a
light background is refused, because the rest of NexTerm is dark, and so is
a file that is too large, has a colour NexTerm cannot read, or carries XML
declarations other than the one iTerm2 always writes. The import says which.
Imported themes are settings, so *Reset All* removes them too, and asks first
when there are any.

**Bold in bright colours.** Bold text in one of the eight basic colours is
drawn in that colour's bright version (bold red as bright red), as most
terminals do and as NexTerm always has. Settings ▸ Terminal ▸ *Draw Bold
Text in Bright Colors*, right under the colour theme, is **on by default**.
Turn it off and bold text keeps its own colour and is told apart by weight
alone, for programs that use bold red and bright red for different things.
A change applies to every open terminal at once, without restarting it: its
rows are drawn again.

The suites test the setting, the option on new and open terminals, the
colour a bold red cell keeps in xterm's buffer, and that the installed
renderers redraw when the option changes (`bold_bright_colors`). The colour
as drawn is covered automatically in headless Chromium
(`bold_bright_colors_headless`), in xterm's DOM renderer and in the app's
own WebGL renderer: bold red is drawn bright red with the setting on, the
palette red with it off, and a live change redraws the cell with no new
output, both ways. The WebGL check (BH-05) reads the pixels drawn, and it
is what found that a live change to off drew bold red darker than plain
red: xterm kept the contrast adjustment it had worked out for bright red.
NexTerm now has xterm work it out again, and redraw its glyphs, whenever
the setting changes. What no suite drives is the WebGL renderer inside the
app's own web views, WKWebView on macOS and WebView2 on Windows, so only
that needs a person, and none has checked it yet:

- **H28** — in the app on macOS (WebGL renderer, WKWebView), run
  `printf '\e[1;31mBOLD\e[0m \e[31mred\e[0m \e[91mbright\e[0m\n'`. With
  *Draw Bold Text in Bright Colors* on, `BOLD` has the colour of `bright`.
  Turn it off: with no new output, `BOLD` at once has the colour of `red`,
  still bold, in that terminal and in one in another pane. Turn it on and it
  goes back. Do the same on Windows (WebView2) and Linux whenever their
  builds are checked. **Not performed yet** for the real web views; headless
  Chromium's WebGL renderer passes the same steps in BH-05.

### Keyboard shortcuts

| Shortcut | Action |
| --- | --- |
| `⌘K` | Command palette |
| `⌘P` / `⌘⇧P` | Go to file / all commands |
| `⌘⇧F` | Search across files |
| `⌘⇧O` | Open a folder |
| `⌥⌘O` | Open a recent folder |
| `⌘,` | Settings |
| `` ⌃` `` | Toggle the terminal panel |
| `` ⌃⇧` `` | New terminal tab in the current group |
| `⌘D` / `⌘⇧D` | Split the active pane right / down (`Ctrl+Alt+D` / `Ctrl+Shift+D` off macOS) |
| `⌘W` | Close the active terminal pane |
| `⌘⇧W` | Close the window |
| `⌥⌘←` / `⌥⌘→` | Focus the previous / next pane |
| `⌃PageUp` / `⌃PageDown`, `⌘⇧[` / `⌘⇧]` | Previous / next tab of the active pane (`Ctrl+PageUp` / `Ctrl+PageDown` off macOS; see [Switching tabs](#switching-tabs)) |
| `⌘1` … `⌘8` / `⌘9` | Tab 1 to 8 / the last tab of the active pane (macOS only) |
| `⌘⇧T` | Reopen the terminal closed last, as a new shell (`Ctrl+Shift+T` off macOS; see [Reopening a closed terminal](#reopening-a-closed-terminal)) |
| `⌃Tab` / `⌃⇧Tab` | Switch to the terminal used before, across groups; hold `⌃` to walk the list (`Ctrl+Tab` / `Ctrl+Shift+Tab` everywhere; see [Recent tabs](#recent-tabs-ctrltab)) |
| `⌘⇧Enter` | Zoom the active pane / show every pane again |
| `⌘⇧U` | Go to the latest unread notification's terminal |
| `⌘B` | Toggle the primary sidebar |
| `⌥⌘B` | Toggle the terminals side bar |
| `⌘L` | Clear the active terminal |
| `⌘F` | Find in the active terminal's scrollback |
| `⌘⇧↑` | Scroll the active terminal to the previous prompt or message sent to Claude Code (`Ctrl+Shift+↑` off macOS) |
| `⌘⇧↓` | Scroll the active terminal to the next prompt or message sent to Claude Code, or the bottom past the last (`Ctrl+Shift+↓` off macOS) |
| `⌘⇧H` | Command history |
| `⌘=` / `⌘-` / `⌘0` | Bigger / smaller / default text |
| `⌘S` | Save the active editor file |

On Windows and Linux use `Ctrl` wherever `⌘` is listed, except split right:
`Ctrl+D` is the shell's end of input, so that one is `Ctrl+Alt+D`. That is the
table out of the box — every row is rebindable.

Copy and paste in a terminal follow each platform's own terminal, and are not
in the table above (they are not rebindable):

| | Paste | Copy the selection |
| --- | --- | --- |
| macOS | `⌘V` | `⌘C` (or just select — see *Copy on Select*) |
| Windows | `Ctrl+V`, `Ctrl+Shift+V`, `Shift+Insert` | `Ctrl+C` **while something is selected**, `Ctrl+Shift+C`, `Ctrl+Insert` |
| Linux | `Ctrl+Shift+V`, `Shift+Insert` | `Ctrl+Shift+C`, `Ctrl+Insert` |

On Windows this is Windows Terminal's table: `Ctrl+C` with nothing selected
still interrupts, and copying clears the selection so the next `Ctrl+C` does
too. `Ctrl+V` pastes text rather than sending `^V` — Claude Code pastes an image
with `Alt+V` there, and vim's block selection is `Ctrl+Q`, as in gvim.

**Right-click copies or pastes**, as in Windows Terminal: with a selection on
screen it copies it and clears it, otherwise it pastes — copied files as their
paths while *Paste Copied Files as Paths* is on, text as `Ctrl+V` does,
and an image alone as the empty paste that tells OpenCode to attach it. It does
so inside Claude Code, OpenCode and vim as well, which never see the click.
`Shift`+right-click passes the click on to the program instead — on macOS;
elsewhere xterm keeps a Shift-click for selecting, so there it does nothing.
On by default on Windows; Settings ▸ Terminal ▸ *Right Click* turns it on
(*Copy or Paste*) or off (*Default*) on any platform.

**Changing a shortcut.** Settings ▸ Keyboard Shortcuts lists every command,
records the chord you press, and unbinds or resets one per row. Conflicts are
reported rather than resolved: two commands on one chord is called out, not
silently decided by which came first. What you change follows through to the
menus — the native menu bar on macOS and the ☰ menu on Windows and Linux both
print the key that actually runs the command, and the command palette shows it
too.

One thing rebinding will not do is take a control character away from the
shell. Bind something to `Ctrl+D` and the command runs from the keyboard, but
no menu item registers it as an accelerator — the window resolves its
accelerators before the terminal ever sees the key, so registering `Ctrl+D`
would cost every pane in the app its EOF. The menu shows that row without a
shortcut.

**Shortcuts yield to the shell, with a few exceptions.** A chord the terminal
needs goes to the terminal: with a pane focused, `Ctrl+D` is EOF, `Ctrl+K`
kills to end of line, `Ctrl+C` interrupts (on Windows, unless text is selected
— then it copies), `Ctrl+R` is reverse-i-search, and the app does nothing. The
same chord elsewhere in the window does what the table says.

The exceptions are the shortcuts that would be useless if they stopped working
whenever a terminal had focus — which is this app's resting state. The app
claims these ahead of xterm:

- the side-bar toggles, `⌘B` / `Ctrl+B` and `⌥⌘B` / `Ctrl+Alt+B`; otherwise
  xterm turned `Ctrl+B` into `^B` and the shortcut the menu advertises did
  nothing at all
- find, `⌘F` / `Ctrl+F`
- the zoom keys, which are punctuation and a digit and cost the shell nothing
- pane zoom, `⌘⇧Enter` / `Ctrl+Shift+Enter`. xterm sends `Ctrl+Shift+Enter` as
  a plain `Enter`, so a shell gives nothing up; a program that turned on
  *modifyOtherKeys* (OpenCode, see below) would have received it as a key of
  its own off macOS, and binds nothing to it. Inside the editor `⌘⇧Enter` stays
  Monaco's *Insert Line Above*
- the tab keys, `Ctrl+PageUp` / `Ctrl+PageDown` everywhere and `⌘⇧[` / `⌘⇧]`
  and `⌘1` … `⌘9` on macOS. They take vim's own `Ctrl+PageUp` /
  `Ctrl+PageDown` tab-page keys (see [Switching tabs](#switching-tabs))
- Reopen Closed Terminal, `⌘⇧T` / `Ctrl+Shift+T`. xterm sends nothing for
  `Ctrl+Shift+T`, so a shell gives nothing up, and `Ctrl+T` stays its own
- the recent-terminals switcher, `Ctrl+Tab` / `Ctrl+Shift+Tab` on every
  platform. xterm would send them as a plain `Tab` and `Shift+Tab`, which
  still reach the shell, so it gives nothing up

VS Code makes the same trades with the same keys. Two of them do take something
away on Windows and Linux, where `⌘` is `Ctrl`: **`Ctrl+B` will not reach tmux**
(rebind tmux's prefix, or rebind the toggle) and **`Ctrl+F` no longer moves the
cursor forward in readline** (the arrow keys still do). Both rows are rebindable
in Settings ▸ Keyboard Shortcuts. On macOS nothing is given up — `⌘` never
reaches the pty. The tab keys `Ctrl+PageUp` / `Ctrl+PageDown` are the one
trade on every platform, macOS included: they no longer reach vim as its
tab-page keys. Everything else in the table above is left to the shell.

**`Shift+Enter` for a newline in OpenCode.** A program that turns on xterm's
*modifyOtherKeys*, as OpenCode does, gets `Shift+Enter` and `Ctrl+Enter` as
keys of their own (`CSI 27;2;13~`, `CSI 27;5;13~`), so they insert a newline
there instead of submitting. Where nothing asked for that or for the kitty
keyboard protocol (below) — a shell — they are plain `Enter`, as before.
`⌥Enter` / `Alt+Enter` sends `Esc Enter` to a program that did not turn the
kitty keyboard protocol on.

**`Shift+Enter` for a newline in Claude Code: the kitty keyboard protocol.**
Claude Code asks the terminal, as it starts, whether it has the kitty
keyboard protocol, and its documentation says a terminal that has it needs
no setup (Claude Code 2.1.269 or later). xterm.js, which draws NexTerm's
terminals, has the protocol only in a beta, so NexTerm answers the question
itself and implements the protocol's first level, "disambiguate escape
codes", and no other. A program that turns it on gets `Shift+Enter` as
`CSI 13;2u`, `Ctrl+Enter` as `CSI 13;5u`, `Alt+Enter` as `CSI 13;3u`,
`Shift+Tab` as `CSI 9;2u`, `Esc` as `CSI 27u`, and `Ctrl` or `Alt` with a
letter, digit, Space or punctuation key as `CSI <key>;<modifiers>u` — so
`Ctrl+C` reaches it as `CSI 99;5u`, not `0x03`, which such a program reads
as its interrupt. Plain `Enter`, `Tab` and `Backspace` are sent as before,
and so is every other key: text, arrows, F-keys, `Home`, `End`, the keypad.
Asked which levels are on, NexTerm names only that first level, and only
while it is on, whatever the program asked for, so the program can tell
what it got.

- **Only while the program that asked is in charge.** The normal screen and
  the full-screen one each keep their own stack of what programs turned on,
  16 deep. It is emptied when a program leaves its full-screen view, on
  `reset`, at every shell prompt (where the shell marks its prompts: cmd,
  PowerShell, zsh, bash, Git Bash) and when a new shell starts in the
  terminal, so a program killed before it turned the protocol off does not
  leave the shell getting `CSI 99;5u` for `Ctrl+C`. In a shell without
  prompt marks (fish, sh, WSL, ssh) a program that dies that way on the
  normal screen leaves it on until `reset`.
- **Keys that stay as they were**, whatever was turned on: every key while
  a password prompt is up; a key an input method is composing, and under
  the Korean input source `Ctrl+C` is still `0x03`; a key with `⌘`; `AltGr`
  chords; and on macOS, while *Use Option as Meta* is off, every `⌥` chord,
  so `⌥` still types its characters and `⌥Enter` stays `Esc Enter`.
- **Beside modifyOtherKeys.** A program may turn both on, as Claude Code
  may; then the kitty keys win for the keys they cover, and modifyOtherKeys
  keeps the rest. The macOS text-editing keys leave such a program its own
  keys, as they leave one with modifyOtherKeys. `nexterm-cli send --keys`
  sends what the keyboard would.
- **Turn it off** with Settings ▸ Terminal ▸ *Kitty Keyboard Protocol* (on
  by default): the question goes unanswered again and keys are sent as
  before, at once, in every terminal. If one of the checks below goes wrong
  for you, this is the way back.

Not verified, and not claimed: which levels Claude Code and OpenCode turn
on, and so which keys they read this way; and whether Windows' own console
layer (ConPTY), which sits between NexTerm and every Windows program, passes
the question, the answer and these keys through (Windows Terminal ships a
ConPTY of its own). These checks still need a person, and none has been
made yet:

- **H1** — Claude Code 2.1.269 or later in NexTerm on macOS: `Shift+Enter`
  inserts a newline, `Enter` sends, and `Ctrl+C` and `Esc` do what they do
  in Claude Code.
- **H2** — OpenCode: `Shift+Enter` is still a newline and `Enter` still
  sends.
- **H3** — after `kill -9` of a running Claude Code, `Ctrl+C` interrupts
  `sleep 10` at the shell prompt that follows.
- **H4** — H1 again on Windows, through ConPTY
  ([WINDOWS_VERIFICATION.md](WINDOWS_VERIFICATION.md) V68).
- **H5** — typing Korean into Claude Code works as it did.

The checks for Send to Agent (H6, H7) are in
[Send a file or a selection to an agent](#send-a-file-or-a-selection-to-an-agent).

Packaged builds also refuse the reload chords (`F5`, `Ctrl+Shift+R`, `⌘R`).
Reloading restarts the frontend, and start-up reaps every terminal the backend
is holding, so a stray reload would kill every running shell. Development
builds still reload, because that is the point of them.

## Platform notes

### macOS

- The window keeps its traffic lights and the system menu bar, and the menu
  shows the key that actually runs each command.
- Builds are for Apple Silicon and unsigned: the first launch needs
  right-click → Open (see [Install](#install)).
- `⌘` never reaches the shell, so no shortcut takes a key away from a terminal.
  The four [text-editing keys](#macos-text-editing-keys) (`⌘←`, `⌘→`,
  `⌘Backspace`, `⌘Delete`) are sent as the shell's own `Ctrl+A`, `Ctrl+E`,
  `Ctrl+U` and `Ctrl+K` unless that setting is off.
- A lock marks a password prompt ([Safety nets](#safety-nets)).
- Quitting with `⌘Q`, the Dock or a logout does not wait for the last output
  to be saved ([Output after a restart](#output-after-a-restart)).
- *Keep the Computer Awake While an Agent Works* runs `caffeinate -i` tied to
  NexTerm's process, so it ends with NexTerm; `pmset -g assertions` lists it
  while it holds.

### Windows

**Built for Windows' ConPTY.** The backend answers ConPTY's start-up cursor
query (without it `cmd.exe` shows no prompt), and tells xterm.js the Windows
build so a pane that is resized — a split, a maximised window — is not
re-wrapped twice and does not lose lines.

- `Ctrl+C` copies while text is selected, and a right-click copies or pastes,
  as in Windows Terminal ([Keyboard shortcuts](#keyboard-shortcuts)).
- NexTerm keeps `Ctrl+B` (side bar) and `Ctrl+F` (find) for itself, so tmux's
  default prefix and readline's forward-char need another key.
- Desktop notifications need the installed app, not the portable one
  ([Notifications from programs](#notifications-from-programs)).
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
  them ([Working in a terminal](#working-in-a-terminal);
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
  Notification* another key in Settings ▸ Keyboard Shortcuts.
- Desktop notifications need a running notification service.
- A lock marks a password prompt, as on macOS.
- Files copied in a file manager paste as their paths only from the X11
  file list (`text/uri-list`); under Wayland only through XWayland. Not
  tried on Linux yet ([Working in a terminal](#working-in-a-terminal)).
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
  ([Reporting a problem](#reporting-a-problem-copy-diagnostics)).

## Reporting a problem: Copy Diagnostics

When something goes wrong, run *Copy Diagnostics* in the command palette
(`⌘⇧P`; it is always listed). It puts a report of the recent problems and
the app's facts on the clipboard, masked, for you to paste into a bug
report. A toast says "Diagnostics copied (3 problems, masked) — paste it
into your report". If the clipboard refuses, an error starting
"Not copied: " says so and stays. The report is plain text and nothing is
sent anywhere: read it before you share it.

**Where the problems come from.** NexTerm keeps two lists of problems in
memory, from the moment it starts. There is no setting; it is always on.

- The native side's: every problem or warning it prints (a config folder it
  cannot find, a window that would not close, scrollback or agent history it
  could not save or read, a folder it could not watch or remember,
  `nexterm-cli` not on the PATH, keep-awake failing on Windows), kept as a
  fixed sentence written for that place in the code, which says what went
  wrong and carries none of the line's data (no folder, path or reason);
  standard error still prints the line as before. And any panic of the
  native side: where it happened (file, line and column) and, when the
  panic's text is fixed in the source (`panic!("…")`), that text, with
  quoted parts written `<text>`, cut to 200 characters; a panic whose text
  was built from data (most are) is kept as
  `(formatted message withheld)`. Standard error still shows it whole.
- The page's: uncaught errors and unhandled promise rejections, the first
  words of every error or warning NexTerm itself writes to the console, the
  fact that a library wrote one, every error toast, and an error that
  stopped the window drawing, with its component stack. An error is kept by its name, its code and where it
  happened, never by its message.

**How a message is written.** A recorded message is cut down to what cannot
carry your data, before it is masked:

- an uncaught error, a rejected promise and the error that stopped the
  window drawing keep the error's name, its code when it looks like one,
  and where it happened, never its message: `Uncaught TypeError at
  index-abc.js:12:34`, `Unhandled rejection: Error ENOENT at
  index-abc.js:10:5`. A promise rejected with text keeps only its length,
  `Unhandled rejection (text, 24 chars)`. The stack keeps its frames, each
  script as its file name with line and column, never the first line, which
  repeats the message;
- a console line of NexTerm's own keeps only its first words. They start
  with fixed words of NexTerm's (`[Terminal] `, `[EditorStore] `, …) and
  hold nothing of yours. Values after them are dropped, except an error's
  name and code (`[Error ENOENT]`), never its message;
- a console line a library writes (the editor, React, …) is kept only as
  `console warning from a library (text withheld)` or `console error from
  a library (text withheld)`, with the name and code of an error logged
  with it, whatever the line says. A library's words can name a folder or a
  file in a way no rule can cut out. The one exception is xterm's parser
  error, kept by its own fixed words `xterm.js: Parsing error:`;
- an error toast is the fixed words `error toast`, never its text (a toast
  can name a tab, a file or a folder);
- as a second guard, in what is kept, a path (`/…`, `~/…`, `~name/…`,
  `./…`, `../…`, `C:\…`, `C:/…`, `\\server\…`, `\\?\…`, also right after
  `<`, `>` or `|`, and `user@host:path`) is written `<path>`, a link of any
  kind (`https://…`, `file://…`) `<url>`, an e-mail address `<email>`, an
  IP address `<ip>`,
  and text in quotes (`'…'`, `"…"`, `` `…` ``, `“…”`, `‘…’`, `«…»`, `‹…›`,
  `「…」`, `『…』`, `„…“`) `<text>`. A quote that opens at the start of a word
  and never closes runs to the end; an apostrophe inside a word (`Bob's`)
  is not a quote. The control API's address, a socket path or a
  `\\.\pipe\…` name, is written `<path>` as well;
- wherever a message is cut short, the word the cut lands in is left out,
  so the start of a key or a name never stays behind.

Each list keeps the last 200 problems and at most 64 KiB of text. A message
is cut at 1 KiB and a page stack at 8 lines. The same problem twice in a row
is one entry with a count, so a flood of one warning costs one entry. Older
entries drop out, and the report says how many did.

**What the report holds**, in this order:

- four first lines saying what is masked, what each kind of problem keeps
  (as above), and what is never included, then when the report was made;
- *App*: the version, a release or debug build, how long the page has been
  running, and whether the native side answered. If it does not answer
  within 5 seconds, the report still comes, with the page's part alone and
  "Backend facts: unavailable" saying why in fixed words ("the backend
  refused the request", "the backend did not answer within 5 s");
- *System*: the OS's name, version and build, the architecture, the kernel
  release where there is one, the web view's engine as its user agent names
  it (`Webview: WebKit 605.1.15`, `Webview: WebView2 (Edge 131.0.…)`) and,
  after `, version`, the version the runtime itself reports, the page's
  language and the display's pixel ratio. On macOS the user agent's WebKit
  number never changes, so there the real version is the `, version …`
  part;
- *Terminals*: how many terminals and groups, then one line per terminal
  (`T1`, `T2`, … up to 100) with its shell's kind and file name, how it is
  drawn (WebGL or DOM, a lost WebGL context, released while hidden, on
  screen, GPU failures) and its agent as the report prints it:
  `agent claude`, `agent opencode` or `agent none`;
- *Settings that differ from the defaults*: switches, numbers, choices, a
  built-in theme and the font family (cut to 100 characters) are shown. The
  others say only that they changed, or give a count: your own commands,
  the default folder, the external editor command, an imported theme (its
  name withheld), key bindings (how many, and for which commands, never the
  keys) and the default shell (its kind and file name only). A setting added
  in a later version is withheld until someone decides it may be shown;
- *IME trace*: on or off, and how many entries. The trace itself is never
  in it; that is *Copy IME Trace* ([Troubleshooting](#troubleshooting));
- *Backend problems* and *Page problems*, oldest first: the time, level,
  area, repeat count, message and stack.

The report is at most 64 KiB. To fit, the oldest problems are left out, and
the report says how many.

**What is never in it:** what a terminal shows or has printed, what you
typed, the clipboard, environment values, file contents, your folders (a
terminal's working directory included), tab titles, session and tab ids,
the command lines you set up (startup, template, project and agent
commands), the message of any error, and the text of a line a library
wrote to the console. These are kept out by how the report is built, not
by masking. A terminal is `T1`, `T2`, …, and a warning that would carry one
of your command lines, a folder or a tab title is recorded in fixed words
(the developer console still shows it whole). NexTerm's own lines name no
folder, and a library's line is kept only as the fixed words above.

**What is masked**, everywhere in the report, in this order:

1. text shaped like a credential (a token, a key, a password, a PEM block),
   as in saved scrollback: `[hidden]`. The report adds rules of its own:
   the value after a name with SECRET, TOKEN, PASSWORD, PASSWD, PASS,
   API_KEY, AUTH, CREDENTIAL or PRIVATE in it (`NAME=value`,
   `NAME: value`), however short; 32 or more hex digits; and 40 or more
   base64 characters with capitals, small letters and digits in them. Words,
   version numbers and short commit hashes stay;
2. your home folder, in any case and in every spelling (`/Users/you`,
   `C:\Users\you`, `C:/Users/you`, `\\?\C:\Users\you`, %-escaped, its 8.3
   short name): `~`;
3. any other user's home: `/home/<user>/…`, `C:\Users\<user>\…`. On
   Windows the name runs to the next `\`, spaces included, so
   `C:\Users\Bob Smith\x` is `C:\Users\<user>\x`;
4. the computer's name, its `.local` form and its first part: `<host>`;
5. your user name, as a whole word, when it has 3 characters or more, and
   its 8.3 form: `<user>`. Masking ignores case, so it hides too much rather
   than too little;
6. control characters: `\u` escapes, so pasting the report into a terminal
   cannot drive it.

**Memory only.** Nothing is written to disk, and nothing is sent: the report
goes to the clipboard, and only when you ask. Quitting NexTerm empties both
lists, so copy the report before you quit or restart. A problem in the first
moment of the page's start, before its recording begins, is not in it.

**When the window stops drawing.** If an error stops NexTerm drawing its
window, an error screen takes its place: "NexTerm stopped drawing this
window after an error", the error's name and message (masked, on one line,
no stack; on your screen only, since the report keeps the error's name and
place, not its message), and a *Copy Diagnostics* button whose result is
said beside it.
There is no reload button, by design: a reload would empty the page's list
before you copied it, and would end every running terminal (see the note on
reloading under [Keyboard shortcuts](#keyboard-shortcuts)). Copy the report,
then quit and reopen NexTerm.

**On Linux, paste before you quit.** The clipboard there is served by the
program that copied, so when NexTerm quits the report goes with it, unless a
clipboard manager kept a copy. NexTerm writes it through X11, and under
Wayland through XWayland.

**A crash that ends NexTerm** takes both lists with it. The operating system
keeps its own report of the crash; attach it next to NexTerm's, after
reading it, since NexTerm does not mask it:

- macOS: Console ▸ *Crash Reports*, or the files named after NexTerm in
  `~/Library/Logs/DiagnosticReports/`;
- Windows: Event Viewer ▸ Windows Logs ▸ *Application* (an *Application
  Error* entry for `NexTerm.exe`), or Reliability Monitor (`perfmon /rel`);
- Linux: `coredumpctl list` where systemd-coredump catches crashes, or
  `/var/crash/` where apport does (Ubuntu).

The suites check the two lists, the masking and the report (`cargo test`
diagnostics, including a child process with the real panic hook and a
folder with a space in its name that cannot be watched;
`diagnostics_backend_sites`, which pins every native site's fixed sentence,
`diagnostics_capture`, `diagnostics_masking`, `diagnostics_report`,
`diagnostics_fail_closed`, with the quote, path, address and cut cases,
an error rejected with a command line in its message, a library's console
lines naming folders, and the backend's refusal, and
`diagnostics_console_sites`, which lists every console warning and error
of the page and fails on a new one nobody classified, on the console
reached under another name, or on a head of NexTerm's own lines that is
missing from the list the page keeps, or no longer used), the palette command
on the mock bridge (`commandPalette` TC-PAL-10 to TC-PAL-12,
`palette_mounted` PM-22) and the error screen mounted with real React
(`diagnostics_error_boundary` EB-01 to EB-04). None runs the app, its web
view or a real clipboard, so that needs a person, and none has checked it
yet (Windows: [WINDOWS_VERIFICATION.md](WINDOWS_VERIFICATION.md) V85):

- **H33** — in the app on macOS (WKWebView): open a folder under your home
  with a name you will recognise, then another folder, rename the first in
  Finder, and open it from *Open Recent* (`⌥⌘O`): it is refused, with no
  toast, and leaves the list. Rename a terminal's tab to a word you will
  recognise, make that terminal read-only (*Terminal: Toggle Read-Only* in
  the command palette), click into it and type a letter: an error toast
  says it was not typed, naming the tab. Run *Copy Diagnostics*: the toast
  counts the problems. Paste the report into a text editor. It has the App,
  System and Terminals sections, with macOS's version and build, a
  `Webview:` line whose real version is its `, version …` part, and one
  line per terminal naming its renderer (not "renderer unknown"). Under
  Page problems the refusal is the entry
  `[console] [EditorStore] Could not open a folder:`, with nothing of the
  folder after it, and the read-only notice is the entry
  `[toast] error toast`. Read the first lines: they say what each kind of
  problem keeps. Every Backend problems entry is a whole sentence with no
  path in it, and no Page problems entry quotes an error's message. Every
  `[console]` entry starts with NexTerm's own fixed words (`[Terminal]`,
  `[EditorStore]`, …, and the unbracketed `Error executing palette item:`),
  with `xterm.js: Parsing error:`, or reads
  `console warning from a library (text withheld)` (or `error`). Search
  the text for the folder's old and new names, the tab's word, your user
  name, your home folder and the Mac's name (System Settings ▸ General ▸
  Sharing): none is found. **Not performed yet.**
- **H34** — the Linux app, once in an X11 session and once under Wayland:
  H33's steps, with the folder renamed in the file manager. Paste the report
  before quitting: it is there, and masked. Copy it again, quit NexTerm, and
  paste: write down whether it is still there, and whether a clipboard
  manager was running. **Not performed yet.**

## Troubleshooting

**Something went wrong and you want to report it.** Run *Copy Diagnostics*
in the command palette and paste the report into your bug report — see
[Reporting a problem](#reporting-a-problem-copy-diagnostics).

**macOS will not open NexTerm.** The build is unsigned. Right-click the app →
*Open* once, or run `xattr -dr com.apple.quarantine /Applications/NexTerm.app`.

**OpenCode or Claude Code never notifies.** Neither does until you turn it on
— see [Notifications from programs](#notifications-from-programs).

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
Unread Notification* to another key in Settings ▸ Keyboard Shortcuts.

**tmux's `Ctrl+B`, or readline's `Ctrl+F`, does not reach the shell (Windows,
Linux).** NexTerm uses them for the side bar and for find. Rebind either row in
Settings ▸ Keyboard Shortcuts, or tmux's prefix.

**`Ctrl+D` closed my shell instead of splitting (Windows, Linux).** `Ctrl+D` is
the shell's end of input; split right is `Ctrl+Alt+D` there.

**Text inside vim, htop or tmux will not select.** A full-screen program that
asked for the mouse gets it. Hold `Shift` while dragging (on macOS `⌥` works
too), or turn off *Mouse Reporting in Full-Screen Apps*.

**Oh My Zsh still asks to update in a terminal NexTerm types into, and the
first character goes missing.** Your `.zshrc` sets
`zstyle ':omz:update' mode prompt`, which Oh My Zsh obeys over
`DISABLE_AUTO_UPDATE`. Change it to `reminder` (or `auto`, or `disabled`),
or remove the line; see [Safety nets](#safety-nets).

**A pasted command asked before it ran.** On purpose: a program that did not
ask for bracketed paste — cmd never does — would run each line as it arrives.
Settings ▸ Terminal ▸ *Multi-Line Paste Warning* sets when it asks.

**`nexterm-cli` says NexTerm is not running (exit 5).** The control setting is
off, the terminal was started while it was off (restart that terminal), or
NexTerm is busy — try again. See
[Control NexTerm from a terminal](#control-nexterm-from-a-terminal).

**`nexterm-cli send` is refused.** Typing into and reading terminals is off
until you turn it on, and it never types into a password prompt, into a
program running as another user or elevated, or into a terminal you have not
opened since NexTerm started.

**In Git Bash, an argument starting with `/` becomes a Windows path.** MSYS
rewrites it. Prefix the command with `MSYS_NO_PATHCONV=1`.

**Restored output shows something private.** Only strings shaped like
credentials are hidden. Settings ▸ Terminal ▸ *Clear Saved Scrollback* deletes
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
eight expected assets are present and non-empty, uploads them, reads them back from
the API to confirm the sizes match, and only then makes the release visible.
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
