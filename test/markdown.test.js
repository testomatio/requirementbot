import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { toMarkdown } from '../src/sources/jira.js';
import { markdownFiles, queryFiles, validateTree } from '../src/markdown.js';
import { fromStorage, toStorage } from '../src/transports/confluence.js';
import { readTree, resolveLink, splitTitle, uniqueTitles, writeTree } from '../src/transports/tree.js';

const fixtures = new URL('./fixtures/requirements/', import.meta.url).pathname;

test('query finds High impact mismatches across files', () => {
  const files = markdownFiles(join(fixtures, 'code', 'mismatches'));
  const matches = queryFiles('section("Impact") paragraph(~"High")', files, { cwd: fixtures });
  assert.deepEqual(matches.map((m) => m.file), ['code/mismatches/card-limit.md']);
});

test('tables come back as rows', () => {
  const [match] = queryFiles('section("Sources") table', [join(fixtures, 'code', 'mismatches', 'card-limit.md')], { json: true, cwd: fixtures });
  assert.equal(match.rows[0].Source, 'Code (actual)');
});

test('validation passes on a complete tree and reports missing sections', () => {
  assert.deepEqual(validateTree(join(fixtures, 'code')), []);
  const dir = mkdtempSync(join(tmpdir(), 'rb-'));
  mkdirSync(join(dir, 'features'));
  writeFileSync(join(dir, 'features', 'empty.md'), '# Empty\n\nNo behaviors yet.\n');
  const problems = validateTree(dir);
  assert.ok(problems.some((p) => p.endsWith('README.md is missing')));
  assert.ok(problems.some((p) => p.includes('missing "## Behaviors"')));
});

test('page tree reads folders as pages and writes them back', () => {
  const tree = readTree(join(fixtures, 'code'));
  assert.equal(tree.title, 'Product wiki');
  assert.deepEqual(tree.children.map((c) => c.path), ['features/README.md', 'mismatches/README.md']);
  const out = mkdtempSync(join(tmpdir(), 'rb-'));
  writeTree(tree, out);
  assert.equal(readTree(out).children[0].children[0].title, 'Checkout');
});

test('titles are made unique and links resolve', () => {
  const tree = uniqueTitles({ path: 'README.md', title: 'Root', body: '', children: [
    { path: 'a/README.md', title: 'Overview', body: '', children: [] },
    { path: 'b/README.md', title: 'Overview', body: '', children: [] },
  ] }, 'QA: ');
  assert.deepEqual(tree.children.map((c) => c.title), ['QA: Overview', 'QA: Overview (QA: Root)']);
  assert.equal(resolveLink('features/checkout/README.md', '../README.md'), 'features/README.md');
  assert.equal(resolveLink('features/README.md', 'checkout/'), 'features/checkout/README.md');
});

test('markdown converts to Confluence storage and back', () => {
  const titles = new Map([['features/checkout/save-card.md', 'Save card']]);
  const storage = toStorage('Intro<br>\n\n- [Save card](checkout/save-card.md)\n\n---\n', 'features/README.md', titles);
  assert.match(storage, /<ri:page ri:content-title="Save card" \/>/);
  assert.match(storage, /<hr \/>/);
  assert.match(fromStorage('<h2>Behaviors</h2><ul><li>Customer can save up to 5 cards.</li></ul>'), /## Behaviors\n\n- Customer can save up to 5 cards\./);
});

test('title is split from the body, front matter dropped', () => {
  assert.deepEqual(splitTitle('---\nkey: 1\n---\n# Title\n\nBody'), { title: 'Title', body: 'Body' });
  assert.deepEqual(splitTitle('Intro\n\n# Later'), { title: undefined, body: 'Intro\n\n# Later' });
});

test('Jira ADF becomes markdown', () => {
  const adf = { type: 'doc', content: [
    { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'Acceptance' }] },
    { type: 'bulletList', content: [{ type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Up to 5', marks: [{ type: 'strong' }] }] }] }] },
  ] };
  assert.equal(toMarkdown(adf), '### Acceptance\n\n- **Up to 5**');
});
