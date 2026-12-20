/**
 * In-app updates: latest.json, as the release job writes it
 * (T-20261219-224308-9456, B7, plan step P7; AC11).
 *
 * scripts/updater-manifest.mjs turns the release's assets into the
 * latest.json every installed NexTerm asks for. Fed fixture asset names and
 * .sig contents (no real installer, no real signature: whether a signature
 * is good is tests/adversarial/updater_signatures.test.js's question), it
 * must write exactly the expected file, and refuse — writing nothing — what
 * would publish an update some users cannot install.
 *
 * - LJ-01: the 8 installers and the 4 updater artifacts' .sig files give
 *   exactly the expected latest.json, object and text.
 * - LJ-02: its keys are the ones src-tauri/src/updater/mod.rs asks for
 *   (`target_key`): `{os}-{arch}-{installer}` for the four kinds NexTerm
 *   updates itself, `{os}-{arch}` for the ones that are only told; the plain
 *   keys carry the .app.tar.gz, the NSIS installer and the AppImage.
 * - LJ-03: a missing .sig, for each of the four, is refused.
 * - LJ-04: an unknown asset is refused: a stray file, a .sig beside a .dmg, a
 *   v1-style updater archive, a name GitHub would rename, a second MSI, a
 *   .sig with no artifact, a latest.json already there.
 * - LJ-05: an empty signature (empty, a newline, spaces) and one that is not
 *   one line of base64 are refused.
 * - LJ-06: a tag/version mismatch is refused: another version, no `v`, a
 *   branch name, a short version; and an installer of another version.
 * - LJ-07: the command line in a temporary folder: writes LJ-01's text with
 *   the version read from the --config file; on a refusal exits 1 with
 *   `::error::` lines and writes nothing; usage exits 2; run as a child
 *   process the way the workflow runs it, the same.
 * - LJ-08: every URL is this release's download URL on
 *   github.com/xgeekover/nexterm, the file is the one tauri.conf.json's
 *   endpoint names, pub_date is RFC 3339 (a malformed one refused), and the
 *   default notes point at the release page.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, test, assert } from '../e2e/harness/testFramework.js';
import {
  DOWNLOAD_BASE,
  MANIFEST_NAME,
  buildManifest,
  defaultNotes,
  manifestText,
  readConfigVersion,
  rfc3339,
  run,
} from '../../scripts/updater-manifest.mjs';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const SCRIPT = join(ROOT, 'scripts', 'updater-manifest.mjs');

const VERSION = '0.44.0';
const TAG = 'v0.44.0';
const PUB_DATE = '2026-12-20T09:30:00Z';

/** The release's 8 installers, as the build jobs name them. */
const INSTALLERS = [
  'NexTerm_0.44.0_aarch64.dmg',
  'NexTerm.app.tar.gz',
  'NexTerm_0.44.0_x64-setup.exe',
  'NexTerm_0.44.0_x64_en-US.msi',
  'NexTerm-windows-x64-portable.zip',
  'NexTerm_0.44.0_amd64.AppImage',
  'NexTerm_0.44.0_amd64.deb',
  'NexTerm-0.44.0-1.x86_64.rpm',
];
/** The four updater artifacts, each signed. */
const SIGNED = ['NexTerm.app.tar.gz', 'NexTerm_0.44.0_x64-setup.exe', 'NexTerm_0.44.0_x64_en-US.msi', 'NexTerm_0.44.0_amd64.AppImage'];

/** A fixture .sig text: base64, as the bundler writes one (not a real signature). */
const sigFor = (name) => Buffer.from(`untrusted comment: fixture\nsignature of ${name}\n`).toString('base64');

/** The 12 assets the release job hands the script: installers and .sig files. */
function fixtureAssets() {
  return [...INSTALLERS.map((name) => ({ name })), ...SIGNED.map((name) => ({ name: `${name}.sig`, content: `${sigFor(name)}\n` }))];
}

const build = (assets, overrides = {}) => buildManifest({ assets, version: VERSION, tag: TAG, pubDate: PUB_DATE, ...overrides });

const url = (name) => `https://github.com/xgeekover/nexterm/releases/download/v0.44.0/${name}`;

/** LJ-01's latest.json, written out by hand. */
const EXPECTED = {
  version: '0.44.0',
  notes: 'NexTerm 0.44.0. Release notes: https://github.com/xgeekover/nexterm/releases/tag/v0.44.0',
  pub_date: '2026-12-20T09:30:00Z',
  platforms: {
    'darwin-aarch64': { signature: sigFor('NexTerm.app.tar.gz'), url: url('NexTerm.app.tar.gz') },
    'darwin-aarch64-app': { signature: sigFor('NexTerm.app.tar.gz'), url: url('NexTerm.app.tar.gz') },
    'linux-x86_64': { signature: sigFor('NexTerm_0.44.0_amd64.AppImage'), url: url('NexTerm_0.44.0_amd64.AppImage') },
    'linux-x86_64-appimage': { signature: sigFor('NexTerm_0.44.0_amd64.AppImage'), url: url('NexTerm_0.44.0_amd64.AppImage') },
    'windows-x86_64': { signature: sigFor('NexTerm_0.44.0_x64-setup.exe'), url: url('NexTerm_0.44.0_x64-setup.exe') },
    'windows-x86_64-msi': { signature: sigFor('NexTerm_0.44.0_x64_en-US.msi'), url: url('NexTerm_0.44.0_x64_en-US.msi') },
    'windows-x86_64-nsis': { signature: sigFor('NexTerm_0.44.0_x64-setup.exe'), url: url('NexTerm_0.44.0_x64-setup.exe') },
  },
};

/** Fails unless `result` is a refusal naming a problem `why` matches. */
function refused(result, why, what) {
  assert.equal(result.manifest, null, `${what}: no latest.json`);
  assert.ok(result.problems.some((p) => why.test(p)), `${what}: expected a problem matching ${why}, got:\n  ${result.problems.join('\n  ')}`);
}

/** `fn(dir)` with a temporary folder, always removed. */
function inTempDir(fn) {
  const dir = mkdtempSync(join(tmpdir(), 'nexterm-latest-json-'));
  try {
    return fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** The kinds' latest.json keys, as src-tauri/src/updater/mod.rs builds them. */
function rustTargetKeys() {
  // A Windows checkout has CRLF line endings; the method ends below are LF.
  const src = readFileSync(join(ROOT, 'src-tauri', 'src', 'updater', 'mod.rs'), 'utf8').replace(/\r\n/g, '\n');
  const body = (signature) => {
    const at = src.indexOf(signature);
    assert.ok(at >= 0, `mod.rs has ${signature}`);
    // To the first closing brace at the start of a line: the method's, or the match's.
    const ends = ['\n    }\n', '\n}\n'].map((end) => src.indexOf(end, at)).filter((i) => i >= 0);
    return src.slice(at, Math.min(...ends));
  };
  const arms = (text) =>
    [...text.matchAll(/((?:InstallKind::\w+\s*\|\s*)*InstallKind::\w+)\s*=>\s*Some\("([\w-]+)"\)/g)].flatMap(([, kinds, value]) =>
      kinds.split('|').map((k) => [k.trim().replace('InstallKind::', ''), value])
    );
  const installer = Object.fromEntries(arms(body('fn installer(self) -> Option<&\'static str>')));
  const os = Object.fromEntries(arms(body('fn os(self) -> Option<&\'static str>')));
  const platforms = Object.fromEntries(
    [...body('fn release_platform(os: &str, arch: &str)').matchAll(/\("(\w+)", "(\w+)"\) => Some\("([\w-]+)"\)/g)].map(([, o, , platform]) => [o, platform])
  );
  const inApp = Object.entries(installer).map(([kind, name]) => `${platforms[os[kind]]}-${name}`);
  return { inApp: inApp.sort(), plain: Object.values(platforms).sort(), installer, os, platforms };
}

describe('In-app updates: latest.json (LJ-*)', () => {
  test('LJ-01: the 8 installers and 4 .sig files give exactly the expected latest.json', () => {
    const { manifest, problems } = build(fixtureAssets());
    assert.deepEqual(problems, []);
    assert.deepEqual(manifest, EXPECTED);
    assert.equal(manifestText(manifest), `${JSON.stringify(EXPECTED, null, 2)}\n`);
    // The order the assets come in does not matter.
    assert.deepEqual(build(fixtureAssets().reverse()).manifest, EXPECTED);
  });

  test('LJ-02: its keys are the ones src-tauri/src/updater/mod.rs asks for; the plain keys carry the .app.tar.gz, the NSIS installer and the AppImage', () => {
    const rust = rustTargetKeys();
    assert.deepEqual(rust.inApp, ['darwin-aarch64-app', 'linux-x86_64-appimage', 'windows-x86_64-msi', 'windows-x86_64-nsis'], `read from mod.rs: ${JSON.stringify(rust)}`);
    assert.deepEqual(rust.plain, ['darwin-aarch64', 'linux-x86_64', 'windows-x86_64']);
    const { platforms } = build(fixtureAssets()).manifest;
    assert.deepEqual(Object.keys(platforms).sort(), [...rust.inApp, ...rust.plain].sort());
    assert.deepEqual(platforms['darwin-aarch64'], platforms['darwin-aarch64-app']);
    assert.deepEqual(platforms['linux-x86_64'], platforms['linux-x86_64-appimage']);
    assert.deepEqual(platforms['windows-x86_64'], platforms['windows-x86_64-nsis'], 'the plain Windows key is the per-user NSIS installer');
    assert.notDeepEqual(platforms['windows-x86_64-msi'], platforms['windows-x86_64-nsis'], 'an MSI install is never handed the NSIS installer');
  });

  test('LJ-03: a missing .sig is refused, for each of the four updater artifacts', () => {
    for (const name of SIGNED) {
      const assets = fixtureAssets().filter((a) => a.name !== `${name}.sig`);
      refused(build(assets), new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} has no signature: .*\\.sig is missing$`), name);
    }
  });

  test('LJ-04: an unknown asset is refused', () => {
    const cases = [
      ['a stray file', [{ name: 'notes.txt' }], /^unknown asset notes\.txt: not an installer this release publishes$/],
      ['a .sig beside the .dmg', [{ name: 'NexTerm_0.44.0_aarch64.dmg.sig', content: sigFor('dmg') }], /^unknown asset NexTerm_0\.44\.0_aarch64\.dmg\.sig: a signature, but NexTerm_0\.44\.0_aarch64\.dmg is not an updater artifact$/],
      ['a v1-style AppImage archive', [{ name: 'NexTerm_0.44.0_amd64.AppImage.tar.gz' }], /^unknown asset NexTerm_0\.44\.0_amd64\.AppImage\.tar\.gz/],
      ['a v1-style NSIS zip', [{ name: 'NexTerm_0.44.0_x64-setup.nsis.zip' }], /^unknown asset NexTerm_0\.44\.0_x64-setup\.nsis\.zip/],
      ['a name GitHub would rename', [{ name: 'NexTerm 0.44.0.deb' }], /^unknown asset "NexTerm 0\.44\.0\.deb": not a name GitHub keeps as it is$/],
      ['a second MSI', [{ name: 'NexTerm_0.44.0_x64_ko-KR.msi' }, { name: 'NexTerm_0.44.0_x64_ko-KR.msi.sig', content: sigFor('ko') }], /^2 updater artifacts \*\.msi \(windows-x86_64-msi\), expected exactly 1/],
      ['the same name twice', [{ name: 'NexTerm_0.44.0_amd64.deb' }], /^NexTerm_0\.44\.0_amd64\.deb is there twice$/],
      ['latest.json already there', [{ name: MANIFEST_NAME }], /^latest\.json is already among the assets/],
    ];
    for (const [what, extra, why] of cases) refused(build([...fixtureAssets(), ...extra]), why, what);
    // A .sig whose artifact is missing: named, and the artifact counted missing.
    const orphan = build(fixtureAssets().filter((a) => a.name !== 'NexTerm_0.44.0_amd64.AppImage'));
    refused(orphan, /^NexTerm_0\.44\.0_amd64\.AppImage\.sig has no NexTerm_0\.44\.0_amd64\.AppImage beside it$/, 'a .sig with no artifact');
    refused(orphan, /^0 updater artifacts \*\.AppImage \(linux-x86_64-appimage\), expected exactly 1$/, 'the artifact missing');
  });

  test('LJ-05: an empty signature, or one that is not one line of base64, is refused', () => {
    for (const [what, content, why] of [
      ['empty', '', /^NexTerm_0\.44\.0_x64-setup\.exe\.sig is empty$/],
      ['a newline', '\n', /is empty$/],
      ['spaces', '   \n', /is empty$/],
      ['absent content', undefined, /is empty$/],
      ['not base64', 'not base64!', /^NexTerm_0\.44\.0_x64-setup\.exe\.sig is not one line of base64, as the bundler writes it$/],
      ['two lines', `${sigFor('a')}\n${sigFor('b')}`, /is not one line of base64/],
      ['unpadded', sigFor('ab').replace(/=+$/, ''), /is not one line of base64/],
    ]) {
      const assets = fixtureAssets().map((a) => (a.name === 'NexTerm_0.44.0_x64-setup.exe.sig' ? { name: a.name, content } : a));
      refused(build(assets), why, what);
    }
    assert.ok(sigFor('ab').endsWith('='), 'setup: the unpadded case removes padding that is there');
  });

  test('LJ-06: a tag/version mismatch is refused, and an installer of another version', () => {
    const cases = [
      ['another version', { tag: 'v0.44.1' }, /^the tag v0\.44\.1 does not match the version being released, 0\.44\.0 \(tauri\.conf\.json\): expected v0\.44\.0$/],
      ['no v', { tag: '0.44.0' }, /^the tag "0\.44\.0" is not v<major>\.<minor>\.<patch>$/],
      ['a branch', { tag: 'main' }, /^the tag "main" is not v/],
      ['a short version', { tag: 'v0.44' }, /^the tag "v0\.44" is not v/],
      ['the version short', { tag: 'v0.44', version: '0.44' }, /^the version "0\.44" is not <major>\.<minor>\.<patch>$/],
      ['no tag', { tag: undefined }, /^the tag undefined is not v/],
    ];
    for (const [what, overrides, why] of cases) refused(build(fixtureAssets(), overrides), why, what);
    const stale = fixtureAssets().map((a) => ({ ...a, name: a.name.replace('NexTerm_0.44.0_x64-setup.exe', 'NexTerm_0.43.0_x64-setup.exe') }));
    refused(build(stale), /^NexTerm_0\.43\.0_x64-setup\.exe does not carry the version 0\.44\.0 in its name: an installer of another version$/, 'a stale installer');
    assert.ok(build(fixtureAssets()).manifest, 'the release of its own version is fine');
  });

  test('LJ-07: the command line writes the expected file, version from --config, and on a refusal exits 1, writes nothing, says ::error::', () => {
    inTempDir((dir) => {
      const assets = join(dir, 'installers');
      mkdirSync(assets);
      for (const { name, content } of fixtureAssets()) writeFileSync(join(assets, name), content ?? `fixture ${name}`);
      mkdirSync(join(assets, 'a-folder')); // folders are not assets
      const config = join(dir, 'tauri.conf.json');
      writeFileSync(config, JSON.stringify({ version: VERSION }));
      const out = join(dir, 'latest.json');
      const argv = (extra = []) => ['--assets', assets, '--tag', TAG, '--out', out, '--config', config, '--pub-date', PUB_DATE, ...extra];
      const cli = (args) => {
        const lines = [];
        const code = run(args, { out: (line) => lines.push(line) });
        return { code, lines, text: lines.join('\n') };
      };

      let result = cli(argv());
      assert.equal(result.code, 0, result.text);
      assert.equal(readFileSync(out, 'utf8'), manifestText(EXPECTED));
      rmSync(out);

      // pub_date defaults to now, to the second.
      result = run(argv().slice(0, -2), { out: () => {}, now: new Date('2026-12-20T09:30:00.123Z') });
      assert.equal(result, 0);
      assert.equal(JSON.parse(readFileSync(out, 'utf8')).pub_date, PUB_DATE);
      rmSync(out);

      // A refusal: exit 1, ::error:: lines, nothing written.
      rmSync(join(assets, 'NexTerm.app.tar.gz.sig'));
      result = cli(argv());
      assert.equal(result.code, 1, result.text);
      assert.ok(result.lines.every((l) => l.startsWith('::error::updater-manifest: ')), result.text);
      assert.match(result.text, /NexTerm\.app\.tar\.gz has no signature/);
      assert.match(result.text, /refusing to write /);
      assert.equal(existsSync(out), false, 'nothing written');
      writeFileSync(join(assets, 'NexTerm.app.tar.gz.sig'), sigFor('NexTerm.app.tar.gz'));

      // The version is --config's: a tag that is not it is refused.
      writeFileSync(config, JSON.stringify({ version: '0.44.1' }));
      result = cli(argv());
      assert.equal(result.code, 1, result.text);
      assert.match(result.text, /the tag v0\.44\.0 does not match the version being released, 0\.44\.1/);
      writeFileSync(config, JSON.stringify({ version: VERSION }));

      // Usage, and an unreadable folder.
      assert.equal(cli(['--assets', assets, '--tag', TAG]).code, 2);
      assert.equal(cli(['--assets', assets, '--tag', TAG, '--out', out, '--bogus', 'x']).code, 2);
      assert.equal(cli(['--assets', join(dir, 'nowhere'), '--tag', TAG, '--out', out, '--config', config]).code, 1);

      // As the workflow runs it: a child process, the same exit codes.
      let child = spawnSync(process.execPath, [SCRIPT, ...argv()], { encoding: 'utf8' });
      assert.equal(child.status, 0, child.stdout + child.stderr);
      assert.equal(readFileSync(out, 'utf8'), manifestText(EXPECTED));
      rmSync(out);
      writeFileSync(join(assets, 'NexTerm_0.44.0_amd64.AppImage.sig'), '');
      child = spawnSync(process.execPath, [SCRIPT, ...argv()], { encoding: 'utf8' });
      assert.equal(child.status, 1, child.stdout + child.stderr);
      assert.match(child.stdout, /::error::updater-manifest: NexTerm_0\.44\.0_amd64\.AppImage\.sig is empty/);
      assert.equal(existsSync(out), false, 'nothing written');
    });
  });

  test('LJ-08: URLs are this release\u{2019}s on github.com/xgeekover/nexterm, the file is the one the app asks for, pub_date is RFC 3339, the notes point at the release', () => {
    assert.equal(DOWNLOAD_BASE, 'https://github.com/xgeekover/nexterm/releases/download');
    const { manifest } = build(fixtureAssets());
    for (const [key, entry] of Object.entries(manifest.platforms)) {
      assert.match(entry.url, /^https:\/\/github\.com\/xgeekover\/nexterm\/releases\/download\/v0\.44\.0\/[A-Za-z0-9._-]+$/, key);
    }
    const conf = JSON.parse(readFileSync(join(ROOT, 'src-tauri', 'tauri.conf.json'), 'utf8'));
    assert.deepEqual(conf.plugins.updater.endpoints, [`https://github.com/xgeekover/nexterm/releases/latest/download/${MANIFEST_NAME}`]);
    // The release being made is the app's own version (what --config reads by default).
    assert.equal(readConfigVersion(join(ROOT, 'src-tauri', 'tauri.conf.json')), JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).version);
    assert.equal(rfc3339(new Date('2026-12-20T09:30:00.999Z')), '2026-12-20T09:30:00Z');
    for (const bad of ['', '2026-12-20', '2026-12-20 09:30:00Z', '20 Dec 2026']) refused(build(fixtureAssets(), { pubDate: bad }), /^pub_date .* is not an RFC 3339 date and time$/, JSON.stringify(bad));
    assert.ok(build(fixtureAssets(), { pubDate: '2026-12-20T18:30:00+09:00' }).manifest, 'an offset is RFC 3339 too');
    assert.equal(defaultNotes(VERSION, TAG), 'NexTerm 0.44.0. Release notes: https://github.com/xgeekover/nexterm/releases/tag/v0.44.0');
    assert.equal(build(fixtureAssets(), { notes: 'Bug fixes.' }).manifest.notes, 'Bug fixes.');
  });
});
