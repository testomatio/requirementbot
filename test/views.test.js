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
