# Compatibility: what stays the same in 1.x

[← NexTerm README](../../README.md#contents) · [User guide](../../README.md#using-nexterm)

This page is for people who build on NexTerm: a script or an agent's hook
that calls `nexterm-cli`, a program that talks to NexTerm's control API
itself, a program that reports its status with OSC 7501, and a folder that
ships a `.nexterm/commands.json`. It says what you can rely on, and what may
change in any release.

**From NexTerm 1.0 on.** These promises start with version 1.0. Builds
before it (0.x) make none, even where they already work as described here.
On a 0.x build, read this page as what 1.0 will keep, not as a promise about
the build you run.

**The rule.** What *Stable from 1.0* lists stays in every 1.x release:

- **Nothing is removed or renamed.** A command, a flag, an exit code, a JSON
  field, a key or a value listed there is still there.
- **Nothing changes its meaning.** The same call does the same thing, and
  the same answer means the same.
- **Additions are allowed.** A 1.x release may add a command, a flag, a
  field to a JSON answer, a value to a field, an error code or a key. Write
  your program so that it ignores a field it does not know and treats a
  value it does not know as "something else".
- **A break waits for 2.0.** The control API has its own way out: a change
  that would break it comes as protocol version 2, and NexTerm keeps
  answering version 1 for all of 1.x.

Each item names the code that does it, as `path:line` from the repository's
root when this page was last changed; lines move as the code changes.
[compat_contract.test.js](../../tests/adversarial/compat_contract.test.js)
reads this page and that code, and fails when they disagree on the values
below, so neither can change without someone looking at both.

## Stable from 1.0

### nexterm-cli

`nexterm-cli` comes with NexTerm and is on the `PATH` of every shell NexTerm
starts. What each command does is on
[Control NexTerm from a terminal](control-nexterm-from-a-terminal.md#control-nexterm-from-a-terminal);
this section lists what stays.

**Commands and their flags.** Each command keeps its name and its flags
(`src-tauri/cli/src/args.rs:10-21`, `src-tauri/cli/src/usage.rs:10-36`):

| Command | Flags and arguments | Source |
| --- | --- | --- |
| `notify` | a title, a body; `--occasion` (`always`, `unfocused`, `invisible`) | `src-tauri/cli/src/args.rs:292` |
| `set-status` | a text; `--tone` (`info`, `warn`, `error`); `--clear` | `src-tauri/cli/src/args.rs:318` |
| `set-title` | a text; `--clear` | `src-tauri/cli/src/args.rs:354` |
| `set-progress` | a percent from 0 to 100; `--indeterminate`; `--error` and `--warning`, each with an optional percent; `--clear` | `src-tauri/cli/src/args.rs:384` |
| `list` | none | `src-tauri/cli/src/args.rs:433` |
| `new-split` | `--right` or `--down`; `--cwd` with a folder; a command after `--` | `src-tauri/cli/src/args.rs:441` |
| `send` | a text, or `-` for standard input; `--to` with a TARGET; `--raw`; `--keys` with key names | `src-tauri/cli/src/args.rs:474` |
| `read-screen` | `--of` with a TARGET; `--lines` with a count; `--no-mask` | `src-tauri/cli/src/args.rs:522` |
| `focus` | a TARGET | `src-tauri/cli/src/args.rs:547` |
| `wait` | a TARGET; `--for` (`idle`, `exit`); `--timeout` with a duration | `src-tauri/cli/src/args.rs:559` |
| `guide` | a topic | `src-tauri/cli/src/args.rs:116-125` |
| `help` | a command | `src-tauri/cli/src/args.rs:126-136` |

- **Every command** takes `--json` (below) and `-h` or `--help`;
  `nexterm-cli --version` prints the version
  (`src-tauri/cli/src/args.rs:103-107`).
- **A TARGET** is `self` (the calling terminal), a tab id from `list`, or
  `child:<id>` for a terminal the caller opened with `new-split`
  (`src-tauri/cli/src/usage.rs:38-39`).
- **A `wait --timeout`** is `90` (seconds), `30s`, `5m` or `1h`, and `0` for
  no limit (`src-tauri/cli/src/usage.rs:205-206`). The longest one it takes
  is today's value, not a promise (see *Not stable*).

**Exit codes.** Scripts branch on these, so they keep their numbers and
their meanings (`src-tauri/cli/src/usage.rs:49-60`,
`src-tauri/cli/src/main.rs:29-53`):

| Exit code | Meaning |
| --- | --- |
| 0 | done |
| 1 | failed: NexTerm said why, or its answer made no sense |
| 2 | wrong usage, found by `nexterm-cli` or by NexTerm; nothing was done |
| 3 | not inside a NexTerm terminal: `NEXTERM_CONTROL` or `NEXTERM_CONTROL_TOKEN` is not set |
| 4 | refused: not allowed, no such terminal, or the socket or pipe is not this user's |
| 5 | NexTerm is not running, busy, not responding, or its control is turned off; try again later |
| 6 | `wait`: timed out |
| 7 | `wait`: blocked, the terminal is waiting for input |
| 8 | `wait`: the terminal exited or was closed before it was idle |

Anything else that goes wrong is 1 (`src-tauri/cli/src/main.rs:29`,
`src-tauri/cli/src/main.rs:74-86`).

**`--json`.** With `--json` a command prints NexTerm's answer as one line of
JSON on standard output (`src-tauri/cli/src/output.rs:55-58`). These fields
keep their names and meanings:

| Command | Fields | Source |
| --- | --- | --- |
| `notify` | `listed`, `desktop` | `src/lib/controlDispatcher.js:390` |
| `set-status` | `text`, `tone`; `text` alone, null, after `--clear` | `src/lib/controlDispatcher.js:396-402` |
| `set-title` | `title`, null after `--clear` | `src/lib/controlDispatcher.js:410-414` |
| `set-progress` | `state`, `value` | `src/lib/controlDispatcher.js:420` |
| `list` | a list, one object per terminal: `id`, `title`, `cwd`, `group`, `active`, `agent`, `status`, `activity`, `activity_kind`, `self`, `child` | `src/lib/controlDispatcher.js:444-462` |
| `new-split` | `id`, `cwd`, `typing` | `src/lib/controlDispatcher.js:540` |
| `send` | `bytes` | `src/lib/controlDispatcher.js:610` |
| `read-screen` | `lines`, `alternate`, `cols`, `rows`, `masked`, `hidden`, `truncated` | `src/lib/controlScreen.js:109-117` |
| `focus` | `switched` | `src/lib/controlDispatcher.js:669` |
| `wait` | `target`, `outcome`, `status`, `waited_ms`, and `kind` when the outcome is `blocked` | `src-tauri/cli/src/output.rs:305-321` |

`wait` prints its object for exit 0, 6, 7 and 8
(`src-tauri/cli/src/wait.rs:365-367`). For every other failure nothing is
printed on standard output: the reason goes to standard error, as text for
people (`src-tauri/cli/src/main.rs:183-199`). `help`, `guide` and
`--version` print text with or without `--json`.

### Control API v1

`nexterm-cli` is one client of NexTerm's control API. A program can also
talk to it directly, and version 1 of the protocol stays as it is here.

**Where it is.** Every shell NexTerm starts while *Let programs in terminals
control NexTerm* is on (Settings ▸ Automation ▸ Control) gets two variables
(`src-tauri/src/control/mod.rs:20-31`, `src-tauri/src/pty/manager.rs:546-548`):

| Variable | What it holds | Source |
| --- | --- | --- |
| `NEXTERM_CONTROL` | where NexTerm listens: the path of a Unix socket on macOS and Linux, the name of a named pipe on Windows | `src-tauri/src/control/mod.rs:70` |
| `NEXTERM_CONTROL_TOKEN` | this terminal's token, which says which terminal calls; it dies with that shell | `src-tauri/src/control/mod.rs:71` |

On Windows NexTerm also lists both in `WSLENV`, so they reach a shell in
WSL (`src-tauri/src/control/mod.rs:452`,
`src-tauri/src/pty/manager.rs:555-559`).

**Transport.** A Unix socket on macOS and Linux
(`src-tauri/src/control/unix.rs:81`), a named pipe on Windows
(`src-tauri/src/control/windows.rs:47`); no network port. Connect to what
`NEXTERM_CONTROL` says. Each request is one JSON object on one line, UTF-8,
ended by a line feed, and so is each answer
(`src-tauri/src/control/protocol.rs:1-11`). A connection takes one request
at a time and answers them in order (`src-tauri/src/control/server.rs:5-7`).

**Request and answer.** A request, an answer that worked, and one that did
not:

```json
{"v":1,"id":7,"token":"…","cmd":"list","args":{}}
{"v":1,"id":7,"ok":true,"result":[]}
{"v":1,"id":7,"ok":false,"error":{"code":"unknown_command","message":"unknown command \"lsit\""}}
```

- **The request** has these five keys and no other: `v`, the protocol
  version; `id`, a whole number of the caller's choosing; `token`, the value
  of `NEXTERM_CONTROL_TOKEN`; `cmd`, the command; `args`, its arguments,
  which may be left out (`src-tauri/src/control/protocol.rs:45`,
  `src-tauri/src/control/protocol.rs:200-247`). A key outside the five is
  an error, never ignored (`src-tauri/src/control/protocol.rs:219-221`).
- **The answer** carries the request's `id` (null when the request could
  not be read far enough to find it), `ok`, and then `result` when `ok` is
  true or `error` when it is false (`src-tauri/src/control/protocol.rs:249-269`).
- **Commands.** `cmd` is one of `notify`, `set-status`, `set-title`, `set-progress`, `list`, `new-split`, `send`, `read-screen` and `focus` (`src-tauri/src/control/protocol.rs:145-157`).
  Their `args` are the ones `nexterm-cli` sends
  (`src-tauri/cli/src/protocol.rs:36`). `wait`, `guide` and `help` belong to
  `nexterm-cli` alone: `wait` asks for `list` over and over, today once a
  second (`src-tauri/cli/src/wait.rs:29`), a rate that may change (see
  *Not stable*).
- **Version and unknown commands.** `v` must be 1. Another version is
  refused with `bad_request`, and an unknown `cmd` with `unknown_command`;
  neither is ignored or guessed at (`src-tauri/src/control/protocol.rs:29`,
  `src-tauri/src/control/protocol.rs:222-228`,
  `src-tauri/src/control/server.rs:362-364`, tested at
  `src-tauri/src/control/server.rs:576`).
- **Keys a later 1.x adds.** An earlier 1.x refuses with `bad_request` a
  request key that a later 1.x adds, and a key of a command's `args` too:
  neither is ignored (`src-tauri/src/control/protocol.rs:219-221`, and for
  `args` `src/lib/controlScope.js:113-117`, checked at
  `src/lib/controlDispatcher.js:705`). A request refused before that check is
  reached gets that refusal's code instead, such as `unauthorized`,
  `rate_limited` or `disabled`. To work with older 1.x releases as well, a
  program sends only the five keys above and the `args` that the oldest
  release it supports takes, as for `.nexterm/commands.json` below.

**Error codes.** `error.code` is one of these, and `nexterm-cli` exits as
shown (`src-tauri/src/control/protocol.rs:82-97`,
`src-tauri/cli/src/protocol.rs:269-276`). `error.message` is text for people
and is not part of the contract.

| `error.code` | What it means | `nexterm-cli` exits |
| --- | --- | --- |
| `bad_request` | the request, or one of its arguments, is wrong | 2 |
| `unknown_command` | there is no such `cmd` | 1 |
| `unauthorized` | no token, or one NexTerm does not know, such as the token of a closed terminal | 4 |
| `disabled` | a setting turns it off: control itself, typing into and reading terminals, or progress bars | 4 |
| `forbidden` | the caller may not do that to that terminal | 4 |
| `not_found` | there is no such terminal | 4 |
| `refused` | NexTerm would not do it, for example typing into a read-only terminal | 4 |
| `rate_limited` | over a limit: try again later | 5 |
| `not_rendered` | the terminal has not been shown yet, so it has no screen to read | 1 |
| `not_responding` | NexTerm's window did not answer in time | 5 |
| `too_large` | the request or its answer is too large | 1 |
| `internal` | something went wrong inside NexTerm | 1 |

**Limits.** NexTerm limits how often and how much a terminal may ask. A
request over a limit is refused with `rate_limited` or `too_large`
(`src-tauri/src/control/server.rs:359-361`,
`src-tauri/src/control/protocol.rs:202-203`). The numbers themselves are not
stable (see *Not stable*).

### OSC 7501

OSC 7501 is the Program Status protocol: a program in a terminal tells the
terminal whether it is working, blocked, done or idle. Claude Code 2.1.295
and later speak it; what NexTerm shows for it is on
[Knowing what every terminal is doing](knowing-what-every-terminal-is-doing.md#knowing-what-every-terminal-is-doing).
NexTerm's side of it stays as below while Settings ▸ Agents & Notifications ▸ Notifications ▸ *Read Agent Status from the Program (OSC 7501)*
is on, as it is by default (`src/stores/settingsStore.js:298`,
`src/components/common/SettingsWindow.jsx:533-537`). Off, NexTerm neither
answers nor reads (`src-tauri/src/pty/manager.rs:636-642`).

Below, `\e` is ESC and `\a` is BEL, as `printf` writes them.

- **The probe.** A program asks `\e]7501;?\a` or `\e]7501;?\e\\`
  (`src-tauri/src/pty/program_status.rs:198-199`, tested with both at
  `src-tauri/src/pty/manager.rs:3328-3329`).
- **The answer.** NexTerm writes back exactly this, as the terminal's input
  to the program (`src-tauri/src/pty/program_status.rs:51`,
  `src-tauri/src/pty/manager.rs:230-237`). A later 1.x may add a state or a
  kind to it; none is taken away.

  `\e]7501;?:states=idle,working,done,blocked,error:kinds=permission,question,auth\e\\`

- **A report** is `\e]7501;` followed by `key=value` pairs joined with `:`,
  ended by `\a` or `\e\\`. Its body, what comes between `\e]7501;` and its
  end, is today at most 4087 bytes (`MAX_BODY_BYTES`); a longer one is
  ignored whole (`src-tauri/src/pty/program_status.rs:55`,
  `src-tauri/src/pty/program_status.rs:188-197`). The keys:

| Key | Values | Source |
| --- | --- | --- |
| `state` | required: `idle`, `working`, `done`, `blocked`, `error` or `clear` | `src-tauri/src/pty/program_status.rs:71`, `src-tauri/src/pty/program_status.rs:241-244` |
| `kind` | with `blocked` only: `permission`, `question` or `auth` | `src-tauri/src/pty/program_status.rs:72`, `src-tauri/src/pty/program_status.rs:245-247` |
| `progress` | 0 to 100, with `working` or `blocked` only | `src-tauri/src/pty/program_status.rs:138-150`, `src-tauri/src/pty/program_status.rs:248-250` |
| `app` | the program's name: up to 32 letters, digits and `_` `.` `+` `-` | `src-tauri/src/pty/program_status.rs:64`, `src-tauri/src/pty/program_status.rs:251-253` |
| `id` | a record below the program's own, such as a subagent: up to 8 parts joined with `/`, 128 characters in all | `src-tauri/src/pty/program_status.rs:61-63`, `src-tauri/src/pty/program_status.rs:119-136` |
| `msg` | a message, base64 of UTF-8, up to 2048 bytes once decoded | `src-tauri/src/pty/program_status.rs:57-58` |
| `title` | a title, base64 of UTF-8, up to 192 bytes once decoded | `src-tauri/src/pty/program_status.rs:59-60` |

The sizes in this section, the body limit and the sizes of `app`, `id`,
`msg` and `title`, are today's values, not promises: they may change in any
release, 1.x included (see *Not stable*). A program should stay well within
them rather than build on the exact numbers.

A key NexTerm does not know is ignored, a malformed pair is skipped, and a
report without a valid `state` is ignored
(`src-tauri/src/pty/program_status.rs:223-244`). Today NexTerm acts on the
reports of Claude Code (`app=claude-code`), for the program's own record, in
a terminal where it sees Claude Code running; other reports are read and set
aside (`src/lib/programStatus.js:35`, `src/lib/programStatus.js:109-117`).
Which programs and records it acts on may grow in 1.x.

### Saved settings

**The promise.** From 1.0 on, an upgrade to a later 1.x release keeps your
settings: everything you set in the Settings window, your keyboard shortcuts
and the themes you imported (`src/stores/settingsStore.js:469-498`).

**Why that needs a rule.** NexTerm saves your settings with a version
number, `SCHEMA_VERSION = 2` (`src/lib/persistence.js:22`, written at
`src/lib/persistence.js:45`). Settings saved under another version are not
read at all: NexTerm starts from its defaults instead
(`src/lib/persistence.js:32-33`, read for the settings at
`src/stores/settingsStore.js:470`). So a 1.x release that changes
`SCHEMA_VERSION` must, in the same release, carry the settings saved under
the old version over to the new one. The test named above pins the number
to this page, so a change to it fails until someone has checked exactly
that.

- **A new setting needs no new version.** Only what you changed is saved,
  and a setting missing from what was saved keeps its default
  (`src/stores/settingsStore.js:463-467`).
- **A renamed key or a changed type needs a migration.** NexTerm reads a
  saved value only under a key it knows and of its default's type, and
  drops anything else (`src/stores/settingsStore.js:469-498`). So a 1.x
  release that renames a setting's key or changes the type of its value
  must carry the saved value over in the same release, or that setting
  falls back to its default. CC-08 in
  `tests/adversarial/compat_contract.test.js` pins every key and the kind of
  its value, and fails until that is done.
- **Not covered:** going back to an older version, and data edited by hand.
  Where and how the settings are stored is not part of the contract (see
  *Not stable*).

### .nexterm/commands.json

A folder's own commands ([Project commands](project-commands.md#project-commands)).
Format 1, `FORMAT_VERSION = 1` (`src/lib/projectCommands.js:36`), stays: its
keys, what they mean, and the `{{name}}` blank. A file says `"version": 1`.

| Where | Keys | Source |
| --- | --- | --- |
| the top level | `version` (required), `commands`, `$schema` | `src/lib/projectCommands.js:96`, `src/lib/projectCommands.js:459-466` |
| each command | `name`, `description`, `command`, `placeholders` | `src/lib/projectCommands.js:97` |
| each blank under `placeholders` | `label`, `description`, `default`, `choices` | `src/lib/projectCommands.js:98` |

A blank is `{{name}}`, a name of letters, digits, `_` and `-` that starts
with a letter or `_` (`src/lib/projectCommands.js:89-91`). NexTerm reads the
file strictly: a key it does not know refuses the command it is in, or the
whole file at the top level, and another `version` refuses the file
(`src/lib/projectCommands.js:10-13`, `src/lib/projectCommands.js:459-466`).
So a key that a later 1.x adds is refused by an earlier one: a folder shared
with people on older versions should keep to the keys above.

## Not stable

These may change in any release, 1.x included. Do not build on them.

- **What `nexterm-cli` prints for people.** Everything without `--json`:
  the table of `list`, the lines of `wait` and `new-split`, the messages on
  standard error, and the texts of `help` and `guide`
  (`src-tauri/cli/src/output.rs`, `src-tauri/cli/src/usage.rs`,
  `src-tauri/cli/src/guide.rs`). A script reads `--json` and the exit code:
  `nexterm-cli --json new-split` gives the new terminal as `id`.
- **The `message` of a control API error.** Its `code` is stable.
- **NexTerm's internal commands** between its window and its own backend,
  the Tauri IPC (`src/lib/ipc.js`, `src-tauri/src/main.rs:245`). They are
  not an interface for other programs.
- **Where and how NexTerm keeps what it saves:** the storage, its key names
  (such as `nexterm.settings`, `src/stores/settingsStore.js:10`) and the
  layout of what is stored (`src/lib/persistence.js:45`). The promise under
  *Saved settings* is about your settings, not about how they are kept.
- **Performance mode and the Copy Diagnostics report:** what they measure
  and record, and the format of their reports
  ([TEST_INFRA.md](../../TEST_INFRA.md), *Performance mode*;
  [Copy Diagnostics](copy-diagnostics.md#reporting-a-problem-copy-diagnostics)).
- **The numbers of limits and timeouts:** how many requests a second a
  terminal may send (`src-tauri/src/control/limits.rs:22-23`), how much it
  may type and read in a minute (`src-tauri/src/control/limits.rs:24-25`),
  how many splits programs may open (`src-tauri/src/control/limits.rs:30-34`,
  `src/lib/controlDispatcher.js:122-123`), how many terminals `list` gives
  (`src/lib/controlDispatcher.js:77`), the largest request, answer and
  `send` text (`src-tauri/src/control/protocol.rs:32-39`), how long a
  connection may wait (`src-tauri/src/control/server.rs:9-31`), how often
  NexTerm answers the OSC 7501 probe
  (`src-tauri/src/pty/program_status.rs:69`), the sizes an OSC 7501 report
  may have: its body and its `app`, `id`, `msg` and `title`
  (`src-tauri/src/pty/program_status.rs:55-64`), how often
  `nexterm-cli wait` asks for `list` (`src-tauri/cli/src/wait.rs:29`), and
  the longest `nexterm-cli wait --timeout`, today `24h`
  (`src-tauri/cli/src/args.rs:30`). What stays is how NexTerm refuses a
  request over a limit: `rate_limited` or `too_large`.
- **Where the socket or the pipe is.** Its folder and its name are new at
  every start (`src-tauri/src/control/mod.rs:8-18`); read them from
  `NEXTERM_CONTROL`.
