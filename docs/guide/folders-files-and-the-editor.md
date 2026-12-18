# Folders, files and the editor

[← NexTerm README](../../README.md#contents) · [User guide](../../README.md#using-nexterm)

**Open a folder.** NexTerm starts with no folder, like VS Code. Click *Open
Folder* in the Explorer, or ☰ → File → *Open Folder…*. The Explorer, the title
bar and new terminals then follow that folder; until one is open, terminals
start in your home directory.

**Go back to a folder you had open.** `⌥⌘O`, File → *Open Recent…*, or the
list the Explorer shows when nothing is open. A folder that has since been
moved or deleted is refused by the backend and drops out of the list rather
than staying as a row that fails every time it is clicked.

## Editors and terminals in one layout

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

## Moving editors

Drag a file tab onto the left, right, top or bottom edge of any pane — a
terminal included — to split there, or onto another editor pane's strip to move
it in. A terminal tab can be dragged onto the edge of an editor pane the same
way. Across kinds only the edges are offered: dropping on the other kind's
strip or middle changes nothing. Drop a file tab on another group's chip to move
it to that group. "Move Editor to New Pane Right/Down" (a file tab's right-click
menu, or the command palette) splits the file out beside its pane. Moving a file
keeps its text, undo history and caret; moving a terminal keeps its program and
scrollback.

## Image and Markdown previews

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
in Settings ▸ Workbench ▸ Keyboard Shortcuts, and the palette then shows it. Opening it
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
  [WINDOWS_VERIFICATION.md](../../WINDOWS_VERIFICATION.md) V75).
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

## Restoring the layout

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
stays; on macOS it goes to the Trash. Settings ▸ Editor ▸ Files ▸ *Enable Trash* turns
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
Settings ▸ Editor ▸ Files ▸ *External Editor* to a program and its arguments, for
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
