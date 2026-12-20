# Control NexTerm from a terminal

[← NexTerm README](../../README.md#contents) · [User guide](../../README.md#using-nexterm)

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

**What stays the same.** From NexTerm 1.0 on, the commands, flags, exit
codes and `--json` fields on this page, and the control API under them,
keep working in every 1.x release; the text `nexterm-cli` prints for people
may change. See [Compatibility: what stays the same in 1.x](compatibility.md#compatibility-what-stays-the-same-in-1x).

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
  one that does (Settings ▸ Agents & Notifications ▸ Notifications ▸ *Read Agent Status from the Program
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
  [WINDOWS_VERIFICATION.md](../../WINDOWS_VERIFICATION.md) V74).
- **H13** — on Windows, `wait` works from cmd, from PowerShell and from WSL
  through `nexterm-cli.exe`; `Ctrl+C` stops it; a short `--timeout` exits 6
  (AC-B2-H2; [WINDOWS_VERIFICATION.md](../../WINDOWS_VERIFICATION.md) V74).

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
started. A terminal you made read-only ([Safety nets](safety-nets.md#safety-nets)) takes
nothing from `send`: it is refused with exit 4 ("that terminal is
read-only"), whatever the switches below say, until you turn read-only off
there; `read-screen` still reads it.

**Who can do what.** Settings ▸ Automation ▸ Control:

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
