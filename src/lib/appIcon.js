/**
 * The app icon, for the About window: the same 256-pixel PNG the bundles are
 * made from (src-tauri/icons/128x128@2x.png), never a copy that could drift.
 *
 * `new URL(<relative>, import.meta.url)` is Vite's asset form: the build
 * emits the file into dist/assets under a hashed name and puts that URL here;
 * the dev server serves it from the source tree. Both are the page's own
 * origin, which the CSP's `img-src 'self'` allows. Under node (the test
 * suites) it is simply a file: URL, so importing this never throws.
 */
export const APP_ICON_URL = new URL('../../src-tauri/icons/128x128@2x.png', import.meta.url).href;
