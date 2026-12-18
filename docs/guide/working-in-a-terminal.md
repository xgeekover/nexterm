# Working in a terminal

[← NexTerm README](../../README.md#contents) · [User guide](../../README.md#using-nexterm)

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
[WINDOWS_VERIFICATION.md](../../WINDOWS_VERIFICATION.md) V86):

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
the clipboard the moment you let go (Settings ▸ Terminal ▸ Clipboard ▸ *Copy on Select*
turns that off). This works inside Claude Code too: a program writing into the
scrollback never gets the mouse, even when it asks for it, so a drag there
selects. A **full-screen** program — vim, htop, tmux, `less --mouse`, anything
on the alternate screen — does get the mouse when it asks; hold **Shift** while
dragging to select inside it anyway (on macOS **⌥** works too). *Mouse
Reporting in Full-Screen Apps* in the same section takes the mouse away from
every program. Paste with `⌘V` on macOS, `Ctrl+V` on Windows — see the table in
[Keyboard shortcuts](keyboard-shortcuts.md#keyboard-shortcuts). A program that asked for bracketed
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
Terminal ▸ Clipboard ▸ *Copy Context Lines* (1 to 10000), and the menu names it. Very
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
like vim or htop. Settings ▸ Terminal ▸ Scrollback ▸ *Sticky Command Header* turns it off —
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
given other keys in Settings ▸ Workbench ▸ Keyboard Shortcuts. A mark comes from the "a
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
and the scrollbar and has its marks. Settings ▸ Agents & Notifications ▸ Agents ▸ *Claude Code on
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
first appeared. Settings ▸ Terminal ▸ Scrollback ▸ *Prompt Marks on Scrollbar* turns both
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
([WINDOWS_VERIFICATION.md](../../WINDOWS_VERIFICATION.md) V80).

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
Terminal ▸ Clipboard ▸ *Paste Copied Files as Paths* is **on by default**. With it off,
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
  ([WINDOWS_VERIFICATION.md](../../WINDOWS_VERIFICATION.md) V79). WebKitGTK has not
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
  [WINDOWS_VERIFICATION.md](../../WINDOWS_VERIFICATION.md) V80).
- **H26** — the macOS app (WKWebView), a zsh terminal. Copy in Finder one
  file; then three at once, one with a space in its name and one with a
  Hangul name (`한글 파일.txt`); then a folder. Paste each with `⌘V`, with
  *Edit ▸ Paste* and with a right-click (Settings ▸ Terminal ▸ Keyboard & Mouse ▸ *Right Click*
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
  [WINDOWS_VERIFICATION.md](../../WINDOWS_VERIFICATION.md) V79).

## macOS text-editing keys

On macOS the keys that move and delete in every text field work at a shell
prompt too. Settings ▸ Terminal ▸ Keyboard & Mouse ▸ *macOS Text-Editing Keys* is **on by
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
  [Keyboard shortcuts](keyboard-shortcuts.md#keyboard-shortcuts)): it reads its keys itself.
- **At a password prompt only `⌘Backspace` works.** While the lock shows
  ([Safety nets](safety-nets.md#safety-nets)), `⌘Backspace` sends `Ctrl+U`, which the
  terminal itself reads as "erase the line" and so clears what was typed of
  the password. `⌘←`, `⌘→` and `⌘Delete` are left alone there, because their
  control characters would become part of the password.

Turn the setting off to give all four back to the terminal as before (xterm
sends nothing for `⌘←` and `⌘→`). Windows and Linux are unchanged: there is
no `⌘`, and `Ctrl+←` / `Ctrl+→` still move a word.

## Option as Meta

On macOS, Settings ▸ Terminal ▸ Keyboard & Mouse ▸ *Use Option as Meta* makes `⌥` act as the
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

## Programs setting the clipboard (OSC 52)

tmux, vim, Neovim and a shell over ssh can copy text to your clipboard by
printing an OSC 52 sequence: the program cannot reach the clipboard of the
machine you sit at, and the terminal can. Settings ▸ Terminal ▸ Clipboard ▸ *Let Programs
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
