# Terminals, panes and groups

[← NexTerm README](../../README.md#contents) · [User guide](../../README.md#using-nexterm)

**Open a terminal.** The window starts as one group holding one terminal.
`` ⌃⇧` `` adds a tab to the current group; the `+` in the tab bar does the same.

**Pick a shell per terminal.** Right-click a group in the TERMINALS panel →
*New Terminal With ▸* lists the shells this machine actually has — found on the
real box rather than guessed, so it names Git Bash and WSL when they are there
and does not offer PowerShell 7 when they are not. Terminals in one window may
differ, the status bar names the one you are looking at, and *Duplicate* keeps
a terminal's shell as well as its directory. Settings ▸ Terminal ▸ Shell & Splits ▸ *Default
Shell* picks what a plain new terminal opens, and still takes a typed path.

**Split.** Use the split buttons in the panel header, `⌘D` (right) / `⌘⇧D`
(down) — `Ctrl+Alt+D` / `Ctrl+Shift+D` on Windows and Linux — or drag a tab
onto the left, right, top or bottom quarter of any pane. While dragging, the
target quarter lights up so you can see where it will land before you let go;
drop the tab in the middle of a pane to move it into that pane instead. Splits
nest arbitrarily and every divider is draggable, and where you drag a divider
is where it stays — across a group switch and across a restart. A split carries
on from the terminal being split: it opens in that terminal's current folder,
in the same shell — a Git Bash split stays Git Bash, in the same directory.
Settings ▸ Terminal ▸ Shell & Splits ▸ *Split Directory* makes splits start like any new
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
Settings ▸ Terminal ▸ Shell & Splits ▸ *Equal Splits* does it on every new split. *Swap Pane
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

**Hide a lone tab strip.** With Settings ▸ Terminal ▸ Shell & Splits ▸ *Hide the Tab Strip of a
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
340 MB*, see [CPU and memory of each terminal](knowing-what-every-terminal-is-doing.md#cpu-and-memory-of-each-terminal)),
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

## Switching tabs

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
Settings ▸ Workbench ▸ Keyboard Shortcuts.

**Why there is no Go to Tab chord on Windows and Linux.** The obvious
candidates already mean something there. `Alt+1` … `Alt+9` is readline's
digit argument (`Esc 1` … `Esc 9`) in bash and zsh, and switches windows in
irssi and weechat. `Ctrl+Alt+` a digit is `AltGr` on Windows keyboard layouts,
which type characters with it: on a German layout `AltGr+7` … `AltGr+0` type
`{ [ ] }`. The `⌘` defaults do not carry over to the Windows or Super key,
which the desktop mostly keeps for itself: `Win+1` opens the first taskbar
app. Any of these can still be bound to Go to Tab 1 … 8 or Go to Last Tab in
Settings ▸ Workbench ▸ Keyboard Shortcuts, and a chord you record with the Windows key
works.

## Reopening a closed terminal

`⌘⇧T` on macOS, `Ctrl+Shift+T` on Windows and Linux (*Reopen Closed
Terminal*), brings back the terminal you closed last. Press it again for the
one before, up to the last 10, newest first. It counts every terminal you
close: a tab's ✕ or *Close Terminal*, *Close Others in Pane* and *Close
Terminals to the Right*, *Close Pane*, and *Close Group*. Closing a pane or a group brings
its terminals back one per press, in their old tab order.

**`Ctrl+Shift+T` is not New Tab here.** In GNOME Terminal, Konsole and Windows
Terminal `Ctrl+Shift+T` opens a new tab. In NexTerm it reopens the terminal you
closed last, as it does in the browsers and VS Code. If your fingers expect a
new tab, rebind *Reopen Closed Terminal* in Settings ▸ Workbench ▸ Keyboard Shortcuts.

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
shell's. The command has no menu entry, and Settings ▸ Workbench ▸ Keyboard Shortcuts can
rebind it.

## Recent tabs (Ctrl+Tab)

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
(Backwards)*) have no menu entry. Settings ▸ Workbench ▸ Keyboard Shortcuts can rebind
them; with a chord like `Alt+Q`, letting go of `Alt` picks the terminal.
