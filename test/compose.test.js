import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { Compose } from '../src/commands/compose.js';
import { GenerateFromCode } from '../src/commands/generate-from-code.js';
import { GenerateFromIssues } from '../src/commands/generate-from-issues.js';
import { Requirements } from '../src/requirements.js';

const COMPOSED = '# Login\n\n## Behaviors\n- Sign in [api]\n';
const SOURCE = '# Login\n\n## Behaviors\n- Sign in\n';

test('first compose places pages and records their hashes', async () => {
  const { cmd, root, prompts } = fixture('combined', (p) => {
    if (p.includes('Compose')) {
      composed(root, 'actual/features/auth/login.md');
      writeMap(root, 'actual', { 'actual/.sources/api/features/auth/login.md': 'actual/features/auth/login.md' });
    }
    return 'done';
  });
  page(root, 'actual/.sources/api/features/auth/login.md');
  await cmd.compose({});
  assert.equal(prompts.length, 1);
  assert.equal(cmd.tree.pages['actual/.sources/api/features/auth/login.md'].page, 'actual/features/auth/login.md');
  assert.equal(cmd.tree.pages['actual/.sources/api/features/auth/login.md'].hash, cmd.layout.hashes('actual', 'api')['actual/.sources/api/features/auth/login.md']);
  assert.ok(!existsSync(join(root, 'actual/.compose.json')));
  assert.deepEqual(cmd.layout.pending('actual', 'api'), { added: [], changed: [], removed: [] });
  assert.ok(readFileSync(join(root, 'README.md'), 'utf8').includes('actual/features/README.md'));
});

test('nothing changed: no agent call', async () => {
  const { cmd, prompts } = composedFixture();
  await cmd.compose({});
  assert.equal(prompts.length, 0);
});

test('a removed source page leaves the map', async () => {
  const { cmd, root, prompts } = composedFixture((p) => {
    if (p.includes('Compose')) writeMap(root, 'actual', {});
    return 'done';
  });
  rmSync(join(root, 'actual/.sources/api/features/auth/login.md'));
  await cmd.compose({});
  assert.equal(prompts.length, 1);
  assert.ok(prompts[0].includes('- Removed:\n- actual/.sources/api/features/auth/login.md'));
  assert.deepEqual(cmd.tree.pages, {});
});

test('no map file: pages stay pending', async () => {
  const { cmd, root } = fixture('combined', () => {
    composed(root, 'actual/features/auth/login.md');
    return 'done';
  });
  page(root, 'actual/.sources/api/features/auth/login.md');
  await cmd.compose({});
  assert.deepEqual(cmd.tree.pages, {});
  assert.equal(cmd.layout.pending('actual', 'api').added.length, 1);
});

test('auto with two sources decides once; separate moves folders back', async () => {
  const { cmd, root, prompts } = fixture('auto', () => 'separate\nUnrelated services.');
  page(root, 'actual/.sources/api/features/a.md');
  page(root, 'actual/.sources/billing/features/b.md');
  await cmd.compose({});
  assert.equal(cmd.tree.view, 'separate');
  assert.ok(existsSync(join(root, 'actual/billing/features/b.md')));
  assert.equal(prompts.length, 1);
});

test('auto with one source composes as combined and stays auto', async () => {
  const { cmd, root, prompts } = fixture('auto', (p) => {
    composed(root, 'actual/features/a.md');
    writeMap(root, 'actual', { 'actual/.sources/api/features/a.md': 'actual/features/a.md' });
    return 'done';
  });
  page(root, 'actual/.sources/api/features/a.md');
  await cmd.compose({});
  assert.equal(cmd.tree.view, 'auto');
  assert.equal(prompts.length, 1);
  assert.ok(prompts[0].includes('The view is `combined`'));
});

test('auto answer outside the three views is an error', async () => {
  const { cmd, root } = fixture('auto', () => 'maybe combined');
  page(root, 'actual/.sources/api/features/a.md');
  page(root, 'actual/.sources/web/features/b.md');
  await assert.rejects(cmd.compose({}), /Could not decide the view: "maybe combined"\./);
});

test('compose paths are relative to the working directory; the map is stored relative to the output', async () => {
  const cwd = tmp();
  const root = join(cwd, 'requirements');
  mkdirSync(root);
  writeTree(root, 'combined');
  const prompts = [];
  const cmd = new (faked(Compose, prompts, (p) => {
    composed(root, 'actual/features/a.md');
    writeMap(root, 'actual', { 'requirements/actual/.sources/api/features/a.md': 'requirements/actual/features/a.md' });
    return 'done';
  }))({ output: root });
  cmd.cwd = cwd;
  cmd.requirements = new Requirements(root, cwd);
  cmd.prepare({});
  page(root, 'actual/.sources/api/features/a.md');
  page(root, 'actual/.sources/web/features/b.md');
  await cmd.compose({});
  assert.ok(prompts[0].includes('- Added:\n- requirements/actual/.sources/api/features/a.md'));
  assert.ok(prompts[0].includes('- web: `requirements/actual/.sources/web`'));
  assert.ok(prompts[0].includes('`requirements/actual/.compose.json`'));
  assert.equal(cmd.tree.pages['actual/.sources/api/features/a.md'].page, 'actual/features/a.md');
});

test('compose --rebuild moves sources and composes every page', async () => {
  const { cmd, root, prompts } = fixture('separate', (p) => {
    composed(root, 'actual/features/a.md');
    writeMap(root, 'actual', { 'actual/.sources/api/features/a.md': 'actual/features/a.md' });
    return 'done';
  });
  page(root, 'actual/api/features/a.md');
  await cmd.run({ view: 'combined', rebuild: true });
  assert.equal(cmd.tree.view, 'combined');
  assert.ok(existsSync(join(root, 'actual/.sources/api/features/a.md')));
  assert.equal(prompts.length, 1);
  assert.equal(cmd.tree.pages['actual/.sources/api/features/a.md'].page, 'actual/features/a.md');
});

test('generate:from-code writes into .sources in a composed view', () => {
  const { cmd } = fixture('combined');
  assert.equal(cmd.layout.sourceDir('actual', 'shop'), join(cmd.requirements.root, 'actual', '.sources', 'shop'));
});

test('generate:from-code builds the source, then composes it', async () => {
  const root = tmp();
  writeTree(root, 'combined');
  const prompts = [];
  const Fake = faked(GenerateFromCode, prompts, (p) => {
    if (p.includes('Compose')) {
      composed(root, 'actual/features/login.md', COMPOSED.replace('[api]', '[shop]'));
      writeMap(root, 'actual', { 'actual/.sources/shop/features/login.md': 'actual/features/login.md' });
      return 'composed';
    }
    page(root, 'actual/.sources/shop/README.md', '# Shop\n');
    page(root, 'actual/.sources/shop/features/README.md', '# Features\n');
    page(root, 'actual/.sources/shop/features/login.md', SOURCE);
    return 'built';
  });
  const cmd = new Fake({ output: root });
  cmd.cwd = root;
  cmd.requirements = new Requirements(root, root);
  await cmd.run(join(tmp(), 'shop'), {});
  assert.equal(prompts.length, 2);
  assert.ok(prompts[0].includes('actual/.sources/shop'));
  assert.equal(cmd.tree.pages['actual/.sources/shop/features/login.md'].page, 'actual/features/login.md');
});

test('a reserved source name is refused', async () => {
  const root = tmp();
  writeTree(root, 'combined');
  const cmd = new (faked(GenerateFromCode, [], () => 'x'))({ output: root });
  await assert.rejects(cmd.run(join(tmp(), 'features'), {}), /"features" is a reserved name\. Rename the source\./);
});

test('generate:from-code --rebuild composes without running the skill', async () => {
  const root = tmp();
  writeTree(root, 'separate');
  page(root, 'actual/shop/features/login.md');
  const prompts = [];
  const cmd = new (faked(GenerateFromCode, prompts, () => {
    composed(root, 'actual/features/login.md', COMPOSED.replace('[api]', '[shop]'));
    writeMap(root, 'actual', { 'actual/.sources/shop/features/login.md': 'actual/features/login.md' });
    return 'composed';
  }))({ output: root });
  cmd.cwd = root;
  cmd.requirements = new Requirements(root, root);
  await cmd.run(join(tmp(), 'shop'), { view: 'combined', rebuild: true });
  assert.equal(prompts.length, 1);
  assert.ok(prompts[0].includes('Compose'));
  assert.equal(cmd.tree.pages['actual/.sources/shop/features/login.md'].page, 'actual/features/login.md');
});

test('generate:from-issues refuses a reserved name before fetching', async () => {
  const root = tmp();
  writeTree(root, 'combined');
  const cmd = new (faked(GenerateFromIssues, [], () => 'x'))({ output: root });
  cmd.requirements = new Requirements(root, root);
  cmd.config.data.sources = { features: { kind: 'github', target: 'acme/web' } };
  cmd.config.save = () => assert.fail('config saved');
  await assert.rejects(cmd.run({}), /"features" is a reserved name\. Rename the source\./);
  assert.equal(cmd.config.data.sources.features.lastFetch, undefined);
});

test('the view prompt lists every source with its catalog and README', async () => {
  const { cmd, root, prompts } = fixture('auto', () => 'combined\nSame features.');
  page(root, 'actual/.sources/api/features/a.md');
  page(root, 'expected/.sources/docs/features/b.md');
  page(root, 'expected/.sources/jira/features/c.md');
  await cmd.decideView({});
  assert.equal(prompts.length, 1);
  assert.ok(prompts[0].includes('api (actual): catalog `actual/.sources/api/features/.catalog`, README `actual/.sources/api/README.md`'));
  assert.ok(prompts[0].includes('jira (expected)'));
});

function fixture(view, script = () => '') {
  const root = tmp();
  writeTree(root, view);
  const prompts = [];
  const cmd = new (faked(Compose, prompts, script))({ output: root });
  cmd.cwd = root;
  cmd.requirements = new Requirements(root, root);
  cmd.prepare({});
  return { cmd, root, prompts };
}

/** One source page, already composed: the tree file holds its current hash. */
function composedFixture(script) {
  const { cmd, root, prompts } = fixture('combined', script);
  page(root, 'actual/.sources/api/features/auth/login.md', SOURCE);
  composed(root, 'actual/features/auth/login.md');
  const hash = cmd.layout.hashes('actual', 'api')['actual/.sources/api/features/auth/login.md'];
  cmd.tree.pages['actual/.sources/api/features/auth/login.md'] = { page: 'actual/features/auth/login.md', hash };
  cmd.tree.save();
  return { cmd, root, prompts };
}

/** A subclass whose agent is a fake: `script(prompt)` writes files and answers. */
function faked(Base, prompts, script) {
  return class extends Base {
    async agent() {
      return {
        run: async (prompt) => {
          prompts.push(String(prompt));
          return script(String(prompt));
        },
      };
    }
  };
}

function tmp() {
  return mkdtempSync(join(tmpdir(), 'rb-'));
}

function writeTree(root, view) {
  writeFileSync(join(root, '.requirementbot.json'), JSON.stringify({ view, pages: {} }));
}

function page(root, rel, text = SOURCE) {
  mkdirSync(dirname(join(root, rel)), { recursive: true });
  writeFileSync(join(root, rel), text);
}

/** A valid composed page and the README of every folder up to `<side>/features`. */
function composed(root, rel, text = COMPOSED) {
  page(root, rel, text);
  let dir = dirname(rel);
  while (dir.includes('/features')) {
    page(root, join(dir, 'README.md'), '# Features\n');
    if (dir.endsWith('/features')) break;
    dir = dirname(dir);
  }
}

function writeMap(root, side, map) {
  writeFileSync(join(root, side, '.compose.json'), JSON.stringify(map));
}
