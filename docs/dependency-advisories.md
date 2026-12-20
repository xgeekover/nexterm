# Dependency advisories

A developer record of the 23 Dependabot alerts that were open against
v0.43.0 (c7a80fe) on 2026-12-19, and what was done about each one. The
alerts themselves are under the repository's **Security** tab ▸
**Dependabot**. This page explains the decisions that the alert list cannot
show: which fixes change shipped code, which change only the lockfile, and
which alert cannot be fixed yet and why.

The numbers are the repository's Dependabot alert numbers. #23 was not among
the open alerts that day.

One more advisory, for semver, was not a Dependabot alert: `npm audit` found
it after the fixes below. It has [its own section](#semver-found-by-npm-audit-not-a-dependabot-alert).

## Summary

- **12 fixed by a version bump.** vite, cross-spawn, postcss-selector-parser
  and source-map-js in `package-lock.json` (only vite's floor in
  `package.json` moved, to `^6.4.6`), and cookie in `src-tauri/Cargo.lock`.
- **10 closed by an npm override, without changing shipped code.**
  `package.json` `overrides` pins dompurify to `^3.5.0`. monaco-editor ships
  its own copy of DOMPurify 3.4.8 inside its build, and that copy is what the
  app runs. See [dompurify](#dompurify-10-alerts-override-shipped-copy-unchanged)
  for why the advisories do not reach it, and for when the override goes.
- **1 not fixable now.** glib 0.18.5 is required by Tauri's Linux stack
  (gtk 0.18). Recorded here; the alert is left for the repository owner to
  dismiss on GitHub.
- **Not a Dependabot alert: semver, fixed in the lockfile.** semver 6.3.1 →
  6.3.2 in `package-lock.json`, found by `npm audit`.

## All 23 alerts

Scope is what Dependabot reports: *development* means a build or lint tool
that the released app does not contain.

| # | Advisory | Package | Severity | Scope | Locked version | Decision |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | [GHSA-vxr8-fq34-vvx9](https://github.com/advisories/GHSA-vxr8-fq34-vvx9) | dompurify | low | runtime | 3.4.8 → 3.5.1 (override) | Override. monaco never calls `clearConfig()` |
| 2 | [GHSA-cmwh-pvxp-8882](https://github.com/advisories/GHSA-cmwh-pvxp-8882) | dompurify | medium | runtime | 3.4.8 → 3.5.1 (override) | Override. monaco never calls `setConfig()` |
| 3 | [GHSA-c2j3-45gr-mqc4](https://github.com/advisories/GHSA-c2j3-45gr-mqc4) | dompurify | low | runtime | 3.4.8 → 3.5.1 (override) | Override. monaco never sets `CUSTOM_ELEMENT_HANDLING` |
| 4 | [GHSA-55q2-fjhq-7xh7](https://github.com/advisories/GHSA-55q2-fjhq-7xh7) | dompurify | medium | runtime | 3.4.8 → 3.5.1 (override) | Override. monaco never sets `IN_PLACE` |
| 5 | [GHSA-68fv-2mgg-jv7q](https://github.com/advisories/GHSA-68fv-2mgg-jv7q) | source-map-js | high | development | 1.2.1 → 1.3.0 | Fixed (lockfile) |
| 6 | [GHSA-6688-9rhm-gjv2](https://github.com/advisories/GHSA-6688-9rhm-gjv2) | dompurify | low | runtime | 3.4.8 → 3.5.1 (override) | Override. monaco never sets `IN_PLACE` |
| 7 | [GHSA-698v-4r3x-3vcv](https://github.com/advisories/GHSA-698v-4r3x-3vcv) | vite | medium | development | 6.4.3 → 6.4.6 | Fixed (`package.json` floor `^6.4.6` and lockfile) |
| 8 | [GHSA-587h-7wmj-h5pm](https://github.com/advisories/GHSA-587h-7wmj-h5pm) | vite | high | development | 6.4.3 → 6.4.6 | Fixed (`package.json` floor `^6.4.6` and lockfile) |
| 9 | [GHSA-r825-w8mm-5pxw](https://github.com/advisories/GHSA-r825-w8mm-5pxw) | vite | medium | development | 6.4.3 → 6.4.6 | Fixed (`package.json` floor `^6.4.6` and lockfile) |
| 10 | [GHSA-rq7h-c2jc-7f22](https://github.com/advisories/GHSA-rq7h-c2jc-7f22) | vite | medium | development | 6.4.3 → 6.4.6 | Fixed (`package.json` floor `^6.4.6` and lockfile) |
| 11 | [GHSA-9jrq-w75r-8gcw](https://github.com/advisories/GHSA-9jrq-w75r-8gcw) | vite | low | development | 6.4.3 → 6.4.6 | Fixed (`package.json` floor `^6.4.6` and lockfile) |
| 12 | [GHSA-c6gr-qvv4-5v3f](https://github.com/advisories/GHSA-c6gr-qvv4-5v3f) | dompurify | low | runtime | 3.4.8 → 3.5.1 (override) | Override. monaco never sets `PARSER_MEDIA_TYPE` |
| 13 | [GHSA-mrv2-3pqr-j5jr](https://github.com/advisories/GHSA-mrv2-3pqr-j5jr) | dompurify | low | runtime | 3.4.8 → 3.5.1 (override) | Override. monaco never sets `IN_PLACE` |
| 14 | [GHSA-cg2g-xh64-v4q7](https://github.com/advisories/GHSA-cg2g-xh64-v4q7) | dompurify | low | runtime | 3.4.8 → 3.5.1 (override) | Override. monaco never sets `SAFE_FOR_TEMPLATES` |
| 15 | [GHSA-rj75-hqrm-r3gf](https://github.com/advisories/GHSA-rj75-hqrm-r3gf) | postcss-selector-parser | medium | development | 6.1.4 → 6.1.6 | Fixed (lockfile) |
| 16 | [GHSA-ghv9-86vm-4v8m](https://github.com/advisories/GHSA-ghv9-86vm-4v8m) | cross-spawn | critical | development | 7.0.6 → 7.1.2 | Fixed (lockfile) |
| 17 | [GHSA-qm7q-q8h9-jg8q](https://github.com/advisories/GHSA-qm7q-q8h9-jg8q) | dompurify | medium | runtime | 3.4.8 → 3.5.1 (override) | Override. monaco never sets `SAFE_FOR_TEMPLATES` |
| 18 | [GHSA-hrxw-jjj6-2g2j](https://github.com/advisories/GHSA-hrxw-jjj6-2g2j) | dompurify | high | runtime | 3.4.8 → 3.5.1 (override) | Override. monaco never sets `SAFE_FOR_TEMPLATES` |
| 19 | [GHSA-m6qr-m48x-3xhh](https://github.com/advisories/GHSA-m6qr-m48x-3xhh) | cross-spawn | high | development | 7.0.6 → 7.1.2 | Fixed (lockfile) |
| 20 | [GHSA-w3gc-668g-rf8f](https://github.com/advisories/GHSA-w3gc-668g-rf8f) | cross-spawn | high | development | 7.0.6 → 7.1.2 | Fixed (lockfile) |
| 21 | [GHSA-wrw7-89jp-8q8g](https://github.com/advisories/GHSA-wrw7-89jp-8q8g) | glib (Rust) | medium | runtime, Linux only | 0.18.5, unchanged | Not fixable now: Tauri requires gtk 0.18. Owner dismisses on GitHub |
| 22 | [GHSA-8wcq-xq25-7fhm](https://github.com/advisories/GHSA-8wcq-xq25-7fhm) | cookie (Rust) | medium | runtime | 0.18.2 → 0.18.3 | Fixed (`src-tauri/Cargo.lock`). The vulnerable `private` feature was never compiled |
| 24 | [GHSA-p4f5-76q4-ffq7](https://github.com/advisories/GHSA-p4f5-76q4-ffq7) | vite | critical | development | 6.4.3 → 6.4.6 | Fixed (`package.json` floor `^6.4.6` and lockfile) |

## How to check

From the repository root, after `npm ci`:

```sh
npm ls vite cross-spawn postcss-selector-parser source-map-js dompurify --all
npm explain dompurify        # shows: overridden dompurify@"^3.5.0" (was "3.4.8") from monaco-editor
npm ls semver --all          # every instance 6.3.2
npm audit --package-lock-only
cd src-tauri && cargo tree --locked -i cookie -e features --target all
```

`npm ls` does not print `overridden` next to dompurify. npm 11 adds that
label only when the override value is an exact version, and this override
is the range `^3.5.0`. `npm explain dompurify` shows that the override is
applied.

`npm audit` reports none of the npm advisories on this page. An advisory
published later shows up there and in the Dependabot list as a new entry. It
is not recorded on this page.

## vite (6 alerts)

vite 6.4.3 → 6.4.6, and the `package.json` floor moves from `^6.2.0` to
`^6.4.6`, so a fresh install cannot resolve an older 6.x. 6.4.6 has the same
dependency set as 6.4.3. The fixes arrived in 6.4.4 (#7–#11) and 6.4.6 (#24).

vite is the dev server and bundler. The released app contains the built
`dist/`, not vite. Every one of these advisories is in the dev server: its
launch-editor middleware (#7, #8, #9, two of them Windows only),
`server.fs.allow` (#10), custom middleware (#11), and a dev server exposed
to the network (#24). NexTerm's dev server listens on localhost only, unless
a mobile dev run sets `TAURI_DEV_HOST` (`vite.config.js:20` and `:57-60`).

## cross-spawn (3 alerts)

cross-spawn 7.0.6 → 7.1.2, lockfile only. eslint 9.39.5 asks for `^7.0.6`,
and 7.1.2 has the same dependencies. All three are command or argument
injection on Windows (#16, #19, #20). cross-spawn is used only by eslint,
that is, by `npm run lint`.

## postcss-selector-parser and source-map-js (1 alert each)

Both are lockfile-only bumps of build-time tools, and both are within the
ranges that their parents already ask for:

- postcss-selector-parser 6.1.4 → 6.1.6 (#15, quadratic parsing). tailwindcss
  3.4.19 asks for `^6.1.2` and postcss-nested 6.2.0 for `^6.1.1`. 6.1.6 no
  longer depends on cssesc, so cssesc 3.0.0 left the lockfile with it.
- source-map-js 1.2.1 → 1.3.0 (#5, event-loop denial of service from a
  crafted indexed source map). postcss 8.5.28 asks for `^1.2.1`.

Both only read the project's own CSS and source maps during `npm run build`.

## dompurify (10 alerts): override, shipped copy unchanged

monaco-editor 0.56.0 pins dompurify to exactly `3.4.8`
(`node_modules/monaco-editor/package.json:107`). Upgrading monaco does not
help: monaco 0.58.0 pins 3.4.17, which is still affected by #17 and #18.
`package.json` therefore has

```json
"overrides": {
  "dompurify": "^3.5.0"
}
```

and the lockfile resolves dompurify 3.5.1. That closes the ten alerts, but
it changes **lockfile metadata only**:

- monaco's ESM build does not import the npm package. It imports its own
  copy, `node_modules/monaco-editor/esm/vs/base/browser/dompurify/dompurify.js`,
  whose first line is `DOMPurify 3.4.8`. The only file that imports this copy
  is `esm/vs/base/browser/domSanitize.js` (line 3), and that file does not
  re-export it (its exports are at line 312).
- NexTerm's own code (`src/`, `tests/`, `vite.config.js`, `index.html`) never
  imports dompurify.
- A production build (`npm run build`) contains `DOMPurify 3.4.8` in
  `dist/assets/EditorPanel-*.js` and no 3.5.x copy. **The shipped app still
  contains monaco's DOMPurify 3.4.8.**

The ten advisories are not reached because monaco does not use the options
or calls they depend on. In monaco-editor 0.56.0's
`esm/vs/base/browser/domSanitize.js`:

- **Options it sets:** `ALLOWED_TAGS`, `ALLOWED_ATTR` and
  `ALLOW_UNKNOWN_PROTOCOLS` (default config, lines 146-151; tags and
  attributes can be narrowed or extended per call, lines 166-204), plus
  either `RETURN_DOM_FRAGMENT` (lines 234-237) or `RETURN_TRUSTED_TYPE`
  (lines 240-243).
- **Hooks it uses:** `afterSanitizeAttributes` (line 127),
  `uponSanitizeElement` (line 213), `uponSanitizeAttribute` (line 216), and
  `removeAllHooks()` after every call (line 247).
- **What it never does:** set `SAFE_FOR_TEMPLATES` (#14, #17, #18), `IN_PLACE`
  (#4, #6, #13), `PARSER_MEDIA_TYPE` (#12) or `CUSTOM_ELEMENT_HANDLING` (#3),
  or call `setConfig()` (#2) or `clearConfig()` (#1). None of these names
  appears in the file.

**When to remove the override:** once a monaco-editor release depends on
dompurify 3.5.0 or later and its vendored `dompurify.js` header says so,
delete the `overrides` entry, run `npm install`, and check that
`npm explain dompurify` no longer says `overridden`. Check the override on
every monaco-editor upgrade. If monaco ever pins a version outside `^3.5.0`
(a 4.x, say), the override would force it back to 3.x and must go.

## cookie (1 alert)

cookie 0.18.2 → 0.18.3 in `src-tauri/Cargo.lock` only
(`cargo update -p cookie --precise 0.18.3`). tauri 2.11.5, tauri-runtime
2.11.3 and wry 0.55.1 all ask for `0.18`. 0.18.3 has the same dependencies
as 0.18.2 (time, version_check) and the same `rust-version` (1.56), so no
crate was added and the toolchain floor is unchanged.
`src-tauri/cli/Cargo.lock` has no cookie.

The advisory (#22, private-cookie nonces that can repeat in a forked process)
is in cookie's `private` feature. That feature has never been compiled here.
It would pull in aes-gcm, base64, rand and subtle, but the lockfile's cookie
entry depends only on time and version_check, and
`cargo tree --locked -i cookie -e features --target all` lists only
`cookie feature "default"`. So the alert was not reachable before the bump
either. The bump simply closes it.

## semver (found by `npm audit`, not a Dependabot alert)

| Advisory | Package | Severity | Scope | Locked version | Decision |
| --- | --- | --- | --- | --- | --- |
| [GHSA-rfgr-cjwv-66j6](https://github.com/advisories/GHSA-rfgr-cjwv-66j6) | semver | moderate | development | 6.3.1 → 6.3.2 | Fixed (lockfile) |

This advisory was not among the 23 Dependabot alerts of 2026-12-19, although
it was published on 2026-12-15. `npm audit --package-lock-only` reported it
once the fixes above were in. It is a regular-expression denial of service in
semver's range parsing, fixed in 6.3.2 on the 6.x line (5.7.3 and 7.8.6 on
the others).

The lockfile has a single semver, which moved from 6.3.1 to 6.3.2
(`npm update semver`). That is the only lockfile entry that changed, and
`package.json` did not change. The four packages that depend on semver are
@babel/core 7.29.7, @babel/helper-compilation-targets 7.29.7,
eslint-plugin-react 7.37.5 and node-exports-info 1.6.2. All four ask for
`^6.3.1`. semver 6.3.2 has no dependencies. The lockfile marks semver `dev`:
only build and lint tools (Babel through @vitejs/plugin-react, and
eslint-plugin-react) reach it, and the released app does not contain it.

## glib (1 alert): not fixable now

glib 0.18.5 is affected by #21: the `Iterator` and `DoubleEndedIterator`
impls of `glib::VariantStrIter` are unsound (fixed in glib 0.20.0). It is
only in Linux (and BSD) builds. For the macOS host and for
`--target x86_64-pc-windows-msvc`, `cargo tree --locked -i glib@0.18.5`
prints nothing.

- tauri 2.11.5 requires `gtk = "0.18"` and `webkit2gtk = "2"` on Linux and
  the BSDs (lines 335-342 of the published crate's `Cargo.toml`). wry 0.55.1
  requires `gtk = "0.18"` and `webkit2gtk = "=2.0.2"`.
- gtk 0.18.2 requires `glib = "0.18"`, and webkit2gtk 2.0.2 requires
  `glib = "^0.18.0"`. Reaching glib 0.20 means a semver-major move of the
  whole gtk-rs stack, which tauri and wry do not support.
- NexTerm does not depend on glib or gtk itself: neither name appears in
  `src-tauri/Cargo.toml` or `src-tauri/cli/Cargo.toml`, and no `glib::` path
  appears in `src-tauri/src` or `src-tauri/cli/src`.
- The unsound type is reached through `Variant::array_iter_str`. None of the
  gtk-stack crates in the Linux tree (gtk, gdk, gdkx11, gdk-pixbuf, gio, pango,
  cairo-rs, atk, soup3, javascriptcore-rs, webkit2gtk, wry, tao, muda, tauri,
  tauri-runtime-wry) mentions `array_iter_str` or `VariantStrIter` in its
  source.

Decision: no change. The repository owner dismisses the alert on GitHub with
a pointer to this section. Revisit when a Tauri release moves its Linux
backend off gtk 0.18.
