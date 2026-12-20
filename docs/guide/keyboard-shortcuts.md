# Keyboard shortcuts

[← NexTerm README](../../README.md#contents) · [User guide](../../README.md#using-nexterm)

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
| `⌃PageUp` / `⌃PageDown`, `⌘⇧[` / `⌘⇧]` | Previous / next tab of the active pane (`Ctrl+PageUp` / `Ctrl+PageDown` off macOS; see [Switching tabs](terminals-panes-and-groups.md#switching-tabs)) |
| `⌘1` … `⌘8` / `⌘9` | Tab 1 to 8 / the last tab of the active pane (macOS only) |
| `⌘⇧T` | Reopen the terminal closed last, as a new shell (`Ctrl+Shift+T` off macOS; see [Reopening a closed terminal](terminals-panes-and-groups.md#reopening-a-closed-terminal)) |
| `⌃Tab` / `⌃⇧Tab` | Switch to the terminal used before, across groups; hold `⌃` to walk the list (`Ctrl+Tab` / `Ctrl+Shift+Tab` everywhere; see [Recent tabs](terminals-panes-and-groups.md#recent-tabs-ctrltab)) |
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

*About NexTerm* (the version and the update date) and *Check for Updates…*
have no shortcut, and none can be set: neither is a row in Settings ▸ Workbench ▸ Keyboard Shortcuts. Open About from
Help ▸ About NexTerm (the ☰ menu on Windows and Linux; on macOS also NexTerm ▸
About NexTerm), from *About NexTerm* in the command palette, or by clicking the
version in the status bar; see
[The window at a glance](../../README.md#the-window-at-a-glance). Check for
Updates… is the second item of Help, after About NexTerm, and is also in the
command palette and the About window; see
[Updating NexTerm](updates.md#check-for-updates).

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
On by default on Windows; Settings ▸ Terminal ▸ Keyboard & Mouse ▸ *Right Click* turns it on
(*Copy or Paste*) or off (*Default*) on any platform.

**Changing a shortcut.** Settings ▸ Workbench ▸ Keyboard Shortcuts lists every command,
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
  `Ctrl+PageDown` tab-page keys (see [Switching tabs](terminals-panes-and-groups.md#switching-tabs))
- Reopen Closed Terminal, `⌘⇧T` / `Ctrl+Shift+T`. xterm sends nothing for
  `Ctrl+Shift+T`, so a shell gives nothing up, and `Ctrl+T` stays its own
- the recent-terminals switcher, `Ctrl+Tab` / `Ctrl+Shift+Tab` on every
  platform. xterm would send them as a plain `Tab` and `Shift+Tab`, which
  still reach the shell, so it gives nothing up

VS Code makes the same trades with the same keys. Two of them do take something
away on Windows and Linux, where `⌘` is `Ctrl`: **`Ctrl+B` will not reach tmux**
(rebind tmux's prefix, or rebind the toggle) and **`Ctrl+F` no longer moves the
cursor forward in readline** (the arrow keys still do). Both rows are rebindable
in Settings ▸ Workbench ▸ Keyboard Shortcuts. On macOS nothing is given up — `⌘` never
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
- **Turn it off** with Settings ▸ Terminal ▸ Keyboard & Mouse ▸ *Kitty Keyboard Protocol* (on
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
  ([WINDOWS_VERIFICATION.md](../../WINDOWS_VERIFICATION.md) V68).
- **H5** — typing Korean into Claude Code works as it did.

The checks for Send to Agent (H6, H7) are in
[Send a file or a selection to an agent](coding-agents.md#send-a-file-or-a-selection-to-an-agent).

Packaged builds also refuse the reload chords (`F5`, `Ctrl+Shift+R`, `⌘R`).
Reloading restarts the frontend, and start-up reaps every terminal the backend
is holding, so a stray reload would kill every running shell. Development
builds still reload, because that is the point of them.
