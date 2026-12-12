# Reporting a problem: Copy Diagnostics

[← NexTerm README](../../README.md#contents) · [User guide](../../README.md#using-nexterm)

When something goes wrong, run *Copy Diagnostics* in the command palette
(`⌘⇧P`; it is always listed). It puts a report of the recent problems and
the app's facts on the clipboard, masked, for you to paste into a bug
report. A toast says "Diagnostics copied (3 problems, masked) — paste it
into your report". If the clipboard refuses, an error starting
"Not copied: " says so and stays. The report is plain text and nothing is
sent anywhere: read it before you share it.

**Where the problems come from.** NexTerm keeps two lists of problems in
memory, from the moment it starts. There is no setting; it is always on.

- The native side's: every problem or warning it prints (a config folder it
  cannot find, a window that would not close, scrollback or agent history it
  could not save or read, a folder it could not watch or remember,
  `nexterm-cli` not on the PATH, keep-awake failing on Windows), kept as a
  fixed sentence written for that place in the code, which says what went
  wrong and carries none of the line's data (no folder, path or reason);
  standard error still prints the line as before. And any panic of the
  native side: where it happened (file, line and column) and, when the
  panic's text is fixed in the source (`panic!("…")`), that text, with
  quoted parts written `<text>`, cut to 200 characters; a panic whose text
  was built from data (most are) is kept as
  `(formatted message withheld)`. Standard error still shows it whole.
- The page's: uncaught errors and unhandled promise rejections, the first
  words of every error or warning NexTerm itself writes to the console, the
  fact that a library wrote one, every error toast, and an error that
  stopped the window drawing, with its component stack. An error is kept by its name, its code and where it
  happened, never by its message.

**How a message is written.** A recorded message is cut down to what cannot
carry your data, before it is masked:

- an uncaught error, a rejected promise and the error that stopped the
  window drawing keep the error's name, its code when it looks like one,
  and where it happened, never its message: `Uncaught TypeError at
  index-abc.js:12:34`, `Unhandled rejection: Error ENOENT at
  index-abc.js:10:5`. A promise rejected with text keeps only its length,
  `Unhandled rejection (text, 24 chars)`. The stack keeps its frames, each
  script as its file name with line and column, never the first line, which
  repeats the message;
- a console line of NexTerm's own keeps only its first words. They start
  with fixed words of NexTerm's (`[Terminal] `, `[EditorStore] `, …) and
  hold nothing of yours. Values after them are dropped, except an error's
  name and code (`[Error ENOENT]`), never its message;
- a console line a library writes (the editor, React, …) is kept only as
  `console warning from a library (text withheld)` or `console error from
  a library (text withheld)`, with the name and code of an error logged
  with it, whatever the line says. A library's words can name a folder or a
  file in a way no rule can cut out. The one exception is xterm's parser
  error, kept by its own fixed words `xterm.js: Parsing error:`;
- an error toast is the fixed words `error toast`, never its text (a toast
  can name a tab, a file or a folder);
- as a second guard, in what is kept, a path (`/…`, `~/…`, `~name/…`,
  `./…`, `../…`, `C:\…`, `C:/…`, `\\server\…`, `\\?\…`, also right after
  `<`, `>` or `|`, and `user@host:path`) is written `<path>`, a link of any
  kind (`https://…`, `file://…`) `<url>`, an e-mail address `<email>`, an
  IP address `<ip>`,
  and text in quotes (`'…'`, `"…"`, `` `…` ``, `“…”`, `‘…’`, `«…»`, `‹…›`,
  `「…」`, `『…』`, `„…“`) `<text>`. A quote that opens at the start of a word
  and never closes runs to the end; an apostrophe inside a word (`Bob's`)
  is not a quote. The control API's address, a socket path or a
  `\\.\pipe\…` name, is written `<path>` as well;
- wherever a message is cut short, the word the cut lands in is left out,
  so the start of a key or a name never stays behind.

Each list keeps the last 200 problems and at most 64 KiB of text. A message
is cut at 1 KiB and a page stack at 8 lines. The same problem twice in a row
is one entry with a count, so a flood of one warning costs one entry. Older
entries drop out, and the report says how many did.

**What the report holds**, in this order:

- four first lines saying what is masked, what each kind of problem keeps
  (as above), and what is never included, then when the report was made;
- *App*: the version, a release or debug build, how long the page has been
  running, and whether the native side answered. If it does not answer
  within 5 seconds, the report still comes, with the page's part alone and
  "Backend facts: unavailable" saying why in fixed words ("the backend
  refused the request", "the backend did not answer within 5 s");
- *System*: the OS's name, version and build, the architecture, the kernel
  release where there is one, the web view's engine as its user agent names
  it (`Webview: WebKit 605.1.15`, `Webview: WebView2 (Edge 131.0.…)`) and,
  after `, version`, the version the runtime itself reports, the page's
  language and the display's pixel ratio. On macOS the user agent's WebKit
  number never changes, so there the real version is the `, version …`
  part;
- *Terminals*: how many terminals and groups, then one line per terminal
  (`T1`, `T2`, … up to 100) with its shell's kind and file name, how it is
  drawn (WebGL or DOM, a lost WebGL context, released while hidden, on
  screen, GPU failures) and its agent as the report prints it:
  `agent claude`, `agent opencode` or `agent none`;
- *Settings that differ from the defaults*: switches, numbers, choices, a
  built-in theme and the font family (cut to 100 characters) are shown. The
  others say only that they changed, or give a count: your own commands,
  the default folder, the external editor command, an imported theme (its
  name withheld), key bindings (how many, and for which commands, never the
  keys) and the default shell (its kind and file name only). A setting added
  in a later version is withheld until someone decides it may be shown;
- *IME trace*: on or off, and how many entries. The trace itself is never
  in it; that is *Copy IME Trace* ([Troubleshooting](../../README.md#troubleshooting));
- *Backend problems* and *Page problems*, oldest first: the time, level,
  area, repeat count, message and stack.

The report is at most 64 KiB. To fit, the oldest problems are left out, and
the report says how many.

**What is never in it:** what a terminal shows or has printed, what you
typed, the clipboard, environment values, file contents, your folders (a
terminal's working directory included), tab titles, session and tab ids,
the command lines you set up (startup, template, project and agent
commands), the message of any error, and the text of a line a library
wrote to the console. These are kept out by how the report is built, not
by masking. A terminal is `T1`, `T2`, …, and a warning that would carry one
of your command lines, a folder or a tab title is recorded in fixed words
(the developer console still shows it whole). NexTerm's own lines name no
folder, and a library's line is kept only as the fixed words above.

**What is masked**, everywhere in the report, in this order:

1. text shaped like a credential (a token, a key, a password, a PEM block),
   as in saved scrollback: `[hidden]`. The report adds rules of its own:
   the value after a name with SECRET, TOKEN, PASSWORD, PASSWD, PASS,
   API_KEY, AUTH, CREDENTIAL or PRIVATE in it (`NAME=value`,
   `NAME: value`), however short; 32 or more hex digits; and 40 or more
   base64 characters with capitals, small letters and digits in them. Words,
   version numbers and short commit hashes stay;
2. your home folder, in any case and in every spelling (`/Users/you`,
   `C:\Users\you`, `C:/Users/you`, `\\?\C:\Users\you`, %-escaped, its 8.3
   short name): `~`;
3. any other user's home: `/home/<user>/…`, `C:\Users\<user>\…`. On
   Windows the name runs to the next `\`, spaces included, so
   `C:\Users\Bob Smith\x` is `C:\Users\<user>\x`;
4. the computer's name, its `.local` form and its first part: `<host>`;
5. your user name, as a whole word, when it has 3 characters or more, and
   its 8.3 form: `<user>`. Masking ignores case, so it hides too much rather
   than too little;
6. control characters: `\u` escapes, so pasting the report into a terminal
   cannot drive it.

**Memory only.** Nothing is written to disk, and nothing is sent: the report
goes to the clipboard, and only when you ask. Quitting NexTerm empties both
lists, so copy the report before you quit or restart. A problem in the first
moment of the page's start, before its recording begins, is not in it.

**When the window stops drawing.** If an error stops NexTerm drawing its
window, an error screen takes its place: "NexTerm stopped drawing this
window after an error", the error's name and message (masked, on one line,
no stack; on your screen only, since the report keeps the error's name and
place, not its message), and a *Copy Diagnostics* button whose result is
said beside it.
There is no reload button, by design: a reload would empty the page's list
before you copied it, and would end every running terminal (see the note on
reloading under [Keyboard shortcuts](keyboard-shortcuts.md#keyboard-shortcuts)). Copy the report,
then quit and reopen NexTerm.

**On Linux, paste before you quit.** The clipboard there is served by the
program that copied, so when NexTerm quits the report goes with it, unless a
clipboard manager kept a copy. NexTerm writes it through X11, and under
Wayland through XWayland.

**A crash that ends NexTerm** takes both lists with it. The operating system
keeps its own report of the crash; attach it next to NexTerm's, after
reading it, since NexTerm does not mask it:

- macOS: Console ▸ *Crash Reports*, or the files named after NexTerm in
  `~/Library/Logs/DiagnosticReports/`;
- Windows: Event Viewer ▸ Windows Logs ▸ *Application* (an *Application
  Error* entry for `NexTerm.exe`), or Reliability Monitor (`perfmon /rel`);
- Linux: `coredumpctl list` where systemd-coredump catches crashes, or
  `/var/crash/` where apport does (Ubuntu).

The suites check the two lists, the masking and the report (`cargo test`
diagnostics, including a child process with the real panic hook and a
folder with a space in its name that cannot be watched;
`diagnostics_backend_sites`, which pins every native site's fixed sentence,
`diagnostics_capture`, `diagnostics_masking`, `diagnostics_report`,
`diagnostics_fail_closed`, with the quote, path, address and cut cases,
an error rejected with a command line in its message, a library's console
lines naming folders, and the backend's refusal, and
`diagnostics_console_sites`, which lists every console warning and error
of the page and fails on a new one nobody classified, on the console
reached under another name, or on a head of NexTerm's own lines that is
missing from the list the page keeps, or no longer used), the palette command
on the mock bridge (`commandPalette` TC-PAL-10 to TC-PAL-12,
`palette_mounted` PM-22) and the error screen mounted with real React
(`diagnostics_error_boundary` EB-01 to EB-04). None runs the app, its web
view or a real clipboard, so that needs a person, and none has checked it
yet (Windows: [WINDOWS_VERIFICATION.md](../../WINDOWS_VERIFICATION.md) V85):

- **H33** — in the app on macOS (WKWebView): open a folder under your home
  with a name you will recognise, then another folder, rename the first in
  Finder, and open it from *Open Recent* (`⌥⌘O`): it is refused, with no
  toast, and leaves the list. Rename a terminal's tab to a word you will
  recognise, make that terminal read-only (*Terminal: Toggle Read-Only* in
  the command palette), click into it and type a letter: an error toast
  says it was not typed, naming the tab. Run *Copy Diagnostics*: the toast
  counts the problems. Paste the report into a text editor. It has the App,
  System and Terminals sections, with macOS's version and build, a
  `Webview:` line whose real version is its `, version …` part, and one
  line per terminal naming its renderer (not "renderer unknown"). Under
  Page problems the refusal is the entry
  `[console] [EditorStore] Could not open a folder:`, with nothing of the
  folder after it, and the read-only notice is the entry
  `[toast] error toast`. Read the first lines: they say what each kind of
  problem keeps. Every Backend problems entry is a whole sentence with no
  path in it, and no Page problems entry quotes an error's message. Every
  `[console]` entry starts with NexTerm's own fixed words (`[Terminal]`,
  `[EditorStore]`, …, and the unbracketed `Error executing palette item:`),
  with `xterm.js: Parsing error:`, or reads
  `console warning from a library (text withheld)` (or `error`). Search
  the text for the folder's old and new names, the tab's word, your user
  name, your home folder and the Mac's name (System Settings ▸ General ▸
  Sharing): none is found. **Not performed yet.**
- **H34** — the Linux app, once in an X11 session and once under Wayland:
  H33's steps, with the folder renamed in the file manager. Paste the report
  before quitting: it is there, and masked. Copy it again, quit NexTerm, and
  paste: write down whether it is still there, and whether a clipboard
  manager was running. **Not performed yet.**
