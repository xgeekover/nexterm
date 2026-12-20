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

**Find your way around.** The window's left column holds a search field and,
under it, a tree of 5 categories and their 15 pages: Terminal (Appearance,
Shell & Splits, Scrollback, Keyboard & Mouse, Clipboard, Side Bar), Agents &
Notifications (Notifications, Agents), Automation (User Commands, Control),
Editor (Text Editor, Files) and Workbench (Keyboard Shortcuts, Accessibility,
Updates; see [Updating NexTerm](updates.md#updating-nexterm)).
The right side shows one page at a time under its category and page, for
example *Terminal ▸ Appearance*; Keyboard Shortcuts is the page that lists
every command. This guide writes a setting's place the same way, as
Settings ▸ Terminal ▸ Appearance ▸ *Color Theme*. A click on a page opens it;
a click on a category opens or closes it and leaves the page as it is. The
tree is a single Tab stop. Up and Down move through what is shown, Home and
End go to the first and the last, Right opens a category or steps to its
first page, Left goes from a page to its category or closes a category, and
Enter or Space opens a page or opens and closes a category. A page opens as
soon as the arrow keys reach it, at its top, and the keyboard stays in the
tree. The first time in a session the window opens on Terminal ▸ Appearance;
after that it opens on the page you left, until NexTerm quits.

**Search.** The field (*Search settings*) has the keyboard when the window
opens, and is empty each time. Type in it and the tree gives way to a list of
the settings and keyboard shortcut commands that match, best first: a title
that is the text, then one that starts with it, then one that has it, then a
match in a setting's description or key (a command's id or its keys), and
last the titles that only have its letters in order. Equal matches keep the
tree's order. Each result shows its title and its *Category ▸ Page*
(*Workbench ▸ Keyboard Shortcuts* for a command); a line above them says how
many matched, or *No settings match*. At most 50 are listed, then *N more ·
keep typing*. The first result is selected; Up and Down move the selection
and wrap at the ends. Enter or a click opens the result's page, empties the
field and marks the row for about 2 seconds; with Reduce Motion the row is
marked without the fade. The keyboard stays in the field, and the list only
takes you there: nothing is changed from it. While you type, the page on the
right stays as it was. Escape with text in the field empties it and brings
the tree back on the same page; Escape in the empty field closes the window.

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

**Pick or import a terminal theme.** Settings ▸ Terminal ▸ Appearance ▸ *Color Theme* shows every terminal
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
terminals do and as NexTerm always has. Settings ▸ Terminal ▸ Appearance ▸ *Draw Bold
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

The window's tree and search are covered by the suites as code and as drawn
HTML: the 15 pages and where each setting is, the ranking, the keys of the
tree and of the result list, Escape, the page kept for the session, the
focus trap and the marked row (`settings_tree` ST-01 to ST-15, render RN-269
to RN-277). None of them clicks, types or moves the focus in the real
window, or listens with a screen reader, so that needs a person:

- **H37** — in the app on macOS, with a terminal open, open Settings: it
  shows Terminal ▸ Appearance and the search field has the keyboard.
  **Tree, mouse:** click each category: it closes and opens again, and the
  page stays; click a page in each category: the right side shows that page
  alone, at its top, under its *Category ▸ Page*. **Tree, keyboard:** Tab
  from the field reaches the tree once, on the current page (on its category
  when that is closed). Up, Down, Home, End, Right, Left, Enter and Space do
  what *Find your way around* above says; a page opens as the arrows reach
  it and the keyboard stays in the tree. **Result list:** type `font`: the
  tree gives way to the results, each with its *Category ▸ Page*, the first
  selected. Down on the last result selects the first and Up on the first
  the last. Enter opens the selected result's page, empties the field and
  marks its row for about 2 seconds, scrolled into view; a click on another
  result does the same, and the field keeps the keyboard. Type `split pane
  right`: the command's result says *Workbench ▸ Keyboard Shortcuts* and
  opens that page with the command's row marked. With Settings ▸ Workbench ▸
  Accessibility ▸ *Reduce Motion* on, and once with it off and the system's
  Reduce Motion on, a picked row is marked and unmarked at once, with no
  fade. **Escape:** type something and press Escape: the field is empty, the
  tree is back on the same page and the window stays open; Escape again
  closes it. **Screen reader:** with VoiceOver on, the field is read as a
  combo box named *Search settings*, the number found is read as it
  changes, and Up and Down read each result's title and *Category ▸ Page*.
  **Page memory:** open Editor ▸ Files, close the window and open it again:
  Editor ▸ Files; quit NexTerm and start it again: Terminal ▸ Appearance.
  Do the same on Windows ([WINDOWS_VERIFICATION.md](../../WINDOWS_VERIFICATION.md)
  V88) and on Linux whenever their builds are checked.
  **Not performed yet.**
