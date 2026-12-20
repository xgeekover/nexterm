/**
 * In-app updates: the configuration pinned (T-20261219-224308-9456, B7, plan
 * step P1; AC2 and AC13; UC-*).
 *
 * The updater runs in Rust (src-tauri/src/updater/mod.rs) and asks one
 * address: the latest.json of this repository's latest release. Whether a
 * build may install what it finds hangs on tauri.conf.json's
 * `plugins.updater.pubkey`: the repository ships it empty, so that no build
 * made from it checks or installs anything until the human pastes the real
 * key (Rust refuses, and does not even register the plugin, while it is
 * empty). Signed updater artifacts are made on tag builds only, by an overlay
 * of their own, src-tauri/tauri.updater.conf.json (plan step P7; how CI
 * passes it is pinned in ci_workflow.test.js, CW-40); a
 * `createUpdaterArtifacts` anywhere else would make every PR build need the
 * signing secret.
 *
 * And the webview gets no part of it: no `updater:` or `process:`
 * permission in any capability, no npm package for either plugin, and no
 * remote origin in the CSP's connect-src.
 *
 * - UC-01: plugins.updater in tauri.conf.json: exactly `endpoints`, `pubkey`
 *   and `windows`; the endpoint exactly ENDPOINT; `pubkey` exactly '';
 *   `windows` exactly { installMode: 'passive' } — so no
 *   `dangerous…` switch either.
 * - UC-02: bundle.createUpdaterArtifacts absent or false in tauri.conf.json,
 *   and in every overlay (src-tauri/tauri.*.conf.json) but the tag-only ones
 *   named in TAG_ONLY_OVERLAYS; no overlay touches plugins.updater; the
 *   tag-only tauri.updater.conf.json is exactly
 *   `{ bundle: { createUpdaterArtifacts: true } }`.
 * - UC-03 (AC13): no `updater:` or `process:` permission in any file of
 *   src-tauri/capabilities, nor in a capability written inline in
 *   tauri.conf.json.
 * - UC-04 (AC13): package.json's dependencies and devDependencies are the
 *   names in DEPENDENCIES (a name gained fails; @tauri-apps/plugin-updater
 *   and @tauri-apps/plugin-process fail by name), and it has no optional,
 *   peer or bundled dependencies.
 * - UC-05: the CSP's and devCsp's connect-src are what they were: the
 *   webview reaches no remote origin, the update check included.
 * - UC-06: docs/guide/updates.md says what the cycle-1 review found
 *   missing: the signing key is permanent and must be backed up, a new key
 *   leaves every installed copy unable to update in the app, a tag build's
 *   key is in the environment of the whole `tauri build` (review A-R5); and
 *   on Windows an installer that cannot be started after NexTerm closed for
 *   it makes NexTerm quit, the download not kept (review A-R1).
 * - UC-90: each check run on the real files with one thing changed in
 *   memory: every change is reported, under its area.
 *
 * Changing any of this on purpose — pasting the real key, a second endpoint,
 * a new npm dependency, the tag overlay of P7 — means changing the pinned
 * value here in the same change, which is the point.
 */
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, test, assert } from '../e2e/harness/testFramework.js';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const TAURI = join(ROOT, 'src-tauri');

/** The one address the updater asks. */
export const ENDPOINT = 'https://github.com/xgeekover/nexterm/releases/latest/download/latest.json';

/**
 * Overlays that may set `createUpdaterArtifacts`, because CI passes them on
 * tag builds only (plan step P7; ci_workflow.test.js, CW-40, pins that the
 * workflow passes it on version tags and nowhere else).
 */
export const TAG_ONLY_OVERLAYS = Object.freeze(['tauri.updater.conf.json']);

/** What the tag-only overlay holds: the switch, and nothing else. */
export const TAG_OVERLAY = Object.freeze({ bundle: Object.freeze({ createUpdaterArtifacts: true }) });

/**
 * package.json's dependency names, as of B7. A dependency added on purpose is
 * added here in the same change.
 */
export const DEPENDENCIES = Object.freeze({
  dependencies: Object.freeze([
    '@monaco-editor/react',
    '@tauri-apps/api',
    '@xterm/addon-fit',
    '@xterm/addon-search',
    '@xterm/addon-unicode-graphemes',
    '@xterm/addon-webgl',
    '@xterm/xterm',
    'hast-util-to-jsx-runtime',
    'lucide-react',
    'monaco-editor',
    'react',
    'react-dom',
    'react-resizable-panels',
    'remark-gfm',
    'remark-parse',
    'remark-rehype',
    'unified',
    'zustand',
  ]),
  devDependencies: Object.freeze([
    '@tauri-apps/cli',
    '@vitejs/plugin-react',
    '@xterm/headless',
    'autoprefixer',
    'eslint',
    'eslint-plugin-react',
    'eslint-plugin-react-hooks',
    'globals',
    'postcss',
    'tailwindcss',
    'vite',
  ]),
});

/** Never a dependency of the page: the updater and the restart belong to Rust. */
const FORBIDDEN_PACKAGES = Object.freeze(['@tauri-apps/plugin-updater', '@tauri-apps/plugin-process']);

/** The permission prefixes the webview must never hold. */
const FORBIDDEN_PERMISSIONS = Object.freeze(['updater:', 'process:']);

/** connect-src as it was before B7, per policy. */
export const CONNECT_SRC = Object.freeze({
  csp: Object.freeze(["'self'", 'ipc:', 'http://ipc.localhost']),
  devCsp: Object.freeze(["'self'", 'ipc:', 'http://ipc.localhost', 'ws://localhost:1420', 'http://localhost:1420']),
});

const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'));
const clone = (value) => JSON.parse(JSON.stringify(value));
const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const show = (value) => JSON.stringify(value);

// ---------------------------------------------------------------------------
// Checks: each returns the problems it found, `[area, message]`, none when fine.

/** UC-01: plugins.updater in tauri.conf.json. */
export function updaterConfigProblems(conf) {
  const problems = [];
  const updater = conf?.plugins?.updater;
  if (!isObject(updater)) return [['plugins.updater', `missing or not an object: ${show(updater)}`]];

  const keys = Object.keys(updater).sort();
  if (show(keys) !== show(['endpoints', 'pubkey', 'windows'])) {
    problems.push(['plugins.updater', `keys are ${show(keys)}, expected exactly endpoints, pubkey and windows`]);
  }
  if (show(updater.endpoints) !== show([ENDPOINT])) {
    problems.push(['endpoints', `${show(updater.endpoints)} is not exactly [${show(ENDPOINT)}]`]);
  }
  if (updater.pubkey !== '') {
    problems.push(['pubkey', `${show(updater.pubkey)} is not '' — the repository ships no key`]);
  }
  if (show(updater.windows) !== show({ installMode: 'passive' })) {
    problems.push(['windows', `${show(updater.windows)} is not exactly {"installMode":"passive"}`]);
  }
  return problems;
}

/** UC-02: createUpdaterArtifacts absent or false; overlays leave plugins.updater alone. */
export function artifactProblems(conf, overlays) {
  const problems = [];
  const flag = (c) => (isObject(c?.bundle) && 'createUpdaterArtifacts' in c.bundle ? c.bundle.createUpdaterArtifacts : undefined);
  const base = flag(conf);
  if (base !== undefined && base !== false) {
    problems.push(['createUpdaterArtifacts', `tauri.conf.json sets bundle.createUpdaterArtifacts to ${show(base)}`]);
  }
  for (const [name, overlay] of Object.entries(overlays)) {
    const value = flag(overlay);
    if (value !== undefined && value !== false && !TAG_ONLY_OVERLAYS.includes(name)) {
      problems.push(['createUpdaterArtifacts', `${name} sets bundle.createUpdaterArtifacts to ${show(value)} and is not a tag-only overlay`]);
    }
    if (isObject(overlay?.plugins) && 'updater' in overlay.plugins) {
      problems.push(['overlay', `${name} overrides plugins.updater: ${show(overlay.plugins.updater)}`]);
    }
  }
  return problems;
}

/** The permission identifiers of one capability object. */
function permissionIds(capability) {
  const list = Array.isArray(capability?.permissions) ? capability.permissions : [];
  return list.map((p) => (typeof p === 'string' ? p : p?.identifier)).filter((id) => typeof id === 'string');
}

/**
 * UC-03: `files` maps a capability file's name to its parsed contents (one
 * capability, or a list of them); `inline` is tauri.conf.json's
 * app.security.capabilities.
 */
export function permissionProblems(files, inline) {
  const problems = [];
  const capabilities = [];
  for (const [name, contents] of Object.entries(files)) {
    for (const capability of Array.isArray(contents) ? contents : [contents]) capabilities.push([name, capability]);
  }
  for (const entry of Array.isArray(inline) ? inline : []) {
    if (isObject(entry)) capabilities.push([`tauri.conf.json inline capability ${show(entry.identifier)}`, entry]);
  }
  for (const [where, capability] of capabilities) {
    for (const id of permissionIds(capability)) {
      if (FORBIDDEN_PERMISSIONS.some((prefix) => id.startsWith(prefix))) {
        problems.push(['permission', `${where} grants ${show(id)}`]);
      }
    }
  }
  return problems;
}

/** UC-04: package.json gains no dependency. */
export function dependencyProblems(pkg) {
  const problems = [];
  for (const field of ['dependencies', 'devDependencies']) {
    const names = Object.keys(pkg?.[field] ?? {});
    for (const name of names) {
      if (FORBIDDEN_PACKAGES.includes(name)) problems.push(['dependency', `${field} has ${name} — the updater belongs to Rust`]);
      else if (!DEPENDENCIES[field].includes(name)) problems.push(['dependency', `${field} gained ${name}`]);
    }
  }
  for (const field of ['optionalDependencies', 'peerDependencies', 'bundleDependencies', 'bundledDependencies']) {
    const value = pkg?.[field];
    const count = Array.isArray(value) ? value.length : Object.keys(value ?? {}).length;
    if (count > 0) problems.push(['dependency', `${field} gained ${show(value)}`]);
  }
  return problems;
}

/** The sources of one directive in a CSP string. */
function directive(csp, name) {
  const found = String(csp ?? '')
    .split(';')
    .map((part) => part.trim().split(/\s+/))
    .find(([key]) => key === name);
  return found ? found.slice(1) : null;
}

/** UC-05: connect-src as pinned. */
export function cspProblems(conf) {
  const problems = [];
  for (const key of ['csp', 'devCsp']) {
    const sources = directive(conf?.app?.security?.[key], 'connect-src');
    if (show(sources) !== show(CONNECT_SRC[key])) {
      problems.push(['csp', `app.security.${key} connect-src is ${show(sources)}, expected ${show(CONNECT_SRC[key])}`]);
    }
  }
  return problems;
}

// ---------------------------------------------------------------------------
// The real files

function loadReal() {
  const conf = readJson(join(TAURI, 'tauri.conf.json'));
  const overlays = {};
  for (const name of readdirSync(TAURI).sort()) {
    if (/^tauri\..+\.conf\.json$/.test(name)) overlays[name] = readJson(join(TAURI, name));
  }
  const capabilityDir = join(TAURI, 'capabilities');
  const capabilities = {};
  for (const name of readdirSync(capabilityDir).sort()) {
    if (name.endsWith('.json')) capabilities[name] = readJson(join(capabilityDir, name));
    // Capabilities may also be TOML; none are, and one appearing is a change to look at.
    else assert.fail(`src-tauri/capabilities/${name}: only JSON capabilities are checked here — read it and extend UC-03`);
  }
  const pkg = readJson(join(ROOT, 'package.json'));
  return { conf, overlays, capabilities, pkg };
}

const fmt = (problems) => problems.map(([area, message]) => `  [${area}] ${message}`).join('\n');
const none = (problems, what) => assert.equal(problems.length, 0, `${what}:\n${fmt(problems)}`);

describe('In-app updates: the configuration pinned (UC-*)', () => {
  test('UC-01: plugins.updater is the one endpoint, an empty pubkey and installMode passive — nothing else', () => {
    const { conf } = loadReal();
    none(updaterConfigProblems(conf), 'tauri.conf.json plugins.updater');
  });

  test('UC-02: createUpdaterArtifacts is absent or false outside a tag-only overlay, and no overlay touches plugins.updater', () => {
    const { conf, overlays } = loadReal();
    assert.ok(Object.keys(overlays).length >= 4, `the overlays were not found: ${show(Object.keys(overlays))}`);
    for (const name of TAG_ONLY_OVERLAYS) assert.ok(existsSync(join(TAURI, name)), `${name} is named tag-only but does not exist`);
    none(artifactProblems(conf, overlays), 'createUpdaterArtifacts');
    // The tag-only overlay is the switch and nothing else (plan step P7).
    assert.deepEqual(overlays['tauri.updater.conf.json'], TAG_OVERLAY);
  });

  test('UC-03: no capability grants an updater: or process: permission (AC13)', () => {
    const { conf, capabilities } = loadReal();
    assert.ok('default.json' in capabilities, 'capabilities/default.json was not read');
    assert.ok(permissionIds(capabilities['default.json']).length > 5, 'default.json\u{2019}s permissions were not read');
    none(permissionProblems(capabilities, conf.app?.security?.capabilities), 'capabilities');
  });

  test('UC-04: package.json gains no dependency, and neither plugin\u{2019}s npm package (AC13)', () => {
    const { pkg } = loadReal();
    for (const field of ['dependencies', 'devDependencies']) {
      assert.ok(Object.keys(pkg[field] ?? {}).length > 5, `package.json ${field} was not read`);
    }
    none(dependencyProblems(pkg), 'package.json');
  });

  test('UC-05: the CSP\u{2019}s connect-src reaches no remote origin, the update check included', () => {
    const { conf } = loadReal();
    none(cspProblems(conf), 'app.security');
  });

  test('UC-06: the updates guide says the signing key is permanent, what a new key does, that the whole tag build sees it, and that NexTerm quits when the Windows installer cannot start', () => {
    // Words joined across line breaks, so a rewrap does not matter.
    const guide = readFileSync(join(ROOT, 'docs', 'guide', 'updates.md'), 'utf8').replace(/\s+/g, ' ');
    const maintainers = guide.slice(guide.indexOf('## For maintainers: signing the updates'), guide.indexOf('## What needs a person'));
    assert.ok(maintainers.length > 0, 'no maintainer section');
    for (const [what, words] of [
      ['the key is permanent', /\*\*The key is permanent\.\*\*/],
      ['back it up with its password, off the repository', /Back up the private key and its password somewhere safe, offline and outside the repository\./],
      ['a lost key', /If the key is lost, installed copies can never be updated in the app again\./],
      ['a new key', /A new key \(rotating it, or replacing a lost one\) has the same effect\..*rejects updates signed with the new one as `bad-signature`, and can no longer update in the app\./],
      ['the whole build step sees it', /the key is in the environment of the whole `tauri build`\. Everything that build runs can read it/],
    ]) {
      assert.match(maintainers, words, what);
    }
    const windows = guide.slice(guide.indexOf('On Windows an app cannot be replaced while it runs.'), guide.indexOf('## The restart'));
    assert.match(windows, /If Windows then cannot start the installer, NexTerm does not come back half closed: it quits\. Start NexTerm again and the update can be tried again\. The download is not kept/, 'the Windows part');
  });

  test('UC-90: one thing changed in memory is reported under its area', () => {
    const real = loadReal();
    const cases = [
      ['endpoints', 'an http endpoint', (r) => { r.conf.plugins.updater.endpoints = [ENDPOINT.replace('https:', 'http:')]; }, (r) => updaterConfigProblems(r.conf)],
      ['endpoints', 'a second endpoint', (r) => { r.conf.plugins.updater.endpoints.push('https://example.com/latest.json'); }, (r) => updaterConfigProblems(r.conf)],
      ['endpoints', 'another repository', (r) => { r.conf.plugins.updater.endpoints = [ENDPOINT.replace('xgeekover/nexterm', 'someone/nexterm')]; }, (r) => updaterConfigProblems(r.conf)],
      ['pubkey', 'a pubkey', (r) => { r.conf.plugins.updater.pubkey = 'dW50cnVzdGVkIGNvbW1lbnQ6'; }, (r) => updaterConfigProblems(r.conf)],
      ['pubkey', 'no pubkey', (r) => { delete r.conf.plugins.updater.pubkey; }, (r) => updaterConfigProblems(r.conf)],
      ['windows', 'installMode quiet', (r) => { r.conf.plugins.updater.windows.installMode = 'quiet'; }, (r) => updaterConfigProblems(r.conf)],
      ['windows', 'installer arguments', (r) => { r.conf.plugins.updater.windows.installerArgs = ['/D=C:\\x']; }, (r) => updaterConfigProblems(r.conf)],
      ['plugins.updater', 'a dangerous switch', (r) => { r.conf.plugins.updater.dangerousInsecureTransportProtocol = true; }, (r) => updaterConfigProblems(r.conf)],
      ['plugins.updater', 'no plugins.updater', (r) => { delete r.conf.plugins.updater; }, (r) => updaterConfigProblems(r.conf)],
      ['createUpdaterArtifacts', 'true in tauri.conf.json', (r) => { r.conf.bundle.createUpdaterArtifacts = true; }, (r) => artifactProblems(r.conf, r.overlays)],
      ['createUpdaterArtifacts', 'v1Compatible in tauri.conf.json', (r) => { r.conf.bundle.createUpdaterArtifacts = 'v1Compatible'; }, (r) => artifactProblems(r.conf, r.overlays)],
      ['createUpdaterArtifacts', 'true in the sidecar overlay', (r) => { r.overlays['tauri.sidecar.conf.json'].bundle.createUpdaterArtifacts = true; }, (r) => artifactProblems(r.conf, r.overlays)],
      ['createUpdaterArtifacts', 'true in a new overlay', (r) => { r.overlays['tauri.macos.conf.json'] = { bundle: { createUpdaterArtifacts: true } }; }, (r) => artifactProblems(r.conf, r.overlays)],
      ['overlay', 'an overlay with a pubkey', (r) => { r.overlays['tauri.windows.conf.json'].plugins = { updater: { pubkey: 'x' } }; }, (r) => artifactProblems(r.conf, r.overlays)],
      ['overlay', 'the tag-only overlay with a pubkey', (r) => { r.overlays['tauri.updater.conf.json'].plugins = { updater: { pubkey: 'x' } }; }, (r) => artifactProblems(r.conf, r.overlays)],
      ['permission', 'updater:default', (r) => { r.capabilities['default.json'].permissions.push('updater:default'); }, (r) => permissionProblems(r.capabilities, r.conf.app.security.capabilities)],
      ['permission', 'process:allow-restart as an object', (r) => { r.capabilities['default.json'].permissions.push({ identifier: 'process:allow-restart' }); }, (r) => permissionProblems(r.capabilities, r.conf.app.security.capabilities)],
      ['permission', 'updater:allow-check in a second file', (r) => { r.capabilities['updates.json'] = { identifier: 'updates', windows: ['main'], permissions: ['updater:allow-check'] }; }, (r) => permissionProblems(r.capabilities, r.conf.app.security.capabilities)],
      ['permission', 'process:default inline in tauri.conf.json', (r) => { r.conf.app.security.capabilities.push({ identifier: 'inline', windows: ['main'], permissions: ['process:default'] }); }, (r) => permissionProblems(r.capabilities, r.conf.app.security.capabilities)],
      ['dependency', '@tauri-apps/plugin-updater', (r) => { r.pkg.dependencies['@tauri-apps/plugin-updater'] = '^2'; }, (r) => dependencyProblems(r.pkg)],
      ['dependency', '@tauri-apps/plugin-process as a dev dependency', (r) => { r.pkg.devDependencies['@tauri-apps/plugin-process'] = '^2'; }, (r) => dependencyProblems(r.pkg)],
      ['dependency', 'any other dependency', (r) => { r.pkg.dependencies['left-pad'] = '1.3.0'; }, (r) => dependencyProblems(r.pkg)],
      ['dependency', 'an optional dependency', (r) => { r.pkg.optionalDependencies = { fsevents: '^2' }; }, (r) => dependencyProblems(r.pkg)],
      ['csp', 'GitHub in connect-src', (r) => { r.conf.app.security.csp = r.conf.app.security.csp.replace('connect-src ', 'connect-src https://github.com '); }, (r) => cspProblems(r.conf)],
      ['csp', 'any https in the dev connect-src', (r) => { r.conf.app.security.devCsp = r.conf.app.security.devCsp.replace('connect-src ', 'connect-src https: '); }, (r) => cspProblems(r.conf)],
    ];
    const missed = [];
    for (const [area, what, change, check] of cases) {
      const copy = clone(real);
      change(copy);
      const problems = check(copy);
      if (!problems.some(([a]) => a === area)) missed.push(`${what}: expected a [${area}] problem, got ${show(problems)}`);
    }
    assert.equal(missed.length, 0, `changes not reported:\n  ${missed.join('\n  ')}`);

    // And what is allowed stays allowed: false is as good as absent, and a
    // tag-only overlay may set it.
    const allowed = clone(real);
    allowed.conf.bundle.createUpdaterArtifacts = false;
    none(artifactProblems(allowed.conf, allowed.overlays), 'createUpdaterArtifacts: false');
    const removedDependency = clone(real);
    delete removedDependency.pkg.dependencies.zustand;
    none(dependencyProblems(removedDependency.pkg), 'a dependency removed');
  });
});
