import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { test } from 'node:test';
import { Layout } from '../src/layout.js';
import { Requirements } from '../src/requirements.js';
import { TreeFile } from '../src/tree-file.js';

function tmp() {
  return mkdtempSync(join(tmpdir(), 'rb-'));
}

function layoutFor(view) {
  const root = tmp();
  const tree = new TreeFile(root);
  tree.view = view;
  return { layout: new Layout(new Requirements(root), tree), root, tree };
}

function page(root, rel, text = '# Page\n') {
  mkdirSync(dirname(join(root, rel)), { recursive: true });
  writeFileSync(join(root, rel), text);
}

function flags(over = {}) {
  return { rebuild: false, composed: false, legacy: false, ...over };
}

test('empty tree defaults to auto and writes the file', () => {
  const root = tmp();
  const tree = new TreeFile(root);
  assert.equal(tree.resolve(undefined, { rebuild: false, composed: false, legacy: false }), 'auto');
  assert.equal(JSON.parse(readFileSync(join(root, '.requirementbot.json'), 'utf8')).view, 'auto');
});

test('stored view wins; a different --view is refused', () => {
  const root = tmp();
  writeFileSync(join(root, '.requirementbot.json'), JSON.stringify({ view: 'combined', pages: {} }));
  const tree = new TreeFile(root);
  assert.equal(tree.resolve(undefined, flags()), 'combined');
  assert.equal(tree.resolve('combined', flags()), 'combined');
  assert.throws(() => tree.resolve('separate', flags()), /^Error: Requirements use the combined view\. Pass --rebuild to switch\.$/);
  assert.equal(tree.resolve('separate', flags({ rebuild: true })), 'separate');
});

test('legacy tree without a file is separate, and refuses another view', () => {
  const tree = new TreeFile(tmp());
  assert.equal(tree.resolve(undefined, flags({ legacy: true })), 'separate');
  assert.throws(() => new TreeFile(tree.root).resolve('combined', flags({ legacy: true })), /use the separate view/);
});

test('composed tree without a file stops', () => {
  const root = tmp();
  assert.throws(() => new TreeFile(root).resolve(undefined, flags({ composed: true })), new RegExp(`Requirements in ${root} have no \\.requirementbot\\.json\\. Pass --view <view> --rebuild\\.`));
  assert.equal(new TreeFile(root).resolve('sections', flags({ composed: true, rebuild: true })), 'sections');
});

test('unknown view and --rebuild without --view are errors', () => {
  assert.throws(() => new TreeFile(tmp()).resolve('merged', flags()), /Unknown view "merged"\. Use combined, sections, separate or auto\./);
  assert.throws(() => new TreeFile(tmp()).resolve(undefined, flags({ rebuild: true })), /--rebuild needs --view <view>\./);
});

test('auto composes as combined', () => {
  const tree = new TreeFile(tmp());
  tree.resolve('auto', flags());
  assert.equal(tree.composing, 'combined');
});

test('source folder follows the view', () => {
  const { layout, root } = layoutFor('combined');
  assert.equal(layout.sourceDir('actual', 'api'), join(root, 'actual', '.sources', 'api'));
  assert.equal(layoutFor('separate').layout.sourceDir('actual', 'api').endsWith(join('actual', 'api')), true);
  assert.throws(() => layout.sourceDir('actual', 'features'), /"features" is a reserved name\. Rename the source\./);
});

test('legacy and composed trees are told apart', () => {
  const { layout, root } = layoutFor('auto');
  mkdirSync(join(root, 'actual', 'shop'), { recursive: true });
  assert.equal(layout.legacy, true);
  assert.equal(layout.composed, false);
  mkdirSync(join(root, 'actual', 'features'));
  assert.equal(layout.composed, true);
});

test('relayout moves sources and clears composed pages', () => {
  const { layout, root, tree } = layoutFor('combined');
  page(root, 'actual/.sources/api/features/auth/login.md');
  page(root, 'actual/features/auth/login.md');
  tree.pages = { 'actual/.sources/api/features/auth/login.md': { page: 'actual/features/auth/login.md', hash: 'x' } };
  layout.relayout('separate');
  assert.ok(existsSync(join(root, 'actual/api/features/auth/login.md')));
  assert.ok(!existsSync(join(root, 'actual/features')));
  assert.deepEqual(tree.pages, {});
});

test('pending lists added, changed and removed feature pages', () => {
  const { layout, root, tree } = layoutFor('combined');
  page(root, 'actual/.sources/api/features/auth/login.md', 'v1');
  page(root, 'actual/.sources/api/features/README.md');
  const hashes = layout.hashes('actual', 'api');
  assert.deepEqual(Object.keys(hashes), ['actual/.sources/api/features/auth/login.md']);
  tree.pages = {
    'actual/.sources/api/features/auth/login.md': { page: 'actual/features/auth/login.md', hash: 'old' },
    'actual/.sources/api/features/auth/logout.md': { page: 'actual/features/auth/logout.md', hash: 'x' },
    'actual/.sources/web/features/auth/sign-in.md': { page: 'actual/features/auth/login.md', hash: 'y' },
  };
  page(root, 'actual/.sources/api/features/cart/add.md');
  assert.deepEqual(layout.pending('actual', 'api'), {
    added: ['actual/.sources/api/features/cart/add.md'],
    changed: ['actual/.sources/api/features/auth/login.md'],
    removed: ['actual/.sources/api/features/auth/logout.md'],
  });
});

test('copied mismatches link composed pages, never .sources', () => {
  const { layout, root, tree } = layoutFor('combined');
  page(root, 'actual/.sources/api/mismatches/README.md', '# Mismatches\n\n- [Limit](limit.md)\n');
  page(root, 'actual/.sources/api/mismatches/auth/lock.md', 'See [rules](../../features/auth/login.md#rules).\n');
  page(root, 'actual/.sources/api/mismatches/limit.md',
    '# Limit\n\nSee [login](../features/auth/login.md), [catalog](../features/.catalog/auth.yaml) and [site](https://x.io) and [x](../../../../README.md).\n');
  tree.pages = { 'actual/.sources/api/features/auth/login.md': { page: 'actual/features/auth/login.md', hash: 'h' } };
  layout.copyMismatches('actual', 'api');
  const text = readFileSync(join(root, 'actual/mismatches/api/limit.md'), 'utf8');
  assert.ok(text.includes('[login](../../features/auth/login.md)'));
  assert.ok(text.includes('catalog and'));
  assert.ok(text.includes('[site](https://x.io)'));
  assert.ok(text.includes(`[x](${relative(join(root, 'actual/mismatches/api'), join(root, 'README.md'))})`));
  assert.ok(!text.includes('.sources'));
  assert.ok(existsSync(join(root, 'actual/mismatches/api/README.md')));
  assert.ok(readFileSync(join(root, 'actual/mismatches/api/README.md'), 'utf8').includes('[Limit](limit.md)'));
  assert.ok(readFileSync(join(root, 'actual/mismatches/api/auth/lock.md'), 'utf8').includes('[rules](../../../features/auth/login.md#rules)'));
  rmSync(join(root, 'actual/.sources/api/mismatches'), { recursive: true });
  layout.copyMismatches('actual', 'api');
  assert.ok(!existsSync(join(root, 'actual/mismatches/api')));
});

test('check finds catalogs in .sources', () => {
  const root = tmp();
  mkdirSync(join(root, 'actual/.sources/api/features/.catalog'), { recursive: true });
  mkdirSync(join(root, 'expected/.sources/github-web/features/.catalog'), { recursive: true });
  assert.deepEqual(new Requirements(root, root).catalogs().map((c) => c.name).sort(), ['api', 'github-web']);
});

test('composed pages need source tags or known sections, and no .sources links', () => {
  const root = tmp();
  page(root, 'actual/features/README.md', '# Features\n');
  page(root, 'actual/features/login.md', '# Login\n\n## Behaviors\n- Sign in ([PAY-1](https://x.io/PAY-1)) [api, web]\n- Lockout\n- Reset [see](../.sources/api/features/login.md) [api]\n');
  page(root, 'actual/features/cart.md', '# Cart\n\n## Behaviors\n### api\n- Add item\n### ios\n- Swipe\n');
  const problems = new Requirements(root, root).validate(join(root, 'actual/features'), 'composed', ['api', 'web']);
  assert.ok(problems.some((p) => p.includes('login.md') && p.includes('"Lockout"') && p.includes('no source tag')));
  assert.ok(!problems.some((p) => p.includes('"Sign in')), 'an issue link before the tag is fine');
  assert.ok(problems.some((p) => p.includes('login.md') && p.includes('links into .sources')));
  assert.ok(problems.some((p) => p.includes('cart.md') && p.includes('unknown source "ios"')));
  assert.ok(!problems.some((p) => p.includes('"## Sources"')), 'actual pages need no Sources');
});

test('expected pages list their sources; actual pages must not', () => {
  const root = tmp();
  page(root, 'expected/features/README.md', '# Features\n');
  page(root, 'expected/features/card.md', '# Card\n\n## Behaviors\n- Up to 10 cards [jira-pay]\n');
  page(root, 'expected/features/limit.md', '# Limit\n\n## Behaviors\n- Limit [jira-pay]\n\n## Sources\n- jira-pay: [PAY-1](https://x.io/PAY-1)\n');
  page(root, 'actual/features/README.md', '# Features\n');
  page(root, 'actual/features/login.md', '# Login\n\n## Behaviors\n- Sign in [api]\n\n## Sources\n- api: `src/login.ts`\n');
  const reqs = new Requirements(root, root);
  const expected = reqs.validate(join(root, 'expected/features'), 'composed', ['jira-pay']);
  assert.ok(expected.some((p) => p.includes('card.md') && p.includes('missing "## Sources"')));
  assert.ok(!expected.some((p) => p.includes('limit.md')));
  const actual = reqs.validate(join(root, 'actual/features'), 'composed', ['api']);
  assert.ok(actual.some((p) => p.includes('login.md') && p.includes('"## Sources" is for expected pages only')));
});

test('index of a composed tree links features and source mismatches', () => {
  const root = tmp();
  page(root, 'actual/features/README.md', '# How it works\n');
  page(root, 'expected/features/README.md', '# What was planned\n');
  page(root, 'actual/mismatches/api/README.md', '# Mismatches\n');
  new Requirements(root, root).writeIndex('combined');
  const index = readFileSync(join(root, 'README.md'), 'utf8');
  assert.ok(index.includes('- [How it works](actual/features/README.md)'));
  assert.ok(index.includes('- [What was planned](expected/features/README.md)'));
  assert.ok(index.includes('- [api](actual/mismatches/api/README.md)'));
});

test('.sources in prose or code is fine; a link target with it is not, slash or not', () => {
  const root = tmp();
  page(root, 'actual/features/README.md', '# Features\n');
  page(root, 'actual/features/prose.md', '# Prose\n\n## Behaviors\n- Hidden in `.sources/api` and .sources/ text [api]\n');
  page(root, 'actual/features/bare.md', '# Bare\n\n## Behaviors\n- See [dir](../.sources) [api]\n');
  const problems = new Requirements(root, root).validate(join(root, 'actual/features'), 'composed', ['api']);
  assert.ok(!problems.some((p) => p.includes('prose.md')));
  assert.ok(problems.some((p) => p.includes('bare.md') && p.includes('links into .sources')));
});

test('a tag naming an unknown source is reported', () => {
  const root = tmp();
  page(root, 'actual/features/README.md', '# Features\n');
  page(root, 'actual/features/a.md', '# A\n\n## Behaviors\n- Thing [api, mobile]\n');
  const problems = new Requirements(root, root).validate(join(root, 'actual/features'), 'composed', ['api']);
  assert.ok(problems[0].includes('unknown source "mobile"'));
  assert.equal(problems.length, 1);
});

test('combined pages tag every behavior; sections pages group them under sources', () => {
  const root = tmp();
  page(root, 'actual/features/README.md', '# Features\n');
  page(root, 'actual/features/mixed.md', '# Mixed\n\n## Behaviors\n- Sign in [api]\n### web\n- Remember me\n');
  page(root, 'actual/features/tagged.md', '# Tagged\n\n## Behaviors\n- Sign in [api, web]\n');
  page(root, 'actual/features/grouped.md', '# Grouped\n\n## Behaviors\n### api\n- Sign in\n### web\n- Sign in\n');
  const reqs = new Requirements(root, root);
  const combined = reqs.validate(join(root, 'actual/features'), 'composed', ['api', 'web'], 'combined');
  assert.ok(combined.some((p) => p.includes('mixed.md') && p.includes('"### web" groups are for the sections view')));
  assert.ok(combined.some((p) => p.includes('mixed.md') && p.includes('"Remember me" has no source tag')));
  assert.ok(!combined.some((p) => p.includes('tagged.md')));
  assert.ok(combined.some((p) => p.includes('grouped.md')));
  const sections = reqs.validate(join(root, 'actual/features'), 'composed', ['api', 'web'], 'sections');
  assert.ok(sections.some((p) => p.includes('mixed.md') && p.includes('"Sign in [api]" is outside a "### <source>" group')));
  assert.ok(sections.some((p) => p.includes('mixed.md') && p.includes('has a source tag')));
  assert.ok(sections.some((p) => p.includes('tagged.md')));
  assert.ok(!sections.some((p) => p.includes('grouped.md')));
});

test('an expected page lists at least one source', () => {
  const root = tmp();
  page(root, 'expected/features/README.md', '# Features\n');
  page(root, 'expected/features/empty.md', '# Empty\n\n## Behaviors\n- Limit [jira]\n\n## Sources\nNone yet.\n');
  page(root, 'expected/features/full.md', '# Full\n\n## Behaviors\n- Limit [jira]\n\n## Sources\n- jira: [PAY-1](https://x.io/PAY-1)\n');
  const problems = new Requirements(root, root).validate(join(root, 'expected/features'), 'composed', ['jira']);
  assert.deepEqual(problems, ['expected/features/empty.md: "## Sources" lists no sources']);
});

test('relayout refuses a source folder with a reserved name and moves nothing', () => {
  const { layout, root } = layoutFor('separate');
  page(root, 'actual/shop/features/a.md');
  page(root, 'expected/mismatches/README.md', '# Mismatches\n');
  page(root, 'expected/mismatches/features/b.md');
  assert.throws(() => layout.relayout('combined'), /^Error: expected\/mismatches is a source folder with a reserved name\. Rename or move it, then run again\.$/);
  assert.ok(existsSync(join(root, 'actual/shop/features/a.md')));
  assert.ok(existsSync(join(root, 'expected/mismatches/features/b.md')));
  const other = layoutFor('separate');
  mkdirSync(join(other.root, 'actual/features/features/.catalog'), { recursive: true });
  assert.throws(() => other.layout.relayout('sections'), /actual\/features is a source folder/);
});

test('rebuild stores the view only after relayout', () => {
  const root = tmp();
  writeFileSync(join(root, '.requirementbot.json'), JSON.stringify({ view: 'separate', pages: {} }));
  const tree = new TreeFile(root);
  assert.equal(tree.resolve('combined', flags({ rebuild: true })), 'combined');
  assert.equal(JSON.parse(readFileSync(join(root, '.requirementbot.json'), 'utf8')).view, 'separate');
});

test('a malformed tree file names the file', () => {
  const root = tmp();
  writeFileSync(join(root, '.requirementbot.json'), '{ view: ');
  assert.throws(() => new TreeFile(root), new RegExp(`^Error: Cannot read ${join(root, '.requirementbot.json')}: `));
});

test('check skips the reserved folders of a composed tree', () => {
  const root = tmp();
  mkdirSync(join(root, 'actual/features/.catalog'), { recursive: true });
  mkdirSync(join(root, 'actual/.sources/api/features/.catalog'), { recursive: true });
  assert.deepEqual(new Requirements(root, root).catalogs().map((c) => c.name), ['api']);
});

test('index of a separate tree links each source folder', () => {
  const root = tmp();
  page(root, 'actual/shop/README.md', '# Shop\n');
  page(root, 'actual/shop/mismatches/README.md', '# Mismatches\n');
  page(root, 'expected/jira/README.md', '# Jira\n');
  page(root, 'mismatches/README.md', '# Mismatches\n');
  new Requirements(root, root).writeIndex('separate');
  assert.equal(readFileSync(join(root, 'README.md'), 'utf8'), [
    '# Requirements',
    '',
    'Generated by [requirementbot](https://github.com/testomatio/requirementbot).',
    '',
    '## Actual: how it works now',
    '',
    '- [Shop](actual/shop/README.md)',
    '',
    '## Expected: what was intended to be built',
    '',
    '- [Jira](expected/jira/README.md)',
    '',
    '## Mismatches inside sources',
    '',
    '- [shop](actual/shop/mismatches/README.md)',
    '',
    '## Mismatches between sources',
    '',
    '- [Mismatches](mismatches/README.md)',
    '',
  ].join('\n'));
});
