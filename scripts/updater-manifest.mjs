/**
 * latest.json for the in-app updater (B7, plan step P7): the file every
 * installed NexTerm asks for (tauri.conf.json's `plugins.updater.endpoints`,
 * `releases/latest/download/latest.json`). The release job of
 * .github/workflows/build.yml runs this on a version tag, over the assets it
 * gathered from the build jobs, before anything is published:
 *
 *   node scripts/updater-manifest.mjs --assets installers --tag v1.2.3 \
 *     --out installers/latest.json [--config src-tauri/tauri.conf.json] \
 *     [--notes <text>] [--pub-date <RFC 3339>]
 *
 * What it writes. `version` (the tag without its `v`), `notes`, `pub_date`
 * and one `platforms` entry per key below, each the asset's download URL on
 * this release and the content of the `.sig` file the bundler wrote beside it
 * (Tauri's own latest.json format; tauri-plugin-updater 2.12.0 reads it as
 * `RemoteRelease`, updater.rs:1460).
 *
 * The keys. NexTerm always tells the plugin which key is its own
 * (src-tauri/src/updater/mod.rs, `target_key`), and the plugin then looks up
 * that key and no other (updater.rs:614-616):
 *
 *   - `darwin-aarch64-app`, `windows-x86_64-nsis`, `windows-x86_64-msi`,
 *     `linux-x86_64-appimage`: the four kinds NexTerm updates itself, each
 *     its own installer's artifact, so an MSI install is never handed the
 *     NSIS installer or the other way round.
 *   - `darwin-aarch64`, `windows-x86_64`, `linux-x86_64`: the kinds that are
 *     only told an update exists (.deb, .rpm, the portable zip, a build from
 *     source). They compare versions and never download, but the plugin still
 *     wants a URL and a signature under their key before it answers
 *     (`get_urls`, updater.rs:609-617), and a build that sets no target falls
 *     back to the same key (updater.rs:620-628). macOS and Linux have one
 *     updater artifact each, so the plain key carries that one. Windows has
 *     two; the plain key carries the NSIS installer, the per-user one, which
 *     needs no administrator prompt — so a build that falls back to it never
 *     runs the per-machine MSI.
 *
 * What it refuses, writing nothing (each problem as a `::error::` line, exit
 * 1): an asset it does not know (anything but the release's installers, the
 * four updater artifacts' `.sig` files and nothing else — a `.sig` beside a
 * .dmg included); an updater artifact missing or there twice; one without
 * its `.sig`; a `.sig` that is empty or not one line of base64 (the plugin
 * base64-decodes it as it stands, updater.rs:1540); a tag that is not
 * `v<version>` of the version being released (tauri.conf.json's), and an
 * installer whose name carries another version; a latest.json already among
 * the assets. Whether each signature is good is
 * scripts/verify-updater-signatures.mjs's question, asked next in the job.
 *
 * Only node: built-ins — the release job runs it on the runner's own Node,
 * with no `npm ci`.
 */
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

/** The repository root. */
export const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url));

/** Where a release's assets are downloaded from. */
export const DOWNLOAD_BASE = 'https://github.com/xgeekover/nexterm/releases/download';

/** The file this writes, and the one tauri.conf.json's endpoint names. */
export const MANIFEST_NAME = 'latest.json';

/**
 * The four updater artifacts: the asset's suffix, its latest.json key, and
 * the plain `{os}-{arch}` key it also answers (null: none).
 */
export const UPDATER_ARTIFACTS = Object.freeze([
  Object.freeze({ suffix: '.app.tar.gz', key: 'darwin-aarch64-app', plain: 'darwin-aarch64', versioned: false }),
  Object.freeze({ suffix: '-setup.exe', key: 'windows-x86_64-nsis', plain: 'windows-x86_64', versioned: true }),
  Object.freeze({ suffix: '.msi', key: 'windows-x86_64-msi', plain: null, versioned: true }),
  Object.freeze({ suffix: '.AppImage', key: 'linux-x86_64-appimage', plain: 'linux-x86_64', versioned: true }),
]);

/** The release's other assets: published, never named in latest.json. */
export const OTHER_ASSETS = Object.freeze([
  Object.freeze({ suffix: '.dmg' }),
  Object.freeze({ suffix: '.deb' }),
  Object.freeze({ suffix: '.rpm' }),
  Object.freeze({ name: 'NexTerm-windows-x64-portable.zip' }),
]);

/** What the bundler's `.sig` holds: one line of standard base64. */
const BASE64 = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;
/** A version tag: `v` and a semantic version (no build metadata). */
const TAG = /^v(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)$/;
/** RFC 3339, as the plugin parses `pub_date` (updater.rs:1481). */
const RFC3339 = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;
/** A name GitHub keeps as it is when it is uploaded. */
const PLAIN_NAME = /^[A-Za-z0-9._-]+$/;

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The updater artifact `name` is, or undefined. */
export function updaterArtifactOf(name) {
  return UPDATER_ARTIFACTS.find((a) => name.endsWith(a.suffix) && name.length > a.suffix.length);
}

/** Whether `name` is one of the release's other assets. */
function isOtherAsset(name) {
  return OTHER_ASSETS.some((a) => (a.name ? name === a.name : name.endsWith(a.suffix) && name.length > a.suffix.length));
}

/** `now` as RFC 3339 to the second, in UTC. */
export function rfc3339(now) {
  return now.toISOString().replace(/\.\d{3}Z$/, 'Z');
}

/** The release notes latest.json carries unless others are given. */
export function defaultNotes(version, tag) {
  return `NexTerm ${version}. Release notes: https://github.com/xgeekover/nexterm/releases/tag/${tag}`;
}

/**
 * latest.json from the assets' names and the `.sig` files' contents.
 *
 * `assets`: `[{ name, content? }]`, `content` the text of a `.sig` (other
 * assets' contents are not read). `version`: the version being released
 * (tauri.conf.json's). Returns `{ manifest, problems }`: `manifest` is null
 * whenever there is a problem.
 */
export function buildManifest({ assets, version, tag, notes, pubDate }) {
  const problems = [];
  const tagged = TAG.exec(String(tag ?? ''));
  if (!tagged) problems.push(`the tag ${JSON.stringify(tag)} is not v<major>.<minor>.<patch>`);
  else if (tagged[1] !== version) problems.push(`the tag ${tag} does not match the version being released, ${version} (tauri.conf.json): expected v${version}`);
  if (typeof version !== 'string' || !TAG.test(`v${version}`)) problems.push(`the version ${JSON.stringify(version)} is not <major>.<minor>.<patch>`);
  if (!RFC3339.test(String(pubDate ?? ''))) problems.push(`pub_date ${JSON.stringify(pubDate)} is not an RFC 3339 date and time`);

  const byName = new Map();
  for (const asset of assets) {
    if (byName.has(asset.name)) problems.push(`${asset.name} is there twice`);
    byName.set(asset.name, asset);
  }

  // Every asset is one this release knows.
  for (const { name } of assets) {
    if (name === MANIFEST_NAME) {
      problems.push(`${MANIFEST_NAME} is already among the assets: it is written here, never gathered`);
      continue;
    }
    if (!PLAIN_NAME.test(name)) {
      problems.push(`unknown asset ${JSON.stringify(name)}: not a name GitHub keeps as it is`);
      continue;
    }
    if (name.endsWith('.sig')) {
      const of = name.slice(0, -'.sig'.length);
      if (!updaterArtifactOf(of)) problems.push(`unknown asset ${name}: a signature, but ${of} is not an updater artifact`);
      else if (!byName.has(of)) problems.push(`${name} has no ${of} beside it`);
      continue;
    }
    if (!updaterArtifactOf(name) && !isOtherAsset(name)) problems.push(`unknown asset ${name}: not an installer this release publishes`);
  }

  // Each updater artifact once, signed, of this version.
  const platforms = {};
  const names = [...byName.keys()];
  for (const artifact of UPDATER_ARTIFACTS) {
    const found = names.filter((name) => updaterArtifactOf(name) === artifact);
    if (found.length !== 1) {
      problems.push(`${found.length} updater artifacts *${artifact.suffix} (${artifact.key}), expected exactly 1${found.length ? `: ${found.join(', ')}` : ''}`);
      continue;
    }
    const [name] = found;
    if (artifact.versioned && typeof version === 'string' && !new RegExp(`(?:^|[_-])${escapeRe(version)}(?:[_-]|$)`).test(name.slice(0, -artifact.suffix.length))) {
      problems.push(`${name} does not carry the version ${version} in its name: an installer of another version`);
    }
    const sig = byName.get(`${name}.sig`);
    if (!sig) {
      problems.push(`${name} has no signature: ${name}.sig is missing`);
      continue;
    }
    const signature = String(sig.content ?? '').trim();
    if (!signature) {
      problems.push(`${name}.sig is empty`);
      continue;
    }
    if (!BASE64.test(signature)) {
      problems.push(`${name}.sig is not one line of base64, as the bundler writes it`);
      continue;
    }
    const entry = { signature, url: `${DOWNLOAD_BASE}/${tag}/${encodeURIComponent(name)}` };
    platforms[artifact.key] = entry;
    if (artifact.plain) platforms[artifact.plain] = entry;
  }

  if (problems.length) return { manifest: null, problems };
  const sorted = Object.fromEntries(Object.keys(platforms).sort().map((key) => [key, { ...platforms[key] }]));
  return {
    manifest: {
      version,
      notes: notes ?? defaultNotes(version, tag),
      pub_date: pubDate,
      platforms: sorted,
    },
    problems: [],
  };
}

/** latest.json's text: two-space JSON and a final newline. */
export function manifestText(manifest) {
  return `${JSON.stringify(manifest, null, 2)}\n`;
}

/** The version being released: tauri.conf.json's `version`. */
export function readConfigVersion(configPath) {
  const conf = JSON.parse(readFileSync(configPath, 'utf8'));
  return conf?.version;
}

/** The files of `dir` (not its folders) as assets, `.sig` contents read. */
export function readAssets(dir) {
  return readdirSync(dir)
    .sort()
    .filter((name) => statSync(join(dir, name)).isFile())
    .map((name) => (name.endsWith('.sig') ? { name, content: readFileSync(join(dir, name), 'utf8') } : { name }));
}

const USAGE = 'usage: node scripts/updater-manifest.mjs --assets <dir> --tag v<version> --out <file> [--config <tauri.conf.json>] [--notes <text>] [--pub-date <RFC 3339>]';

/** `--key value` pairs; null when one is unknown or has no value. */
function parseArgs(argv, known) {
  const args = {};
  for (let i = 0; i < argv.length; i += 2) {
    const key = argv[i];
    if (!known.includes(key) || i + 1 >= argv.length) return null;
    args[key.slice(2)] = argv[i + 1];
  }
  return args;
}

/**
 * The command line. Returns the exit code; writes through `out` (lines,
 * GitHub's `::error::` for each problem).
 */
export function run(argv, { out = (line) => process.stdout.write(`${line}\n`), now = new Date() } = {}) {
  const args = parseArgs(argv, ['--assets', '--tag', '--out', '--config', '--notes', '--pub-date']);
  if (!args || !args.assets || !args.tag || !args.out) {
    out(`::error::updater-manifest: ${USAGE}`);
    return 2;
  }
  let version;
  let assets;
  try {
    version = readConfigVersion(args.config ?? join(REPO_ROOT, 'src-tauri', 'tauri.conf.json'));
    assets = readAssets(args.assets);
  } catch (err) {
    out(`::error::updater-manifest: ${err.message}`);
    return 1;
  }
  const { manifest, problems } = buildManifest({
    assets,
    version,
    tag: args.tag,
    notes: args.notes,
    pubDate: args['pub-date'] ?? rfc3339(now),
  });
  if (!manifest) {
    for (const problem of problems) out(`::error::updater-manifest: ${problem}`);
    out(`::error::updater-manifest: refusing to write ${args.out}`);
    return 1;
  }
  writeFileSync(args.out, manifestText(manifest));
  out(`wrote ${args.out} for ${manifest.version}: ${Object.keys(manifest.platforms).join(', ')}`);
  for (const [key, { url }] of Object.entries(manifest.platforms)) out(`  ${key} -> ${basename(decodeURIComponent(new URL(url).pathname))}`);
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = run(process.argv.slice(2));
}
