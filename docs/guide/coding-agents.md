# Coding agents

[← NexTerm README](../../README.md#contents) · [User guide](../../README.md#using-nexterm)

NexTerm runs any program, and has a few things for OpenCode and Claude Code
in particular. Where to find each one:

| To | Where |
| --- | --- |
| start one in a new terminal | type it, or right-click the empty part of a tab strip → *New opencode Terminal* / *New Claude Code Terminal* |
| hear when it is done or needs you | [Notifications from programs](knowing-what-every-terminal-is-doing.md#notifications-from-programs) — each agent needs one setting turned on |
| see that Claude Code needs your approval, an answer or a sign-in | Claude Code 2.1.295 or later reports it itself: Settings ▸ Agents & Notifications ▸ Notifications ▸ *Read Agent Status from the Program (OSC 7501)* (on by default) — see [Knowing what every terminal is doing](knowing-what-every-terminal-is-doing.md#knowing-what-every-terminal-is-doing) |
| see what each one is doing | [The TERMINALS panel as a status board](knowing-what-every-terminal-is-doing.md#the-terminals-panel-as-a-status-board) |
| type a newline in OpenCode or Claude Code | `Shift+Enter` — see [Keyboard shortcuts](keyboard-shortcuts.md#keyboard-shortcuts); in Claude Code not yet checked by hand |
| point it at a file, a folder or the lines you selected | *Send to Agent* — see [Send a file or a selection to an agent](#send-a-file-or-a-selection-to-an-agent) |
| copy what the last command printed | *Copy Last Command Output* — see [Working in a terminal](working-in-a-terminal.md#working-in-a-terminal) |
| watch it work with no stray key reaching it | read-only — see [Safety nets](safety-nets.md#safety-nets) |
| select text inside Claude Code | just drag — see [Working in a terminal](working-in-a-terminal.md#working-in-a-terminal) |
| paste an image (Windows) | `Alt+V` in Claude Code; a right-click in OpenCode — see [Keyboard shortcuts](keyboard-shortcuts.md#keyboard-shortcuts) |
| have its hooks tell NexTerm things | [`nexterm-cli`](control-nexterm-from-a-terminal.md#control-nexterm-from-a-terminal) |
| keep the computer from sleeping while Claude Code works | Settings ▸ Agents & Notifications ▸ Agents ▸ *Keep the Computer Awake While an Agent Works* (off by default; never the display) — see [Settings](settings-and-themes.md#settings-and-themes) |
| pick its conversation up after a restart | *Resume* — see [Sessions](sessions-what-comes-back.md#sessions-what-comes-back) |
| go back to any conversation run here | AGENT SESSIONS in the TERMINALS panel, or *Resume Agent Session…* in the palette — see [Agent sessions](sessions-what-comes-back.md#agent-sessions-every-conversation-run-here) |
| try another direction without losing a Claude Code conversation | *Fork Conversation* in an AGENT SESSIONS row's menu or in the palette — a new conversation in a new terminal; see [Agent sessions](sessions-what-comes-back.md#agent-sessions-every-conversation-run-here) |
| start several at once | a [layout template](sessions-what-comes-back.md#sessions-what-comes-back) with `opencode -c` or `claude` |
| run several without freezing the window | [Many terminals printing at once](knowing-what-every-terminal-is-doing.md#many-terminals-printing-at-once) |
| leave OpenCode with `Ctrl+C` in cmd | [Safety nets](safety-nets.md#safety-nets) — cmd's *Terminate batch job* question is answered |

## Send a file or a selection to an agent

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
  toast. None of them has a key of its own; Settings ▸ Workbench ▸ Keyboard Shortcuts
  can give *Send Selection to Agent* and *Send File to Agent* one.

What the agent makes of it is the agent's. Claude Code's documentation says
`@` includes a file or a directory and that "file paths can be relative or
absolute"; it documents no syntax for a range of lines, so NexTerm invents
none (no `#L10-20`) and names the lines in plain words after the
reference, typed as part of your message. These checks
still need a person, and none has been made yet:

- **H6** — Claude Code reads a pasted `@<absolute path> (lines A-B)` as
  that file and those lines, on macOS and with Windows paths (`C:\…`;
  [WINDOWS_VERIFICATION.md](../../WINDOWS_VERIFICATION.md) V71).
- **H7** — what OpenCode does with an `@` reference typed this way: its own
  `@` file references were not tried.
