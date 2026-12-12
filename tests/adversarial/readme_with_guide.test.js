/**
 * The README the heading-literal readers read: README.md with each stub
 * replaced by its docs/guide page (T-20261211-174713-81b7, Queen ruling R-G5;
 * tests/e2e/harness/readmeWithGuide.js; RWG-*).
 *
 * - RWG-01: a hand-made README with two stubs (a `###` and a `##`) and two
 *   pages, one with `##` sub-headings and a fenced block whose `#` lines are
 *   no headings, comes back as the README it was cut from, byte for byte.
 * - RWG-02: the same files with CRLF line ends give the same LF text; a
 *   README with no stub and no page comes back unchanged.
 * - RWG-03: what does not match exactly one of the other throws, never falls
 *   back: a stub with no page, a stub two pages claim, a page with no stub, a
 *   page two stubs claim, a stub linking another page than its own, a page
 *   without the navigation line, a page whose heading cannot be put back.
 * - RWG-10: the real tree: every docs/guide page has exactly one README stub,
 *   which links it, every stub has its page, and the reassembled README holds
 *   every page's headings at README's levels and no stub.
 */
import { readFileSync } from 'node:fs';
import { describe, test, assert } from '../e2e/harness/testFramework.js';
import { GUIDE_NAV, guidePages, guideStubs, reassembleReadme, readmeWithGuide } from '../e2e/harness/readmeWithGuide.js';

/** The README before the move: two sections that move, text around them. */
const ORIGINAL = [
  '# Tool',
  '',
  '## Use it',
  '',
  'Intro that stays.',
  '',
  '### First part',
  '',
  'First text, with [a link](#first-part).',
  '',
  '#### A sub-heading',
  '',
  'More first text.',
  '',
  '```sh',
  '# a comment, not a heading',
  '```',
  '',
  '##### Deeper',
  '',
  'Deepest text.',
  '',
  '### Kept part',
  '',
  'Kept text.',
  '',
  '## Second part',
  '',
  'Second text.',
  '',
  '## After',
  '',
  'The end.',
  '',
].join('\n');

/** The same README after the move: each moved section is a stub. */
const README = [
  '# Tool',
  '',
  '## Use it',
  '',
  'Intro that stays.',
  '',
  '### First part',
  '',
  'What the first part covers. See [First part](docs/guide/first-part.md).',
  '',
  '### Kept part',
  '',
  'Kept text.',
  '',
  '## Second part',
  '',
  'What the second part covers. See [Second part](docs/guide/second-part.md).',
  '',
  '## After',
  '',
  'The end.',
  '',
].join('\n');

const FIRST = {
  name: 'first-part.md',
  text: [
    '# First part',
    '',
    GUIDE_NAV,
    '',
    'First text, with [a link](#first-part).',
    '',
    '## A sub-heading',
    '',
    'More first text.',
    '',
    '```sh',
    '# a comment, not a heading',
    '```',
    '',
    '### Deeper',
    '',
    'Deepest text.',
    '',
  ].join('\n'),
};
const SECOND = { name: 'second-part.md', text: ['# Second part', '', GUIDE_NAV, '', 'Second text.', ''].join('\n') };

const crlf = (text) => text.replace(/\n/g, '\r\n');
const throwsLike = (fn, pattern) => assert.throws(fn, (error) => pattern.test(error.message), String(pattern));

describe('README with its guide pages put back (R-G5)', () => {
  test('RWG-01: two stubs and two pages come back as the README they were cut from, byte for byte', () => {
    assert.deepEqual(guideStubs(README).map(({ line, level, text, page }) => [line, level, text, page]), [
      [7, 3, 'First part', 'first-part.md'],
      [15, 2, 'Second part', 'second-part.md'],
    ]);
    assert.equal(reassembleReadme(README, [FIRST, SECOND]), ORIGINAL);
    // The order the pages are listed in does not matter.
    assert.equal(reassembleReadme(README, [SECOND, FIRST]), ORIGINAL);
  });

  test('RWG-02: CRLF files give the same LF text; a README with no stub and no page is unchanged', () => {
    const pages = [FIRST, SECOND].map((page) => ({ ...page, text: crlf(page.text) }));
    assert.equal(reassembleReadme(crlf(README), pages), ORIGINAL);
    assert.equal(reassembleReadme(ORIGINAL, []), ORIGINAL);
    assert.deepEqual(guideStubs(ORIGINAL), []);
  });

  test('RWG-03: a stub or a page that does not match exactly one of the other throws', () => {
    throwsLike(() => reassembleReadme(README, [FIRST]), /README\.md:15 "## Second part" is the stub of 0 pages in docs\/guide\/ \(none\), not 1/);
    const twin = { name: 'first-part-copy.md', text: FIRST.text };
    throwsLike(() => reassembleReadme(README, [FIRST, twin, SECOND]), /README\.md:7 "### First part" is the stub of 2 pages .*first-part\.md, first-part-copy\.md/);
    const extra = { name: 'third-part.md', text: ['# Third part', '', GUIDE_NAV, '', 'Third text.', ''].join('\n') };
    throwsLike(() => reassembleReadme(README, [FIRST, SECOND, extra]), /docs\/guide\/third-part\.md has 0 stubs in README\.md, not 1/);
    const doubled = README.replace('## After', '### First part\n\nAgain. See [First part](docs/guide/first-part.md).\n\n## After');
    throwsLike(() => reassembleReadme(doubled, [FIRST, SECOND]), /docs\/guide\/first-part\.md has 2 stubs in README\.md, not 1/);
    const misnamed = { ...SECOND, name: 'part-two.md' };
    throwsLike(() => reassembleReadme(README, [FIRST, misnamed]), /README\.md:15 "## Second part" links docs\/guide\/second-part\.md, but its page is docs\/guide\/part-two\.md/);
    const noNav = { ...FIRST, text: FIRST.text.replace(`${GUIDE_NAV}\n\n`, '') };
    throwsLike(() => reassembleReadme(README, [noNav, SECOND]), /docs\/guide\/first-part\.md does not start with "# <title>", a blank line, the navigation line/);
    const tooDeep = { ...FIRST, text: FIRST.text.replace('### Deeper', '##### Deeper') };
    throwsLike(() => reassembleReadme(README, [tooDeep, SECOND]), /first-part\.md: the heading "##### Deeper" cannot be put back under a level-3 heading/);
  });

  test('RWG-10: the real tree: every docs/guide page has exactly one README stub, which links it, and the README put back has no stub', () => {
    const pages = guidePages();
    const stubs = guideStubs(readFileSync(new URL('../../README.md', import.meta.url), 'utf8'));
    assert.ok(pages.length > 0, 'docs/guide/ has no page');
    const titleOf = (page) => page.text.replace(/\r\n/g, '\n').split('\n')[0].replace(/^# /, '');
    for (const page of pages) {
      const own = stubs.filter((stub) => stub.text === titleOf(page));
      assert.equal(own.length, 1, `docs/guide/${page.name} ("# ${titleOf(page)}") has ${own.length} stubs in README.md`);
      assert.equal(own[0].page, page.name, `README.md:${own[0].line} links docs/guide/${own[0].page}, not ${page.name}`);
    }
    for (const stub of stubs) {
      assert.equal(pages.filter((page) => titleOf(page) === stub.text).length, 1, `README.md:${stub.line} "${stub.text}" has no page of its own`);
    }
    const readme = readmeWithGuide();
    assert.deepEqual(guideStubs(readme), [], 'the README put back still has a stub');
    const lines = readme.split('\n');
    for (const stub of stubs) {
      const heading = `${'#'.repeat(stub.level)} ${stub.text}`;
      assert.equal(lines.filter((line) => line === heading).length, 1, `the README put back has not one "${heading}"`);
    }
  });
});
