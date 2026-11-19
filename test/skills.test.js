import assert from 'node:assert/strict';
import { existsSync, lstatSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { SKILLS_DIR } from '../src/config.js';

test('bundled skills are real files with SKILL.md', () => {
  const names = readdirSync(SKILLS_DIR).filter((n) => lstatSync(join(SKILLS_DIR, n)).isDirectory());
  for (const name of ['catalog-features', 'requirements-from-code', 'requirements-from-expected', 'detect-product-mismatches']) assert.ok(names.includes(name), name);
  for (const name of names) {
    assert.ok(!lstatSync(join(SKILLS_DIR, name)).isSymbolicLink(), `${name} is a symlink`);
    assert.ok(existsSync(join(SKILLS_DIR, name, 'SKILL.md')), `${name}/SKILL.md`);
  }
});
