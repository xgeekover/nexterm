/**
 * In-app updates: the release job's signature re-check
 * (T-20261219-224308-9456, B7, plan step P7; AC11, human decision Q6).
 *
 * scripts/verify-updater-signatures.mjs reads every updater signature of a
 * release back with the public key the app carries, as the app will check
 * it (tauri-plugin-updater 2.12.0 with minisign-verify 0.2.5), before the
 * release is published; and `--check-pubkey` is the tag build's preflight
 * that the app carries a key at all.
 *
 * The keys here are throwaway Ed25519 pairs made in memory with node:crypto
 * (Q6): never written anywhere — not even the public half: the
 * tauri.conf.json that carries one is handed to the script in memory —
 * unrelated to the release key, and the private half never leaves this
 * process (no export of it is ever made). The signatures are built as
 * Tauri's signer writes them: minisign's four lines (untrusted comment,
 * algorithm + key id + signature, trusted comment, global signature),
 * base64'd as a whole. Where files are needed, a temporary folder holds only
 * the signed fixture files, their .sig text and latest.json, and is removed
 * by the test.
 *
 * - VS-01: minisign's own test vectors (minisign-verify 0.2.5's tests, made
 *   by minisign itself), legacy and prehashed: they verify, and `Test` for
 *   `test` does not — the format read here is the real one.
 * - VS-02: a prehashed (`ED`) signature over a fixture file is accepted; the
 *   trusted comment and the version it was signed for are read back.
 * - VS-03: a legacy (`Ed`) signature is accepted too, as the plugin accepts it.
 * - VS-04: a tampered file — one byte changed, one byte added, a byte cut,
 *   emptied — is rejected.
 * - VS-05: a wrong key is rejected: another key with its own key id (the key
 *   id check), and another key given the same key id (the Ed25519 check).
 * - VS-06: a tampered signature is rejected: the trusted comment changed (the
 *   global signature), a signature byte flipped, the global signature
 *   swapped, an unknown algorithm, truncated, not base64, empty.
 * - VS-07: public keys: the repository's empty one, placeholders, a file
 *   path, wrong lengths and an unknown algorithm are refused; `pubkeyProblem`
 *   says why.
 * - VS-08: a whole release in a temporary folder, latest.json made by
 *   scripts/updater-manifest.mjs: every .sig and every latest.json entry is
 *   checked and the run exits 0; then one change at a time — a file changed
 *   after signing, a .sig from another key, a latest.json signature that is
 *   not the .sig's, a signature made for another version, a .sig with no
 *   file, a URL of another release — exits 1 naming it.
 * - VS-09: `--check-pubkey` exits 1 with a `::error::` naming
 *   plugins.updater.pubkey for an empty, a missing and a placeholder key,
 *   and 0 for a real one; the script run as a child process (the way the
 *   workflow runs it, on files: minisign's published test-vector key for the
 *   good case, so no throwaway key reaches disk) gives the same exit codes,
 *   and never prints the key.
 * - VS-10: text that is not UTF-8 — in a signature's untrusted or trusted
 *   comment, or in the public key's comment — is refused as the plugin's
 *   `base64_to_string` refuses it, not passed with U+FFFD in its place;
 *   valid UTF-8 that is not ASCII, and a byte order mark before a comment,
 *   still pass, as in the app (review A-R2).
 * - VS-11: a --manifest whose latest.json holds null, false, 0, '', an array
 *   or a string, or an object without a platforms object, exits 1: it is
 *   never taken for no latest.json with the .sig files alone checked; and
 *   verifyRelease refuses a manifest that is not an object (review A-R3).
 */
import { spawnSync } from 'node:child_process';
import { createHash, generateKeyPairSync, randomBytes, sign as cryptoSign } from 'node:crypto';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, test, assert } from '../e2e/harness/testFramework.js';
import {
  SignatureError,
  decodePublicKey,
  decodeSignature,
  pubkeyProblem,
  run,
  signedVersion,
  verifyRelease,
  verifySignature,
} from '../../scripts/verify-updater-signatures.mjs';
import { buildManifest, manifestText } from '../../scripts/updater-manifest.mjs';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const SCRIPT = join(ROOT, 'scripts', 'verify-updater-signatures.mjs');

// ---------------------------------------------------------------------------
// Throwaway keys and minisign signatures, in memory only (Q6).

/** A throwaway Ed25519 key in memory, its public half as tauri.conf.json holds one. */
function makeKey(keyId = randomBytes(8)) {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const raw = Buffer.from(publicKey.export({ format: 'jwk' }).x, 'base64url');
  const line = Buffer.concat([Buffer.from('Ed', 'latin1'), keyId, raw]).toString('base64');
  const text = `untrusted comment: minisign public key: ${keyId.toString('hex').toUpperCase()}\n${line}\n`;
  return { privateKey, keyId, pubkey: Buffer.from(text, 'utf8').toString('base64') };
}

/** minisign's signature text for `data`, base64'd as Tauri writes a .sig. */
function signData(key, data, { file = 'fixture', version = null, prehashed = true, algorithm, trusted } = {}) {
  const alg = algorithm ?? (prehashed ? 'ED' : 'Ed');
  const message = prehashed ? createHash('blake2b512').update(data).digest() : data;
  const signature = cryptoSign(null, message, key.privateKey);
  const comment = trusted ?? `timestamp:1766188800\tfile:${file}${version ? `\tversion:${version}` : ''}`;
  const global = cryptoSign(null, Buffer.concat([signature, Buffer.from(comment, 'utf8')]), key.privateKey);
  return sigOf([
    'untrusted comment: signature from tauri secret key',
    Buffer.concat([Buffer.from(alg, 'latin1'), key.keyId, signature]).toString('base64'),
    `trusted comment: ${comment}`,
    global.toString('base64'),
  ]);
}

/** A .sig's text from minisign's lines. */
const sigOf = (lines) => Buffer.from(`${lines.join('\n')}\n`, 'utf8').toString('base64');
/** A .sig's minisign lines. */
const linesOf = (sig) => Buffer.from(sig, 'base64').toString('utf8').replace(/\n$/, '').split('\n');

/** The SignatureError `fn` throws; fails when it throws none or another error. */
function refusal(fn) {
  try {
    fn();
  } catch (err) {
    assert.ok(err instanceof SignatureError, `a SignatureError, not ${err?.stack ?? err}`);
    return err.message;
  }
  return assert.fail('accepted');
}

const FIXTURE = Buffer.from('NexTerm updater fixture \u{2014} not an installer\n'.repeat(64), 'utf8');

// ---------------------------------------------------------------------------
// A release in a temporary folder: fixture files, their .sig text, latest.json.

const VERSION = '0.44.0';
const TAG = `v${VERSION}`;
const ARTIFACTS = ['NexTerm.app.tar.gz', `NexTerm_${VERSION}_x64-setup.exe`, `NexTerm_${VERSION}_x64_en-US.msi`, `NexTerm_${VERSION}_amd64.AppImage`];

/** `{ name: Buffer }` of the four updater artifacts, each its own content. */
function artifactFiles() {
  return Object.fromEntries(ARTIFACTS.map((name, i) => [name, Buffer.concat([FIXTURE, Buffer.from(`${name} ${i}`)])]));
}

/** A release: the files, a .sig for each signed by `key`, and latest.json. */
function release(key, { version = VERSION } = {}) {
  const files = artifactFiles();
  const sigs = Object.fromEntries(ARTIFACTS.map((name) => [`${name}.sig`, signData(key, files[name], { file: name, version })]));
  const { manifest, problems } = buildManifest({
    assets: [...Object.keys(files).map((name) => ({ name })), ...Object.entries(sigs).map(([name, content]) => ({ name, content }))],
    version: VERSION,
    tag: TAG,
    pubDate: '2026-12-20T00:00:00Z',
  });
  assert.deepEqual(problems, [], 'setup: the fixture release makes a latest.json');
  return { files, sigs, manifest };
}

/** `fn(dir)` with a temporary folder, always removed. */
function inTempDir(fn) {
  const dir = mkdtempSync(join(tmpdir(), 'nexterm-updater-sigs-'));
  try {
    return fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/**
 * The script's command line in-process: `{ code, lines }`. `configs` maps a
 * --config name to tauri.conf.json's text, held in memory: a throwaway key,
 * even its public half, is never written to disk (Q6).
 */
function runCli(argv, configs = {}) {
  const lines = [];
  const readConfig = (path) => (path in configs ? configs[path] : readFileSync(path, 'utf8'));
  const code = run(argv, { out: (line) => lines.push(line), readConfig });
  return { code, lines, text: lines.join('\n') };
}

/** minisign-verify 0.2.5's test-vector public key (made by minisign itself, published in its tests), as tauri.conf.json holds one. */
const VECTOR_PUBKEY = Buffer.from('untrusted comment: minisign public key E7620F1842B4E81F\nRWQf6LRCGA9i53mlYecO4IzT51TGPpvWucNSCh1CBM0QTaLn73Y7GFO3\n').toString('base64');

/** Every file under `dir`, recursively, as text. */
function everyFile(dir) {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile())
    .map((e) => readFileSync(join(e.parentPath ?? e.path, e.name), 'utf8'));
}

describe('In-app updates: the release job\u{2019}s signature re-check (VS-*)', () => {
  test('VS-01: minisign\u{2019}s own test vectors verify, legacy and prehashed, and "Test" for "test" does not', () => {
    // minisign-verify 0.2.5 src/lib.rs tests `verify` and `verify_prehashed`:
    // a key and two signatures made by minisign itself, over the bytes "test".
    const pubkey = VECTOR_PUBKEY;
    const legacy = sigOf([
      'untrusted comment: signature from minisign secret key',
      'RWQf6LRCGA9i59SLOFxz6NxvASXDJeRtuZykwQepbDEGt87ig1BNpWaVWuNrm73YiIiJbq71Wi+dP9eKL8OC351vwIasSSbXxwA=',
      'trusted comment: timestamp:1555779966\tfile:test',
      'QtKMXWyYcwdpZAlPF7tE2ENJkRd1ujvKjlj1m9RtHTBnZPa5WKU5uWRs5GoP5M/VqE81QFuMKI5k/SfNQUaOAA==',
    ]);
    const prehashed = sigOf([
      'untrusted comment: signature from minisign secret key',
      'RUQf6LRCGA9i559r3g7V1qNyJDApGip8MfqcadIgT9CuhV3EMhHoN1mGTkUidF/z7SrlQgXdy8ofjb7bNJJylDOocrCo8KLzZwo=',
      'trusted comment: timestamp:1556193335\tfile:test',
      'y/rUw2y8/hOUYjZU71eHp/Wo1KZ40fGy2VJEDl34XMJM+TX48Ss/17u3IvIfbVR1FkZZSNCisQbuQY+bHwhEBg==',
    ]);
    assert.deepEqual(verifySignature(Buffer.from('test'), legacy, pubkey), { trustedComment: 'timestamp:1555779966\tfile:test', signedVersion: null, prehashed: false });
    assert.deepEqual(verifySignature(Buffer.from('test'), prehashed, pubkey), { trustedComment: 'timestamp:1556193335\tfile:test', signedVersion: null, prehashed: true });
    assert.match(refusal(() => verifySignature(Buffer.from('Test'), legacy, pubkey)), /does not match the file/);
    assert.match(refusal(() => verifySignature(Buffer.from('Test'), prehashed, pubkey)), /does not match the file/);
    assert.equal(decodePublicKey(pubkey).keyId.toString('hex').toUpperCase(), '1FE8B442180F62E7', 'the key id as minisign stores it (little-endian of E7620F1842B4E81F)');
  });

  test('VS-02: a prehashed (ED) signature over a fixture file is accepted, its trusted comment and signed version read back', () => {
    const key = makeKey();
    const sig = signData(key, FIXTURE, { file: 'NexTerm.app.tar.gz', version: '0.44.0' });
    assert.equal(linesOf(sig)[1].slice(0, 2), 'RU', 'the signature line starts with "ED" (RU in base64), as minisign\u{2019}s prehashed ones do');
    assert.deepEqual(verifySignature(FIXTURE, sig, key.pubkey), {
      trustedComment: 'timestamp:1766188800\tfile:NexTerm.app.tar.gz\tversion:0.44.0',
      signedVersion: '0.44.0',
      prehashed: true,
    });
    // The .sig as a file holds it, with a trailing newline, is read the same.
    assert.equal(verifySignature(FIXTURE, `${sig}\n`, key.pubkey).signedVersion, '0.44.0');
    assert.equal(signedVersion('timestamp:1\tfile:x'), null, 'no version field');
    assert.equal(signedVersion('timestamp:1\tversion:v1.2.3\tfile:x'), 'v1.2.3');
  });

  test('VS-03: a legacy (Ed) signature is accepted too, as the plugin accepts it (allow_legacy)', () => {
    const key = makeKey();
    const sig = signData(key, FIXTURE, { prehashed: false });
    assert.equal(linesOf(sig)[1].slice(0, 2), 'RW', 'the signature line starts with "Ed" (RW in base64)');
    assert.equal(verifySignature(FIXTURE, sig, key.pubkey).prehashed, false);
  });

  test('VS-04: a tampered file is rejected: a byte changed, a byte added, a byte cut, emptied', () => {
    const key = makeKey();
    for (const prehashed of [true, false]) {
      const sig = signData(key, FIXTURE, { prehashed });
      const changed = Buffer.from(FIXTURE);
      changed[100] ^= 0x01;
      const cases = {
        'a byte changed': changed,
        'a byte added': Buffer.concat([FIXTURE, Buffer.from([0])]),
        'a byte cut': FIXTURE.subarray(0, FIXTURE.length - 1),
        emptied: Buffer.alloc(0),
      };
      for (const [what, data] of Object.entries(cases)) {
        assert.match(refusal(() => verifySignature(data, sig, key.pubkey)), /the signature does not match the file/, `${what} (prehashed ${prehashed})`);
      }
      assert.ok(verifySignature(FIXTURE, sig, key.pubkey), 'the untouched file still passes');
    }
  });

  test('VS-05: a wrong key is rejected: another key (key id check), and another key under the same key id (Ed25519 check)', () => {
    const key = makeKey();
    const sig = signData(key, FIXTURE);
    const other = makeKey();
    assert.match(refusal(() => verifySignature(FIXTURE, sig, other.pubkey)), /^signed by key [0-9A-F]{16}, not by the app\u2019s key [0-9A-F]{16}$/);
    const impostor = makeKey(key.keyId);
    assert.equal(impostor.pubkey === key.pubkey, false, 'setup: a different key under the same id');
    assert.match(refusal(() => verifySignature(FIXTURE, sig, impostor.pubkey)), /the signature does not match the file/);
    // And signed by the impostor, checked with the real key.
    assert.match(refusal(() => verifySignature(FIXTURE, signData(impostor, FIXTURE), key.pubkey)), /the signature does not match the file/);
  });

  test('VS-06: a tampered signature is rejected: trusted comment, signature byte, global signature, algorithm, truncation, not base64, empty', () => {
    const key = makeKey();
    const sig = signData(key, FIXTURE, { version: '0.44.0' });
    const lines = linesOf(sig);
    const flip = (b64, at) => {
      const bin = Buffer.from(b64, 'base64');
      bin[at] ^= 0x01;
      return bin.toString('base64');
    };
    const otherGlobal = linesOf(signData(key, FIXTURE, { version: '0.44.1' }))[3];
    const cases = [
      ['the signed version changed in the trusted comment', sigOf([lines[0], lines[1], lines[2].replace('version:0.44.0', 'version:0.44.1'), lines[3]]), /trusted comment does not match its global signature/],
      ['a signature byte flipped', sigOf([lines[0], flip(lines[1], 20), lines[2], lines[3]]), /the signature does not match the file/],
      ['the global signature of another signing', sigOf([lines[0], lines[1], lines[2], otherGlobal]), /trusted comment does not match its global signature/],
      ['an unknown algorithm', sigOf([lines[0], Buffer.concat([Buffer.from('EE'), Buffer.from(lines[1], 'base64').subarray(2)]).toString('base64'), lines[2], lines[3]]), /algorithm "EE" is not Ed25519/],
      ['no trusted comment prefix', sigOf([lines[0], lines[1], lines[2].replace('trusted comment: ', 'comment: '), lines[3]]), /no trusted comment line/],
      ['three lines', sigOf(lines.slice(0, 3)), /not minisign\u2019s four lines/],
      ['a short signature line', sigOf([lines[0], Buffer.from(lines[1], 'base64').subarray(0, 73).toString('base64'), lines[2], lines[3]]), /73 bytes, not 74/],
      ['not base64', `${sig.slice(0, 10)}!${sig.slice(11)}`, /the signature is not base64/],
      ['two lines of base64', `${sig.slice(0, 40)}\n${sig.slice(40)}`, /the signature is not base64/],
      ['empty', '', /the signature is not base64/],
      ['whitespace', ' \n', /the signature is not base64/],
    ];
    for (const [what, bad, why] of cases) assert.match(refusal(() => verifySignature(FIXTURE, bad, key.pubkey)), why, what);
    assert.equal(verifySignature(FIXTURE, sig, key.pubkey).signedVersion, '0.44.0', 'the untouched signature still passes');
    assert.equal(decodeSignature(sig).prehashed, true);
  });

  test('VS-07: public keys: the empty one the repository ships, placeholders, a path, wrong lengths and an unknown algorithm are refused', () => {
    const key = makeKey();
    assert.equal(pubkeyProblem(key.pubkey), null);
    const [comment, line] = Buffer.from(key.pubkey, 'base64').toString('utf8').split('\n');
    const keyText = (l) => Buffer.from(`${comment}\n${l}\n`).toString('base64');
    const cases = [
      ['', /^is empty$/],
      ['   ', /^is empty$/],
      ['CONTENT FROM PUBLICKEY.PEM', /not a minisign public key \(the public key is not base64\)/],
      ['~/.tauri/nexterm.key.pub', /not a minisign public key \(the public key is not base64\)/],
      [Buffer.from('untrusted comment: only one line').toString('base64'), /not minisign\u2019s two lines/],
      [keyText(Buffer.from(line, 'base64').subarray(0, 41).toString('base64')), /41 bytes, not 42/],
      [keyText(Buffer.concat([Buffer.from('XY'), Buffer.from(line, 'base64').subarray(2)]).toString('base64')), /algorithm "XY" is not Ed25519/],
      // The key line alone, as minisign.pub's second line, is not what tauri.conf.json holds.
      [line, /not a minisign public key/],
    ];
    for (const [pubkey, why] of cases) assert.match(pubkeyProblem(pubkey) ?? '(accepted)', why, JSON.stringify(pubkey));
  });

  test('VS-08: a whole release in a temporary folder is checked; a file changed after signing, another key, a latest.json signature that is not the .sig\u{2019}s, another version, a .sig without its file, another release\u{2019}s URL each fail it', () => {
    const key = makeKey();
    inTempDir((dir) => {
      // tauri.conf.json with the throwaway key: in memory only.
      const config = 'in-memory/tauri.conf.json';
      const configs = { [config]: JSON.stringify({ version: VERSION, plugins: { updater: { pubkey: key.pubkey } } }) };
      const assets = join(dir, 'installers');
      const put = ({ files, sigs, manifest }) => {
        rmSync(assets, { recursive: true, force: true });
        mkdirSync(join(assets, 'not-an-asset'), { recursive: true }); // a folder inside is never read as an asset
        for (const [name, data] of Object.entries(files)) writeFileSync(join(assets, name), data);
        for (const [name, text] of Object.entries(sigs)) writeFileSync(join(assets, name), text);
        writeFileSync(join(assets, 'latest.json'), manifestText(manifest));
      };
      const argv = ['--assets', assets, '--manifest', join(assets, 'latest.json'), '--config', config];

      const good = release(key);
      put(good);
      let result = runCli(argv, configs);
      assert.equal(result.code, 0, result.text);
      // Four .sig files and seven latest.json entries, each checked.
      assert.equal(result.lines.filter((l) => l.startsWith('  ok  ')).length, 11, result.text);
      assert.match(result.text, /every updater signature checks out \(11\)/);
      assert.deepEqual(readdirSync(assets).sort(), [...ARTIFACTS, ...ARTIFACTS.map((a) => `${a}.sig`), 'latest.json', 'not-an-asset'].sort(), 'installers/ holds the fixtures, their .sig text and latest.json (and an empty folder), nothing else');
      assert.deepEqual(readdirSync(dir), ['installers'], 'nothing beside installers/: no tauri.conf.json, no key');
      const keyLine = Buffer.from(key.pubkey, 'base64').toString('utf8').split('\n')[1];
      assert.equal(everyFile(dir).some((text) => text.includes(key.pubkey) || text.includes(keyLine)), false, 'no file holds the key, either half');

      const failing = (label, release_, why) => {
        put(release_);
        const r = runCli(argv, configs);
        assert.equal(r.code, 1, `${label}: ${r.text}`);
        assert.ok(r.lines.some((l) => l.startsWith('::error::') && why.test(l)), `${label}: ${r.text}`);
        assert.match(r.text, /refusing to publish updates the app would reject/, label);
      };

      const tampered = release(key);
      tampered.files[ARTIFACTS[0]] = Buffer.concat([tampered.files[ARTIFACTS[0]], Buffer.from('repacked')]);
      failing('a file changed after signing', tampered, /NexTerm\.app\.tar\.gz: the signature does not match the file/);

      const otherKey = release(key);
      otherKey.sigs[`${ARTIFACTS[2]}.sig`] = signData(makeKey(), otherKey.files[ARTIFACTS[2]], { version: VERSION });
      failing('a .sig from another key', otherKey, /x64_en-US\.msi\.sig: NexTerm_0\.44\.0_x64_en-US\.msi: signed by key/);

      const swapped = release(key);
      swapped.manifest.platforms['windows-x86_64-nsis'].signature = swapped.sigs[`${ARTIFACTS[2]}.sig`];
      failing('a latest.json signature that is not the .sig\u{2019}s', swapped, /latest\.json windows-x86_64-nsis: its signature is not the one in NexTerm_0\.44\.0_x64-setup\.exe\.sig/);

      const otherVersion = release(key, { version: '0.43.0' });
      failing('signed for another version', otherVersion, /was signed for version 0\.43\.0, latest\.json announces 0\.44\.0/);

      const orphan = release(key);
      orphan.sigs['NexTerm_0.44.0_amd64.AppImage.sig'] = orphan.sigs[`${ARTIFACTS[3]}.sig`];
      delete orphan.files[ARTIFACTS[3]];
      failing('a .sig without its file', orphan, /NexTerm_0\.44\.0_amd64\.AppImage is not among the assets/);

      const elsewhere = release(key);
      elsewhere.manifest.platforms['linux-x86_64'] = { ...elsewhere.manifest.platforms['linux-x86_64'], url: elsewhere.manifest.platforms['linux-x86_64'].url.replace('/v0.44.0/', '/v0.43.0/') };
      failing('a URL of another release', elsewhere, /latest\.json linux-x86_64: .* is not an asset of this release/);

      // And the good release once more: nothing above stuck.
      put(good);
      result = runCli(argv, configs);
      assert.equal(result.code, 0, result.text);
    });
  });

  test('VS-09: --check-pubkey exits 1 naming plugins.updater.pubkey for an empty, missing or placeholder key and 0 for a real one, in process and as the workflow runs it', () => {
    const key = makeKey();
    // In process: a throwaway key, held in memory.
    const inMemory = (updater) => JSON.stringify({ version: VERSION, plugins: updater === undefined ? {} : { updater } });
    const memoryCases = [
      ['empty', { endpoints: [], pubkey: '' }, 1, /plugins\.updater\.pubkey in memory\/empty is empty/],
      ['missing', undefined, 1, /plugins\.updater\.pubkey in memory\/missing is empty/],
      ['a placeholder', { pubkey: 'PASTE THE PUBLIC KEY HERE' }, 1, /in memory\/a placeholder is not a minisign public key/],
      ['a throwaway key', { pubkey: key.pubkey }, 0, /^plugins\.updater\.pubkey in memory\/a throwaway key is a minisign public key$/],
    ];
    for (const [what, updater, expected, why] of memoryCases) {
      const path = `memory/${what}`;
      const r = runCli(['--check-pubkey', path], { [path]: inMemory(updater) });
      assert.equal(r.code, expected, `${what}: ${r.text}`);
      assert.match(r.text, why, what);
      if (expected) assert.ok(r.lines[0].startsWith('::error::') && r.lines.length === 1, `${what}: ${r.text}`);
      assert.equal(r.text.includes(key.pubkey), false, `${what}: the key is never printed`);
    }
    // As the workflow runs it, a child process reading a file: no throwaway
    // key on disk, so the good case is minisign's published test-vector key.
    inTempDir((dir) => {
      const conf = (name, updater) => {
        const path = join(dir, name);
        writeFileSync(path, inMemory(updater));
        return path;
      };
      const cases = [
        ['empty', conf('empty.json', { endpoints: [], pubkey: '' }), 1, /^::error::plugins\.updater\.pubkey in .*empty\.json is empty: /],
        ['missing', conf('missing.json', undefined), 1, /^::error::plugins\.updater\.pubkey in .*missing\.json is empty: /],
        ['a placeholder', conf('placeholder.json', { pubkey: 'PASTE THE PUBLIC KEY HERE' }), 1, /^::error::plugins\.updater\.pubkey in .*placeholder\.json is not a minisign public key/],
        ['a key', conf('vector.json', { pubkey: VECTOR_PUBKEY }), 0, /^plugins\.updater\.pubkey in .*vector\.json is a minisign public key\n$/],
      ];
      for (const [what, path, expected, why] of cases) {
        const child = spawnSync(process.execPath, [SCRIPT, '--check-pubkey', path], { encoding: 'utf8' });
        assert.equal(child.status, expected, `${what} as a child process: ${child.stdout}${child.stderr}`);
        assert.match(child.stdout, why, `${what} as a child process`);
        assert.equal(child.stdout.includes(VECTOR_PUBKEY), false, `${what}: the key is never printed`);
        assert.equal(child.stderr, '', `${what}: nothing on stderr`);
      }
      assert.equal(runCli(['--check-pubkey', join(dir, 'nowhere.json')]).code, 1, 'a config that cannot be read');
      assert.equal(runCli(['--check-pubkey', 'a', 'b']).code, 2, 'usage');
      assert.equal(runCli(['--manifest', 'x']).code, 2, 'no --assets');
    });
  });

  test('VS-10: text that is not UTF-8 in a signature\u{2019}s comments or the public key\u{2019}s comment is refused, as the app refuses it; valid UTF-8 and a byte order mark still pass', () => {
    const key = makeKey();
    const sig = signData(key, FIXTURE, { version: VERSION });
    const raw = Buffer.from(sig, 'base64');
    assert.equal(verifySignature(FIXTURE, sig, key.pubkey).signedVersion, VERSION, 'precondition: the untouched signature passes');
    // The untrusted comment: nothing checks what it says, but the plugin
    // decodes the whole text as UTF-8 first (base64_to_string).
    const at = raw.indexOf('untrusted comment: ') + 'untrusted comment: '.length;
    const badUntrusted = Buffer.concat([raw.subarray(0, at), Buffer.from([0xff, 0xfe, 0x80]), raw.subarray(at)]).toString('base64');
    assert.match(refusal(() => verifySignature(FIXTURE, badUntrusted, key.pubkey)), /^the signature is not UTF-8$/, 'invalid UTF-8 in the untrusted comment');
    assert.match(refusal(() => decodeSignature(badUntrusted)), /^the signature is not UTF-8$/);
    // A trusted comment with a lone continuation byte, signed as it is.
    const trusted = Buffer.concat([Buffer.from(`timestamp:1766188800\tfile:fixture\tversion:${VERSION}\tnote:`, 'utf8'), Buffer.from([0x80])]);
    const message = createHash('blake2b512').update(FIXTURE).digest();
    const signature = cryptoSign(null, message, key.privateKey);
    const global = cryptoSign(null, Buffer.concat([signature, trusted]), key.privateKey);
    const badTrusted = Buffer.concat([
      Buffer.from(`untrusted comment: signature from tauri secret key\n${Buffer.concat([Buffer.from('ED', 'latin1'), key.keyId, signature]).toString('base64')}\ntrusted comment: `, 'utf8'),
      trusted,
      Buffer.from(`\n${global.toString('base64')}\n`, 'utf8'),
    ]).toString('base64');
    assert.match(refusal(() => verifySignature(FIXTURE, badTrusted, key.pubkey)), /^the signature is not UTF-8$/, 'invalid UTF-8 in the trusted comment');
    // The public key's comment line.
    const keyRaw = Buffer.from(key.pubkey, 'base64');
    const keyAt = keyRaw.indexOf('untrusted comment: ') + 'untrusted comment: '.length;
    const badKey = Buffer.concat([keyRaw.subarray(0, keyAt), Buffer.from([0xc3, 0x28]), keyRaw.subarray(keyAt)]).toString('base64');
    assert.match(refusal(() => decodePublicKey(badKey)), /^the public key is not UTF-8$/);
    assert.match(refusal(() => verifySignature(FIXTURE, sig, badKey)), /^the public key is not UTF-8$/);
    assert.match(pubkeyProblem(badKey) ?? '(accepted)', /not a minisign public key \(the public key is not UTF-8\)/);
    // The release check refuses such a .sig too (in memory: no file).
    const files = new Map([
      ['fixture', () => FIXTURE],
      ['fixture.sig', () => Buffer.from(badUntrusted)],
    ]);
    const { problems } = verifyRelease({ files, manifest: null, pubkey: key.pubkey });
    assert.deepEqual(problems, ['fixture.sig: fixture: the signature is not UTF-8']);
    // Valid UTF-8 that is not ASCII, and a byte order mark (a character to
    // Rust, in a comment line nothing reads), still pass.
    const fine = Buffer.concat([raw.subarray(0, at), Buffer.from('\u{FEFF}caf\u{E9} \u{2014} ', 'utf8'), raw.subarray(at)]).toString('base64');
    assert.equal(verifySignature(FIXTURE, fine, key.pubkey).signedVersion, VERSION, 'valid UTF-8 in the untrusted comment is refused');
    const bomKey = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), keyRaw]).toString('base64');
    assert.equal(pubkeyProblem(bomKey), null, 'a byte order mark before the key\u{2019}s comment is refused');
  });

  test('VS-11: a --manifest holding null, false, 0, \'\', an array or a string, or no platforms object, exits 1 and is never taken for no latest.json; verifyRelease refuses a manifest that is not an object', () => {
    const key = makeKey();
    const good = release(key);
    // In memory: the .sig files alone pass, so only the manifest can fail it.
    const files = new Map(Object.entries({ ...good.files, ...good.sigs }).map(([name, data]) => [name, () => Buffer.from(data)]));
    assert.deepEqual(verifyRelease({ files, manifest: null, pubkey: key.pubkey }).problems, [], 'precondition: no latest.json, the .sig files pass');
    assert.deepEqual(verifyRelease({ files, manifest: good.manifest, pubkey: key.pubkey }).problems, [], 'precondition: the good latest.json passes');
    for (const bad of [false, 0, '', [], 'latest', true, 7]) {
      const { problems } = verifyRelease({ files, manifest: bad, pubkey: key.pubkey });
      assert.deepEqual(problems, [`latest.json is ${JSON.stringify(bad)}, not an object`], `verifyRelease with ${JSON.stringify(bad)}`);
    }
    for (const platforms of [undefined, null, [], {}, 'linux']) {
      const { problems } = verifyRelease({ files, manifest: { ...good.manifest, platforms }, pubkey: key.pubkey });
      assert.deepEqual(problems, ['latest.json names no platform'], `platforms ${JSON.stringify(platforms)}`);
    }
    // The command line, on a temporary folder of fixtures, .sig text and latest.json (the key's public half in memory).
    inTempDir((dir) => {
      const config = 'in-memory/tauri.conf.json';
      const configs = { [config]: JSON.stringify({ version: VERSION, plugins: { updater: { pubkey: key.pubkey } } }) };
      const assets = join(dir, 'installers');
      mkdirSync(assets);
      for (const [name, data] of Object.entries(good.files)) writeFileSync(join(assets, name), data);
      for (const [name, text] of Object.entries(good.sigs)) writeFileSync(join(assets, name), text);
      const manifestPath = join(assets, 'latest.json');
      const argv = ['--assets', assets, '--manifest', manifestPath, '--config', config];
      writeFileSync(manifestPath, manifestText(good.manifest));
      assert.equal(runCli(argv, configs).code, 0, 'precondition: the good release passes');
      for (const text of ['null', 'false', '0', '""', '[]', '"latest"', '{}', '{"version":"0.44.0"}', '{"version":"0.44.0","platforms":null}', '{"version":"0.44.0","platforms":[]}']) {
        writeFileSync(manifestPath, text);
        const r = runCli(argv, configs);
        assert.equal(r.code, 1, `latest.json ${text}: ${r.text}`);
        assert.ok(r.lines.some((l) => l.startsWith('::error::') && /not latest\.json\u2019s object|names no platform/.test(l)), `latest.json ${text}: ${r.text}`);
        assert.match(r.text, /refusing to publish updates the app would reject/, `latest.json ${text}`);
      }
      assert.equal(everyFile(dir).some((text) => text.includes(key.pubkey)), false, 'no file holds the key');
    });
  });
});
