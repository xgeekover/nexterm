/**
 * Every relative link and #anchor in the project's documents lands
 * (T-20261211-174713-81b7, plan task R0; DL-*).
 *
 * README.md's "Using NexTerm" subsections and its Copy Diagnostics section
 * move to pages of their own in docs/guide/, and README keeps a stub at each
 * old heading. A move like that breaks links quietly: an in-page #anchor
 * whose heading went to another page, a README-relative path that needs
 * ../../ from docs/guide/, a cross-document reference to a heading that is
 * no longer there. GitHub renders all of them as ordinary links that lead
 * nowhere. This file is the net, and it was written before the first page
 * moved, against the README that has every heading.
 *
 * - DL-01: README.md, TEST_INFRA.md, WINDOWS_VERIFICATION.md and every
 *   docs/guide/*.md: each relative link (inline links and images, reference
 *   definitions, <a href>, <img src>) names a file or folder that exists,
 *   spelled with the same case (GitHub's paths are case-sensitive), and each
 *   #anchor names a heading slug (or an <a id>/<a name>) of the file it
 *   points into — the same file for `#slug`, the target for `file.md#slug`.
 *   Each document has at least one heading and one relative link, so a
 *   reader that finds nothing fails.
 * - DL-02: README keeps the two anchors every guide page's navigation line
 *   points at (#contents and #using-nexterm).
 * - DL-10..12: GitHub's slug rules on hand-made headings — lower case,
 *   punctuation dropped except `-` and `_`, each space a `-`, repeats
 *   numbered -1, -2 the way github-slugger numbers them; the heading's text
 *   as rendered (code spans kept as text, links as their text, HTML dropped).
 * - DL-20..21: what is not a link: anything inside a fenced block or a code
 *   span (also one that runs over a line break), and a heading inside a
 *   fenced block is no anchor.
 * - DL-90..93: the checker itself on hand-made documents and on the real
 *   README with one regression put in, in memory: a missing anchor, a missing
 *   file, a missing anchor in another file, a wrong case, a backslash path, a
 *   path out of the repository that is not one of GitHub's repository pages,
 *   a broken <a href>. Each must be reported.
 *
 * Links with a scheme (https:, mailto:) and protocol-relative ones are not
 * checked: they leave the repository. A relative path that leaves the
 * repository's root is allowed only as one of GitHub's own pages of the
 * repository (`../../releases` from README.md is /<owner>/<repo>/releases),
 * and nothing is checked behind it.
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, posix } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, test, assert } from '../e2e/harness/testFramework.js';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
/** The documents checked, beside every docs/guide/*.md. */
const TOP_DOCS = ['README.md', 'TEST_INFRA.md', 'WINDOWS_VERIFICATION.md'];
const GUIDE_DIR = 'docs/guide';
/** Where every guide page's navigation line points in README.md. */
const NAV_ANCHORS = ['contents', 'using-nexterm'];
/**
 * GitHub's pages of a repository, reached from the repository's root with
 * `../../<page>`: the only paths out of the root a document may name.
 */
const GITHUB_PAGES = ['releases', 'issues', 'pulls', 'actions', 'discussions', 'wiki', 'tags'];

// ---------------------------------------------------------------------------
// Slugs

/** github-slugger's rule: lower case, then drop all but letters, marks, numbers, connectors, spaces and `-`; each space a `-`. */
export function slugOf(text) {
  return text.toLowerCase().replace(/[^\p{L}\p{M}\p{N}\p{Pc} -]/gu, '').replace(/ /g, '-');
}

/** A slugger for one document: a repeated slug gets -1, -2, as github-slugger counts them. */
export function slugger() {
  const occurrences = new Map();
  return (text) => {
    const original = slugOf(text);
    let result = original;
    while (occurrences.has(result)) {
      occurrences.set(original, occurrences.get(original) + 1);
      result = `${original}-${occurrences.get(original)}`;
    }
    occurrences.set(result, 0);
    return result;
  };
}

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0' };
/** A character reference's character. */
function entity(name) {
  const lower = name.toLowerCase();
  if (lower.startsWith('#x')) return String.fromCodePoint(parseInt(lower.slice(2), 16));
  if (lower.startsWith('#')) return String.fromCodePoint(parseInt(lower.slice(1), 10));
  return ENTITIES[lower];
}

/** A heading's text as GitHub renders it: code spans as their text, links and images as their text, HTML dropped. */
export function headingText(raw) {
  let out = '';
  let rest = raw;
  const span = /(`+)([\s\S]*?[^`])\1(?!`)/;
  for (;;) {
    const m = span.exec(rest);
    const before = m ? rest.slice(0, m.index) : rest;
    out += before
      .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/<[^>]+>/g, '')
      .replace(/&(#\d+|#x[\da-f]+|amp|lt|gt|quot|apos|nbsp);/gi, (_, e) => entity(e))
      .replace(/\\([!-/:-@[-`{-~])/g, '$1')
      .replace(/(^|[^\p{L}\p{N}])_+(?=\S)/gu, '$1')
      .replace(/(\S)_+(?=[^\p{L}\p{N}]|$)/gu, '$1');
    if (!m) break;
    let code = m[2];
    if (code.length > 1 && code.startsWith(' ') && code.endsWith(' ')) code = code.slice(1, -1);
    out += code;
    rest = rest.slice(m.index + m[0].length);
  }
  return out.trim();
}

// ---------------------------------------------------------------------------
// The reader

const FENCE = /^\s*(`{3,}|~{3,})/;

/** The lines, with every line of a fenced block (its fences included) emptied. */
export function withoutFences(text) {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  let open = null;
  return lines.map((line) => {
    const m = FENCE.exec(line);
    if (open) {
      if (m && m[1][0] === open[0] && m[1].length >= open.length && line.trim() === m[1]) open = null;
      return '';
    }
    if (m && !(m[1][0] === '`' && line.slice(line.indexOf(m[1]) + m[1].length).includes('`'))) {
      open = m[1];
      return '';
    }
    return line;
  });
}

/** The text with every code span blanked (newlines kept); a span never crosses a blank line. */
export function withoutCodeSpans(text) {
  const chars = [...text];
  let i = 0;
  while (i < chars.length) {
    if (chars[i] !== '`' || (i > 0 && chars[i - 1] === '\\')) { i += 1; continue; }
    let n = 0;
    while (chars[i + n] === '`') n += 1;
    let j = i + n;
    let close = -1;
    while (j < chars.length) {
      if (chars[j] === '\n') {
        let k = j + 1;
        while (k < chars.length && (chars[k] === ' ' || chars[k] === '\t')) k += 1;
        if (k >= chars.length || chars[k] === '\n') break;
      }
      if (chars[j] === '`') {
        let m = 0;
        while (chars[j + m] === '`') m += 1;
        if (m === n) { close = j; break; }
        j += m;
        continue;
      }
      j += 1;
    }
    if (close < 0) { i += n; continue; }
    for (let k = i; k < close + n; k += 1) if (chars[k] !== '\n') chars[k] = ' ';
    i = close + n;
  }
  return chars.join('');
}

const ATX = /^ {0,3}(#{1,6})(?:[ \t]+|$)(.*?)(?:[ \t]+#+)?[ \t]*$/;
const SETEXT = /^ {0,3}(=+|-+)[ \t]*$/;
const NOT_PARAGRAPH = /^\s*([-*+]\s|\d+[.)]\s|>|\||#)/;
const HTML_ANCHOR = /<a\b[^>]*?\b(?:id|name)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi;

/** Every anchor of a document: its headings' slugs, in order, and the ids and names of its <a> elements. */
export function anchorsOf(text) {
  const lines = withoutFences(text);
  const slug = slugger();
  const anchors = new Set();
  const headings = [];
  lines.forEach((line, index) => {
    const atx = ATX.exec(line);
    if (atx) {
      const s = slug(headingText(atx[2]));
      headings.push({ line: index + 1, level: atx[1].length, slug: s });
      anchors.add(s);
      return;
    }
    const prev = index > 0 ? lines[index - 1] : '';
    if (SETEXT.test(line) && prev.trim() && !NOT_PARAGRAPH.test(prev) && !SETEXT.test(prev)) {
      const s = slug(headingText(prev.trim()));
      headings.push({ line: index, level: line.trim()[0] === '=' ? 1 : 2, slug: s });
      anchors.add(s);
    }
  });
  for (const m of withoutCodeSpans(lines.join('\n')).matchAll(HTML_ANCHOR)) anchors.add(m[1] ?? m[2] ?? m[3]);
  return { anchors, headings };
}

const INLINE = /\]\(\s*(<[^>\n]*>|[^\s()]*(?:\([^\s()]*\)[^\s()]*)*)(?:\s+(?:"[^"\n]*"|'[^'\n]*'|\([^)\n]*\)))?\s*\)/g;
const HTML_LINK = /<(?:a|img)\b[^>]*?\b(?:href|src)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi;
const REFERENCE = /^ {0,3}\[[^\]]+\]:\s*(<[^>]*>|\S+)/;

/** Every link target of a document, with its line: inline links and images, reference definitions, <a href> and <img src>. */
export function linksOf(text) {
  const lines = withoutCodeSpans(withoutFences(text).join('\n')).split('\n');
  const links = [];
  lines.forEach((line, index) => {
    const add = (target) => links.push({ line: index + 1, target: target.replace(/^<(.*)>$/, '$1') });
    for (const m of line.matchAll(INLINE)) add(m[1]);
    for (const m of line.matchAll(HTML_LINK)) add(m[1] ?? m[2] ?? m[3]);
    const ref = REFERENCE.exec(line);
    if (ref) add(ref[1]);
  });
  return links;
}

// ---------------------------------------------------------------------------
// The checker

/**
 * The broken links of one document. `files` answers for the repository:
 * read(rel) → text, entries(relDir) → names in it, or null when it is no
 * folder. Paths are repository-relative, with `/`.
 */
export function brokenLinks(doc, files) {
  const cache = new Map();
  const anchorsIn = (rel) => {
    if (!cache.has(rel)) cache.set(rel, anchorsOf(files.read(rel)).anchors);
    return cache.get(rel);
  };
  /** Whether rel exists with exactly this case, segment by segment. */
  const exists = (rel) => {
    if (rel === '' || rel === '.') return true;
    let dir = '';
    for (const part of rel.split('/')) {
      const names = files.entries(dir);
      if (!names || !names.includes(part)) return false;
      dir = dir ? `${dir}/${part}` : part;
    }
    return true;
  };
  const broken = [];
  const text = files.read(doc);
  for (const { line, target } of linksOf(text)) {
    const report = (why) => broken.push(`${doc}:${line} (${target}): ${why}`);
    if (/^[a-z][a-z0-9+.-]*:/i.test(target) || target.startsWith('//')) continue;
    const hash = target.indexOf('#');
    let path = (hash < 0 ? target : target.slice(0, hash)).replace(/\?.*$/, '');
    let fragment = hash < 0 ? '' : target.slice(hash + 1);
    try {
      path = decodeURIComponent(path);
      fragment = decodeURIComponent(fragment);
    } catch {
      report('not a valid percent-encoding');
      continue;
    }
    if (path.includes('\\')) { report('a backslash in a path, which GitHub does not read as a folder'); continue; }
    let rel = doc;
    if (path) {
      rel = path.startsWith('/')
        ? posix.normalize(path.slice(1))
        : posix.normalize(posix.join(posix.dirname(doc), path));
      rel = rel.replace(/\/$/, '');
      if (rel === '..' || rel.startsWith('../')) {
        const page = rel.startsWith('../../') ? rel.slice('../../'.length).split('/')[0] : null;
        if (!GITHUB_PAGES.includes(page)) report('leaves the repository, and is none of GitHub\'s pages of it');
        continue;
      }
      if (!exists(rel)) { report(`no such file or folder: ${rel}`); continue; }
    }
    if (!fragment) continue;
    if (!/\.(md|markdown)$/i.test(rel)) { report(`an anchor into ${rel}, which is not Markdown`); continue; }
    if (!anchorsIn(rel).has(fragment)) report(`no heading or anchor #${fragment} in ${rel}`);
  }
  return broken;
}

/** The repository on disk. */
const disk = {
  read: (rel) => readFileSync(join(ROOT, ...rel.split('/')), 'utf8').replace(/\r\n/g, '\n'),
  entries: (rel) => {
    const abs = join(ROOT, ...(rel ? rel.split('/') : []));
    return existsSync(abs) && statSync(abs).isDirectory() ? readdirSync(abs) : null;
  },
};

/** The documents checked: the three at the root and every docs/guide/*.md, sorted. */
function documents() {
  const guide = (disk.entries(GUIDE_DIR) ?? []).filter((n) => /\.md$/i.test(n)).sort().map((n) => `${GUIDE_DIR}/${n}`);
  return [...TOP_DOCS, ...guide];
}

/** Hand-made documents, as `files` for the checker. */
function memoryFiles(tree) {
  return {
    read: (rel) => {
      if (!(rel in tree)) throw new Error(`no ${rel}`);
      return tree[rel];
    },
    entries: (rel) => {
      const prefix = rel ? `${rel}/` : '';
      const names = new Set();
      for (const path of Object.keys(tree)) {
        if (prefix && !path.startsWith(prefix)) continue;
        names.add(path.slice(prefix.length).split('/')[0]);
      }
      return names.size || !rel ? [...names] : null;
    },
  };
}

// ---------------------------------------------------------------------------

describe('Documents: every relative link and #anchor lands (DL-*)', () => {
  for (const doc of documents()) {
    test(`DL-01: ${doc}: every relative link names a file that exists and every #anchor a heading there`, () => {
      assert.ok(existsSync(join(ROOT, ...doc.split('/'))), `${doc} is missing`);
      const text = disk.read(doc);
      assert.ok(anchorsOf(text).headings.length > 0, `${doc}: no heading found`);
      const relative = linksOf(text).filter(({ target }) => !/^[a-z][a-z0-9+.-]*:/i.test(target) && !target.startsWith('//'));
      assert.ok(relative.length > 0, `${doc}: no relative link found`);
      const broken = brokenLinks(doc, disk);
      assert.deepEqual(broken, [], `${doc}: ${broken.length} broken link(s):\n  ${broken.join('\n  ')}`);
    });
  }

  test('DL-02: README keeps the anchors every guide page\'s navigation line points at', () => {
    const { anchors } = anchorsOf(disk.read('README.md'));
    for (const anchor of NAV_ANCHORS) assert.ok(anchors.has(anchor), `README.md has no #${anchor}`);
  });

  test('DL-10: slugs follow GitHub: lower case, punctuation dropped but - and _, each space a -', () => {
    const cases = [
      ['Folders, files and the editor', 'folders-files-and-the-editor'],
      ['Sessions: what comes back', 'sessions-what-comes-back'],
      ['Reporting a problem: Copy Diagnostics', 'reporting-a-problem-copy-diagnostics'],
      ['Recent tabs (Ctrl+Tab)', 'recent-tabs-ctrltab'],
      ["`tests/e2e/` — the app's flows", 'testse2e--the-apps-flows'],
      ['V67 — Open in External Editor: code.cmd, spaces and &, no console', 'v67--open-in-external-editor-codecmd-spaces-and--no-console'],
      ['snake_case and kebab-case', 'snake_case-and-kebab-case'],
      ['한글 입력 (IME)', '한글-입력-ime'],
      ['⌘ and → keys', '-and--keys'],
    ];
    for (const [heading, slug] of cases) assert.equal(slugOf(headingText(heading)), slug, heading);
  });

  test('DL-11: a repeated slug is numbered -1, -2 the way github-slugger numbers it', () => {
    const slug = slugger();
    assert.deepEqual(
      ['Linux', 'Linux', 'Linux', 'Linux 1', 'macOS'].map(slug),
      ['linux', 'linux-1', 'linux-2', 'linux-1-1', 'macos'],
    );
    const { headings } = anchorsOf('# A\n\n## Notes\n\n```\n## Notes\n```\n\n### Notes\n');
    assert.deepEqual(headings.map((h) => h.slug), ['a', 'notes', 'notes-1']);
  });

  test('DL-12: a heading\'s text is what GitHub renders: code spans, link text, no HTML, no closing #s', () => {
    assert.equal(headingText('A [link](x.md) and `co_de`'), 'A link and co_de');
    assert.equal(headingText('<span>Tagged</span> _emphasis_ and *stars*'), 'Tagged emphasis and *stars*');
    assert.equal(slugOf(headingText('Fish &amp; chips &#x2014; &lt;b&gt;')), 'fish--chips--b');
    const { headings } = anchorsOf('## Closed ##\n\nSetext one\n==========\n\nSetext two\n---\n\n- item\n---\n');
    assert.deepEqual(headings.map((h) => [h.level, h.slug]), [[2, 'closed'], [1, 'setext-one'], [2, 'setext-two']]);
  });

  test('DL-20: links inside fenced blocks and code spans are not links, also a span over a line break', () => {
    const text = [
      'See [real](#real).',
      '',
      '```md',
      '[fenced](missing.md)',
      '```',
      '',
      '   ~~~~',
      '   [tilde](missing.md)',
      '   ```',
      '   [still fenced](missing.md)',
      '   ~~~~',
      '',
      'Inline `[code](missing.md)` and ``[double `tick`](missing.md)`` and `a span',
      'that ends [here](missing.md)` on the next line.',
      '',
      'An unclosed ` tick then [after](#real).',
    ].join('\n');
    assert.deepEqual(linksOf(text).map((l) => [l.line, l.target]), [[1, '#real'], [16, '#real']]);
  });

  test('DL-21: a heading inside a fenced block is no anchor; <a id> and <a name> are anchors', () => {
    const { anchors } = anchorsOf('# Top\n\n```\n# Not a heading\n```\n\n<a id="kept"></a>\n<a name=\'named\'></a>\n`<a id="code">`\n');
    assert.deepEqual([...anchors].sort(), ['kept', 'named', 'top']);
  });

  test('DL-90: the checker reports each kind of broken link in hand-made documents', () => {
    const files = memoryFiles({
      'README.md': [
        '# Top',
        '## Contents',
        '## Using NexTerm',
        '[ok](#contents) [ok](docs/guide/page.md#page) [ok](LICENSE) [ok](docs) ![ok](docs/a.gif) [ok](../../releases)',
        '[ok](https://example.com/x.md#nope) [ok](mailto:x@example.com) [ok](</docs/guide/page.md> "title") [ok](#)',
        '[bad anchor](#content)',
        '[bad file](GUIDE.md)',
        '[bad target anchor](docs/guide/page.md#nope)',
        '[bad case](license)',
        '[bad slash](docs\\guide\\page.md)',
        '[bad out](../outside.md)',
        '<a href="#nowhere">bad html</a>',
        '[bad non-md anchor](LICENSE#l1)',
        '[bad up](../../not-a-page)',
        '',
        '[ref]: missing-ref.md',
      ].join('\n'),
      LICENSE: 'MIT',
      'docs/a.gif': '',
      'docs/guide/page.md': '# Page\n\n[← NexTerm README](../../README.md#contents) · [User guide](../../README.md#using-nexterm)\n\n[ok](../../README.md#top) [ok](#page) [ok](../../../../releases/latest)\n[bad](README.md) [bad](../../README.md#gone) [bad](#top)\n',
    });
    assert.deepEqual(brokenLinks('README.md', files), [
      'README.md:6 (#content): no heading or anchor #content in README.md',
      'README.md:7 (GUIDE.md): no such file or folder: GUIDE.md',
      'README.md:8 (docs/guide/page.md#nope): no heading or anchor #nope in docs/guide/page.md',
      'README.md:9 (license): no such file or folder: license',
      'README.md:10 (docs\\guide\\page.md): a backslash in a path, which GitHub does not read as a folder',
      'README.md:11 (../outside.md): leaves the repository, and is none of GitHub\'s pages of it',
      'README.md:12 (#nowhere): no heading or anchor #nowhere in README.md',
      'README.md:13 (LICENSE#l1): an anchor into LICENSE, which is not Markdown',
      'README.md:14 (../../not-a-page): leaves the repository, and is none of GitHub\'s pages of it',
      'README.md:16 (missing-ref.md): no such file or folder: missing-ref.md',
    ]);
    assert.deepEqual(brokenLinks('docs/guide/page.md', files), [
      'docs/guide/page.md:6 (README.md): no such file or folder: docs/guide/README.md',
      'docs/guide/page.md:6 (../../README.md#gone): no heading or anchor #gone in README.md',
      'docs/guide/page.md:6 (#top): no heading or anchor #top in docs/guide/page.md',
    ]);
  });

  test('DL-91: the real README with one anchor broken, in memory, is reported', () => {
    const text = disk.read('README.md');
    const first = linksOf(text).find(({ target }) => target.startsWith('#') && target.length > 1);
    assert.ok(first, 'README.md has no #anchor link to break');
    const lines = text.split('\n');
    lines[first.line - 1] = lines[first.line - 1].replace(`](${first.target})`, `](${first.target}-missing)`);
    const files = { read: (rel) => (rel === 'README.md' ? lines.join('\n') : disk.read(rel)), entries: disk.entries };
    assert.deepEqual(brokenLinks('README.md', files), [
      `README.md:${first.line} (${first.target}-missing): no heading or anchor ${first.target}-missing in README.md`,
    ]);
  });

  test('DL-92: the real README with one file link broken, in memory, is reported', () => {
    const text = disk.read('README.md');
    const first = linksOf(text).find(({ target }) => /^[^#:/][^:]*$/.test(target) && !target.startsWith('../'));
    assert.ok(first, 'README.md has no file link to break');
    const lines = text.split('\n');
    lines[first.line - 1] = lines[first.line - 1].replace(`](${first.target}`, `](missing-${first.target}`);
    const files = { read: (rel) => (rel === 'README.md' ? lines.join('\n') : disk.read(rel)), entries: disk.entries };
    const broken = brokenLinks('README.md', files);
    assert.equal(broken.length, 1, broken.join('\n'));
    assert.ok(broken[0].startsWith(`README.md:${first.line} (missing-${first.target}): no such file or folder`), broken[0]);
  });

  test('DL-93: a heading of the real README renamed, in memory, breaks the links into it', () => {
    const text = disk.read('README.md');
    const target = linksOf(text).find(({ target: t }) => t.startsWith('#') && t.length > 1).target.slice(1);
    const { headings } = anchorsOf(text);
    const heading = headings.find((h) => h.slug === target);
    assert.ok(heading, `README.md has no heading #${target}`);
    const lines = text.split('\n');
    lines[heading.line - 1] = lines[heading.line - 1].replace(/^(#+)\s.*$/, '$1 Renamed for the check');
    const files = { read: (rel) => (rel === 'README.md' ? lines.join('\n') : disk.read(rel)), entries: disk.entries };
    const broken = brokenLinks('README.md', files);
    // Only anchors break; a later heading with the same text may now hold the
    // slug without its number, so more than #target can break, never a file.
    assert.ok(broken.some((entry) => entry.endsWith(`no heading or anchor #${target} in README.md`)), `renaming #${target} broke no link to it`);
    for (const entry of broken) assert.ok(/: no heading or anchor #\S+ in README\.md$/.test(entry), entry);
  });
});
