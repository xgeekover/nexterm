# Knowing what every terminal is doing

[← NexTerm README](../../README.md#contents) · [User guide](../../README.md#using-nexterm)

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
said about a quick one; the threshold is Settings ▸ Agents & Notifications ▸ Notifications ▸ *Notify After*,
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
Agents & Notifications ▸ Notifications ▸ *Notify When an Agent Is Done*, and 0 turns it off.

**Claude Code's own status report (OSC 7501).** Claude Code 2.1.295 and
later ask the terminal, as they start, whether it reads their status
reports (OSC 7501, the Program Status channel). NexTerm answers, and
Claude Code then says itself when it is working, when it is blocked and
when its turn is done or ended with an error. While it does, it no longer
puts its status mark (◐ ✳) in front of the title, and NexTerm reads the
title only for the conversation's name. Settings ▸ Agents & Notifications ▸ Notifications ▸ *Read Agent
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
  see it too (see [Control NexTerm from a terminal](control-nexterm-from-a-terminal.md#control-nexterm-from-a-terminal)).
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
  on Windows, [WINDOWS_VERIFICATION.md](../../WINDOWS_VERIFICATION.md) V76).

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
  [WINDOWS_VERIFICATION.md](../../WINDOWS_VERIFICATION.md) V77).

## Notifications from programs

A program can ask its terminal to tell you something: OpenCode when a session
is done, needs permission, has a question or fails; Claude Code when it needs
permission or is waiting for you. NexTerm understands the three ways programs
ask — OSC 9 (iTerm2's), OSC 99 (kitty's) and OSC 777 (Ghostty's) — and puts
what they say in the status bar's bell, unless it came from the terminal you
are typing into. While NexTerm is in the background it also shows a desktop
notification. Clicking the entry in the bell takes you to that terminal. One
terminal is heard at most once every two seconds and ten times a minute; the
rest is dropped. Settings ▸ Agents & Notifications ▸ Notifications ▸ *Notifications from Programs* turns it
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

## Which terminal wants you

Every entry in the status bar's bell belongs to a terminal, and stays unread
until you look at that terminal: it is the active one while the NexTerm window
has focus. While it is unread you can see it from anywhere:

- **An orange ring** around the pane that holds the terminal. It pulses unless
  motion is reduced (Settings ▸ Workbench ▸ Accessibility, or the operating system's own
  setting).
- **A count** on the terminal's tab, on its group's chip and on its rows in the
  TERMINALS side bar.
- **The bell's number** is how many entries are unread. Unread ones are bold,
  read ones are dimmed, and the bell turns red when an unread one is a failed
  command. *Mark all read* and *Clear all* are at the top of the list.

`⌘⇧U` (`Ctrl+Shift+U` on Windows and Linux) goes to the newest unread entry's
terminal, in whatever group or pane it is, and puts the cursor there.
*Go to Latest Unread Notification* and *Mark All Notifications Read* are in the
command palette too, and both can be given other keys in Settings ▸ Workbench ▸ Keyboard Shortcuts.
On Linux the input method (IBus) may take `Ctrl+Shift+U` for itself; bind
another key if it does nothing.

Four things make an entry: a long command finishing (see *Be told when
something finishes*), a Claude Code turn ending (see *Be told when Claude
Code is done*), a program's notification (above), and the terminal bell
— the `BEL` character a program prints, which Claude Code's *Terminal Bell*
channel sends. Repeated bells from one terminal add up in one entry, and a bell
is never a desktop notification. Settings ▸ Agents & Notifications ▸ Notifications ▸ *Terminal Bell* turns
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
Settings ▸ Agents & Notifications ▸ Notifications ▸ *Progress Bars* turns it off. To try it:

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

## The TERMINALS panel as a status board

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
Terminal ▸ Side Bar, lists waiting terminals first, then failed ones, then running ones,
in each pane and across groups. It only changes what is shown: turn it off and
your own order is back, and menu items that act on your order, such as *Close
Terminals to the Right*, are unavailable while it is on. The order holds still
while you aim: while the pointer is on a row, from a press until its click and
a possible double-click are done, while a menu from the list is open and while
you rename a row. A dot on the sort button says the list is waiting to
re-sort; moving the pointer off the rows or switching to another app lets it
catch up at once.

Settings ▸ Terminal ▸ Side Bar has *Show Folder*, *Show Git Branch*, *Show Agent and
Status*, *Show Last Notification* and *Show CPU and Memory*. With the last
four off, rows are one line again. *Show CPU and Memory* is off by default;
on, it measures each terminal's programs every 5 seconds (and once more
1 second after the first answer), only while the window is not minimised
and the TERMINALS panel or a tab's hover card is showing.

## CPU and memory of each terminal

Turn on Settings ▸ Terminal ▸ Side Bar ▸ *Show CPU and Memory* and each terminal's row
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
  [WINDOWS_VERIFICATION.md](../../WINDOWS_VERIFICATION.md) V73).
- **H10** — on Linux, the figures are plausible against `top` (AC-B8-H3).
- **H11** — with 20 terminals open, NexTerm's own CPU with *Show CPU and
  Memory* on and off differs by less than 1% of a core over 60 seconds
  (AC-B8-H4).

## Many terminals printing at once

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
[TEST_INFRA.md](../../TEST_INFRA.md).

**Several agents at full speed.** Four terminals flooding at once no
longer freeze the window or lose output: a terminal is read no faster than
it can be drawn, its output reaches the page in batches, and terminals you
are not typing in are drawn about 30 times a second. On a Mac, typing
beside three floods echoes within 0.2 s (p95) instead of 10 s.
