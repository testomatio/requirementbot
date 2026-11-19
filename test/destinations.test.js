import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Config } from '../src/config.js';
import { GitHub } from '../src/github.js';
import { JiraSource } from '../src/sources/jira.js';
import { Sources } from '../src/sources/index.js';
import { Transports } from '../src/transports/index.js';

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
