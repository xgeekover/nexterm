# Updating NexTerm

[← NexTerm README](../../README.md#contents) · [User guide](../../README.md#using-nexterm)

NexTerm can look for a newer version of itself, tell you about it, and, for
the installs it knows how to update, download and install it. It never
restarts on its own: a restart closes your terminals, so it asks first and
says what will stop. How much it does by itself is one setting,
Settings ▸ Workbench ▸ Updates ▸ *Updates*, with three choices: **Off**,
**Check** and **Install**. **Check** is the default.

## The three choices

| Choice | Checks on its own | Downloads on its own | Restarts on its own |
| --- | --- | --- | --- |
| **Off** | never | never | never |
| **Check** (the default) | 30 seconds after NexTerm starts, then every 24 hours while it runs | never | never |
| **Install** | the same as Check | yes, in the background, for the installs NexTerm updates itself | never |

- **Off** makes no automatic network request at all: none at startup and
  none on a timer. *Check for Updates…* still checks when you choose it, with
  one request.
- **Check** tells you when there is a newer version: a toast,
  "NexTerm 1.2.0 is available", with a button, and an entry in the bell's
  list in the status bar. The button is *Download and Install…* for the
  installs NexTerm updates itself and *Open Download Page* for the others
  (see [Which installs update themselves](#which-installs-update-themselves)).
  Nothing is downloaded until you choose it. A version is told once: a later
  automatic check that finds the same version says nothing again, while a
  check you ask for always answers.
- **Install** makes the same checks, and downloads a newer version in the
  background. When it is downloaded and its signature checked, a toast says
  "Restart to finish updating" with *Restart Now…*, the bell's list keeps an
  entry, and the status bar shows *Update ready*. It still does not restart:
  see [The restart](#the-restart). For an install NexTerm does not update
  itself, Install works as Check.

A change to the setting applies at once. Off takes the timer down. Back on
Check or Install, the next check is 30 seconds away at the soonest, or 24
hours after the last one if that is later, so turning it off and on again
never causes a burst of checks. After the computer has slept, a timer that
is late checks once.

An automatic check that fails, for example because you are offline, says
nothing; the next one tries again. A check you asked for says what went
wrong, in an error toast and an entry in the bell's list with *Check Again*.
A download that fails says so with *Try Again*, and nothing is installed.

The Updates row also says, under its choices, when this copy is one NexTerm
does not update itself, or when this build never checks (see
[A build that cannot check](#a-build-that-cannot-check)).

## Check for Updates…

Ask for a check at any time, whatever the setting:

- **Help ▸ Check for Updates…**: in the ☰ menu's Help on Windows and Linux,
  in the menu bar's Help on macOS. It is the second item, after About
  NexTerm. It is not in the macOS NexTerm menu.
- ***Check for Updates…*** in the command palette (`⌘⇧P`).
- The **Check for Updates** button in the About NexTerm window.

It has no shortcut, and none can be set: it is not a row in
Settings ▸ Workbench ▸ Keyboard Shortcuts. The answer comes as a toast:
"NexTerm is up to date", the newer version with its button, or what went
wrong. Asking does not download or restart anything.

The About NexTerm window shows where an update is, under the version:
*Not checked yet*, *Checking for updates…*, *NexTerm 1.2.0 is available*,
*Downloading… 40%*, *Restart to finish updating*, *NexTerm is up to date*,
or why this build never checks.

## Which installs update themselves

| How NexTerm was installed | What an update does |
| --- | --- |
| macOS: NexTerm.app, from the `.dmg` | Downloaded and installed in the app, then NexTerm restarts into it |
| Windows: the installer (`…_x64-setup.exe`) | Downloaded in the app. On *Restart Now* NexTerm closes and the installer runs with a small progress window and no questions |
| Windows: the MSI (`…_x64_en-US.msi`) | The same, with the MSI. An MSI install is always given the MSI, never the `setup.exe`, and the other way round |
| Linux: the AppImage, started as an AppImage | Downloaded in the app; the AppImage file is replaced, then NexTerm restarts into it |
| Linux: the `.deb` or the `.rpm` | Told only. *Open Download Page* opens the release's page; update through the package |
| Windows: the portable zip | Told only, with *Open Download Page*. A file named `NexTerm.portable` beside `NexTerm.exe` marks the copy as portable: keep it there, or the copy would take itself for an installed one |
| Built from source, or a copy NexTerm does not recognise | Told only, with *Open Download Page* |

The download page is the release's own page on GitHub,
`https://github.com/xgeekover/nexterm/releases/tag/v<version>`.

NexTerm publishes builds for Apple Silicon Macs, 64-bit Intel and AMD
Windows and 64-bit Intel and AMD Linux. On anything else (an Intel Mac
running a build of its own, say) a check says "NexTerm publishes no updates
for this system" and asks nothing.

On Windows an app cannot be replaced while it runs. So NexTerm downloads
first, and only after *Restart Now* does it close and hand over to the
installer. The installer is meant to start NexTerm again when it is done;
that has not been checked on Windows yet
([WINDOWS_VERIFICATION.md](../../WINDOWS_VERIFICATION.md) V89).

NexTerm closes its windows before it starts the installer. If Windows then
cannot start the installer, NexTerm does not come back half closed: it
quits. Start NexTerm again and the update can be tried again. The download
is not kept, so it is downloaded again.

## The restart

A downloaded update installs only when you say so, and only through the
restart warning. *Restart Now…* on the "Restart to finish updating" toast,
the same entry in the bell's list, and *Update ready* in the status bar
(before the bell) each open it. It is called **Restart to Update NexTerm**
and says:

- "NexTerm closes, installs 1.2.0 and opens again."
- How many terminals close: their shells and everything running in them
  stop.
- How many agents stop, and of those how many are working and how many
  are waiting for you. An agent counts when it runs in the terminal; one that
  is only offered back from the last session does not.
- How many editor tabs have unsaved changes; you are asked to save them
  first.
- What comes back: groups, layouts and folders, with new shells; each
  terminal's last output when Settings ▸ Terminal ▸ Scrollback ▸
  *Restore Scrollback* is on; the open files, as they are on disk, when
  Settings ▸ Editor ▸ Text Editor ▸ *Restore Open Editors* is on; and an
  agent's conversation, offered back, not restarted. Nothing else that was
  running starts again by itself: a dev server, a build or a watcher has to
  be started again.

**Later** has the keyboard when the warning opens. Escape, the ✕ and a
click beside the warning are Later too. A click on Restart Now in the first
half second after the warning opened does not count, so the second click of
a double-click cannot restart NexTerm.

**Restart Now** goes in this order:

1. With unsaved editor tabs, the Save / Don't Save / Cancel question opens
   first, saying "Restarting to update closes every editor tab." Cancel there
   is Later: nothing closes and nothing installs.
2. Each terminal's last output is saved, as on a quit.
3. The update is installed and NexTerm restarts. On Windows NexTerm closes
   and the installer runs (see above).

While that runs, the warning says *Saving before the restart…*,
*Installing the update…* or *Restarting NexTerm…*. If the install fails, the
warning says why and that nothing was closed, and offers Restart Now again.
The one exception is on Windows: if the installer cannot be started after
NexTerm has closed for it, NexTerm quits (see above).

If it turns out that the update is not downloaded any more, Restart Now is
off, and its tooltip says why. The "Restart to finish updating" toast goes
away, and the entry in the bell's list offers the download again, or goes
away too until a check finds the update.

What comes back is what comes back after a quit; see
[Sessions: what comes back](sessions-what-comes-back.md#sessions-what-comes-back)
and [Output after a restart](sessions-what-comes-back.md#output-after-a-restart).

**Later** leaves the update downloaded and ready. *Update ready* stays in
the status bar, and its entry stays in the bell's list. That entry has no ✕
and stays through *Clear all*, until the restart or until the update is not
downloaded any more. NexTerm never installs when you quit. The downloaded
update is kept only while NexTerm runs; after a quit, the next check finds it
again, and Install downloads it again.

## What is asked, and when

The update check asks for one public file:
`https://github.com/xgeekover/nexterm/releases/latest/download/latest.json`.
It lists the newest version and, for each kind of install, where its file is
and its signature. The address is the same for everyone: it carries neither
your version nor your system. NexTerm sends no account, cookie, identifier,
setting or usage data with it, and nothing about you or your files. As with
any download, GitHub sees the request come from your network address, with
the updater's name and version as its user agent
(`tauri-plugin-updater/2.12.0`).

- **When:** in Off, only when you choose Check for Updates…. In Check and
  Install, 30 seconds after NexTerm starts and every 24 hours after that. A
  build that cannot check never asks.
- **Downloads:** only after *Download and Install…*, or in Install mode. The
  file is your install's own (the `.app.tar.gz`, the `setup.exe`, the `.msi`
  or the AppImage) from the release's download address on github.com.
- **Checked before it is kept:** a download is checked against its signature
  with the public key built into NexTerm. One that fails is thrown away
  ("The downloaded update failed its signature check and was not kept").
- **Where it runs:** the check and the download are made by NexTerm's
  native side. The window's own page cannot reach any address on the
  internet: its content security policy allows none.

## A build that cannot check

A build made without the release's update key says
"This build cannot check for updates: it was made without an update key"
when you ask, and the Updates row says that it never checks. It never asks
the network, whatever the setting; the choice is kept for a build that has a
key. Your own builds from the repository, and the builds CI makes for
branches and pull requests, are such builds. Only the release builds of
version tags carry the key.

## Not part of the 1.x promises

How in-app updates work is not one of the promises of
[Compatibility: what stays the same in 1.x](compatibility.md#compatibility-what-stays-the-same-in-1x):
the choices, the messages, the files of a release and the update commands
may change in any release. The choice you made in the Updates row is a
setting like any other, and an upgrade within 1.x keeps it.

## For maintainers: signing the updates

Every update is signed, and NexTerm installs only an update whose signature
matches the public key it carries. The repository ships that key empty
(`plugins.updater.pubkey` in `src-tauri/tauri.conf.json`), so until the
steps below are done no build checks for updates, and **every `v*` tag build
fails on purpose** at its first update step, *Updater signing preflight
(tags)*, before anything is built: a release whose updates nobody could
install is never published. Branch and pull request builds need none of this
and are not affected.

The one-time setup is done by hand, by the maintainer. No workflow, script
or test of this repository makes, reads or stores the key.

1. **Make the key pair yourself**, with a password, on your own machine:
   `npm run tauri signer generate -- -w <a key file outside the repository>`.
   It writes the private key and, beside it, the public key (`.pub`).
   **The key is permanent.** Every installed copy accepts only signatures
   made with this key, for as long as it is installed.
   - Back up the private key and its password somewhere safe, offline and
     outside the repository.
   - If the key is lost, installed copies can never be updated in the app
     again. Their users have to download a new version by hand.
   - A new key (rotating it, or replacing a lost one) has the same effect.
     Every copy already installed carries the old public key, rejects
     updates signed with the new one as `bad-signature`, and can no longer
     update in the app. Only copies installed by hand from then on carry
     the new key.
2. **Add two repository secrets** on GitHub (the repository's *Secrets and
   variables*, *Actions*): `TAURI_SIGNING_PRIVATE_KEY`, the private key
   file's content, and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`, its password.
   Only the preflight and the tag build step get them. The tag build step
   is Tauri's standard setup: the key is in the environment of the whole
   `tauri build`. Everything that build runs can read it, including the npm
   build scripts and the Rust dependencies' build scripts. Branch and pull
   request builds never get it.
3. **Paste the public key** (the `.pub` file's content, one line) into
   `src-tauri/tauri.conf.json` as `plugins.updater.pubkey`. In the same
   change, update on purpose the tests that pin the empty key:
   `tests/adversarial/updater_config.test.js` UC-01, and the Rust tests
   `updater_shipped_config_starts_the_plugin_but_is_not_configured`
   (`src-tauri/src/updater/mod.rs`) and
   `update_check_with_the_shipped_config_asks_nothing`
   (`src-tauri/src/commands/update.rs`). They fail until then; that is
   their point.

What a tag build then does (`.github/workflows/build.yml`):

- *Updater signing preflight (tags)* fails when the secret is empty or the
  app carries no key it can read
  (`node scripts/verify-updater-signatures.mjs --check-pubkey`). It never
  prints the secret.
- *Build bundles (tag, signed updater artifacts)* adds
  `src-tauri/tauri.updater.conf.json` (`bundle.createUpdaterArtifacts`), so
  the bundler signs four updater files and writes a `.sig` beside each:
  `NexTerm.app.tar.gz`, the `setup.exe`, the `.msi` and the `.AppImage`.
  *Collect installers* refuses an updater file without its `.sig`.
- The release job runs *Write latest.json* (`scripts/updater-manifest.mjs`),
  then *Check the updater signatures*
  (`scripts/verify-updater-signatures.mjs`, every `.sig` and every entry of
  latest.json read back with the app's public key), and then expects exactly
  **13 assets**: the 8 installers, the 4 `.sig` files and `latest.json`.
  Only then does the draft release become public, marked as the latest, so
  `releases/latest/download/latest.json` is its copy.

The entries of latest.json, one per key:

| Key | File |
| --- | --- |
| `darwin-aarch64-app` and `darwin-aarch64` | `NexTerm.app.tar.gz` |
| `windows-x86_64-nsis` and `windows-x86_64` | `NexTerm_<version>_x64-setup.exe` |
| `windows-x86_64-msi` | `NexTerm_<version>_x64_en-US.msi` |
| `linux-x86_64-appimage` and `linux-x86_64` | the `.AppImage` |

An install NexTerm updates itself asks for its own key (the first of each
row). The others ask for the plain key, only to compare versions.

## What needs a person

The suites check the decisions, the store, the warning and the release
scripts on stand-ins (TEST_INFRA.md, *In-app updates*). Nothing has run a
real update yet, because no release has been signed. These need a person,
and none has been performed:

- **H38** — macOS, a real update end to end: install an older signed
  release's `.dmg`, start it, and choose Help ▸ Check for Updates…: the
  toast names the newer version with *Download and Install…*. Choose it:
  the About window shows *Downloading…* with a percentage, then the toast
  "Restart to finish updating" appears, with *Update ready* in the status
  bar. Open a terminal running `vim`, choose *Restart Now…*, then Restart
  Now: NexTerm closes, opens again as the newer version (About NexTerm says
  so), and the groups and folders are back with new shells. **Not performed
  yet.**
- **H39** — Linux: the same end to end with the AppImage started as an
  AppImage: the AppImage file is replaced and NexTerm restarts into the new
  version. Then with the `.deb` and with the `.rpm` installed: a check tells
  of the newer version with *Open Download Page*, which opens the release's
  page in the browser; nothing is downloaded, and Install in the Updates row
  behaves as Check. **Not performed yet.**
- **H40** — Off asks nothing: with the setting on Off, watch NexTerm's
  connections from start for a few minutes (a proxy's log, a firewall that
  logs per app, or `lsof -i -a -p <pid>` repeated): nothing goes to
  github.com. Choose Check for Updates…: exactly one request for
  `latest.json`. Then on Check, start NexTerm again: one request about 30
  seconds after the start, and no other. **Not performed yet.**
- **H41** — the restart warning on a real window: with an update ready, two
  terminals, Claude Code working in one of them and an editor tab with
  unsaved changes, choose *Update ready* in the status bar. The warning
  counts 2 terminals, 1 agent working and 1 unsaved tab, and Later has the
  keyboard. Escape closes it, and *Update ready* and the bell's entry stay.
  Open it again and choose Restart Now: the Save / Don't Save / Cancel
  question comes first; Cancel leaves everything open and the update ready.
  Open it again, Restart Now, Save: the file is saved, NexTerm restarts, and
  after it the tab reopens and Claude Code's conversation is offered back,
  not run. **Not performed yet.**
- **H42** — the first signed tag build, after the maintainer setup above:
  the preflight passes; each platform's *Collect installers* has its `.sig`
  files; *Write latest.json* and *Check the updater signatures* pass; the
  release has exactly 13 assets; `latest.json` downloaded from
  `releases/latest/download/` names the new version and the release's own
  URLs; and the `NexTerm.app.tar.gz` that was published is the one that was
  signed (a repack after signing would fail H38's install). Also push a tag
  with the secret removed once, and see it stop at the preflight. **Not
  performed yet.**

On Windows, the installer, the MSI, the portable zip and the restart
warning in WebView2 are [WINDOWS_VERIFICATION.md](../../WINDOWS_VERIFICATION.md)
V89.
