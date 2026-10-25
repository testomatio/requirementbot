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
  assert.deepEqual(github.scope, { state: 'closed', labels: '', limit: 5, comments: false });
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
