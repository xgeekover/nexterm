/**
 * The build's version and update day (T-20261211-234110-9232, F1, F2, AC3).
 *
 * vite.config.js asks scripts/build-info.mjs once per build for `{ version,
 * updated, updatedSource }` and defines it as `__NEXTERM_BUILD__`; the app
 * reads it through src/lib/buildInfo.js. The day is the commit's, as git's
 * `%cI` prints it, or — whenever git cannot say, for whatever reason — the
 * UTC build date, marked 'build' so the About window never calls it a commit
 * date. A build must never fail or print an error because git is missing.
 *
 * The readers are injected, so every branch runs here without git; two cases
 * run the real reader in a child process, to see that nothing reaches
 * stderr: in a folder that is not a repository (BI-06), and in a tree with
 * no .git inside a temporary repository, directly and through a symlink to
 * it, beside a worktree of it; the repository and the worktree are read
 * directly and through a symlink to each (BI-08).
 */
import { spawnSync } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { describe, test, assert } from '../e2e/harness/testFramework.js';
import {
  GIT_TIMEOUT_MS,
  REPO_ROOT,
  commitDay,
  readGitCommitDate,
  readPackageVersion,
  resolveBuildInfo,
} from '../../scripts/build-info.mjs';
import { BUILD_INFO, __setBuildInfo, updatedLabel, versionLabel } from '../../src/lib/buildInfo.js';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const PACKAGE_VERSION = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).version;
const BUILD_INFO_URL = new URL('../../src/lib/buildInfo.js', import.meta.url).href;
const NOW = new Date('2026-12-11T23:30:00Z');

describe('Build info: the update day', () => {
  test('BI-01: a commit date git printed gives its own calendar day, as the committer wrote it', () => {
    const info = resolveBuildInfo({ version: '0.40.0', readCommitDate: () => '2026-12-10T21:04:05+09:00\n', now: NOW });
    assert.deepEqual(info, { version: '0.40.0', updated: '2026-12-10', updatedSource: 'commit' });
    // The committer's day, not UTC's: 01:30 +09:00 is the previous day in UTC.
    assert.equal(resolveBuildInfo({ version: '1', readCommitDate: () => '2026-12-10T01:30:00+09:00', now: NOW }).updated, '2026-12-10');
    assert.equal(resolveBuildInfo({ version: '1', readCommitDate: () => '2026-01-02T03:04:05Z', now: NOW }).updated, '2026-01-02');
  });

  test('BI-02: git failing, silent or talking nonsense gives the UTC build date, marked "build" — and never throws', () => {
    const readers = {
      throws: () => {
        throw new Error('fatal: not a git repository');
      },
      empty: () => '',
      blank: () => '\n',
      garbage: () => 'garbage',
      undefined: () => undefined,
      'not a day': () => '2026-02-30T10:00:00+00:00',
      'a day only': () => '2026-12-10',
      'with words after': () => '2026-12-10T21:04:05+09:00 HEAD',
    };
    // 23:30 UTC on the 11th: the 12th in Seoul, so a local date would differ.
    for (const [what, readCommitDate] of Object.entries(readers)) {
      let info;
      assert.doesNotThrow(() => {
        info = resolveBuildInfo({ version: '0.40.0', readCommitDate, now: NOW });
      }, what);
      assert.deepEqual(info, { version: '0.40.0', updated: '2026-12-11', updatedSource: 'build' }, what);
    }
    // `now` as a function, as the default is.
    assert.equal(resolveBuildInfo({ version: '1', readCommitDate: () => '', now: () => NOW }).updated, '2026-12-11');
  });

  test('BI-03: only a strict %cI date is a commit date', () => {
    assert.equal(commitDay('2026-12-10T21:04:05+09:00'), '2026-12-10');
    assert.equal(commitDay('  2026-12-10T21:04:05-05:00\n'), '2026-12-10');
    for (const bad of ['', null, undefined, 'garbage', '2026-13-01T00:00:00Z', '2026-12-32T00:00:00Z', '2026/12/10T00:00:00Z', 'Thu Dec 10 21:04:05 2026 +0900']) {
      assert.equal(commitDay(bad), null, String(bad));
    }
  });
});

describe('Build info: the version and the real readers', () => {
  test('BI-04: the version is package.json’s, read from it when none is given', () => {
    assert.equal(readPackageVersion(), PACKAGE_VERSION);
    assert.equal(resolveBuildInfo({ readCommitDate: () => '', now: NOW }).version, PACKAGE_VERSION);
    assert.equal(readPackageVersion(join(tmpdir(), 'no-such-nexterm-folder')), null, 'a folder without package.json');
    assert.equal(REPO_ROOT.replace(/[\\/]$/, ''), ROOT.replace(/[\\/]$/, ''), 'git is asked at the repository root');
  });

  test('BI-05: git is run without a shell, with stderr dropped, signatures off, no climbing above the root and a time limit of at most 2 s', () => {
    assert.ok(GIT_TIMEOUT_MS > 0 && GIT_TIMEOUT_MS <= 2000, `timeout ${GIT_TIMEOUT_MS}`);
    const src = readFileSync(join(ROOT, 'scripts', 'build-info.mjs'), 'utf8').replace(/\r\n/g, '\n');
    const reader = src.slice(src.indexOf('export function readGitCommitDate'), src.indexOf('\n}\n', src.indexOf('export function readGitCommitDate')));
    // --no-show-signature: a user's log.showSignature=true would put GPG's
    // output on stdout ahead of the date, and every build would fall back.
    assert.match(reader, /execFileSync\('git', \['log', '-1', '--no-show-signature', '--format=%cI', 'HEAD'\]/);
    // The ceiling is the root's real parent, symlinks resolved (BI-08 runs it).
    assert.match(reader, /env: \{ \.\.\.process\.env, GIT_CEILING_DIRECTORIES: dirname\(realpathSync\(root\)\) \}/);
    assert.match(reader, /stdio: \['ignore', 'pipe', 'ignore'\]/);
    assert.match(reader, /timeout: GIT_TIMEOUT_MS/);
    assert.match(reader, /cwd: root/);
    assert.doesNotMatch(reader, /shell:/);
    // No shell anywhere: execFileSync is all it takes from child_process.
    const fromChildProcess = [...src.matchAll(/import \{([^}]*)\} from 'node:child_process';/g)].map((m) => m[1].trim());
    assert.deepEqual(fromChildProcess, ['execFileSync']);
  });

  test('BI-06: the real reader in a folder that is not a repository: the build date, and nothing on stderr', () => {
    const away = mkdtempSync(join(tmpdir(), 'nexterm-build-info-'));
    try {
      const script = [
        `const m = await import(${JSON.stringify(pathToFileURL(join(ROOT, 'scripts', 'build-info.mjs')).href)});`,
        `const info = m.resolveBuildInfo({ version: '9.9.9', readCommitDate: () => m.readGitCommitDate(${JSON.stringify(away)}) });`,
        'process.stdout.write(JSON.stringify(info));',
      ].join('\n');
      const env = { ...process.env };
      for (const name of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_CEILING_DIRECTORIES']) delete env[name];
      env.GIT_CEILING_DIRECTORIES = tmpdir();
      const dayBefore = new Date().toISOString().slice(0, 10);
      const run = spawnSync(process.execPath, ['--input-type=module', '-e', script], { cwd: away, env, encoding: 'utf8', timeout: 15000 });
      const dayAfter = new Date().toISOString().slice(0, 10);
      assert.equal(run.status, 0, `the child failed: ${run.stderr}`);
      assert.equal(run.stderr, '', 'git’s complaint reached stderr');
      const info = JSON.parse(run.stdout);
      assert.equal(info.updatedSource, 'build');
      assert.ok([dayBefore, dayAfter].includes(info.updated), `today in UTC: ${info.updated}`);
      assert.equal(info.version, '9.9.9');
    } finally {
      rmSync(away, { recursive: true, force: true });
    }
  });

  test('BI-07: vite.config.js defines __NEXTERM_BUILD__ from it, once, as JSON', () => {
    const config = readFileSync(join(ROOT, 'vite.config.js'), 'utf8').replace(/\r\n/g, '\n');
    assert.match(config, /import \{ resolveBuildInfo \} from '\.\/scripts\/build-info\.mjs';/);
    assert.match(config, /const BUILD_INFO = resolveBuildInfo\(\);/);
    assert.match(config, /define: \{\n\s*__NEXTERM_BUILD__: JSON\.stringify\(BUILD_INFO\)\n\s*\}/);
    const eslint = readFileSync(join(ROOT, 'eslint.config.js'), 'utf8');
    assert.match(eslint, /__NEXTERM_BUILD__: 'readonly'/, 'the linter knows the global');
  });

  // A source tarball unpacked inside another repository's work tree (makepkg
  // extracts into src/ of a git-cloned PKGBUILD repository): git, asked in the
  // tarball, would climb to the outer repository and print *its* HEAD date,
  // which the About window would then call the commit date (F1). A git
  // worktree, whose .git is a file, is still a repository of its own. A
  // project root that is a symlink into such a tree is read the same way:
  // git works in the real folder, so the ceiling must be the real parent.
  test('BI-08: the real reader in a tree with no .git inside another repository, directly or through a symlink: the build date, not that repository’s commit day', () => {
    const base = realpathSync.native(mkdtempSync(join(tmpdir(), 'nexterm-build-info-nested-')));
    const outer = join(base, 'outer');
    const tarball = join(outer, 'src', 'nexterm-9.9.9');
    const worktree = join(base, 'worktree');
    const link = join(base, 'nexterm-link');
    const linkToOuter = join(base, 'outer-link');
    const linkToWorktree = join(base, 'worktree-link');
    const env = { ...process.env };
    for (const name of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_CEILING_DIRECTORIES', 'GIT_INDEX_FILE']) delete env[name];
    const git = (cwd, ...args) => {
      // No signing and no hooks of the user's own (a global core.hooksPath).
      const config = ['user.name=BI-08', 'user.email=bi-08@example.invalid', 'commit.gpgSign=false', `core.hooksPath=${join(base, 'no-hooks')}`];
      const run = spawnSync('git', [...config.flatMap((c) => ['-c', c]), ...args], {
        cwd,
        env: { ...env, GIT_COMMITTER_DATE: '2001-02-03T04:05:06+00:00', GIT_AUTHOR_DATE: '2001-02-03T04:05:06+00:00' },
        encoding: 'utf8',
        timeout: 15000,
      });
      assert.equal(run.status, 0, `git ${args.join(' ')}: ${run.stderr}`);
      return run.stdout;
    };
    const readIn = (root) => {
      const script = [
        `const m = await import(${JSON.stringify(pathToFileURL(join(ROOT, 'scripts', 'build-info.mjs')).href)});`,
        `const info = m.resolveBuildInfo({ version: '9.9.9', readCommitDate: () => m.readGitCommitDate(${JSON.stringify(root)}) });`,
        'process.stdout.write(JSON.stringify(info));',
      ].join('\n');
      const run = spawnSync(process.execPath, ['--input-type=module', '-e', script], { cwd: root, env, encoding: 'utf8', timeout: 15000 });
      assert.equal(run.status, 0, `the child failed: ${run.stderr}`);
      assert.equal(run.stderr, '', 'git’s complaint reached stderr');
      return JSON.parse(run.stdout);
    };
    try {
      mkdirSync(tarball, { recursive: true });
      git(outer, 'init', '-q');
      git(outer, 'commit', '-q', '--no-verify', '--allow-empty', '-m', 'the outer repository');
      writeFileSync(join(tarball, 'package.json'), '{ "name": "nexterm", "version": "9.9.9" }\n');
      git(outer, 'worktree', 'add', '-q', '--detach', worktree, 'HEAD');
      // 'junction': Windows makes one without the symlink privilege; POSIX ignores the type.
      symlinkSync(tarball, link, 'junction');
      // The fixture is the hazard: plain git in the tarball answers with the outer commit.
      assert.equal(git(tarball, 'log', '-1', '--format=%cs', 'HEAD').trim(), '2001-02-03', 'precondition: git climbs to the outer repository');
      assert.equal(existsSync(join(tarball, '.git')), false, 'precondition: the tarball has no .git');
      assert.ok(statSync(join(worktree, '.git')).isFile(), 'precondition: a worktree’s .git is a file');
      assert.ok(lstatSync(link).isSymbolicLink(), 'precondition: the link is a symlink');

      const day = new Date().toISOString().slice(0, 10);
      const nested = readIn(tarball);
      assert.equal(nested.updatedSource, 'build', `the outer repository’s commit was read: ${JSON.stringify(nested)}`);
      assert.notEqual(nested.updated, '2001-02-03');
      assert.ok([day, new Date().toISOString().slice(0, 10)].includes(nested.updated), `today in UTC: ${nested.updated}`);
      // The same folder as the root, read through a symlink to it.
      const linked = readIn(link);
      assert.equal(linked.updatedSource, 'build', `through the symlink, the outer repository’s commit was read: ${JSON.stringify(linked)}`);
      assert.notEqual(linked.updated, '2001-02-03');
      // A root that is gone: resolving it throws, and that too gives the build date.
      assert.equal(resolveBuildInfo({ version: '9.9.9', readCommitDate: () => readGitCommitDate(join(base, 'gone')), now: NOW }).updatedSource, 'build');
      // The repository itself, and a worktree of it, still read their commit.
      assert.deepEqual(readIn(outer), { version: '9.9.9', updated: '2001-02-03', updatedSource: 'commit' }, 'the repository');
      assert.deepEqual(readIn(worktree), { version: '9.9.9', updated: '2001-02-03', updatedSource: 'commit' }, 'a git worktree');
      // And so they do through a symlink (a junction on Windows) to each: realpathSync gets
      // past the link, and the ceiling at the real parent still lets git find their own .git.
      // Without these, a realpathSync that threw on a link would pass the symlink case above.
      symlinkSync(outer, linkToOuter, 'junction');
      symlinkSync(worktree, linkToWorktree, 'junction');
      assert.ok(lstatSync(linkToOuter).isSymbolicLink() && lstatSync(linkToWorktree).isSymbolicLink(), 'precondition: both links are symlinks');
      assert.deepEqual(readIn(linkToOuter), { version: '9.9.9', updated: '2001-02-03', updatedSource: 'commit' }, 'the repository through a symlink');
      assert.deepEqual(readIn(linkToWorktree), { version: '9.9.9', updated: '2001-02-03', updatedSource: 'commit' }, 'a git worktree through a symlink');
    } finally {
      rmSync(base, { recursive: true, force: true });
    }
  });
});

describe('Build info: what the app reads', () => {
  test('BI-10: without the define (every node suite) nothing is known, and nothing throws', () => {
    assert.equal(typeof globalThis.__NEXTERM_BUILD__, 'undefined', 'precondition: no define here');
    assert.deepEqual({ ...BUILD_INFO }, { version: null, updated: null, updatedSource: null });
    assert.equal(versionLabel(), null);
    assert.equal(updatedLabel(), 'unknown');
  });

  test('BI-11: with the define, the module reads it', async () => {
    globalThis.__NEXTERM_BUILD__ = { version: '0.40.0', updated: '2026-12-10', updatedSource: 'commit' };
    try {
      // A fresh copy of the module, evaluated now that the global is there.
      const fresh = await import(`${BUILD_INFO_URL}?defined`);
      assert.deepEqual({ ...fresh.BUILD_INFO }, { version: '0.40.0', updated: '2026-12-10', updatedSource: 'commit' });
      assert.equal(fresh.versionLabel(), 'v0.40.0');
      assert.equal(fresh.updatedLabel(), '2026-12-10');
    } finally {
      delete globalThis.__NEXTERM_BUILD__;
    }
  });

  test('BI-12: the labels: v-version, the commit day, the build day said to be one, and unknown', () => {
    assert.equal(versionLabel({ version: '0.40.0' }), 'v0.40.0');
    assert.equal(versionLabel({ version: null }), null);
    assert.equal(versionLabel({ version: '' }), null);
    assert.equal(versionLabel(null), null);
    assert.equal(updatedLabel({ updated: '2026-12-10', updatedSource: 'commit' }), '2026-12-10');
    assert.equal(updatedLabel({ updated: '2026-12-11', updatedSource: 'build' }), '2026-12-11 (build date)');
    assert.equal(updatedLabel({ updated: null, updatedSource: null }), 'unknown');
    assert.equal(updatedLabel(null), 'unknown');
  });

  test('BI-13: the test hook replaces what the module reports, and null puts nothing back', () => {
    try {
      __setBuildInfo({ version: '0.40.0', updated: '2026-12-11', updatedSource: 'build', extra: 'dropped' });
      assert.deepEqual({ ...BUILD_INFO }, { version: '0.40.0', updated: '2026-12-11', updatedSource: 'build' });
      assert.equal(updatedLabel(), '2026-12-11 (build date)');
    } finally {
      __setBuildInfo(null);
    }
    assert.deepEqual({ ...BUILD_INFO }, { version: null, updated: null, updatedSource: null });
  });
});
