/**
 * What the About window and the status bar say about this build: its version
 * and the day it was last updated. Worked out once, when vite.config.js is
 * loaded (a build, or the dev server starting), and handed to the app as the
 * define `__NEXTERM_BUILD__` (read through src/lib/buildInfo.js).
 *
 *   - `version`: package.json's, the one every release bumps in step with
 *     tauri.conf.json and both Cargo.toml files.
 *   - `updated`: the calendar day of the commit the app is built from, as its
 *     committer wrote it (the first ten characters of `git log -1 --format=%cI`),
 *     so every user reads the same day whatever their time zone.
 *     `updatedSource` is 'commit'.
 *   - Without git, or with a git that will not answer (no .git in a source
 *     tarball, even one unpacked inside another repository's work tree; a
 *     container's "dubious ownership" refusal; a hang), or with an answer
 *     that is not such a date: today's UTC date, `updatedSource` 'build',
 *     which the dialog labels "(build date)" rather than claim a commit date
 *     it does not have.
 *
 * Nothing here throws on git's account: a build must never fail, or print an
 * error, because git is missing. `resolveBuildInfo` takes its readers as
 * arguments so tests/adversarial/build_info.test.js can drive every branch.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync, realpathSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/** The repository root: where package.json is, and where git is asked. */
export const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url));

/** How long git may take before the build date is used instead. */
export const GIT_TIMEOUT_MS = 2000;

/** `%cI`: strict ISO 8601, `2026-12-10T21:04:05+09:00` (or `Z`). */
const COMMIT_DATE = /^(\d{4})-(\d{2})-(\d{2})T\d{2}:\d{2}:\d{2}(?:Z|[+-]\d{2}:\d{2})$/;

/** package.json's version, or null if it cannot be read. */
export function readPackageVersion(root = REPO_ROOT) {
  try {
    const { version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
    return typeof version === 'string' && version ? version : null;
  } catch {
    return null;
  }
}

/**
 * HEAD's committer date as git prints it (`%cI`). No shell, the repository
 * root as the working directory, stderr dropped, and a time limit. Throws
 * when git does: `resolveBuildInfo` turns that into the build date.
 *
 * Only the root's own repository counts: GIT_CEILING_DIRECTORIES at its
 * parent stops git climbing to one above it (a source tarball unpacked in
 * another repository's work tree would read that repository's HEAD). The
 * parent is the real path's, symlinks resolved, because git compares the
 * ceiling with the real working directory: a root that is a symlink into
 * another work tree is covered too (realpathSync throws for a root that is
 * gone, and `resolveBuildInfo` turns that into the build date). git still
 * looks in the root itself, so a worktree's or a submodule's `.git` file is
 * found. `--no-show-signature` keeps a `log.showSignature = true` from
 * printing GPG's verdict on stdout ahead of the date.
 * Not covered: the path-list separator (':' on POSIX, ';' on Windows) in the parent's path, and an inherited GIT_DIR or GIT_WORK_TREE.
 */
export function readGitCommitDate(root = REPO_ROOT) {
  return execFileSync('git', ['log', '-1', '--no-show-signature', '--format=%cI', 'HEAD'], {
    cwd: root,
    env: { ...process.env, GIT_CEILING_DIRECTORIES: dirname(realpathSync(root)) },
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
    timeout: GIT_TIMEOUT_MS,
    windowsHide: true,
  });
}

/** `YYYY-MM-DD` of a commit date git printed, or null when it is not one. */
export function commitDay(raw) {
  const m = COMMIT_DATE.exec(String(raw ?? '').trim());
  if (!m) return null;
  const [, y, mo, d] = m;
  // A real day of a real month: 2026-02-30 and 2026-13-01 are not dates.
  const at = new Date(Date.UTC(Number(y), Number(mo) - 1, Number(d)));
  if (at.getUTCFullYear() !== Number(y) || at.getUTCMonth() !== Number(mo) - 1 || at.getUTCDate() !== Number(d)) {
    return null;
  }
  return `${y}-${mo}-${d}`;
}

/** The UTC calendar day of `date` (a Date, or something `new Date` takes). */
function utcDay(date) {
  const at = date instanceof Date ? date : new Date(date);
  return (Number.isNaN(at.getTime()) ? new Date() : at).toISOString().slice(0, 10);
}

/**
 * `{ version, updated, updatedSource }` for this build.
 *
 * `version` defaults to package.json's; `readCommitDate` returns what
 * `git log -1 --format=%cI HEAD` prints (or throws); `now` is the build's
 * moment, a Date or a function returning one. Never throws.
 */
export function resolveBuildInfo({
  version = readPackageVersion(),
  readCommitDate = readGitCommitDate,
  now = () => new Date(),
} = {}) {
  let updated = null;
  try {
    updated = commitDay(readCommitDate());
  } catch {
    updated = null;
  }
  if (updated) return { version: version ?? null, updated, updatedSource: 'commit' };
  let at;
  try {
    at = typeof now === 'function' ? now() : now;
  } catch {
    at = new Date();
  }
  return { version: version ?? null, updated: utcDay(at), updatedSource: 'build' };
}
