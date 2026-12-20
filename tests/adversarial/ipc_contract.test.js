/**
 * The IPC layer used to answer ANY failure from a Tauri command by returning
 * fabricated data from the in-browser mock bridge. Inside the packaged app
 * that turned a refused or failed command into a success: a save that could
 * not reach the disk reported OK and the user's edit was lost.
 *
 * The rule these tests pin down: only a failure to LOAD the bridge module may
 * fall back to the mock. A command's own rejection must reach the caller.
 */

import { describe, test, assert } from '../e2e/harness/testFramework.js';
import {
  diagnosticsSnapshot, invoke, listen, isTauri, mockBridge, openInExternalEditor, pathKinds, revealInFileManager, writeClipboardText,
  UPDATE_ERROR_CODES, UPDATE_PROGRESS_EVENT, updateErrorCode, updateStatus, updateCheck, updateDownload, updateInstallAndRestart,
} from '../../src/lib/ipc.js';
import { readdirSync, readFileSync } from 'node:fs';

/** Run `fn` while the page claims to be inside Tauri, with no runtime behind it. */
async function pretendingToBeInTauri(fn) {
  globalThis.window = globalThis.window || {};
  const had = Object.prototype.hasOwnProperty.call(window, '__TAURI_INTERNALS__');
  const previous = window.__TAURI_INTERNALS__;
  window.__TAURI_INTERNALS__ = {};
  try {
    return await fn();
  } finally {
    if (had) window.__TAURI_INTERNALS__ = previous;
    else delete window.__TAURI_INTERNALS__;
  }
}

describe('IPC failure contract', () => {
  test('a failing command rejects instead of returning mock data', async () => {
    await pretendingToBeInTauri(async () => {
      assert.equal(isTauri(), true);
      // The mock happens to hold this file, so a fallback would look like a
      // perfectly ordinary success.
      await assert.rejects(() => invoke('fs_read_file', { path: '/workspace/README.md' }));
    });
  });

  test('a failing write rejects rather than reporting a save that never happened', async () => {
    await pretendingToBeInTauri(async () => {
      await assert.rejects(() =>
        invoke('fs_write_file', { path: '/workspace/README.md', content: 'x' })
      );
    });
  });

  test('a failing subscription rejects rather than silently simulating the stream', async () => {
    await pretendingToBeInTauri(async () => {
      await assert.rejects(() => listen('pty-output', () => {}));
    });
  });

  test('outside Tauri the mock still serves both invoke and listen', async () => {
    assert.equal(isTauri(), false);
    const content = await invoke('fs_read_file', { path: '/workspace/README.md' });
    assert.equal(typeof content, 'string');
    const unlisten = await listen('pty-output', () => {});
    assert.equal(typeof unlisten, 'function');
    unlisten();
  });

  test('an unknown command rejects on the mock path too', async () => {
    await assert.rejects(() => mockBridge.invoke('fs_definitely_not_a_command', {}), /Unknown IPC command/);
  });

  test('the OpenCode version check of v0.32.0 to v0.35.x is gone: the mock rejects it as unknown, and the backend does not register it', async () => {
    // Its name built from parts, so the sweep for the retired names in src/ and tests/ stays empty.
    const retired = ['opencode', 'version'].join('_');
    await assert.rejects(() => mockBridge.invoke(retired, {}), /Unknown IPC command/);
    const main = readFileSync(new URL('../../src-tauri/src/main.rs', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
    const from = main.indexOf('tauri::generate_handler![');
    assert.ok(from > 0, 'no generate_handler! in main.rs');
    const handlers = main.slice(from, main.indexOf('])', from));
    assert.equal(handlers.includes('commands::agent::agent_sessions,'), true, 'the conversation list it sat beside is still registered');
    assert.equal(handlers.includes(retired), false, 'the version check is still registered');
  });
});

// The names in a terminal's output that Cmd/Ctrl+click shows in the file
// manager (src/lib/outputPaths.js). The mock answers by the backend's rules
// (src-tauri/src/fs/reveal.rs) — when the two disagree the mock wins the test
// and the user loses.
describe('IPC: fs_path_kinds and fs_reveal_path', () => {
  test('inside Tauri, the answer of the backend or its rejection — never one of the mock', async () => {
    await pretendingToBeInTauri(async () => {
      // The mock knows this folder; a fallback would answer 'dir'.
      await assert.rejects(() => pathKinds(['/workspace/src']));
      // And would record a reveal that never happened.
      const before = mockBridge.revealed.length;
      await assert.rejects(() => revealInFileManager('/workspace/src'));
      assert.equal(mockBridge.revealed.length, before);
    });
  });

  test('the mock answers kinds as the backend does: absolute, local, at most a row of them', async () => {
    const kinds = await pathKinds([
      '/workspace/src',
      '/workspace/README.md',
      '/workspace/src/',
      '/workspace/nope',
      'src',
      '',
      '\\\\host\\share\\x',
      '//host/share/x',
      '\\\\?\\UNC\\host\\share',
      `/workspace/${'x'.repeat(4096)}`,
      '/',
    ]);
    assert.deepEqual(kinds, ['dir', 'file', 'dir', null, null, null, null, null, null, null, 'dir']);
    assert.equal((await pathKinds(Array(64).fill('/workspace'))).length, 64);
    await assert.rejects(() => pathKinds(Array(65).fill('/workspace')), /At most 64/);
  });

  test('the mock refuses a reveal the backend refuses, and records the rest', async () => {
    const before = mockBridge.revealed.length;
    await revealInFileManager('/workspace/src');
    assert.deepEqual(mockBridge.revealed.slice(before), [{ path: '/workspace/src', kind: 'dir' }]);
    await assert.rejects(() => revealInFileManager('//host/share/x'), /another machine/);
    await assert.rejects(() => revealInFileManager('src'), /Not an absolute path/);
    await assert.rejects(() => revealInFileManager('/workspace/gone.txt'), /Cannot show/);
    assert.equal(mockBridge.revealed.length, before + 1);
  });
});

// The open folder's `.nexterm/commands.json` (src-tauri/src/fs/project_commands.rs).
// The mock and the backend are held to one shape and one set of words here,
// read from both sources: what the palette is built against in the browser
// suites is what the app gets.
describe('IPC: project_commands_read', () => {
  /** A source file of the repository, line endings as LF whatever the checkout made them. */
  const source = (relative) => readFileSync(new URL(relative, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
  const rust = () => source('../../src-tauri/src/fs/project_commands.rs');
  /** The backend's `const NAME: &str = "…";` sentences, by name, `\u{…}` read as Rust reads it. */
  const rustSentences = () => Object.fromEntries(
    [...rust().matchAll(/^const (\w+): &str = "([^"]*)";$/gm)].map(([, name, text]) => [
      name,
      text.replace(/\\u\{([0-9a-fA-F]+)\}/g, (_, hex) => String.fromCodePoint(parseInt(hex, 16))),
    ])
  );

  test('inside Tauri, the backend answers or rejects — never the mock, which reads nothing', async () => {
    const before = mockBridge.projectCommandsReads.length;
    await pretendingToBeInTauri(async () => {
      await assert.rejects(() => invoke('project_commands_read'));
    });
    assert.equal(mockBridge.projectCommandsReads.length, before);
  });

  test('registered, takes nothing from the webview, and reads on the blocking pool', () => {
    const main = source('../../src-tauri/src/main.rs');
    const handler = main.slice(main.indexOf('generate_handler!['), main.indexOf('])', main.indexOf('generate_handler![')));
    assert.ok(handler.includes('commands::fs::project_commands_read,'), 'in generate_handler!');
    const commands = source('../../src-tauri/src/commands/fs.rs');
    assert.match(
      commands,
      /#\[tauri::command\(rename_all = "snake_case"\)\]\npub async fn project_commands_read\(state: State<'_, AppState>\) -> Result<fs::project_commands::ProjectCommandsFile, String> \{\n\s*let root = state\.workspace\.root\(\);\n\s*tauri::async_runtime::spawn_blocking\(move \|\| fs::project_commands::read\(root\.as_deref\(\)\)\)/
    );
  });

  test('four answers, told apart by `status`, each with only its own fields and the folder read — in the backend and in the mock', async () => {
    const source = rust();
    const start = source.indexOf('#[serde(tag = "status", rename_all = "lowercase")]\npub enum ProjectCommandsFile {\n');
    assert.ok(start >= 0, 'internally tagged by `status`, the variant names in lower case');
    const body = source.slice(start, source.indexOf('\n}\n', start));
    const variants = body
      .split('\n')
      .slice(2)
      .map((line) => line.trim())
      .filter((line) => line && !line.startsWith('///'));
    assert.deepEqual(variants, [
      'None {',
      '#[serde(skip_serializing_if = "Option::is_none")]',
      'root: Option<String>,',
      '},',
      'Refused { root: String, reason: String },',
      'Error { root: String, reason: String },',
      'Ok { root: String, text: String, sha256: String },',
    ]);

    const keys = (answer) => Object.keys(answer).sort();
    const forced = mockBridge.projectCommandsAnswer;
    try {
      mockBridge.projectCommandsAnswer = null;
      const none = await invoke('project_commands_read');
      assert.equal(none.status, 'none');
      assert.deepEqual(keys(none), ['root', 'status'], 'the mock always has a folder open');
      assert.equal(none.root, await invoke('fs_get_root'), 'named as fs_get_root names it');
      mockBridge.files.set('/workspace/.nexterm/commands.json', '{}');
      assert.deepEqual(keys(await invoke('project_commands_read')), ['root', 'sha256', 'status', 'text']);
      mockBridge.files.set('/workspace/.nexterm/commands.json', 'x'.repeat(262145));
      assert.deepEqual(keys(await invoke('project_commands_read')), ['reason', 'root', 'status']);
    } finally {
      mockBridge.files.delete('/workspace/.nexterm/commands.json');
      mockBridge.projectCommandsAnswer = forced;
    }
  });

  test('the mock refuses in the backend\'s own words, at the backend\'s cap', async () => {
    assert.match(rust(), /^pub const MAX_BYTES: u64 = 256 \* 1024;$/m);
    assert.match(source('../../src/lib/ipc.js'), /^const MOCK_PROJECT_COMMANDS_MAX_BYTES = 256 \* 1024;$/m);
    const said = rustSentences();
    for (const name of ['DIR_NOT_A_FOLDER', 'NOT_A_FILE', 'TOO_LARGE', 'NOT_UTF8', 'OFF_MACHINE']) {
      assert.equal(typeof said[name], 'string', `the backend says ${name} in one sentence`);
    }
    const dir = '/workspace/.nexterm';
    const file = `${dir}/commands.json`;
    const reasonFor = async (arrange, undo) => {
      arrange();
      try {
        return (await invoke('project_commands_read')).reason;
      } finally {
        undo();
      }
    };
    assert.equal(
      await reasonFor(() => mockBridge.files.set(dir, '{}'), () => mockBridge.files.delete(dir)),
      said.DIR_NOT_A_FOLDER
    );
    assert.equal(
      await reasonFor(() => mockBridge.directories.add(file), () => mockBridge.directories.delete(file)),
      said.NOT_A_FILE
    );
    assert.equal(
      await reasonFor(() => mockBridge.files.set(file, 'x'.repeat(262145)), () => mockBridge.files.delete(file)),
      said.TOO_LARGE
    );
  });
});

// A program's OSC 52 write (src/lib/osc52.js → clipboard_write_text,
// src-tauri/src/commands/clipboard.rs). The mock holds the backend's line.
describe('IPC: clipboard_write_text', () => {
  const source = (relative) => readFileSync(new URL(relative, import.meta.url), 'utf8').replace(/\r\n/g, '\n');

  test('registered, async, and capped at the same 131072 bytes in the backend', () => {
    const main = source('../../src-tauri/src/main.rs');
    const handler = main.slice(main.indexOf('generate_handler!['), main.indexOf('])', main.indexOf('generate_handler![')));
    assert.ok(handler.includes('commands::clipboard::clipboard_write_text,'), 'in generate_handler!');
    const rust = source('../../src-tauri/src/commands/clipboard.rs');
    assert.match(rust, /#\[tauri::command\(async, rename_all = "snake_case"\)\]\npub fn clipboard_write_text\(text: String\) -> Result<\(\), String> \{\n\s*check_write\(&text\)\?;/);
    assert.match(rust, /^pub const MAX_WRITE_BYTES: usize = 131_072;$/m);
  });

  test('the mock refuses empty and over-long text without quoting it, and records the rest', async () => {
    const before = mockBridge.clipboardWrites;
    await assert.rejects(() => writeClipboardText(''), /nothing to put on the clipboard/);
    const secret = 'secret-payload-';
    const over = secret.repeat(Math.ceil(131073 / secret.length));
    await assert.rejects(() => writeClipboardText(over), (err) => /too much/.test(err.message) && !err.message.includes(secret));
    // Bytes, not UTF-16 units: 43691 three-byte characters are 131073 bytes.
    await assert.rejects(() => writeClipboardText('한'.repeat(43691)), /too much/);
    assert.equal(mockBridge.clipboardWrites, before, 'nothing refused was recorded');
    const exact = 'a'.repeat(131072);
    await writeClipboardText(exact);
    assert.equal(mockBridge.lastClipboardWrite, exact);
    assert.equal(mockBridge.clipboard.text, exact, 'it is what a right-click would paste next');
    assert.equal(mockBridge.clipboardWrites, before + 1);
    mockBridge.lastClipboardWrite = null;
    mockBridge.clipboard = { text: '', has_image: false };
  });
});

// Open in External Editor in the Explorer (src/lib/ipc.js openInExternalEditor
// → fs_open_in_external_editor, src-tauri/src/commands/fs.rs). Tauri hands a
// command its arguments by name, so the wrapper's keys and the Rust
// parameters must be the same two words, in the same order.
describe('IPC: fs_open_in_external_editor', () => {
  const source = (relative) => readFileSync(new URL(relative, import.meta.url), 'utf8').replace(/\r\n/g, '\n');

  test('registered, async, and taking exactly the wrapper\'s command and path', () => {
    const main = source('../../src-tauri/src/main.rs');
    const handler = main.slice(main.indexOf('generate_handler!['), main.indexOf('])', main.indexOf('generate_handler![')));
    assert.ok(handler.includes('commands::fs::fs_open_in_external_editor,'), 'in generate_handler!');

    const rust = source('../../src-tauri/src/commands/fs.rs');
    const signature = rust.match(
      /#\[tauri::command\(rename_all = "snake_case"\)\]\npub async fn fs_open_in_external_editor\(\n((?:\s+\w+: [^\n]+,\n)+)\) -> Result<\(\), String> \{\n/
    );
    assert.ok(signature, 'an async snake_case command that answers Result<(), String>');
    const params = signature[1].trim().split(/,\n\s*/).map((p) => p.replace(/,$/, ''));
    assert.deepEqual(params, ["state: State<'_, AppState>", 'command: String', 'path: String']);

    const ipc = source('../../src/lib/ipc.js');
    const wrapper = ipc.match(/^export function openInExternalEditor\((\w+), (\w+)\) \{\n\s*return invoke\('fs_open_in_external_editor', \{ (\w+), (\w+) \}\);\n\}$/m);
    assert.ok(wrapper, 'the wrapper passes its two arguments by name, nothing else');
    const fromWebview = params.slice(1).map((p) => p.split(':')[0]);
    assert.deepEqual(wrapper.slice(1, 3), fromWebview, 'its parameters');
    assert.deepEqual(wrapper.slice(3, 5), fromWebview, 'the keys it sends');
  });

  test('inside Tauri, the backend answers or rejects — never the mock, which records nothing', async () => {
    const before = mockBridge.externalEditorOpens.length;
    await pretendingToBeInTauri(async () => {
      await assert.rejects(() => openInExternalEditor('code', '/workspace/README.md'));
    });
    assert.equal(mockBridge.externalEditorOpens.length, before);
    // Outside it, the mock records what it was asked, and starts nothing.
    await openInExternalEditor('subl -w', '/workspace/README.md');
    assert.deepEqual(mockBridge.externalEditorOpens.slice(before), [{ command: 'subl -w', path: '/workspace/README.md' }]);
    mockBridge.externalEditorOpens.length = before;
  });

  test('the mock refuses exactly the backend\'s REFUSED_PROGRAMS, name for name', async () => {
    // Two lists of one policy: the backend's, and the mock's the suites and
    // the browser preview answer with. Read from the sources as written.
    const literal = (text, pattern, what) => {
      const body = text.match(pattern);
      assert.ok(body, `${what} is a literal list where it is expected`);
      assert.equal(body[1].replace(/"[^"]*"|'[^']*'|,|\s/g, ''), '', `${what} holds nothing but quoted names`);
      return [...body[1].matchAll(/"([^"]*)"|'([^']*)'/g)].map((m) => m[1] ?? m[2]);
    };
    const backend = literal(
      source('../../src-tauri/src/fs/external_editor.rs'),
      /^pub const REFUSED_PROGRAMS: &\[&str\] = &\[\n([\s\S]*?)\n\];$/m,
      'REFUSED_PROGRAMS'
    );
    const mock = literal(
      source('../../src/lib/ipc.js'),
      /^const MOCK_REFUSED_EDITORS = new Set\(\[\n([\s\S]*?)\n\]\);$/m,
      'MOCK_REFUSED_EDITORS'
    );
    assert.ok(backend.includes('sh') && backend.includes('conhost'), 'the backend list was read in full');
    assert.equal(new Set(backend).size, backend.length, 'no name twice in the backend list');
    assert.equal(new Set(mock).size, mock.length, 'no name twice in the mock list');
    assert.deepEqual([...mock].sort(), [...backend].sort(), 'the mock refuses what the backend refuses, and nothing else');

    // And the mock as it runs: every one refused, by bare name and as NAME.exe.
    const before = mockBridge.externalEditorOpens.length;
    for (const name of backend) {
      for (const program of [name, `${name.toUpperCase()}.exe`]) {
        await assert.rejects(
          () => openInExternalEditor(`${program} -w`, '/workspace/README.md'),
          /is a shell or opens files in their default app/,
          `${program}: refused by the mock`
        );
      }
    }
    assert.equal(mockBridge.externalEditorOpens.length, before, 'nothing refused was recorded');
    // An interpreter is no wrapper on either side: it runs.
    await openInExternalEditor('python -m idlelib', '/workspace/README.md');
    assert.equal(mockBridge.externalEditorOpens.length, before + 1, 'python is not refused');
    mockBridge.externalEditorOpens.length = before;
  });
});

// Each terminal's CPU and memory (B8, src-tauri/src/pty/resources.rs →
// pty_resource_usage). The page's command alone: numbers and a count, never
// a process's name, arguments or path, and nothing the control API serves.
describe('IPC: pty_resource_usage', () => {
  const source = (relative) => readFileSync(new URL(relative, import.meta.url), 'utf8').replace(/\r\n/g, '\n');

  test('registered, off the IPC thread, and taking the session ids by their snake_case name', () => {
    const main = source('../../src-tauri/src/main.rs');
    const handler = main.slice(main.indexOf('generate_handler!['), main.indexOf('])', main.indexOf('generate_handler![')));
    assert.ok(handler.includes('commands::pty::pty_resource_usage,'), 'in generate_handler!');
    const rust = source('../../src-tauri/src/commands/pty.rs');
    assert.match(
      rust,
      /#\[tauri::command\(rename_all = "snake_case", async\)\]\npub fn pty_resource_usage\(state: State<AppState>, session_ids: Vec<String>\) -> Result<Vec<ResourceUsage>, String> \{\n\s*state\.pty_manager\.resource_usage\(&session_ids\)\n\}/
    );
  });

  test('each answer holds the session id, numbers and a count: nothing else', () => {
    const rust = source('../../src-tauri/src/pty/resources.rs');
    const body = rust.match(/^pub struct ResourceUsage \{\n([\s\S]*?)\n\}$/m);
    assert.ok(body, 'ResourceUsage is where it is expected');
    const fields = [...body[1].matchAll(/^\s*pub (\w+): ([^,]+),$/gm)].map((m) => `${m[1]}: ${m[2]}`);
    assert.deepEqual(fields, [
      'session_id: String',
      'cpu_percent: Option<f64>',
      'memory_bytes: u64',
      'processes: u32',
      'partial: bool',
    ]);
  });

  test('not a control API command: neither the backend\'s control code, the CLI nor the dispatcher knows it', () => {
    const dirs = ['../../src-tauri/src/control/', '../../src-tauri/cli/src/', '../../src-tauri/cli/src/transport/'];
    const files = dirs.flatMap((dir) =>
      readdirSync(new URL(dir, import.meta.url))
        .filter((name) => name.endsWith('.rs'))
        .map((name) => `${dir}${name}`)
    );
    assert.ok(files.length > 5, 'the control sources were found');
    for (const file of [...files, '../../src/lib/controlDispatcher.js']) {
      assert.equal(/resource_usage|resourceUsage/.test(source(file)), false, `${file} serves no CPU or memory`);
    }
  });

  test('the mock\'s shells are no processes: nothing measured, and its argument checked as Tauri checks it', async () => {
    assert.deepEqual(await mockBridge.invoke('pty_resource_usage', { session_ids: [] }), []);
    assert.deepEqual(await mockBridge.invoke('pty_resource_usage', { session_ids: ['pty-none', 'pty-1'] }), []);
    await assert.rejects(() => mockBridge.invoke('pty_resource_usage', {}), /missing required key session_ids/);
    await assert.rejects(() => mockBridge.invoke('pty_resource_usage', { sessionIds: [] }), /missing required key session_ids/);
    await assert.rejects(() => mockBridge.invoke('pty_resource_usage', { session_ids: 'pty-1' }), /invalid type/);
    await assert.rejects(() => mockBridge.invoke('pty_resource_usage', { session_ids: [1] }), /invalid type/);
  });
});

// Copy Diagnostics' backend half (src-tauri/src/diagnostics.rs →
// diagnostics_snapshot, src-tauri/src/commands/diagnostics.rs). The mock
// answers with the Rust structs' field names, read from the source here, in
// the kinds serde writes them; the cargo test
// `diagnostics_snapshot_serialises_with_the_field_names_the_page_reads` pins
// the same names in the JSON itself. A report built against the mock in the
// suites then reads the real backend's answer the same way.
describe('IPC: diagnostics_snapshot', () => {
  const source = (relative) => readFileSync(new URL(relative, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
  /** `[name, type]` of each `pub` field of `pub struct NAME { … }` in diagnostics.rs, in order. */
  const rustFields = (name) => {
    const body = source('../../src-tauri/src/diagnostics.rs').match(new RegExp(`^pub struct ${name} \\{\\n([\\s\\S]*?)\\n\\}$`, 'm'));
    assert.ok(body, `${name} is where it is expected`);
    return [...body[1].matchAll(/^\s*pub (\w+): ([^,\n]+),$/gm)].map((m) => [m[1], m[2]]);
  };
  const sorted = (object) => Object.keys(object).sort();
  /** Whether `value` is what serde writes for a Rust field of type `type`. */
  const ofKind = (type, value) => {
    switch (type) {
      case 'u64':
      case 'u32':
        return Number.isInteger(value) && value >= 0;
      case 'bool':
        return typeof value === 'boolean';
      case 'String':
      case "&'static str":
        return typeof value === 'string';
      case 'Option<String>':
        return value === null || typeof value === 'string';
      case 'Vec<String>':
        return Array.isArray(value) && value.every((v) => typeof v === 'string');
      case 'Level':
        return ['error', 'warn', 'info'].includes(value);
      case 'Vec<Entry>':
        return Array.isArray(value);
      case 'OsFacts':
      case 'MaskMaterial':
        return value !== null && typeof value === 'object' && !Array.isArray(value);
      default:
        throw new Error(`no kind check for the Rust type ${type}`);
    }
  };

  test('registered, async, snake_case, taking nothing from the webview, and wrapped by name', () => {
    const main = source('../../src-tauri/src/main.rs');
    const handler = main.slice(main.indexOf('generate_handler!['), main.indexOf('])', main.indexOf('generate_handler![')));
    assert.ok(handler.includes('commands::diagnostics::diagnostics_snapshot,'), 'in generate_handler!');
    assert.match(main, /^pub mod diagnostics;$/m, 'the ring module is part of the app');
    assert.match(source('../../src-tauri/src/commands/mod.rs'), /^pub mod diagnostics;$/m);
    assert.match(
      source('../../src-tauri/src/commands/diagnostics.rs'),
      /#\[tauri::command\(async, rename_all = "snake_case"\)\]\npub fn diagnostics_snapshot\(\) -> Result<DiagnosticsSnapshot, String> \{\n\s*Ok\(diagnostics::snapshot\(\)\)\n\}/
    );
    assert.match(
      source('../../src/lib/ipc.js'),
      /^export function diagnosticsSnapshot\(\) \{\n\s*return invoke\('diagnostics_snapshot'\);\n\}$/m,
      'the wrapper sends nothing but the command name'
    );
  });

  test('inside Tauri, the backend answers or rejects — never the mock\'s invented facts', async () => {
    await pretendingToBeInTauri(async () => {
      await assert.rejects(() => diagnosticsSnapshot());
    });
  });

  test('the Rust structs hold exactly these fields, and the mock answers with them in serde\'s kinds', async () => {
    const snapshotFields = rustFields('DiagnosticsSnapshot');
    const entryFields = rustFields('Entry');
    const osFields = rustFields('OsFacts');
    const maskFields = rustFields('MaskMaterial');
    assert.deepEqual(snapshotFields, [
      ['entries', 'Vec<Entry>'],
      ['dropped', 'u64'],
      ['app_version', 'String'],
      ['debug_build', 'bool'],
      ['os', 'OsFacts'],
      ['webview', 'Option<String>'],
      ['mask', 'MaskMaterial'],
    ]);
    assert.deepEqual(entryFields, [
      ['seq', 'u64'],
      ['time_ms', 'u64'],
      ['level', 'Level'],
      ['area', "&'static str"],
      ['message', 'String'],
      ['repeat', 'u32'],
    ]);
    assert.deepEqual(osFields, [
      ['name', 'String'],
      ['version', 'String'],
      ['build', 'Option<String>'],
      ['arch', 'String'],
      ['kernel', 'Option<String>'],
    ]);
    assert.deepEqual(maskFields, [
      ['home_dirs', 'Vec<String>'],
      ['user_names', 'Vec<String>'],
      ['host_name', 'Option<String>'],
    ]);
    assert.match(
      source('../../src-tauri/src/diagnostics.rs'),
      /#\[serde\(rename_all = "lowercase"\)\]\npub enum Level \{\n\s*Error,\n\s*Warn,\n\s*Info,\n\}/,
      'levels are sent as "error", "warn" and "info"'
    );
    // A field of a Rust type `ofKind` has no check for throws here, so a new
    // field cannot slip past the kind checks below unchecked.
    for (const [, type] of [...snapshotFields, ...entryFields, ...osFields, ...maskFields]) ofKind(type, null);

    const saved = {
      entries: mockBridge.diagnosticsEntries,
      dropped: mockBridge.diagnosticsDropped,
      os: mockBridge.systemInfo.os,
    };
    try {
      mockBridge.diagnosticsEntries = [
        { seq: 7, time_ms: 1765000000000, level: 'warn', area: 'control', message: 'first problem', repeat: 3, extra: 'not sent' },
        { seq: 8, time_ms: 1765000000500, level: 'error', area: 'panic', message: 'second problem', repeat: 1 },
      ];
      mockBridge.diagnosticsDropped = 5;
      for (const os of ['macos', 'windows', 'linux']) {
        mockBridge.systemInfo.os = os;
        const answer = await diagnosticsSnapshot();
        const check = (fields, value, what) => {
          assert.deepEqual(sorted(value), fields.map(([name]) => name).sort(), `${os}: ${what} has the Rust field names, nothing more`);
          for (const [name, type] of fields) {
            assert.ok(ofKind(type, value[name]), `${os}: ${what}.${name} is what serde writes for ${type}`);
          }
        };
        check(snapshotFields, answer, 'the snapshot');
        check(osFields, answer.os, 'os');
        check(maskFields, answer.mask, 'mask');
        assert.equal(answer.entries.length, 2);
        for (const entry of answer.entries) check(entryFields, entry, 'an entry');
        assert.deepEqual(answer.entries.map((e) => [e.seq, e.message, e.repeat]), [[7, 'first problem', 3], [8, 'second problem', 1]], 'oldest first, as held');
        assert.equal(answer.dropped, 5);
        assert.equal(answer.os.kernel !== null, os === 'linux', `${os}: a kernel release on Linux alone`);
        assert.equal(answer.os.build === null, os === 'linux', `${os}: a build number off Linux`);
        assert.equal(answer.os.name.startsWith(os === 'macos' ? 'macOS' : os === 'windows' ? 'Windows ' : 'Linux'), true);
        // A copy: what the caller does with it never changes the backend's ring.
        answer.entries[0].message = 'changed by the page';
        assert.equal(mockBridge.diagnosticsEntries[0].message, 'first problem');
      }
      mockBridge.diagnosticsEntries = [];
      mockBridge.diagnosticsDropped = 0;
      const empty = await diagnosticsSnapshot();
      assert.deepEqual([empty.entries, empty.dropped], [[], 0], 'a backend that met no problem');
    } finally {
      mockBridge.diagnosticsEntries = saved.entries;
      mockBridge.diagnosticsDropped = saved.dropped;
      mockBridge.systemInfo.os = saved.os;
    }
  });
});

// In-app updates (B7, plan step P2): src-tauri/src/commands/update.rs and the
// browser mock's `update_*`. Every update command the backend registers is in
// the mock, takes nothing from the page there either, and rejects with the
// backend's codes in the backend's order; the status, the progress event and
// the states carry the Rust names, read from the source here. The suites of
// the update store (plan step P4) drive the page through the mock, so where
// the two disagree the mock wins the test and the user loses.
describe('IPC: update_status, update_check, update_download, update_install_and_restart', () => {
  const source = (relative) => readFileSync(new URL(relative, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
  const updateRs = () => source('../../src-tauri/src/commands/update.rs');
  const COMMANDS = ['update_status', 'update_check', 'update_download', 'update_install_and_restart'];
  const WRAPPERS = { update_status: updateStatus, update_check: updateCheck, update_download: updateDownload, update_install_and_restart: updateInstallAndRestart };
  /** The `pub` fields of `pub struct NAME { … }` in update.rs, in order. */
  const rustFields = (name) => {
    const body = updateRs().match(new RegExp(`^pub struct ${name} \\{\\n([\\s\\S]*?)\\n\\}$`, 'm'));
    assert.ok(body, `${name} is where it is expected`);
    return [...body[1].matchAll(/^\s*pub (\w+): [^\n]+,$/gm)].map((m) => m[1]);
  };
  /** The mock as a test found it, put back after. */
  const keepingTheMock = async (fn) => {
    const saved = { os: mockBridge.systemInfo.os, arch: mockBridge.systemInfo.arch, version: mockBridge.systemInfo.app_version };
    mockBridge.resetUpdates();
    try {
      return await fn();
    } finally {
      mockBridge.resetUpdates();
      Object.assign(mockBridge.systemInfo, { os: saved.os, arch: saved.arch, app_version: saved.version });
    }
  };
  /** The code an update command rejected with, or a failure if it answered. */
  const codeOf = async (command) => {
    try {
      await mockBridge.invoke(command, {});
    } catch (e) {
      return updateErrorCode(e);
    }
    throw new Error(`${command} answered instead of refusing`);
  };
  /**
   * A step left running while the test looks at the mock: its rejection is
   * handled at once, so a mock that refuses it fails this test, not the run.
   */
  const running = (promise) => {
    promise.catch(() => {});
    return promise;
  };
  /** A Windows NSIS install with a key, and a newer version out. */
  const configuredNsis = (release = { version: '2.0.0', notes: 'Fixes.', size: 400 }) => {
    Object.assign(mockBridge.systemInfo, { os: 'windows', arch: 'x86_64', app_version: '1.0.0' });
    mockBridge.updateFacts = { kind: 'nsis', configured: true };
    mockBridge.updateRelease = release;
  };

  test('UP-01 every update command in generate_handler! is in the mock, and takes nothing from the page', async () => {
    const main = source('../../src-tauri/src/main.rs');
    const from = main.indexOf('generate_handler![');
    const handler = main.slice(from, main.indexOf('])', from));
    const registered = [...handler.matchAll(/commands::update::(\w+),/g)].map((m) => m[1]);
    assert.deepEqual(registered, COMMANDS, 'the four, in generate_handler!');
    assert.match(source('../../src-tauri/src/commands/mod.rs'), /^pub mod update;$/m);
    // Every command update.rs defines is registered, and none takes an argument from the page.
    const defined = [...updateRs().matchAll(/#\[tauri::command\(rename_all = "snake_case"\)\]\npub (?:async )?fn (\w+)\(([^)]*)\)/g)];
    assert.deepEqual(defined.map((m) => m[1]).sort(), [...COMMANDS].sort(), 'update.rs defines exactly the registered commands');
    for (const [, name, params] of defined) {
      // Split at the commas between parameters, not the one in `State<'_, T>`.
      for (const param of params.replace(/<[^>]*>/g, (t) => t.replace(/,/g, '\u0000')).split(',').map((p) => p.trim().replace(/\u0000/g, ',')).filter(Boolean)) {
        assert.match(param, /^\w+: (?:AppHandle|State<'_, [\w:]+>)$/, `${name} takes ${param} from the page`);
      }
    }
    await keepingTheMock(async () => {
      for (const command of registered) {
        let unknown = false;
        try {
          await mockBridge.invoke(command, {});
        } catch (e) {
          unknown = /Unknown IPC command/.test(e.message);
        }
        assert.equal(unknown, false, `${command} is not in the mock`);
      }
    });
    // The wrappers send the command's name and nothing else.
    for (const command of COMMANDS) {
      const wrapper = source('../../src/lib/ipc.js').match(new RegExp(`^export function \\w+\\(\\) \\{\\n\\s*return invoke\\('${command}'\\);\\n\\}$`, 'm'));
      assert.ok(wrapper, `${command}'s wrapper sends nothing but the name`);
    }
  });

  test('UP-02 the error codes: the backend\'s list is the page\'s, in order, and the mock rejects with each', async () => {
    const refusals = Object.fromEntries(
      [...source('../../src-tauri/src/updater/mod.rs').matchAll(/^\s*Refusal::(\w+) => "([a-z-]+)",$/gm)].map((m) => [m[1], m[2]])
    );
    assert.deepEqual(Object.keys(refusals).sort(), ['ManualInstall', 'NotConfigured', 'UnsupportedPlatform']);
    const asStr = updateRs().match(/pub fn as_str\(self\) -> &'static str \{\n([\s\S]*?)\n {4}\}/);
    assert.ok(asStr, 'Code::as_str is where it is expected');
    const named = Object.fromEntries([...asStr[1].matchAll(/^\s*Code::(\w+) => "([a-z-]+)",$/gm)].map((m) => [m[1], m[2]]));
    const all = updateRs().match(/pub const ALL: \[Code; (\d+)\] = \[\n([\s\S]*?)\n\s*\];/);
    assert.ok(all, 'Code::ALL is where it is expected');
    const backend = [...all[2].matchAll(/^\s*Code::(?:Refused\(Refusal::(\w+)\)|(\w+)),$/gm)].map(([, refusal, code]) =>
      refusal ? refusals[refusal] : named[code]
    );
    assert.equal(backend.length, Number(all[1]));
    assert.deepEqual(backend, [...UPDATE_ERROR_CODES], 'Code::ALL and UPDATE_ERROR_CODES are one list');
    assert.equal(Object.isFrozen(UPDATE_ERROR_CODES), true);

    const produced = new Set();
    const note = (code) => produced.add(code);
    await keepingTheMock(async () => {
      // The shipped build: no key.
      for (const command of COMMANDS.slice(1)) note(await codeOf(command));
      // A platform NexTerm publishes nothing for.
      Object.assign(mockBridge.systemInfo, { os: 'macos', arch: 'x86_64' });
      mockBridge.updateFacts = { kind: 'app', configured: true };
      note(await codeOf('update_check'));
      // A .deb: told, never downloaded or installed.
      Object.assign(mockBridge.systemInfo, { os: 'linux', arch: 'x86_64' });
      mockBridge.updateFacts = { kind: 'deb', configured: true };
      mockBridge.updateRelease = { version: '2.0.0' };
      await mockBridge.invoke('update_check', {});
      note(await codeOf('update_download'));
      note(await codeOf('update_install_and_restart'));
      // In the app: nothing found, nothing downloaded, busy, and each failure.
      mockBridge.resetUpdates();
      configuredNsis();
      note(await codeOf('update_download'));
      note(await codeOf('update_install_and_restart'));
      mockBridge.updateFailure = { check: 'offline' };
      note(await codeOf('update_check'));
      mockBridge.updateFailure = null;
      await mockBridge.invoke('update_check', {});
      note(await codeOf('update_install_and_restart'));
      mockBridge.updateFailure = { download: 'connection reset' };
      note(await codeOf('update_download'));
      mockBridge.updateFailure = { signature: 'the signature does not match' };
      note(await codeOf('update_download'));
      mockBridge.updateFailure = null;
      let release;
      mockBridge.updateHold = () => new Promise((resolve) => { release = resolve; });
      const downloading = running(mockBridge.invoke('update_download', {}));
      await Promise.resolve();
      note(await codeOf('update_check'));
      note(await codeOf('update_download'));
      mockBridge.updateHold = null;
      release();
      await downloading;
      mockBridge.updateFailure = { install: 'disk full' };
      note(await codeOf('update_install_and_restart'));
      assert.equal(mockBridge.updateRestarts, 0, 'a failed install restarts nothing');
    });
    assert.deepEqual([...produced].sort(), [...UPDATE_ERROR_CODES].sort(), 'the mock rejects with every code');

    assert.equal(updateErrorCode('busy'), 'busy', 'the backend rejects with a string');
    assert.equal(updateErrorCode(new Error('download-failed: 503')), 'download-failed');
    assert.equal(updateErrorCode('check-failed: the platform `x` was not found'), 'check-failed');
    for (const other of [undefined, null, '', 'busy-ish', 'Busy', new Error('Unknown IPC command: x'), { code: 'busy' }, 42]) {
      assert.equal(updateErrorCode(other), null, String(other));
    }
  });

  test('UP-03 the status, the progress event and the states carry the Rust names', async () => {
    assert.match(updateRs(), new RegExp(`^pub const PROGRESS_EVENT: &str = "${UPDATE_PROGRESS_EVENT}";$`, 'm'));
    const statusFields = rustFields('Status');
    assert.deepEqual(statusFields, ['kind', 'in_app', 'configured', 'target', 'current_version', 'state', 'version', 'notes', 'downloaded', 'total']);
    const progressFields = rustFields('DownloadProgress');
    assert.deepEqual(progressFields, ['version', 'downloaded', 'total']);
    const phase = updateRs().match(/#\[serde\(rename_all = "lowercase"\)\]\npub enum Phase \{\n([\s\S]*?)\n\}/);
    assert.ok(phase, 'Phase is where it is expected, sent in lower case');
    const states = [...phase[1].matchAll(/^\s*(\w+),$/gm)].map((m) => m[1].toLowerCase());
    assert.deepEqual(states, ['idle', 'checking', 'available', 'downloading', 'ready', 'installing']);

    await keepingTheMock(async () => {
      configuredNsis();
      const seen = [];
      const progress = [];
      const unlisten = await listen(UPDATE_PROGRESS_EVENT, (payload) => progress.push(payload));
      const record = async () => {
        const status = await updateStatus();
        assert.deepEqual(Object.keys(status), statusFields, `${status.state}: the Rust field names, in order`);
        seen.push(status.state);
        return status;
      };
      try {
        await record();
        let release;
        mockBridge.updateHold = () => new Promise((resolve) => { release = resolve; });
        const checking = running(updateCheck());
        await Promise.resolve();
        await record();
        release();
        const available = await checking;
        assert.deepEqual([available.state, available.version, available.notes], ['available', '2.0.0', 'Fixes.']);
        await record();
        const downloading = running(updateDownload());
        await Promise.resolve();
        const mid = await record();
        assert.deepEqual([mid.downloaded, mid.total], [100, 400], 'the bytes so far and the size announced');
        mockBridge.updateHold = null;
        release();
        const ready = await downloading;
        assert.deepEqual([ready.state, ready.downloaded, ready.total], ['ready', 400, 400]);
        await record();
        assert.equal(await updateInstallAndRestart(), null);
        await record();
      } finally {
        unlisten();
      }
      assert.deepEqual(seen, states, 'the mock walks every state the backend has');
      assert.deepEqual(progress.map((p) => Object.keys(p)), progress.map(() => progressFields), 'each event in DownloadProgress\'s fields');
      assert.deepEqual(progress.map((p) => [p.version, p.downloaded, p.total]), [
        ['2.0.0', 100, 400], ['2.0.0', 200, 400], ['2.0.0', 300, 400], ['2.0.0', 400, 400],
      ]);
      assert.deepEqual(mockBridge.updateRequests, { check: 1, download: 1, install: 1 });
      assert.equal(mockBridge.updateRestarts, 1);
    });
  });

  test('UP-04 refused before anything is asked: the shipped build, a manual kind, nothing downloaded', async () => {
    await keepingTheMock(async () => {
      const shipped = await updateStatus();
      assert.deepEqual(
        [shipped.kind, shipped.in_app, shipped.configured, shipped.state, shipped.version],
        ['unknown', false, false, 'idle', null],
        'a browser is the shipped build: no key, a build from source'
      );
      mockBridge.updateRelease = { version: '9.9.9' };
      for (const command of COMMANDS.slice(1)) assert.equal(await codeOf(command), 'not-configured', command);
      assert.deepEqual(mockBridge.updateRequests, { check: 0, download: 0, install: 0 }, 'nothing was asked');

      for (const kind of ['deb', 'rpm', 'portable', 'unknown']) {
        mockBridge.resetUpdates();
        Object.assign(mockBridge.systemInfo, { os: 'linux', arch: 'x86_64' });
        mockBridge.updateFacts = { kind, configured: true };
        mockBridge.updateRelease = { version: '2.0.0' };
        const told = await updateCheck();
        assert.deepEqual([told.state, told.in_app], ['available', false], `${kind} is told`);
        assert.equal(await codeOf('update_download'), 'manual-install', kind);
        mockBridge.updateStage = { state: 'ready', offer: { version: '2.0.0', notes: null, size: 1 }, downloaded: 1, total: 1 };
        assert.equal(await codeOf('update_install_and_restart'), 'manual-install', kind);
        assert.deepEqual([mockBridge.updateRequests.download, mockBridge.updateRequests.install, mockBridge.updateRestarts], [0, 0, 0], kind);
      }

      mockBridge.resetUpdates();
      configuredNsis();
      for (const stage of ['idle', 'available', 'downloading', 'checking']) {
        mockBridge.updateStage = { state: stage, offer: stage === 'idle' || stage === 'checking' ? null : { version: '2.0.0', notes: null, size: 4 }, downloaded: 0, total: null };
        assert.equal(await codeOf('update_install_and_restart'), 'not-downloaded', stage);
      }
      assert.deepEqual([mockBridge.updateRequests.install, mockBridge.updateRestarts], [0, 0]);
      // A check while a download waits for the restart asks nothing.
      mockBridge.updateStage = { state: 'ready', offer: { version: '2.0.0', notes: null, size: 4 }, downloaded: 4, total: 4 };
      mockBridge.updateRelease = { version: '3.0.0' };
      assert.equal((await updateCheck()).version, '2.0.0');
      assert.equal(mockBridge.updateRequests.check, 0);
    });
  });

  test('UP-05 the mock\'s latest.json key is the backend\'s target_key, for every kind, OS and architecture', async () => {
    // updater/mod.rs `updater_target_key_for_every_kind_os_and_arch`, written out the same way.
    const expected = (kind, os, arch) => {
      const key = `${kind} ${os} ${arch}`;
      return {
        'app macos aarch64': 'darwin-aarch64-app',
        'nsis windows x86_64': 'windows-x86_64-nsis',
        'msi windows x86_64': 'windows-x86_64-msi',
        'appimage linux x86_64': 'linux-x86_64-appimage',
        'deb linux x86_64': 'linux-x86_64',
        'rpm linux x86_64': 'linux-x86_64',
        'portable macos aarch64': 'darwin-aarch64',
        'unknown macos aarch64': 'darwin-aarch64',
        'portable windows x86_64': 'windows-x86_64',
        'unknown windows x86_64': 'windows-x86_64',
        'portable linux x86_64': 'linux-x86_64',
        'unknown linux x86_64': 'linux-x86_64',
      }[key] ?? null;
    };
    const kinds = [...source('../../src-tauri/src/updater/mod.rs').matchAll(/^ {4}(\w+),$/gm)]
      .map((m) => m[1].toLowerCase())
      .filter((k) => ['app', 'nsis', 'msi', 'appimage', 'deb', 'rpm', 'portable', 'unknown'].includes(k));
    assert.deepEqual([...new Set(kinds)], ['app', 'nsis', 'msi', 'appimage', 'deb', 'rpm', 'portable', 'unknown'], 'InstallKind\'s variants');
    await keepingTheMock(async () => {
      let keys = 0;
      for (const kind of new Set(kinds)) {
        for (const os of ['macos', 'windows', 'linux', 'freebsd', 'ios']) {
          for (const arch of ['aarch64', 'x86_64', 'x86', 'arm']) {
            Object.assign(mockBridge.systemInfo, { os, arch });
            mockBridge.updateFacts = { kind, configured: true };
            const { target, in_app } = await updateStatus();
            assert.equal(target, expected(kind, os, arch), `${kind} on ${os} ${arch}`);
            assert.equal(in_app, ['app', 'nsis', 'msi', 'appimage'].includes(kind), kind);
            keys += target === null ? 0 : 1;
          }
        }
      }
      assert.equal(keys, 4 + 2 + 2 * 3);
    });
  });

  test('UP-06 inside Tauri, the backend answers or rejects — never the mock\'s update', async () => {
    await keepingTheMock(async () => {
      configuredNsis();
      await pretendingToBeInTauri(async () => {
        for (const command of COMMANDS) await assert.rejects(() => WRAPPERS[command](), undefined, command);
      });
      assert.deepEqual(mockBridge.updateRequests, { check: 0, download: 0, install: 0 });
      assert.equal(mockBridge.updateRestarts, 0);
    });
  });
});
