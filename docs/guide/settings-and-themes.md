# Settings and themes

[← NexTerm README](../../README.md#contents) · [User guide](../../README.md#using-nexterm)

**Change settings.** The gear in the activity bar opens a VS Code-style settings
window — editor font, terminal font/size/line-height, cursor style and blinking,
scrollback, colour theme, command suggestions, copy on select, what a
right-click does, mouse reporting, *Prompt Marks on Scrollbar* (the marks
at each shell prompt and each message sent to Claude Code on the terminal's
scrollbar; on by default), and *Claude Code on the Normal Screen* (starts
terminals with `CLAUDE_CODE_DISABLE_ALTERNATE_SCREEN=1` unless it is set
already; on by default), and *Kitty Keyboard Protocol* (answers a program
that asks for the kitty keyboard protocol and sends its first level's keys;
on by default, see [Keyboard shortcuts](keyboard-shortcuts.md#keyboard-shortcuts)), and *Paste
Copied Files as Paths* (files copied in Finder or Explorer paste as their
paths; on by default, see [Working in a terminal](working-in-a-terminal.md#working-in-a-terminal)),
and *Draw Bold Text in Bright Colors* (on by default, below), and *Copy Context Lines* (how many lines *Copy Last N Lines (Secrets
Masked)* copies; 200 by default, 1 to 10000; very long output is cut at
`read-screen`'s 512 KiB cap, the oldest lines dropped), and *Keep the Computer Awake
While an Agent Works* (off by default: while a Claude Code terminal is
Working in the TERMINALS panel, the computer is kept from going to sleep on
its own, and let go as soon as none is — the turn ends, the agent or the shell
exits, the terminal closes or the setting is turned off. OpenCode terminals
and progress bars do not count. The display may still turn off and lock, and
closing the lid still sleeps as the system is set to. Where the system offers
no way to do it, the setting says *Not available on this system*; see
[Platform notes](../../README.md#platform-notes)).

**The colours.** NexTerm has one dark palette, ActionMacro's bluish greys with
a violet accent: the side bars, the terminal and the title and status bars are
the darkest, the editor a step lighter, menus and dialogs lighter again, and
fields lighter still. Violet marks what is active (the selected tab's line, the
active pane, the activity bar, the selection in a list, progress bars and drop
targets) and fills the button to press. A text field shows that it has the
keyboard by its own border turning violet, with no outline around it. Buttons,
tabs, chips and theme cards show a light-violet ring only when you reach them
with Tab or the arrow keys, never after a click. Every pair of colours is held
to WCAG contrast (4.5:1 for text, 3:1 for lines and marks) by the test suite.

**9 terminal themes, all dark.** NexTerm Dark (the default, drawn in the
app's own colours), Monokai, Material, Dracula,
Solarized Dark, Nord, One Dark, Gruvbox Dark and Tomorrow Night — and up to 20
of your own, imported (below).

**Pick or import a terminal theme.** Settings ▸ Terminal shows every terminal
theme as a card with its colours. Point at a card, or move to it with the arrow
keys, and every terminal shows it at once; Escape, moving away or closing
Settings puts your theme back, and a click or Enter chooses it. *Import
Theme…* reads a theme you pick and switches to it: a Ghostty theme file, a Windows Terminal colour scheme
(`.json`, one scheme or a `schemes` list to choose from) or an iTerm2
`.itermcolors` file. Up to 20 imported themes sit beside the built-in ones and
can be deleted (with an undo); colours a file leaves out come from NexTerm's own. A theme with a
light background is refused, because the rest of NexTerm is dark, and so is
a file that is too large, has a colour NexTerm cannot read, or carries XML
declarations other than the one iTerm2 always writes. The import says which.
Imported themes are settings, so *Reset All* removes them too, and asks first
when there are any.

**Bold in bright colours.** Bold text in one of the eight basic colours is
drawn in that colour's bright version (bold red as bright red), as most
terminals do and as NexTerm always has. Settings ▸ Terminal ▸ *Draw Bold
Text in Bright Colors*, right under the colour theme, is **on by default**.
Turn it off and bold text keeps its own colour and is told apart by weight
alone, for programs that use bold red and bright red for different things.
A change applies to every open terminal at once, without restarting it: its
rows are drawn again.

The suites test the setting, the option on new and open terminals, the
colour a bold red cell keeps in xterm's buffer, and that the installed
renderers redraw when the option changes (`bold_bright_colors`). The colour
as drawn is covered automatically in headless Chromium
(`bold_bright_colors_headless`), in xterm's DOM renderer and in the app's
own WebGL renderer: bold red is drawn bright red with the setting on, the
palette red with it off, and a live change redraws the cell with no new
output, both ways. The WebGL check (BH-05) reads the pixels drawn, and it
is what found that a live change to off drew bold red darker than plain
red: xterm kept the contrast adjustment it had worked out for bright red.
NexTerm now has xterm work it out again, and redraw its glyphs, whenever
the setting changes. What no suite drives is the WebGL renderer inside the
app's own web views, WKWebView on macOS and WebView2 on Windows, so only
that needs a person, and none has checked it yet:

- **H28** — in the app on macOS (WebGL renderer, WKWebView), run
  `printf '\e[1;31mBOLD\e[0m \e[31mred\e[0m \e[91mbright\e[0m\n'`. With
  *Draw Bold Text in Bright Colors* on, `BOLD` has the colour of `bright`.
  Turn it off: with no new output, `BOLD` at once has the colour of `red`,
  still bold, in that terminal and in one in another pane. Turn it on and it
  goes back. Do the same on Windows (WebView2) and Linux whenever their
  builds are checked. **Not performed yet** for the real web views; headless
  Chromium's WebGL renderer passes the same steps in BH-05.
