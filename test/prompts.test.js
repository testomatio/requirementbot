import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { test } from 'node:test';
import { Prompt } from '../src/agent/prompt.js';
import { PROMPTS_DIR, SKILLS_DIR } from '../src/config.js';

test('prompt fills values and partials and drops comments', () => {
  const text = String(new Prompt('from-code', { mode: 'build', repo: '/repo', output: 'requirements/actual/repo' }));
  assert.ok(!text.includes('<!--'));
  assert.ok(!text.includes('{{'));
  assert.ok(text.includes(`${SKILLS_DIR}/requirements-from-code/SKILL.md`));
  for (const name of ['from-issues', 'from-docs']) {
    const prompt = String(new Prompt(name, { mode: 'build', name: 'x', kind: 'jira', dump: 'd', docs: 'd', scope: '{}', output: 'requirements/expected/x' }));
    assert.ok(prompt.includes(`${SKILLS_DIR}/requirements-from-expected/SKILL.md`), name);
    assert.ok(!prompt.includes('requirements-from-code'), name);
  }
  assert.ok(text.includes('This run is non-interactive'));
});

test('a missing value is an error, not a blank', () => {
  assert.throws(() => String(new Prompt('report', { output: '.' })), /no value for \{\{question\}\}/);
});

test('every prompt file renders with its documented values', () => {
  for (const file of readdirSync(PROMPTS_DIR).filter((f) => f.endsWith('.md') && f !== 'README.md')) {
    const name = file.replace(/\.md$/, '');
    const declared = Prompt.read(name).match(/<!-- Values: (.*?) -->/)?.[1] || '';
    const values = Object.fromEntries(declared.split(',').map((v) => v.trim().split(' ')[0]).filter(Boolean).map((k) => [k, 'x']));
    assert.doesNotThrow(() => String(new Prompt(name, values)), name);
  }
});
