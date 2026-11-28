import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { TreeFile } from '../src/tree-file.js';

function tmp() {
  return mkdtempSync(join(tmpdir(), 'rb-'));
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
