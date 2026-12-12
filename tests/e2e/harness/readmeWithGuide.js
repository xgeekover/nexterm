/**
 * README.md as one text again, now that its "Using NexTerm" subsections (and
 * its Copy Diagnostics section) live on pages of their own in docs/guide/
 * (T-20261211-174713-81b7, Queen ruling R-G5).
 *
 * README keeps a stub at each old heading: the same heading line, a blank
 * line and one sentence that ends with a link to the page. A page is the old
 * section with its heading made the page's H1, every heading inside it moved
 * up by the same number of levels, and one navigation line after the H1.
 * Tests that find their section by README's heading text and level
 * (`### Working in a terminal`, `#### The TERMINALS panel as a status board`)
 * read this instead of README.md: each stub replaced by its page, the
 * heading shift undone and the navigation line dropped. What comes back is
 * README's text from before the move except for link targets, which point
 * to where their headings are now.
 *
 * Pages are matched to stubs by heading text. A stub with no page or with two
 * pages, a page with no stub or with two, a stub whose link names another
 * file, and a page without the navigation line all throw: a test reading a
 * README that silently lacks a section would pass or fail for the wrong
 * reason. CRLF is turned into LF on every file read, as the readers did.
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs';

/** The line after every guide page's H1 and a blank line (R-G1). */
export const GUIDE_NAV = '[← NexTerm README](../../README.md#contents) · [User guide](../../README.md#using-nexterm)';

const ROOT = new URL('../../../', import.meta.url);
const FENCE = /^ {0,3}(`{3,}|~{3,})/;
const ATX = /^ {0,3}(#{1,6})[ \t]+(.*?)(?:[ \t]+#+)?[ \t]*$/;
const STUB_LINK = /\]\(docs\/guide\/([^/()#\s]+\.md)\)\.$/;

/** For each line, whether it is inside a fenced block (its fences included). */
function fenceMask(lines) {
  let open = null;
  return lines.map((line) => {
    const m = FENCE.exec(line);
    if (open) {
      if (m && m[1][0] === open[0] && m[1].length >= open.length && line.trim() === m[1]) open = null;
      return true;
    }
    if (m && !(m[1][0] === '`' && line.slice(line.indexOf(m[1]) + m[1].length).includes('`'))) {
      open = m[1];
      return true;
    }
    return false;
  });
}

/** [{ index, level, text }] of the ATX headings outside fenced blocks. */
function headingsOf(lines) {
  const mask = fenceMask(lines);
  const out = [];
  lines.forEach((line, index) => {
    const m = mask[index] ? null : ATX.exec(line);
    if (m) out.push({ index, level: m[1].length, text: m[2] });
  });
  return out;
}

const lf = (text) => text.replace(/\r\n/g, '\n');

/**
 * README's stubs, in README order: a heading whose section (up to the next
 * heading of any level) is one non-blank line, the line after a blank one,
 * ending in a link to a docs/guide page.
 */
export function guideStubs(readme) {
  const lines = lf(readme).split('\n');
  const hs = headingsOf(lines);
  const stubs = [];
  hs.forEach((h, k) => {
    const end = k + 1 < hs.length ? hs[k + 1].index : lines.length;
    const body = lines.slice(h.index + 1, end);
    const filled = body.filter((line) => line.trim() !== '');
    const link = STUB_LINK.exec(lines[h.index + 2] ?? '');
    if (filled.length === 1 && body[0] === '' && link) {
      stubs.push({ line: h.index + 1, level: h.level, text: h.text, page: link[1] });
    }
  });
  return stubs;
}

/** A page's lines with the R-G1 shift undone for a stub of `level`; throws if it is not a guide page. */
function sectionOf(page, level) {
  const lines = lf(page.text).replace(/\n$/, '').split('\n');
  const h1 = ATX.exec(lines[0] ?? '');
  if (!h1 || h1[1].length !== 1 || lines[1] !== '' || lines[2] !== GUIDE_NAV || lines[3] !== '') {
    throw new Error(`docs/guide/${page.name} does not start with "# <title>", a blank line, the navigation line and a blank line`);
  }
  const out = lines.slice(3);
  const shift = level - 1;
  for (const h of headingsOf(out)) {
    if (h.level === 1 || h.level + shift > 6) {
      throw new Error(`docs/guide/${page.name}: the heading "${out[h.index]}" cannot be put back under a level-${level} heading`);
    }
    out[h.index] = out[h.index].replace(/^( {0,3})(#+)/, (_, indent, hashes) => indent + '#'.repeat(hashes.length + shift));
  }
  return ['#'.repeat(level) + lines[0].slice(1), ...out];
}

/**
 * `readme` with each stub replaced by its page from `pages` ([{ name, text }],
 * the file name in docs/guide/ and its text). Throws on any stub or page that
 * does not match exactly one of the other.
 */
export function reassembleReadme(readme, pages) {
  const lines = lf(readme).split('\n');
  const stubs = guideStubs(readme);
  const titles = pages.map((page) => ATX.exec(lf(page.text).split('\n')[0]));
  const matches = stubs.map((stub) => {
    const found = pages.filter((_, i) => titles[i] && titles[i][1].length === 1 && titles[i][2] === stub.text);
    if (found.length !== 1) {
      throw new Error(`README.md:${stub.line} "${lines[stub.line - 1]}" is the stub of ${found.length} pages in docs/guide/ (${found.map((p) => p.name).join(', ') || 'none'}), not 1`);
    }
    if (found[0].name !== stub.page) {
      throw new Error(`README.md:${stub.line} "${lines[stub.line - 1]}" links docs/guide/${stub.page}, but its page is docs/guide/${found[0].name}`);
    }
    return { stub, page: found[0] };
  });
  for (const page of pages) {
    const n = matches.filter((m) => m.page === page).length;
    if (n !== 1) throw new Error(`docs/guide/${page.name} has ${n} stubs in README.md, not 1`);
  }
  for (const { stub, page } of [...matches].reverse()) {
    lines.splice(stub.line - 1, 3, ...sectionOf(page, stub.level));
  }
  return lines.join('\n');
}

/** The pages in `<root>/docs/guide/`, by name. */
export function guidePages(root = ROOT) {
  const dir = new URL('docs/guide/', root);
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((name) => name.endsWith('.md'))
    .sort()
    .map((name) => ({ name, text: readFileSync(new URL(name, dir), 'utf8') }));
}

/** The repository's README.md with every stub replaced by its docs/guide page. */
export function readmeWithGuide(root = ROOT) {
  return reassembleReadme(readFileSync(new URL('README.md', root), 'utf8'), guidePages(root));
}
