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
    const prompt = String(new Prompt(name, { mode: 'build', name: 'x', kind: 'jira', dump: 'd', docs: 'd', note: '', scope: '{}', output: 'requirements/expected/x' }));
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

test('compose prompt carries the view layout and the map file', () => {
  const layout = Prompt.read('partials/view-sections');
  const text = String(new Prompt('compose', { view: 'sections', side: 'actual', source: 'api', dir: 'r/actual/.sources/api', added: '- a.md', changed: '- none', removed: '- none', features: 'r/actual/features', map: '{}', mapFile: 'r/actual/.compose.json', others: '- web: `r/actual/.sources/web`', layout }));
  assert.ok(text.includes('r/actual/.compose.json'));
  assert.ok(text.includes('### <source>'));
  assert.ok(text.includes('.sources/'), 'forbids links into .sources');
  assert.ok(text.includes('## Sources'), 'says when a Sources section is written');
  assert.ok(!text.includes('relative to the output folder'), 'one path base');
  assert.ok(text.includes('- <source>:'), 'shows the Sources line shape');
  assert.ok(text.includes("remove `api` from that behavior's tag"), 'removes the source from tags');
  const combined = Prompt.read('partials/view-combined');
  assert.ok(combined.includes('[api, web]'));
  const composed = String(new Prompt('compose', { view: 'combined', side: 'expected', source: 'api', dir: 'd', added: '- a.md', changed: '- none', removed: '- none', features: 'f', map: '{}', mapFile: 'm', others: '- none', layout: combined }));
  assert.ok(composed.includes('[api, web]'), 'combined partial renders through compose');
  const view = String(new Prompt('view', { catalogs: '- api: `x`' }));
  for (const word of ['combined', 'sections', 'separate']) assert.ok(view.includes(word));
});
