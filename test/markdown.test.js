import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { Requirements } from '../src/requirements.js';
import { Adf } from '../src/sources/adf.js';
import { ConfluenceTransport } from '../src/transports/confluence.js';
import { PageIds, PageTree } from '../src/transports/page-tree.js';

const fixtures = new URL('./fixtures/requirements/', import.meta.url).pathname;
const requirements = new Requirements(fixtures, fixtures);

test('query finds High impact mismatches across files', () => {
  const matches = requirements.query('section("Impact") paragraph(~"High")');
  assert.deepEqual(matches.map((m) => m.file), ['actual/shop/mismatches/card-limit.md']);
});

test('tables come back as rows', () => {
  const [match] = requirements.query('section("Sources") table', [join(fixtures, 'actual', 'shop', 'mismatches', 'card-limit.md')], { json: true });
  assert.equal(match.rows[0].Source, 'Code (actual)');
});

test('validation passes on a complete tree and reports missing sections', () => {
  assert.deepEqual(requirements.validate(requirements.actualDir('shop')), []);
  const dir = mkdtempSync(join(tmpdir(), 'rb-'));
  mkdirSync(join(dir, 'features'));
  writeFileSync(join(dir, 'features', 'empty.md'), '# Empty\n\nNo behaviors yet.\n');
  const problems = new Requirements(dir, dir).validate(dir);
  assert.ok(problems.some((p) => p.endsWith('README.md is missing')));
  assert.ok(problems.some((p) => p.includes('missing "## Behaviors"')));
});

test('source folders live in actual/ and expected/ only', () => {
  const root = mkdtempSync(join(tmpdir(), 'rb-'));
  const local = new Requirements(root, root);
  assert.equal(local.actualDir('shop'), join(root, 'actual', 'shop'));
  assert.equal(local.expectedDir('jira-abc'), join(root, 'expected', 'jira-abc'));
  for (const dir of [local.actualDir('shop'), local.expectedDir('jira-abc'), join(root, 'issues', 'old')]) {
    mkdirSync(join(dir, 'features', '.catalog'), { recursive: true });
    writeFileSync(join(dir, 'README.md'), `# ${dir.split('/').pop()} title\n`);
  }
  assert.deepEqual(local.catalogs().map((c) => c.name), ['shop', 'jira-abc']);
  local.writeIndex();
  const index = readFileSync(join(root, 'README.md'), 'utf8');
  assert.match(index, /## Actual: how it works now\n\n- \[shop title\]\(actual\/shop\/README\.md\)/);
  assert.match(index, /## Expected: what was intended to be built\n\n- \[jira-abc title\]\(expected\/jira-abc\/README\.md\)/);
  assert.ok(!index.includes('issues/old'));
  assert.ok(!index.includes('## Mismatches'));
});

test('index lists mismatches inside sources and between sources', () => {
  const root = mkdtempSync(join(tmpdir(), 'rb-'));
  const local = new Requirements(root, root);
  for (const dir of [join(local.actualDir('shop'), 'mismatches'), join(local.expectedDir('jira-abc'), 'mismatches'), local.mismatchesDir]) {
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'README.md'), '# Mismatches\n');
  }
  local.writeIndex();
  const index = readFileSync(join(root, 'README.md'), 'utf8');
  assert.match(index, /## Mismatches inside sources\n\n- \[shop\]\(actual\/shop\/mismatches\/README\.md\)\n- \[jira-abc\]\(expected\/jira-abc\/mismatches\/README\.md\)/);
  assert.match(index, /## Mismatches between sources\n\n- \[Mismatches\]\(mismatches\/README\.md\)/);
});

test('page tree reads folders as pages and writes them back', () => {
  const tree = PageTree.read(requirements.actualDir('shop'));
  assert.equal(tree.title, 'Product requirements');
  assert.deepEqual(tree.children.map((c) => c.path), ['features/README.md', 'mismatches/README.md']);
  const out = mkdtempSync(join(tmpdir(), 'rb-'));
  tree.write(out);
  assert.equal(PageTree.read(out).children[0].children[0].title, 'Checkout');
});

test('titles are made unique and links resolve', () => {
  const tree = new PageTree({ path: 'README.md', title: 'Root', body: '', children: [
    new PageTree({ path: 'a/README.md', title: 'Overview', body: '' }),
    new PageTree({ path: 'b/README.md', title: 'Overview', body: '' }),
  ] }).uniqueTitles('QA: ');
  assert.deepEqual(tree.children.map((c) => c.title), ['QA: Overview', 'QA: Overview (QA: Root)']);
  assert.equal(PageTree.resolveLink('features/checkout/README.md', '../README.md'), 'features/README.md');
  assert.equal(PageTree.resolveLink('features/README.md', 'checkout/'), 'features/checkout/README.md');
});

test('markdown converts to Confluence storage and back', () => {
  const titles = new Map([['features/checkout/save-card.md', 'Save card']]);
  const storage = ConfluenceTransport.toStorage('Intro<br>\n\n- [Save card](checkout/save-card.md)\n\n---\n', 'features/README.md', titles);
  assert.match(storage, /<ri:page ri:content-title="Save card" \/>/);
  assert.match(storage, /<hr \/>/);
  assert.match(ConfluenceTransport.fromStorage('<h2>Behaviors</h2><ul><li>Customer can save up to 5 cards.</li></ul>'), /## Behaviors\n\n- Customer can save up to 5 cards\./);
});

test('Confluence tables come back as markdown tables', () => {
  const markdown = '| Attempt | Status |\n| --- | --- |\n| failed, then passed | **passed** |\n| failed every time | failed |';
  const roundTrip = ConfluenceTransport.fromStorage(ConfluenceTransport.toStorage(markdown, 'README.md', new Map()));
  assert.equal(roundTrip, '| Attempt | Status |\n| --- | --- |\n| failed, then passed | **passed** |\n| failed every time | failed |');

  // as the Confluence editor stores it: colgroup, header cells in tbody, paragraphs in cells
  const confluence = '<p>Intro</p><table data-layout="default"><colgroup><col /><col /></colgroup><tbody>'
    + '<tr><th><p><strong>Name</strong></p></th><th><p>Value</p></th></tr>'
    + '<tr><td><p>a | b</p></td><td><p>line one</p><p>line two</p></td></tr>'
    + '<tr><td><p>only one cell</p></td></tr>'
    + '</tbody></table><p>Outro</p>';
  assert.equal(
    ConfluenceTransport.fromStorage(confluence),
    'Intro\n\n| **Name** | Value |\n| --- | --- |\n| a \\| b | line one line two |\n| only one cell |  |\n\nOutro',
  );
});

test('several Confluence tables on one page are converted separately', () => {
  const html = '<h2>Limits</h2><table><tbody><tr><th><p>Jobs</p></th><th><p>Max</p></th></tr><tr><td><p>parallel</p></td><td><p>50</p></td></tr></tbody></table>'
    + '<p>Between</p>'
    + '<table><tbody><tr><th><p>Status</p></th></tr><tr><td><p>passed</p></td></tr><tr><td><p>failed</p></td></tr></tbody></table>';
  assert.equal(
    ConfluenceTransport.fromStorage(html),
    '## Limits\n\n| Jobs | Max |\n| --- | --- |\n| parallel | 50 |\n\nBetween\n\n| Status |\n| --- |\n| passed |\n| failed |',
  );
});

test('Confluence page links keep their text and point to the page', () => {
  // as push writes it: link text in CDATA, a self-closing ri:page
  const pushed = ConfluenceTransport.toStorage('See [save a card](checkout/save-card.md) now', 'features/README.md', new Map([['features/checkout/save-card.md', 'Save card']]));
  assert.equal(ConfluenceTransport.fromStorage(pushed), 'See [save a card](confluence-page:Save%20card) now');

  // as the Confluence editor may store it: rich link body, no body at all, a title with parentheses
  assert.equal(
    ConfluenceTransport.fromStorage('<p><ac:link><ri:page ri:content-title="Retry" /><ac:link-body><strong>retries</strong></ac:link-body></ac:link></p>'),
    '[**retries**](confluence-page:Retry)',
  );
  assert.equal(ConfluenceTransport.fromStorage('<p><ac:link><ri:page ri:content-title="Q&amp;A (draft)" /></ac:link></p>'), '[Q&A (draft)](confluence-page:Q%26A%20%28draft%29)');
  // a link to a user has no page: only its text is kept
  assert.equal(ConfluenceTransport.fromStorage('<p>Owner: <ac:link><ri:user ri:account-id="1" /><ac:plain-text-link-body><![CDATA[Ann]]></ac:plain-text-link-body></ac:link></p>'), 'Owner: Ann');
});

test('Confluence page links become relative links to the pulled files', () => {
  const page = (title, body, children = []) => new PageTree({ path: '', title, body, children });
  const tree = page('Requirements', 'Start at [checkout](confluence-page:Checkout).', [
    page('Features', 'See [mismatches](confluence-page:Mismatches) and [elsewhere](confluence-page:Other%20page).', [
      page('Checkout', 'Back to [features](confluence-page:Features) and [root](confluence-page:Requirements).'),
    ]),
    page('Mismatches', ''),
  ]);
  const saved = process.env.CONFLUENCE_URL;
  process.env.CONFLUENCE_URL = 'https://acme.atlassian.net';
  try {
    new ConfluenceTransport('DOCS').resolvePageLinks(tree);
  } finally {
    if (saved === undefined) delete process.env.CONFLUENCE_URL;
    else process.env.CONFLUENCE_URL = saved;
  }
  const [features, mismatches] = tree.children;
  assert.equal(tree.body, 'Start at [checkout](features/checkout.md).');
  assert.equal(features.body, 'See [mismatches](../mismatches.md) and [elsewhere](https://acme.atlassian.net/wiki/display/DOCS/Other%20page).');
  assert.equal(features.children[0].body, 'Back to [features](README.md) and [root](../README.md).');
  assert.equal(mismatches.body, '');
});

test('page tree output paths follow titles and keep duplicate names apart', () => {
  const page = (title, children = []) => new PageTree({ path: '', title, body: '', children });
  const tree = page('Root', [page('Overview'), page('Overview'), page('Features', [page('Checkout')]), page('README')]);
  assert.deepEqual([...tree.outputPaths().values()], ['README.md', 'overview.md', 'overview-1.md', 'features/README.md', 'features/checkout.md', 'readme-1.md']);
  const out = mkdtempSync(join(tmpdir(), 'rb-'));
  tree.write(out);
  assert.equal(readFileSync(join(out, 'features/checkout.md'), 'utf8'), '# Checkout\n\n\n');
  assert.equal(readFileSync(join(out, 'overview-1.md'), 'utf8'), '# Overview\n\n\n');
});

test('pulled page ids are saved under the files they were written to', () => {
  const cwd = mkdtempSync(join(tmpdir(), 'rb-'));
  mkdirSync(join(cwd, '.requirementbot'));
  const file = join(cwd, '.requirementbot', 'notion-pages.json');
  writeFileSync(file, JSON.stringify({ parent: { 'README.md': 'r', 'checkout.md': 'c', 'gone.md': 'g' }, other: { 'README.md': 'x' } }));
  const page = (id, title, children = []) => new PageTree({ path: '', id, title, body: '', children });
  new PageIds('notion', 'parent', cwd).remember(page('r', 'Requirements', [page('c', 'Checkout flow'), page('n', 'New page')]));
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), {
    parent: { 'README.md': 'r', 'gone.md': 'g', 'checkout-flow.md': 'c', 'new-page.md': 'n' },
    other: { 'README.md': 'x' },
  });
});

test('pulled pages keep the file names saved for their ids, new pages are named after titles', () => {
  const cwd = mkdtempSync(join(tmpdir(), 'rb-'));
  mkdirSync(join(cwd, '.requirementbot'));
  writeFileSync(join(cwd, '.requirementbot', 'notion-pages.json'), JSON.stringify({ parent: { 'README.md': 'r', 'checkout.md': 'c', 'mismatches/README.md': 'm' } }));
  const page = (id, title, children = []) => new PageTree({ path: '', id, title, body: '', children });
  const tree = page('r', 'Requirements', [page('n', 'Checkout'), page('c', 'Checkout flow'), page('m', 'Mismatches'), page('x', 'Новая')]);
  new PageIds('notion', 'parent', cwd).restorePaths(tree);
  // a saved name wins over a new page with the same slug; a saved folder stays a folder without children
  assert.deepEqual([...tree.outputPaths().values()], ['README.md', 'checkout-1.md', 'checkout.md', 'mismatches/README.md', 'untitled.md']);
});

test('Notion blocks keep absolute links, relative links become text', async () => {
  const { markdownToBlocks } = await import('@tryfabric/martian');
  const { NotionTransport } = await import('../src/transports/notion.js');
  const markdown = 'See [checkout](checkout.md) and [site](https://testomat.io).\n\n'
    + '- [back](../README.md)\n  - [mismatches](mismatches/) [section](#behaviors) [mail](mailto:qa@acme.test)';
  const json = JSON.stringify(NotionTransport.dropRelativeLinks(markdownToBlocks(markdown)));
  assert.deepEqual(json.match(/"url":"[^"]*"/g), ['"url":"https://testomat.io"', '"url":"mailto:qa@acme.test"']);
  for (const text of ['checkout', 'back', 'mismatches', 'section']) assert.ok(json.includes(`"content":"${text}"`), text);
});

test('title is split from the body, front matter dropped', () => {
  assert.deepEqual(PageTree.splitTitle('---\nkey: 1\n---\n# Title\n\nBody'), { title: 'Title', body: 'Body' });
  assert.deepEqual(PageTree.splitTitle('Intro\n\n# Later'), { title: undefined, body: 'Intro\n\n# Later' });
});

test('Jira ADF becomes markdown', () => {
  const adf = { type: 'doc', content: [
    { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'Acceptance' }] },
    { type: 'bulletList', content: [{ type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Up to 5', marks: [{ type: 'strong' }] }] }] }] },
  ] };
  assert.equal(Adf.toMarkdown(adf), '### Acceptance\n\n- **Up to 5**');
});
