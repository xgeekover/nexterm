/**
 * This build's version and update day, as the status bar and the About
 * window show them.
 *
 * vite.config.js works them out once per build (scripts/build-info.mjs) and
 * defines `__NEXTERM_BUILD__` as `{ version, updated, updatedSource }`:
 * package.json's version, and the day of the commit the app was built from
 * ('commit') or, when git would not say, the UTC build date ('build').
 *
 * The node suites load the app without Vite, so the define is absent there;
 * the `typeof` guard reads that as "nothing known" rather than throwing a
 * ReferenceError. A test that wants an answer sets
 * `globalThis.__NEXTERM_BUILD__` before importing this module, or calls
 * `__setBuildInfo`.
 *
 * Pure apart from that: no React, no stores, no IPC.
 */

const NONE = Object.freeze({ version: null, updated: null, updatedSource: null });

/** Only the three fields, each a non-empty string or null. */
function normalized(info) {
  if (!info || typeof info !== 'object') return NONE;
  const text = (value) => (typeof value === 'string' && value ? value : null);
  return Object.freeze({
    version: text(info.version),
    updated: text(info.updated),
    updatedSource: text(info.updatedSource),
  });
}

// Declared for the linter in eslint.config.js; absent under node, hence the guard.
const DEFINED = typeof __NEXTERM_BUILD__ === 'undefined' ? null : __NEXTERM_BUILD__;

/** `{ version, updated, updatedSource }`, every field null when the build did not say. */
export let BUILD_INFO = normalized(DEFINED);

/** Tests only: what this module reports from now on (null for nothing known). */
export function __setBuildInfo(info) {
  BUILD_INFO = normalized(info);
}

/** 'v0.40.0', or null when the version is not known. */
export function versionLabel(info = BUILD_INFO) {
  return info?.version ? `v${info.version}` : null;
}

/**
 * The update day as the About window shows it: '2026-12-10' for a commit's
 * day, '2026-12-11 (build date)' when it is only the day of the build, and
 * 'unknown' when there is neither.
 */
export function updatedLabel(info = BUILD_INFO) {
  if (!info?.updated) return 'unknown';
  return info.updatedSource === 'build' ? `${info.updated} (build date)` : info.updated;
}
