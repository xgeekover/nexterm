/**
 * Adversarial & Stress Test Runner
 */

import { runnerContext } from '../e2e/harness/testFramework.js';
import { writeSync } from 'node:fs';

// A run that dies says how, synchronously: on Windows the console is written
// to asynchronously, and the message of an uncaught error was lost with it.
process.on('uncaughtException', (err) => {
  writeSync(2, `\nUncaught exception: ${err?.stack ?? err}\n`);
  process.exit(1);
});
process.on('unhandledRejection', (err) => {
  writeSync(2, `\nUnhandled rejection: ${err?.stack ?? err}\n`);
  process.exit(1);
});
process.on('exit', (code) => {
  if (process.env.NEXTERM_TEST_TRACE) writeSync(1, `\n(runner exiting with code ${code})\n`);
});
import './stress_agent_chat_palette.test.js';
import './shell_integration.test.js';
import './terminal_groups.test.js';
import './terminal_layout.test.js';
import './tab_reorder.test.js';
import './tab_reorder_ui.test.js';
import './layout_gaps.test.js';
import './windows_paths.test.js';
import './status_bar.test.js';
import './persist_robustness.test.js';
import './editor_layout.test.js';
import './workbench_layout.test.js';
import './workbench_active.test.js';
import './workbench_restore.test.js';
import './workbench_editors.test.js';
import './workbench_editor_area.test.js';
import './workbench_render.test.js';
import './workbench_drag.test.js';
import './workbench_prompts_mounted.test.js';
import './editor_tab_reorder.test.js';
import './editor_tab_reorder_ui.test.js';
import './explorer_actions.test.js';
import './app_menu.test.js';
import './settings.test.js';
// Marks for the messages sent to Claude Code: the recorded runs replayed through xterm headless.
import './agent_message_marks.test.js';
import './terminal_intellisense.test.js';
import './suggestion_layer.test.js';
import './ipc_contract.test.js';
import './editor_unsaved.test.js';
import './unsaved_guard.test.js';
import './editor_windows_paths.test.js';
import './keybindings_platform.test.js';
import './menu_contract.test.js';
import './init_once.test.js';
import './terminal_compat.test.js';
import './hangul_inline_ime.test.js';
import './modify_other_keys.test.js';
import './unicode_widths.test.js';
import './no_folder.test.js';
import './keybinding_table.test.js';
import './pty_reload_leak.test.js';
import './fit_reports_size.test.js';
import './webgl_lifecycle.test.js';
import './atlas_repair.test.js';
import './webgl_engine_model.test.js';
import './tab_names.test.js';
import './backend_tree_contract.test.js';
import './configurable_keybindings.test.js';
import './chords_input_source.test.js';
import './native_menu.test.js';
import './git_status.test.js';
import './sticky_command.test.js';
import './open_recent.test.js';
import './search_contract.test.js';
import './command_history.test.js';
import './terminal_profiles.test.js';
import './explorer_filter.test.js';
import './terminal_links.test.js';
import './tab_activity.test.js';
import './find_and_zoom.test.js';
import './agents.test.js';
import './held_start_marker.test.js';
import './agent_lifecycle.test.js';
import './suggest_geometry.test.js';
import './mouse_reporting.test.js';
import './mouse_reporting_drag.test.js';
import './mouse_reporting_headless.test.js';
import './clipboard_keys.test.js';
import './sync_output.test.js';
import './wheel_headless.test.js';
import './program_notifications.test.js';
import './focus_report.test.js';
import './pane_zoom.test.js';
import './layout_templates.test.js';
import './pty_output_bus.test.js';
import './shell_restart.test.js';
import './terminal_right_click.test.js';
import './terminal_right_click_headless.test.js';
// Korean through an IME into real xterm 6 on a page that is Windows (no macOS inline IME), in OpenCode's terminal state: plain typing, Backspace mid-syllable, focus taken, Enter (T-20261205-073945-8a18 Run 1 repro).
import './ime_composition_headless.test.js';
import './agent_resume_opencode.test.js';
import './agent_resume_banner_mounted.test.js';
import './confirm_dialog.test.js';
import './settings_window.test.js';
// The Settings tree (T-20261213-122228-9c68, P1): every buildItems row on exactly one of the 15 pages on both platforms, the ranked search finding what the old one found, the result list's and the tree's keys, Escape clearing the search, the focus trap's filter, the page kept for the session and never saved, matchingCommands in keybindings.js, the theme preview let go with its page (ST-*).
import './settings_tree.test.js';
import './activity_bar.test.js';
import './workspace_names.test.js';
import './startup_restore.test.js';
import './hyperlinks.test.js';
import './palette_results.test.js';
import './explorer_deep_folders.test.js';
import './palette_mounted.test.js';
import './editor_panel_logic.test.js';
import './editor_read_failures.test.js';
import './drop_paths.test.js';
import './drop_paths_spec.test.js';
import './terminal_file_drop.test.js';
import './output_paths.test.js';
import './output_context.test.js';
import './reveal_links.test.js';
import './reveal_links_headless.test.js';
// The *_headless suites' browser start (headless_browser.js): bounded retries in fresh sessions, failed starts torn down; no browser needed (HBS-*).
import './headless_browser_start.test.js';
import './paste_warning.test.js';
// Bundle 7, F7: files copied in Finder or Explorer paste as their paths (right-click, the browser's paste with 'Files', the setting, read-only); PF-99 tears down.
// Here, not at the end: like paste_warning above, it imports @xterm/headless statically, before later files register the module hooks that turn `@xterm/*` into test doubles.
import './paste_files.test.js';
import './batch_job_reply.test.js';
import './explorer_trash.test.js';
import './explorer_row_menu.test.js';
// A context menu taller than the window: bounded, scrolling, open while it scrolls.
import './context_menu_mounted.test.js';
// The AGENT SESSIONS inline editor, mounted with its own stores and mock (C-03).
import './agent_sessions_rename_mounted.test.js';
import './editor_session_restore.test.js';
import './terminal_progress.test.js';
import './attention.test.js';
import './terminal_status.test.js';
// Claude Code's working and idle state and its completion entry; its own teardown (AA-99).
import './agent_activity.test.js';
// Claude Code's OSC 7501 status reports (bundle 6, B1, step P2): the mapping, the trust gate, ownership over the title path, the message helper and the setting; its own teardown (PS-99).
import './program_status.test.js';
import './branch_store.test.js';
import './theme_import.test.js';
import './theme_gallery.test.js';
import './split_polish.test.js';
import './secret_input.test.js';
import './split_lock_headless.test.js';
import './output_path_headless.test.js';
import './strip_overlay_mounted.test.js';
import './perf_mode.test.js';
import './flow_control.test.js';
import './output_pacing.test.js';
import './project_commands_backend_mock.test.js';
import './project_commands.test.js';
import './project_commands_store.test.js';
import './project_commands_palette.test.js';
import './project_commands_run.test.js';
import './project_commands_dialog_mounted.test.js';
import './scrollback_backend_mock.test.js';
import './scrollback_snapshot.test.js';
import './scrollback_saver.test.js';
import './scrollback_restore.test.js';
import './scrollback_exit.test.js';
import './scrollback_store.test.js';
import './control_backend_mock.test.js';
import './control_keys.test.js';
import './control_scope.test.js';
import './control_dispatcher.test.js';
import './claude_startup_headless.test.js';
// Last: it puts the mock's agent session history and the page storage back (AH-99).
import './agent_history_contract.test.js';
// After it, each with its own teardown (AHR-99, AHS-99): the recorder, and resuming from the history.
import './agent_history_recording.test.js';
import './agent_history_resume.test.js';
// The palette's pick and the question before Clear; its own teardown (AHP-99).
import './agent_history_palette.test.js';
// Claude Code's own titles and the never-saved rule; its own teardown (AHC-99).
import './agent_history_claude_titles.test.js';
// What the user curates: pin, rename, groups, archive, delete; its own teardown (AHG-99).
import './agent_history_curation.test.js';
// Live Claude Code titles from the terminal's title; its own teardown (AHT-99).
import './agent_history_live_titles.test.js';
import './agent_sessions_menus.test.js';
// Prompt marks on the terminal's scrollbar: the tracker against xterm headless, then the real ruler in a browser.
import './prompt_marks.test.js';
import './prompt_marks_headless.test.js';
// One Monaco model per open file: the rules against the store, then the real editor in a browser.
import './editor_models.test.js';
import './editor_models_headless.test.js';
// One drag for both kinds across the workbench, and the pixel minimums, in a real browser (sibling C, AC-C4).
import './workbench_drag_headless.test.js';
import './workbench_commands.test.js';
import './workbench_focus_headless.test.js';
import './workbench_features.test.js';
import './monaco_chunk.test.js';
// Fork Conversation (bundle 1, A1): a new terminal, one fork line, the history linked; FK-99 tears down.
import './agent_fork.test.js';
// Copy Context (bundle 1, A3): the last N lines, plain, secrets masked, copied in the gesture; CC-99 tears down.
import './copy_context.test.js';
// Keep-awake (bundle 1, A4): the backend told only when a Claude Code terminal starts or stops Working; KA-99 tears down.
import './keep_awake.test.js';
// Next/Previous Tab and Go to Tab 1-8/Last (bundle 2, A5-1/A5-2) over a focused terminal; TN-99 tears down.
import './tab_navigation.test.js';
// Reopen Closed Terminal (bundle 2, A5-4): closed terminals back as fresh shells, memory only; RC-99 tears down.
import './reopen_closed_terminal.test.js';
// The Ctrl+Tab switcher (bundle 2, A5-3): the terminals most recently used, every group's, memory only; MRU-99 tears down.
import './tab_mru.test.js';
// macOS text-editing keys (bundle 2, A6): ⌘←/→/Backspace/Delete as Ctrl+A/E/U/K, normal screen only; ME-99 tears down.
import './mac_editing_keys.test.js';
// Option as Meta (bundle 2, A7): macOptionIsMeta on macOS only, new and live terminals; OM-99 tears down.
import './option_as_meta.test.js';
// OSC 52 (bundle 2, A8): programs setting the clipboard, writes only and off by default, one notice per terminal; O52-99 tears down.
import './osc52.test.js';
// Explorer Reveal and Open Terminal Here (bundle 2, A12-1/A12-2): fs_reveal_path and a strict createTab; EXO-99 tears down.
import './explorer_open_actions.test.js';
// A split divider let go after a press (bundle 3, U2-F2/F3): a window pointerdown and a document pointerup/pointercancel blur only the separator the press focused; DV-99 tears down.
import './separator_focus.test.js';
// The fade at the edge of an overflowing tab strip (bundle 3, U3-F1/F2): edgeFadeSides, the watcher, the hook's per-render step, the masks.
import './edge_fade.test.js';
// How long a TERMINALS agent row's state has held (bundle 3, U5-F1/F2): elapsedLabel, elapsedSince, the minute clock and useMinuteNow.
import './elapsed_time.test.js';
// Toasts (bundle 3, U6-F1/F2): the store on fake timers (TOAST_MS, three at most, a repeat replaces) and ToastHost mounted; TO-99 tears down.
import './toast_store.test.js';
// Copy feedback (bundle 3, U6-F3): Copy Path, Copy Context and Copy Session ID say what they did in a toast; CF-99 tears down.
import './copy_feedback.test.js';
// The kitty keyboard protocol (bundle 4, A1): flag 1 only, its stacks, the guards, and the keys beside modifyOtherKeys.
import './kitty_keyboard.test.js';
// A read-only terminal (bundle 4, A3): its gate on xterm's user-input signal, the replies that pass, the programmatic refusals.
import './read_only.test.js';
// Copy Last Command Output (bundle 4, A2): the tracker on OSC 133 C/D markers, the range, the reasons, the toasts; LCO-99 tears down.
import './last_command_output.test.js';
// Send to Agent (bundle 4, A4): the @ reference, the agent terminal it goes to, the paste and every refusal.
import './send_to_agent.test.js';
// The tab hover card (Orca bundle 4, B12): its rows, its cleaning, and when it shows (fake timers), Escape and aria-describedby.
import './tab_hover_card.test.js';
// Show CPU and Memory (bundle 4, B8, page side): the formatting, the store, and when the sampler asks (fake timers, a mocked invoke); RU-99 tears down.
import './resource_usage.test.js';
// Image tabs (Orca bundle 5, B4, page side): the mock fs_read_image held to the backend's shape and words, and imagePreview.js.
import './image_preview.test.js';
// Preview tabs (Orca bundle 5, step P3): image and Markdown preview tabs in editorStore — opened, de-duplicated by kind and path, never dirty, never saved, closed unasked.
import './editor_preview_tabs.test.js';
// Markdown preview (Orca bundle 5, B3, step P6): markdownPreview.js — links and images classified, the caps, the source bound and flattening, cleaning, heading ids, raw HTML as text, the urlTransform — with the plugin run through remark-parse.
import './markdown_preview.test.js';
// Markdown parsed in a worker (Orca bundle 5, B3, step P6b, OQ-B3g): the pipeline's allow-list, the worker, the client's time limit and queue (fake worker, fake clock, and a real worker thread), only the worker importing the parser, the worker as Vite builds it.
import './markdown_render_worker.test.js';
// The Markdown preview, mounted (Orca bundle 5, B3, step P7): an external link asks in the app's own dialog and only Open opens it, file links open, anchors scroll their own preview, inert links do nothing, images read 4 at once and stopped with the preview, the renderer's results and states (fake worker).
import './markdown_preview_mounted.test.js';
import './markdown_preview_live.test.js';
// The image and Markdown previews in a real browser (Orca bundle 5, P9): the built app in dist/ with and without the production CSP, a hostile SVG and a hostile Markdown document against a counting listener, the Markdown worker's origin and its 5 s limit; PH-99 tears down.
import './preview_headless.test.js';
// A terminal hidden five minutes gives its WebGL renderer back (B10-A) in a real browser: the built app in dist/ with live WebGL, the rule run through the lab's ageHidden, 20 switches before and after aging, columns, ink, marks; HR-99 tears down.
import './webgl_hidden_release_headless.test.js';
// The Windows IME composition guard, rule by rule, against an xterm 6.0.0 stand-in (IG-*), and the opt-in IME trace (IT-*; its last case turns it off and empties it) — T-20261205-073945-8a18.
import './ime_composition_guard.test.js';
import './ime_trace.test.js';
// auto_typed on the shells NexTerm types into on its own, and only those (bundle 7, P1: Oh My Zsh's update question eats the first typed character); ATS-99 tears down.
import './auto_typed_spawn.test.js';
// Lines NexTerm types on its own held for a shell that reports its first prompt, with no time limit: Type Now, Cancel, close, exit, several waiters (task A, item 1; PH-*).
import './prompt_hold.test.js';
// The strip that shows that hold, mounted with real React: only during a hold, Type Now (disabled while typing is hidden) and Cancel, no focus taken, above the terminal (task A, item 1, AC8; PW-*).
import './prompt_wait_strip_mounted.test.js';
// Draw Bold Text in Bright Colors (bundle 7, F3): the setting on new and live terminals, SGR 1;31 in @xterm/headless (loaded long before, by agent_message_marks), the renderers' redraw hooks; BB-99 tears down.
import './bold_bright_colors.test.js';
// OSC 8 file: hyperlinks open in the editor (bundle 7, F2): the handler on what @xterm/headless stored (OX-*), then real xterm 6 clicked in headless Chromium (OL-*; OL-99 tears down).
import './osc8_file_links_headless.test.js';
// Draw Bold Text in Bright Colors as drawn (bundle 7, F3; AC-F3-3): SGR 1;31 in real xterm 6's DOM renderer under headless Chromium, per setting value and after a live toggle (BH-*; BH-99 tears down).
import './bold_bright_colors_headless.test.js';
// Copy Diagnostics (T-20261207-212239-a374, AC4): every problem the backend prints goes through diagnostics::report — a source scan of src-tauri/src, test-only code and program_status's opt-in trace aside (DBS-*).
import './diagnostics_backend_sites.test.js';
// Copy Diagnostics, the page ring (AC6): window errors, rejections, console.error/warn and error toasts recorded, bounded, collapsed, masked, never recursing; and (AC15) the terminal store's fallbacks keep the user's command line, folder and titles out of the ring and the full report (DC-*; DC-99 tears down).
import './diagnostics_capture.test.js';
// Copy Diagnostics, the masker (AC7): invented home, user, host and secret canaries in every spelling, none left, in the text and in the report; the report never holds terminal text, typed input, clipboard, env values, file contents, titles or folders (AC8) and stays within 64 KiB (AC10) (DM-*).
import './diagnostics_masking.test.js';
// Copy Diagnostics, the report (P4): rendererSummary on the real registry under the WebGL model (RS-*), the settings classification (AC9) and the builder's rules (DR-*).
import './diagnostics_report.test.js';
// Copy Diagnostics, the error boundary (F12, AC12; Q3 = a): a component that throws while drawing leaves the masked summary and a Copy Diagnostics button that copies through the mock, and the error in the page ring; main.jsx wraps App in it (EB-*).
import './diagnostics_error_boundary.test.js';
// Copy Diagnostics fails closed (failure-1 sections 1-3): the scrubber (paths, URLs, quoted text), the console capture's first-argument rule, error toasts as fixed words, the reviewers' title, link and path probes on the real modules, and the backend's entries scrubbed in the report (DF-*).
import './diagnostics_fail_closed.test.js';
// Copy Diagnostics fails closed: every console.warn / console.error of src/ listed with its class (fixed, scrubbed, withheld); a new or changed site fails until classified (DCS-*).
import './diagnostics_console_sites.test.js';
// The CI workflow's shape, read line by line (T-20261207-212239-e15b): Node from .nvmrc in every setup-node step, the pinned clippy job with -D warnings in both crates (blocking on all three platforms), the release job needing it, the smoke step on every build platform (blocking on all three, Linux under xvfb-run) and its smoke-<platform> artifact, never matching the release's nexterm-*; signed updater artifacts on v* tags only (B7, P7: the tag-only overlay and signing secrets, the preflight, .sig collected, latest.json and the signature re-check before publishing, exactly 13 assets, NexTerm.portable in the portable zip, branch builds unchanged); each check also run on the real file with one regression put in (CW-*).
import './ci_workflow.test.js';
// The smoke check (T-20261207-212239-e15b): checkReport.js's verdict on an S7 performance report, every failure kind by name; smoke.js with spawn, clock and signals injected — the timeout, the early exit, the stop of its own process (group) only, Windows' taskkill (SR-*).
import './smoke_report.test.js';
// The terminal store's surface, pinned before its split (T-20261211-174713-c8f9, P1): terminalStore.js's export names and types, the state keys in order with their types, no sibling src/stores/terminal*.js module reaching the facade, and only the store importing a sibling (TSS-*).
import './terminal_store_surface.test.js';
// The documents' links (T-20261211-174713-81b7, R0): every relative link and #anchor in README.md, TEST_INFRA.md, WINDOWS_VERIFICATION.md and docs/guide/*.md lands on a file and a GitHub heading slug; the checker run on hand-made documents and on the real README with one link broken (DL-*).
import './doc_links.test.js';
// README with its guide pages put back (T-20261211-174713-81b7, R-G5): tests/e2e/harness/readmeWithGuide.js replaces each README stub by its docs/guide page, heading shift undone and navigation line dropped, and throws on a stub or page that matches none or two; a hand-made fixture, the throws, and every real page with exactly one stub (RWG-*).
import './readme_with_guide.test.js';
// The 1.0 compatibility contract (T-20261219-224308-3eaa, P7): docs/guide/compatibility.md against the code it promises about — nexterm-cli's commands, flags and exit codes, the control API's version, variables, keys and error codes, OSC 7501's answer, keys and body limit, SCHEMA_VERSION with the settings promise (Q2), .nexterm/commands.json format 1 — found by pattern, each check also run with one value changed in memory (CC-*).
import './compat_contract.test.js';
// The build's version and update day (T-20261211-234110-9232, F1/F2, AC3): resolveBuildInfo with injected readers — the commit's own day, the UTC build date marked 'build' for a git that throws, is silent or prints nonsense, never a throw; package.json's version; the real reader without a shell, stderr dropped, at most 2 s, silent outside a repository; vite.config.js's define and buildInfo.js's typeof guard and labels (BI-*).
import './build_info.test.js';
// About NexTerm, mounted (T-20261211-234110-9232, F4/F5, AC6): runMenuAction('about') opens the dialog (role=dialog, aria-modal, named NexTerm, icon, version, update day); Escape (and its repeats) reach nothing behind it, Close and a press beside it close it, modalHeld() while open, the keyboard back to the opener (the terminal for the status bar's button), Tab kept inside; isAboutOpen never saved (AB-*).
import './about_dialog_mounted.test.js';
// In-app updates, the configuration (T-20261219-224308-9456, B7, P1; AC2, AC13): tauri.conf.json's plugins.updater is the one endpoint, pubkey '' and installMode passive, nothing else; createUpdaterArtifacts absent or false outside a tag-only overlay; no updater:/process: permission in any capability; package.json's dependency names pinned; connect-src unchanged; each check also run with one thing changed in memory (UC-*).
import './updater_config.test.js';
// In-app updates, the modes (T-20261219-224308-9456, B7, P3; AC5): src/lib/updateMode.js on a clock moved by hand, driven through the run-2 wrappers against the mock — Off makes no update_check in startup + 48 h, Check checks at 30 s and 24 h later and never downloads, Install downloads only for the kinds NexTerm updates itself, and no mode, kind, state or sequence of events restarts without Restart Now; the scheduler's mode changes, early and late timers (UM-*).
import './update_mode.test.js';
// In-app updates, the store (T-20261219-224308-9456, B7, P4; AC7): src/stores/updateStore.js driven through idle, checking, available, downloading, ready, error, not-configured and manual against the mock — told once per version, Open Download Page on the release tag, Install downloads in the background and stops at ready, nothing installs or restarts; one scheduler, the mode followed live; runMenuAction('check-for-updates') and the palette's Check for Updates… (US-*).
import './update_store.test.js';
// In-app updates, what a restart stops (T-20261219-224308-9456, B7, P6; AC9): src/lib/updateRestart.js counts terminals, agents working / waiting (blocked) / idle and unsaved tabs exactly from terminalStore and editorStore fixtures, zero, one and many; the warning's words follow the restore settings; prepareRestart asks Save / Don't Save / Cancel (kind 'restart') before the scrollback flush and flushes nothing on Cancel (UR-*).
import './update_restart.test.js';
// The restart warning, mounted (T-20261219-224308-9456, B7, P6; AC9): the counts drawn, Later focused, Escape / Later / the close button never call update_install_and_restart, Restart Now calls it only after the unsaved prompt and the scrollback flush resolved, Cancel restarts nothing, a rejected install is shown and the update stays ready, a double-click's second click does not restart (UD-*).
import './update_restart_dialog_mounted.test.js';
// In-app updates, latest.json (T-20261219-224308-9456, B7, P7; AC11): scripts/updater-manifest.mjs on fixture asset names and .sig contents writes exactly the expected latest.json (the four installer keys src-tauri/src/updater/mod.rs asks for plus the plain {os}-{arch} keys, NSIS for Windows), and refuses a missing .sig, an unknown asset, an empty signature and a tag/version mismatch, writing nothing (LJ-*).
import './updater_manifest.test.js';
// In-app updates, the signature re-check (T-20261219-224308-9456, B7, P7; AC11, Q6): scripts/verify-updater-signatures.mjs with throwaway Ed25519 keys made in memory — minisign's own vectors and fixture files signed here accepted, a tampered file, a wrong key, a tampered trusted comment and a signature made for another version rejected; a whole release in a temporary folder; --check-pubkey for the tag preflight (VS-*).
import './updater_signatures.test.js';

async function run() {
  console.log('====================================================');
  console.log('  NexTerm — Multi-Agent & Chat Adversarial Suite    ');
  console.log('====================================================');

  const { stats, results } = await runnerContext.run();

  for (const suite of results) {
    console.log(`\n▶ ${suite.name}`);
    for (const t of suite.tests) {
      if (t.status === 'passed') {
        console.log(`  ✔ ${t.name} (${t.durationMs}ms)`);
      } else if (t.status === 'skipped') {
        // Loud on purpose: a skipped case checked nothing, and reading it as a
        // tick is how a suite comes to report green while testing nothing.
        console.log(`  ○ ${t.name} — SKIPPED${t.reason ? `: ${t.reason}` : ''}`);
      } else {
        console.log(`  ✖ ${t.name} (${t.durationMs}ms)`);
        if (t.error) {
          console.log(`    Error: ${t.error.stack || t.error.message}`);
        }
      }
    }
  }

  console.log('\n----------------------------------------------------');
  console.log('Adversarial Test Execution Summary:');
  console.log(`  Suites:   ${stats.totalSuites} executed`);
  console.log(`  Tests:    ${stats.totalTests} total`);
  console.log(`  Passed:   ${stats.passed}`);
  if (stats.skipped > 0) console.log(`  Skipped:  ${stats.skipped}   <- checked nothing`);
  console.log(`  Failed:   ${stats.failed}`);
  console.log(`  Duration: ${(stats.durationMs / 1000).toFixed(2)}s`);
  console.log('----------------------------------------------------');

  if (stats.failed > 0) {
    console.log('\n❌ ADVERSARIAL STRESS TEST DETECTED DEFECTS!\n');
    process.exit(1);
  } else {
    console.log('\n✅ ALL ADVERSARIAL STRESS TESTS PASSED!\n');
    process.exit(0);
  }
}

run().catch((err) => {
  console.error('Runner failure:', err);
  process.exit(1);
});
