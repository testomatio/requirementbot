import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { Config } from '../src/config.js';
import { GitHub } from '../src/github.js';
import { JiraSource } from '../src/sources/jira.js';
import { Sources } from '../src/sources/index.js';
import { Transports } from '../src/transports/index.js';

/** Run `fn` with the given env vars set (undefined removes one), then restore them. */
async function withEnv(vars, fn) {
  const saved = Object.fromEntries(Object.keys(vars).map((k) => [k, process.env[k]]));
  const set = (values) => Object.entries(values).forEach(([k, v]) => (v === undefined ? delete process.env[k] : (process.env[k] = v)));
  set(vars);
  try {
    return await fn();
  } finally {
    set(saved);
  }
}

const confluenceEnv = { CONFLUENCE_URL: 'https://acme.atlassian.net', CONFLUENCE_EMAIL: 'qa@acme.test', CONFLUENCE_TOKEN: 'token' };

/** A Confluence source whose API answers from `pages` (path → response, or a status number for an error). */
function stubConfluence(target, pages) {
  const source = Sources.parse(`confluence:${target}`);
  source.transport.api = async (path) => {
    const answer = pages[path];
    if (typeof answer === 'number') throw new Error(`GET https://acme.atlassian.net/wiki/rest/api${path} → ${answer} Not Found`);
    if (!answer) throw new Error(`unexpected request ${path}`);
    return answer;
  };
  return source;
}

/** A Notion source whose API returns `page` for the page id, or throws an error with the given code. */
function stubNotion(page) {
  const source = Sources.parse('notion:1f2e3d4c5b6a79881726354453627180');
  source.transport._client = {
    pages: {
      retrieve: async () => {
        if (typeof page === 'string') throw Object.assign(new Error(`Notion ${page}`), { code: page });
        return page;
      },
    },
  };
  return source;
}

const testomatioEnv = { TESTOMATIO_URL: 'https://app.testomat.io', TESTOMATIO_API_TOKEN: 'token' };
const checkoutBody = 'Users can pay by card. '.repeat(30).trim();

/** A Testomat.io transport whose API records `<METHOD> <path>` with the body and gives created requirements the id `a1b2c3d4`. */
function stubTestomatio() {
  const transport = Transports.create('testomatio:shop');
  transport.calls = [];
  transport.api = async (path, { method, json }) => {
    transport.calls.push([`${method} ${path}`, json]);
    return method === 'POST' ? { data: { id: 'a1b2c3d4' } } : {};
  };
  return transport;
}

/**
 * Change into a temp project with a short requirements/README.md, requirements/checkout.md and the given
 * remembered requirement ids; it is removed and the cwd restored after test `t`.
 */
function testomatioProject(t, ids) {
  const cwd = mkdtempSync(join(tmpdir(), 'testomatio-'));
  const saved = process.cwd();
  t.after(() => {
    process.chdir(saved);
    rmSync(cwd, { recursive: true, force: true });
  });
  mkdirSync(join(cwd, 'requirements'));
  writeFileSync(join(cwd, 'requirements', 'README.md'), '# Requirements\n\nIndex.\n');
  writeFileSync(join(cwd, 'requirements', 'checkout.md'), `# Checkout\n\n${checkoutBody}\n`);
  if (ids) {
    mkdirSync(join(cwd, '.requirementbot'));
    writeFileSync(join(cwd, '.requirementbot', 'testomatio-pages.json'), JSON.stringify({ shop: ids }));
  }
  process.chdir(cwd);
  return cwd;
}

test('git destination keeps the ssh url and splits the branch', () => {
  const git = Transports.create('git:git@github.com:testomatio/doc-map.git#docs');
  assert.equal(git.kind, 'git');
  assert.equal(git.url, 'git@github.com:testomatio/doc-map.git');
  assert.equal(git.branch, 'docs');
  assert.equal(Transports.create('git:https://example.com/repo.git').branch, undefined);
});

test('github destination accepts ssh, https and owner/repo', () => {
  assert.equal(Transports.create('github:git@github.com:testomatio/doc-map.git').cloneUrl, 'git@github.com:testomatio/doc-map.git');
  assert.equal(Transports.create('github:testomatio/doc-map#main').cloneUrl, 'https://github.com/testomatio/doc-map.git');
  assert.deepEqual(GitHub.parseRepo('https://github.com/testomatio/doc-map'), { owner: 'testomatio', repo: 'doc-map' });
  assert.deepEqual(GitHub.parseRepo('http://github.com/myorg/mycode/'), { owner: 'myorg', repo: 'mycode' });
});

test('confluence destination has a space and optional parent page', () => {
  const confluence = Transports.create('confluence:QA/123456');
  assert.equal(confluence.space, 'QA');
  assert.equal(confluence.parentId, '123456');
  assert.equal(Transports.create('confluence:QA').parentId, undefined);
});

test('notion destination extracts the page id from an id or URL', () => {
  const id = '1f2e3d4c5b6a79881726354453627180';
  assert.equal(Transports.create(`notion:${id}`).pageId, id);
  assert.equal(Transports.create(`notion:https://www.notion.so/acme/Requirements-${id}`).pageId, id);
  assert.equal(Transports.create('notion:1f2e3d4c-5b6a-7988-1726-354453627180').pageId, id);
});

test('a bare kind or no destination reuses the remembered one', () => {
  const config = new Config('/tmp');
  config.rememberDestination('notion', '1f2e3d4c5b6a79881726354453627180');
  assert.equal(Transports.create('notion:', config).pageId, '1f2e3d4c5b6a79881726354453627180');
  assert.equal(Transports.create(undefined, config).kind, 'notion');
  assert.throws(() => Transports.create('confluence:', config), /No confluence destination yet/);
  assert.throws(() => Transports.create('dropbox:x'), /Unknown destination/);
});

test('sources parse their targets and merge scope with defaults', () => {
  const github = Sources.parse('github:http://github.com/myorg/mycode', { limit: 5 });
  assert.equal(github.defaultName, 'github-myorg-mycode');
  assert.deepEqual(github.scope, { labels: '', limit: 5, comments: true });
  assert.equal(Sources.parse('jira:https://acme.atlassian.net/PROJ').defaultName, 'jira-proj');
  assert.equal(Sources.parse('notion:1f2e3d4c5b6a79881726354453627180').type, 'docs');
  assert.throws(() => Sources.parse('trello:x'), /Use one of/);
});

test('jira target and incremental JQL', () => {
  const jira = new JiraSource('https://acme.atlassian.net/jira/software/projects/QA/boards/1');
  assert.equal(jira.baseUrl, 'https://acme.atlassian.net');
  assert.equal(jira.project, 'QA');
  assert.equal(
    JiraSource.withSince('project = QA AND statusCategory = Done ORDER BY created ASC', '2026-10-01T10:00:00Z'),
    '(project = QA AND statusCategory = Done) AND updated >= "2026-10-01" ORDER BY created ASC',
  );
});

test('jira queries are narrowed to resolved issues', () => {
  assert.equal(JiraSource.and('project = QA ORDER BY created ASC', 'statusCategory = Done'), '(project = QA) AND statusCategory = Done ORDER BY created ASC');
  assert.equal(JiraSource.and('project = QA OR labels = x', 'statusCategory = Done'), '(project = QA OR labels = x) AND statusCategory = Done');
});

test('github skips closed issues that built nothing', async () => {
  const source = Sources.parse('github:myorg/mycode', {});
  const issue = (number, state_reason) => ({ number, state_reason, title: `Issue ${number}`, state: 'closed', labels: [] });
  const pages = [[issue(1, 'completed'), issue(2, 'not_planned'), issue(3, 'duplicate'), issue(4, null)], []];
  source.github.api = async () => pages.shift();
  const written = [];
  source.write = (dir, i) => written.push(i.number);
  assert.equal(await source.fetch('/unused'), 2);
  assert.deepEqual(written, [1, 4]);
});

test('jira issues keep every comment, their links and sub-tasks', async () => {
  const { mkdtempSync, readdirSync, readFileSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const matter = (await import('gray-matter')).default;
  const dir = mkdtempSync(join(tmpdir(), 'jira-'));
  const source = Sources.parse('jira:example.atlassian.net/PAY', {});
  const comment = (n) => ({ author: { displayName: `User ${n}` }, created: `2026-0${n}-01T00:00:00Z`, body: `Comment ${n}` });
  const calls = [];
  source.api = async (path) => { calls.push(path); return { comments: [comment(2), comment(3)] }; };
  await source.write(dir, {
    key: 'PAY-1',
    fields: {
      summary: 'Save card',
      description: 'Customer can save a card.',
      comment: { total: 3, comments: [comment(1)] },
      issuelinks: [
        { type: { inward: 'is blocked by', outward: 'blocks' }, outwardIssue: { key: 'PAY-2', fields: { summary: 'Card limit', status: { name: 'Done' } } } },
        { type: { inward: 'is blocked by', outward: 'blocks' }, inwardIssue: { key: 'PAY-3', fields: { summary: 'Vault' } } },
      ],
      subtasks: [{ key: 'PAY-4', fields: { summary: 'UI', status: { name: 'Done' } } }],
    },
  });
  assert.deepEqual(calls, ['/issue/PAY-1/comment?startAt=1&maxResults=100']);
  const page = matter(readFileSync(join(dir, readdirSync(dir)[0]), 'utf8'));
  assert.deepEqual(page.data.links, [
    { relation: 'blocks', key: 'PAY-2', title: 'Card limit', status: 'Done' },
    { relation: 'is blocked by', key: 'PAY-3', title: 'Vault' },
  ]);
  assert.deepEqual(page.data.subtasks, [{ key: 'PAY-4', title: 'UI', status: 'Done' }]);
  for (const n of [1, 2, 3]) assert.ok(page.content.includes(`Comment ${n}`), `comment ${n}`);
});

test('github issues keep comments and the issues they mention', async () => {
  const source = Sources.parse('github:myorg/mycode', {});
  assert.equal(source.scope.comments, true);
  const issue = { number: 5, body: 'See #12, other/repo#3 and https://github.com/myorg/mycode/issues/40. Not a#1, color #fff, self #5.' };
  assert.deepEqual(source.references(issue, [{ body: 'Same as #12' }, { body: 'Decided in #41' }]).map((l) => l.key), ['#12', 'other/repo#3', '#40', '#41']);
});

test('confluence reports all missing env vars at once', async () => {
  await withEnv({ CONFLUENCE_URL: undefined, CONFLUENCE_EMAIL: undefined, CONFLUENCE_TOKEN: undefined }, async () => {
    const confluence = Transports.create('confluence:DOCS/1');
    assert.throws(() => confluence.api('/content/1'), /CONFLUENCE_URL, CONFLUENCE_EMAIL, CONFLUENCE_TOKEN/);
  });
  await withEnv({ ...confluenceEnv, CONFLUENCE_URL: undefined }, async () => {
    assert.throws(() => Transports.create('confluence:DOCS/1').api('/content/1'), /Missing environment variable\(s\): CONFLUENCE_URL$/);
  });
});

test('confluence connect checks the page and returns its title', async () => {
  await withEnv(confluenceEnv, async () => {
    const source = stubConfluence('DOCS/123', { '/content/123?expand=space': { title: 'Product docs', space: { key: 'DOCS' } } });
    assert.equal(await source.validate(), 'DOCS / Product docs');
  });
});

test('confluence connect without a page id checks the space home page', async () => {
  await withEnv(confluenceEnv, async () => {
    const source = stubConfluence('DOCS', { '/space/DOCS?expand=homepage': { name: 'Docs', homepage: { id: '42', title: 'Docs home' } } });
    assert.equal(await source.validate(), 'DOCS / Docs home');
    await assert.rejects(stubConfluence('NOPE', { '/space/NOPE?expand=homepage': 404 }).validate(), /Space NOPE not found in Confluence/);
  });
});

test('confluence connect fails on a missing or draft page and on a page from another space', async () => {
  await withEnv(confluenceEnv, async () => {
    await assert.rejects(stubConfluence('DOCS/7', { '/content/7?expand=space': 404 }).validate(), /Page 7 not found in Confluence \(draft pages/);
    const other = stubConfluence('DOCS/8', { '/content/8?expand=space': { title: 'QA page', space: { key: 'QA' } } });
    await assert.rejects(other.validate(), /Page 8 is in space QA, not DOCS/);
  });
});

test('notion connect checks the page and returns its title', async () => {
  const page = { properties: { title: { type: 'title', title: [{ plain_text: 'Product ' }, { plain_text: 'docs' }] } } };
  assert.equal(await stubNotion(page).validate(), 'Product docs');
  assert.equal(await stubNotion({ properties: {} }).validate(), '1f2e3d4c5b6a79881726354453627180');
});

test('notion connect fails on a page that is not shared, archived or behind a bad token', async () => {
  await assert.rejects(stubNotion('object_not_found').validate(), /not found: check the id and share the page with the integration/);
  await assert.rejects(stubNotion({ archived: true }).validate(), /archived or in trash/);
  await assert.rejects(stubNotion({ in_trash: true }).validate(), /archived or in trash/);
  await assert.rejects(stubNotion('unauthorized').validate(), /Notion unauthorized/);
});

test('notion connect reports a missing token', async () => {
  await withEnv({ NOTION_TOKEN: undefined }, async () => {
    await assert.rejects(Sources.parse('notion:1f2e3d4c5b6a79881726354453627180').validate(), /Missing environment variable\(s\): NOTION_TOKEN/);
  });
});

test('testomatio destination takes a project slug', () => {
  assert.equal(Transports.create('testomatio:shop').project, 'shop');
  assert.throws(() => Transports.create('testomatio:shop/x'), /Use testomatio:<project_slug>/);
});

test('testomatio push creates a global text requirement per page and remembers its id', async (t) => {
  const cwd = testomatioProject(t);
  const testomatio = stubTestomatio();
  await withEnv(testomatioEnv, () => testomatio.push(join(cwd, 'requirements'), {}));
  assert.deepEqual(testomatio.calls, [['POST /requirements', { title: 'Checkout', source_type: 'text', global: true, description: checkoutBody }]]);
  assert.deepEqual(JSON.parse(readFileSync(join(cwd, '.requirementbot', 'testomatio-pages.json'), 'utf8')), { shop: { 'checkout.md': 'a1b2c3d4' } });
});

test('testomatio push updates the requirement by its remembered id', async (t) => {
  const cwd = testomatioProject(t, { 'checkout.md': 'a1b2c3d4' });
  const testomatio = stubTestomatio();
  await withEnv(testomatioEnv, () => testomatio.push(join(cwd, 'requirements'), {}));
  assert.deepEqual(testomatio.calls, [['PATCH /requirements/a1b2c3d4', { title: 'Checkout', global: true, description: checkoutBody }]]);
});

test('testomatio does not support pull', async () => {
  await assert.rejects(Transports.create('testomatio:shop').pull('requirements', {}), /Pull from testomatio is not supported/);
});

test('testomatio reports all missing env vars at once', async () => {
  await withEnv({ TESTOMATIO_URL: undefined, TESTOMATIO_API_TOKEN: undefined }, async () => {
    assert.throws(() => Transports.create('testomatio:shop').api('/requirements'), /TESTOMATIO_URL, TESTOMATIO_API_TOKEN/);
  });
});
