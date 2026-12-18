# Sessions: what comes back

[← NexTerm README](../../README.md#contents) · [User guide](../../README.md#using-nexterm)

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
join its group instead of rearranging the editor. Settings ▸ Editor ▸ Text Editor ▸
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

## Agent sessions: every conversation run here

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

## Output after a restart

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
- **Off.** Settings ▸ Terminal ▸ Scrollback ▸ *Restore Scrollback* (on by default) turns
  it off and deletes every saved file; *Clear Saved Scrollback* deletes them
  and keeps saving from then on.
