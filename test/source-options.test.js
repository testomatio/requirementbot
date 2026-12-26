import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { Connect } from '../src/commands/connect.js';
import { UpdateFromCode } from '../src/commands/update-from-code.js';
import { UpdateFromDocs } from '../src/commands/update-from-docs.js';
import { WebsiteSource } from '../src/sources/website.js';
import { Requirements } from '../src/requirements.js';
import { Sources } from '../src/sources/index.js';

test('update:from-code on a new source builds it', async () => {
  const { cmd, prompts } = command(UpdateFromCode);
  await cmd.run(join(tmp(), 'shop'), {});
  assert.ok(prompts[0].includes('in `build` mode'));
});

test('update:from-code on a built source updates it', async () => {
  const { cmd, root, prompts } = command(UpdateFromCode);
  page(root, 'actual/shop/README.md');
  await cmd.run(join(tmp(), 'shop'), {});
  assert.ok(prompts[0].includes('in `update` mode'));
});

test('--name names the code source instead of its folder', async () => {
  const { cmd, prompts } = command(UpdateFromCode);
  await cmd.run(join(tmp(), 'checkout'), { name: 'shop' });
  assert.ok(prompts[0].includes('actual/shop'));
  assert.ok(!prompts[0].includes('actual/checkout'));
});

test('--name names a local docs source', async () => {
  const { cmd, prompts } = command(UpdateFromDocs);
  const docs = join(tmp(), 'docs');
  mkdirSync(docs);
  await cmd.run(docs, { name: 'handbook' });
  assert.ok(prompts[0].includes('named `handbook`'));
  assert.ok(prompts[0].includes('in `build` mode'));
});

test('a docs URL is downloaded and read as raw HTML', async () => {
  const { cmd, prompts } = command(UpdateFromDocs);
  cmd.config.data.sources = {};
  Object.defineProperty(cmd.config, 'cacheDir', { value: join(tmp(), 'cache') });
  const { validate, fetch } = WebsiteSource.prototype;
  let scope;
  WebsiteSource.prototype.validate = async () => 'ok';
  WebsiteSource.prototype.fetch = async function () {
    scope = this.scope;
    return '1 pages';
  };
  try {
    await cmd.run('https://docs.example.com/guide/', { depth: 2 });
  } finally {
    Object.assign(WebsiteSource.prototype, { validate, fetch });
  }
  assert.equal(scope.depth, 2);
  assert.ok(prompts[0].includes('named `website-docsexamplecomguide`'));
  assert.ok(prompts[0].includes('raw mirror of a website'));
});

test('a website stays under the start URL folder unless --include says otherwise', () => {
  assert.equal(new WebsiteSource('https://docs.example.com/guide/').include, 'https://docs.example.com/guide/');
  assert.equal(new WebsiteSource('https://docs.example.com/guide/intro').include, 'https://docs.example.com/guide/');
  assert.equal(new WebsiteSource('https://docs.example.com').include, 'https://docs.example.com/');
  assert.equal(new WebsiteSource('https://docs.example.com/guide/', { include: 'https://docs.example.com/' }).include, 'https://docs.example.com/');
});

test('connecting the same source again keeps its last fetch', async () => {
  const cmd = connect({ kind: 'github', target: 'acme/web', scope: { labels: 'feature' }, lastFetch: '2026-11-01T00:00:00.000Z' });
  await withSource({ kind: 'github', target: 'acme/web', scope: { labels: 'feature' } }, () => cmd.run('github:acme/web', { name: 'web', labels: 'feature' }));
  assert.equal(cmd.config.sources.web.lastFetch, '2026-11-01T00:00:00.000Z');
});

test('connecting with another scope fetches everything again', async () => {
  const cmd = connect({ kind: 'github', target: 'acme/web', scope: { labels: 'feature' }, lastFetch: '2026-11-01T00:00:00.000Z' });
  await withSource({ kind: 'github', target: 'acme/web', scope: { labels: 'bug' } }, () => cmd.run('github:acme/web', { name: 'web', labels: 'bug' }));
  assert.equal(cmd.config.sources.web.lastFetch, undefined);
  assert.deepEqual(cmd.config.sources.web.scope, { labels: 'bug' });
});

/** A command on a fresh separate tree whose agent only records its prompts. */
function command(Base) {
  const root = tmp();
  writeFileSync(join(root, '.requirementbot.json'), JSON.stringify({ view: 'separate', pages: {} }));
  const prompts = [];
  const Fake = class extends Base {
    async agent() {
      return { run: async (prompt) => { prompts.push(String(prompt)); return 'done'; } };
    }

    async generate(prompt) {
      prompts.push(String(prompt));
    }
  };
  const cmd = new Fake({ output: root });
  cmd.cwd = root;
  cmd.requirements = new Requirements(root, root);
  return { cmd, root, prompts };
}

function connect(existing) {
  const cmd = new Connect({});
  cmd.config.data.sources = { web: existing };
  cmd.config.save = () => {};
  return cmd;
}

/** Stubs Sources.parse with a source that validates without a network call. */
async function withSource(source, fn) {
  const parse = Sources.parse;
  Sources.parse = () => ({ ...source, type: 'issues', defaultName: 'web', validate: async () => 'ok' });
  try {
    await fn();
  } finally {
    Sources.parse = parse;
  }
}

function tmp() {
  return mkdtempSync(join(tmpdir(), 'rb-'));
}

function page(root, rel, text = '# Page\n') {
  mkdirSync(dirname(join(root, rel)), { recursive: true });
  writeFileSync(join(root, rel), text);
}
