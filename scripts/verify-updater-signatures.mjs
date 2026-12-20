/**
 * The updater signatures read back before a release is published (B7, plan
 * step P7, human decision Q6), and the tag build's check that the app carries
 * a public key at all.
 *
 *   node scripts/verify-updater-signatures.mjs --assets installers \
 *     --manifest installers/latest.json [--config src-tauri/tauri.conf.json]
 *   node scripts/verify-updater-signatures.mjs --check-pubkey [src-tauri/tauri.conf.json]
 *
 * Why read them back. The bundler signs each updater artifact as it makes it,
 * and steps after it (tauri-action's own packaging of the macOS .app, an
 * upload, a download between jobs) could change the file without anyone
 * noticing: every installed NexTerm would then download the update and refuse
 * it. So the release job checks, with the public key the app itself carries
 * (tauri.conf.json's `plugins.updater.pubkey`), exactly what the app will
 * check: every `.sig` against its file, every latest.json entry's signature
 * against the file its URL names, and the version a signature was made for
 * (when the signer recorded one) against the version latest.json announces.
 *
 * How the app checks (tauri-plugin-updater 2.12.0, `verify_signature`,
 * updater.rs:1530-1554, with minisign-verify 0.2.5): the key and the
 * signature are base64 of minisign's text, which must be UTF-8 throughout
 * (`base64_to_string` fails on anything else, even in the untrusted comment
 * nothing else reads, so this script decodes it as strictly rather than
 * putting U+FFFD in its place). The key's second line is base64
 * of 42 bytes: the algorithm (`Ed` or `ED`), an 8-byte key id, the 32-byte
 * Ed25519 key. The signature's four lines are an untrusted comment; base64 of
 * 74 bytes (algorithm, key id, the 64-byte signature); `trusted comment: `
 * and the comment; base64 of the 64-byte global signature. The key ids must
 * match; `ED` signs the file's BLAKE2b-512 hash and `Ed` (legacy, which the
 * plugin still accepts) the file itself; the global signature covers the
 * signature and the trusted comment. The trusted comment's `version:` field,
 * when there is one, must be the announced version (`verify_signed_version`,
 * updater.rs:1561).
 *
 * Only node:crypto (Ed25519, `blake2b512`) and node:fs: the release job runs
 * it on the runner's own Node, with no `npm ci`. It never signs anything and
 * never sees a private key.
 */
import { createHash, createPublicKey, verify as ed25519Verify } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { DOWNLOAD_BASE } from './updater-manifest.mjs';

/** The repository root. */
export const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url));

/** Where the app's configuration, and its public key, are. */
export const DEFAULT_CONFIG = join(REPO_ROOT, 'src-tauri', 'tauri.conf.json');

/** The algorithm bytes: legacy (`Ed`, the file signed) and prehashed (`ED`, its BLAKE2b-512 hash). */
const LEGACY = 'Ed';
const PREHASHED = 'ED';
const TRUSTED_PREFIX = 'trusted comment: ';

/** Standard base64, padded, nothing else (Buffer.from would skip what is not). */
const BASE64 = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;

/** A failed check, with the reason the app would refuse for. */
export class SignatureError extends Error {}

/**
 * UTF-8 as Rust's String::from_utf8 takes it: an invalid sequence is an
 * error (not U+FFFD), and a byte order mark is kept as a character.
 */
const UTF8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

function utf8(bytes, what) {
  try {
    return UTF8.decode(bytes);
  } catch {
    throw new SignatureError(`${what} is not UTF-8`);
  }
}

function base64(text, what) {
  if (typeof text !== 'string' || !text || !BASE64.test(text)) throw new SignatureError(`${what} is not base64`);
  return Buffer.from(text, 'base64');
}

/**
 * Lines as Rust's `str::lines` gives them: split at \n, a \r before it
 * dropped, and a final line ending ending the last line rather than starting
 * an empty one.
 */
function rustLines(text) {
  const lines = text.split('\n');
  if (lines.length > 1 && lines[lines.length - 1] === '') lines.pop();
  return lines.map((line, i) => (i < lines.length - 1 || text.endsWith('\n') ? line.replace(/\r$/, '') : line));
}

/**
 * A public key as tauri.conf.json holds it (base64 of minisign's public key
 * text). Returns `{ keyId, key }` (Buffers); throws SignatureError.
 */
export function decodePublicKey(pubkey) {
  const text = utf8(base64(pubkey, 'the public key'), 'the public key');
  const lines = rustLines(text);
  if (lines.length < 2) throw new SignatureError('the public key is not minisign\u{2019}s two lines');
  const bin = base64(lines[1], 'the public key\u{2019}s key line');
  if (bin.length !== 42) throw new SignatureError(`the public key\u{2019}s key line is ${bin.length} bytes, not 42`);
  const algorithm = bin.subarray(0, 2).toString('latin1');
  if (algorithm !== LEGACY && algorithm !== PREHASHED) throw new SignatureError(`the public key\u{2019}s algorithm ${JSON.stringify(algorithm)} is not Ed25519`);
  return { keyId: bin.subarray(2, 10), key: bin.subarray(10, 42) };
}

/**
 * A signature as a `.sig` file and latest.json hold it (base64 of minisign's
 * signature text). Returns its parts; throws SignatureError.
 */
export function decodeSignature(signature) {
  const text = utf8(base64(String(signature ?? '').trim(), 'the signature'), 'the signature');
  const lines = rustLines(text);
  if (lines.length < 4) throw new SignatureError('the signature is not minisign\u{2019}s four lines');
  const bin = base64(lines[1], 'the signature line');
  if (bin.length !== 74) throw new SignatureError(`the signature line is ${bin.length} bytes, not 74`);
  const global = base64(lines[3], 'the global signature line');
  if (global.length !== 64) throw new SignatureError(`the global signature is ${global.length} bytes, not 64`);
  if (!lines[2].startsWith(TRUSTED_PREFIX)) throw new SignatureError('the signature has no trusted comment line');
  const algorithm = bin.subarray(0, 2).toString('latin1');
  if (algorithm !== LEGACY && algorithm !== PREHASHED) throw new SignatureError(`the signature\u{2019}s algorithm ${JSON.stringify(algorithm)} is not Ed25519`);
  return {
    prehashed: algorithm === PREHASHED,
    keyId: bin.subarray(2, 10),
    signature: bin.subarray(10, 74),
    trustedComment: lines[2].slice(TRUSTED_PREFIX.length),
    globalSignature: global,
  };
}

/** The `version:` field of a trusted comment (tab-separated `key:value`), or null. */
export function signedVersion(trustedComment) {
  const field = trustedComment.split('\t').find((f) => f.startsWith('version:'));
  return field === undefined ? null : field.slice('version:'.length);
}

/** Versions compared as the plugin compares them: a leading `v` ignored. */
const sameVersion = (a, b) => a.replace(/^v/, '') === b.replace(/^v/, '');

function ed25519Key(raw) {
  return createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x: raw.toString('base64url') }, format: 'jwk' });
}

/**
 * Checks `signature` over `data` with `pubkey`, as the app does. Returns
 * `{ trustedComment, signedVersion, prehashed }`; throws SignatureError.
 */
export function verifySignature(data, signature, pubkey) {
  const key = decodePublicKey(pubkey);
  const sig = decodeSignature(signature);
  if (!key.keyId.equals(sig.keyId)) {
    throw new SignatureError(`signed by key ${sig.keyId.toString('hex').toUpperCase()}, not by the app\u{2019}s key ${key.keyId.toString('hex').toUpperCase()}`);
  }
  const publicKey = ed25519Key(key.key);
  const signed = sig.prehashed ? createHash('blake2b512').update(data).digest() : data;
  if (!ed25519Verify(null, signed, publicKey, sig.signature)) throw new SignatureError('the signature does not match the file');
  const global = Buffer.concat([sig.signature, Buffer.from(sig.trustedComment, 'utf8')]);
  if (!ed25519Verify(null, global, publicKey, sig.globalSignature)) throw new SignatureError('the trusted comment does not match its global signature');
  return { trustedComment: sig.trustedComment, signedVersion: signedVersion(sig.trustedComment), prehashed: sig.prehashed };
}

/** Reads a text file; the tests hand in their own, so no key is ever written to disk. */
const readText = (path) => readFileSync(path, 'utf8');

/** tauri.conf.json's `plugins.updater.pubkey` ('' when absent). */
export function readPubkey(configPath, readConfig = readText) {
  const conf = JSON.parse(readConfig(configPath));
  const pubkey = conf?.plugins?.updater?.pubkey;
  return typeof pubkey === 'string' ? pubkey : '';
}

/** Why `pubkey` cannot check a signature, or null when it can. */
export function pubkeyProblem(pubkey) {
  if (!pubkey.trim()) return 'is empty';
  try {
    decodePublicKey(pubkey);
    return null;
  } catch (err) {
    return `is not a minisign public key (${err.message})`;
  }
}

/**
 * Every signature of a release, checked. `files`: `Map(name -> () => Buffer)`
 * (the assets, read when asked); `manifest`: latest.json, parsed, or null (or
 * undefined) for none — anything else that is not an object (false, 0, '',
 * an array) is a problem, never taken for no latest.json.
 * Returns the problems found ([] when there are none) and what was checked.
 */
export function verifyRelease({ files, manifest, pubkey }) {
  const problems = [];
  const checked = [];
  const hasManifest = manifest !== null && manifest !== undefined;
  const isManifest = hasManifest && typeof manifest === 'object' && !Array.isArray(manifest);
  if (hasManifest && !isManifest) problems.push(`latest.json is ${JSON.stringify(manifest)}, not an object`);
  const read = (name) => files.get(name)();
  const sigText = (name) => read(name).toString('utf8').trim();

  const check = (label, name, signature, version) => {
    if (!files.has(name)) {
      problems.push(`${label}: ${name} is not among the assets`);
      return;
    }
    try {
      const result = verifySignature(read(name), signature, pubkey);
      if (version !== null && result.signedVersion !== null && !sameVersion(result.signedVersion, version)) {
        problems.push(`${label}: ${name} was signed for version ${result.signedVersion}, latest.json announces ${version}`);
        return;
      }
      checked.push(`${label}: ${name}${result.signedVersion === null ? ' (the signature records no version)' : ` (signed for ${result.signedVersion})`}`);
    } catch (err) {
      if (!(err instanceof SignatureError)) throw err;
      problems.push(`${label}: ${name}: ${err.message}`);
    }
  };

  const sigs = [...files.keys()].filter((name) => name.endsWith('.sig')).sort();
  for (const sig of sigs) check(sig, sig.slice(0, -'.sig'.length), sigText(sig), isManifest ? String(manifest.version ?? '') : null);

  if (isManifest) {
    const platforms = manifest.platforms;
    if (platforms === null || typeof platforms !== 'object' || Array.isArray(platforms) || Object.keys(platforms).length === 0) {
      problems.push('latest.json names no platform');
    } else {
      for (const [key, entry] of Object.entries(platforms).sort(([a], [b]) => a.localeCompare(b))) {
        let name;
        try {
          name = decodeURIComponent(basename(new URL(entry?.url).pathname));
        } catch {
          problems.push(`latest.json ${key}: ${JSON.stringify(entry?.url)} is not a URL`);
          continue;
        }
        const release = `${DOWNLOAD_BASE}/v${String(manifest.version ?? '').replace(/^v/, '')}/`;
        if (!String(entry.url).startsWith(release)) {
          problems.push(`latest.json ${key}: ${entry.url} is not an asset of this release (${release}…)`);
        }
        if (files.has(`${name}.sig`) && sigText(`${name}.sig`) !== entry.signature) {
          problems.push(`latest.json ${key}: its signature is not the one in ${name}.sig`);
        }
        check(`latest.json ${key}`, name, entry?.signature, String(manifest.version ?? ''));
      }
    }
  }
  if (sigs.length === 0 && !hasManifest) problems.push('no signature to check');
  return { problems, checked };
}

/** The files of `dir` as `Map(name -> reader)`. */
function filesOf(dir) {
  const files = new Map();
  for (const name of readdirSync(dir).sort()) {
    const path = join(dir, name);
    if (statSync(path).isFile()) files.set(name, () => readFileSync(path));
  }
  return files;
}

const USAGE =
  'usage: node scripts/verify-updater-signatures.mjs --assets <dir> [--manifest <latest.json>] [--config <tauri.conf.json>]\n' +
  '       node scripts/verify-updater-signatures.mjs --check-pubkey [<tauri.conf.json>]';

/**
 * The command line. Returns the exit code; writes through `out` (lines,
 * GitHub's `::error::` for each problem). `readConfig` reads the
 * tauri.conf.json named on it.
 */
export function run(argv, { out = (line) => process.stdout.write(`${line}\n`), readConfig = readText } = {}) {
  if (argv[0] === '--check-pubkey') {
    if (argv.length > 2) {
      out(`::error::verify-updater-signatures: ${USAGE}`);
      return 2;
    }
    const config = argv[1] ?? DEFAULT_CONFIG;
    let problem;
    try {
      problem = pubkeyProblem(readPubkey(config, readConfig));
    } catch (err) {
      problem = `cannot be read (${err.message})`;
    }
    if (problem) {
      out(`::error::plugins.updater.pubkey in ${config} ${problem}: a tag build signs updates that only a build carrying the matching public key can install. Paste the public key made with \`tauri signer generate\` there.`);
      return 1;
    }
    out(`plugins.updater.pubkey in ${config} is a minisign public key`);
    return 0;
  }

  const args = {};
  for (let i = 0; i < argv.length; i += 2) {
    if (!['--assets', '--manifest', '--config'].includes(argv[i]) || i + 1 >= argv.length) {
      out(`::error::verify-updater-signatures: ${USAGE}`);
      return 2;
    }
    args[argv[i].slice(2)] = argv[i + 1];
  }
  if (!args.assets) {
    out(`::error::verify-updater-signatures: ${USAGE}`);
    return 2;
  }
  let result;
  try {
    const config = args.config ?? DEFAULT_CONFIG;
    const pubkey = readPubkey(config, readConfig);
    const problem = pubkeyProblem(pubkey);
    if (problem) {
      out(`::error::verify-updater-signatures: plugins.updater.pubkey in ${config} ${problem}`);
      return 1;
    }
    // A --manifest is latest.json: whatever it holds is checked as one (null,
    // false, 0 or '' included), never taken for no latest.json.
    let manifest = null;
    if (args.manifest) {
      manifest = JSON.parse(readFileSync(args.manifest, 'utf8'));
      if (manifest === null || typeof manifest !== 'object' || Array.isArray(manifest)) {
        out(`::error::verify-updater-signatures: ${args.manifest} holds ${JSON.stringify(manifest)}, not latest.json\u{2019}s object`);
        out('::error::verify-updater-signatures: refusing to publish updates the app would reject');
        return 1;
      }
    }
    const files = filesOf(args.assets);
    if (args.manifest) files.delete(basename(args.manifest));
    result = verifyRelease({ files, manifest, pubkey });
  } catch (err) {
    out(`::error::verify-updater-signatures: ${err.message}`);
    return 1;
  }
  for (const line of result.checked) out(`  ok  ${line}`);
  if (result.problems.length) {
    for (const problem of result.problems) out(`::error::verify-updater-signatures: ${problem}`);
    out('::error::verify-updater-signatures: refusing to publish updates the app would reject');
    return 1;
  }
  out(`every updater signature checks out (${result.checked.length})`);
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = run(process.argv.slice(2));
}
