# Safety nets

[← NexTerm README](../../README.md#contents) · [User guide](../../README.md#using-nexterm)

Three guards are described where they belong: file commands stay inside the
open folder and Delete goes to the Trash
([Folders, files and the editor](folders-files-and-the-editor.md#folders-files-and-the-editor)), secret-looking
strings are hidden before output is saved
([Output after a restart](sessions-what-comes-back.md#output-after-a-restart)), and packaged builds refuse
the reload keys, which would end every shell
([Keyboard shortcuts](keyboard-shortcuts.md#keyboard-shortcuts)). The rest are here.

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
  box. Give it one in Settings ▸ Workbench ▸ Keyboard Shortcuts and that key works inside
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
Terminal ▸ Clipboard ▸ *Multi-Line Paste Warning*: Auto, Always or Never.

**cmd's "Terminate batch job (Y/N)?" is answered for you.** OpenCode runs in
cmd through `opencode.cmd`, so Ctrl+C out of it makes cmd ask that question,
and a second Ctrl+C at it can end cmd itself. In a cmd terminal, after your
Ctrl+C, NexTerm types `Y` for you — only for cmd's own question (its `^C` beside
it, or its English or Korean wording), only one that appeared after the Ctrl+C,
and only until you type something else. Settings ▸ Terminal ▸ Keyboard & Mouse ▸ *Answer cmd's "Terminate batch job (Y/N)?" with Y* turns it off.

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
([WINDOWS_VERIFICATION.md](../../WINDOWS_VERIFICATION.md) V80). They stay in that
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
