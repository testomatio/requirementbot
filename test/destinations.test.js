import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseRepo } from '../src/sources/github.js';
import { parseJira, withSince } from '../src/sources/jira.js';
import { parseDestination, resolveDestination } from '../src/transports/index.js';

test('git destination keeps the ssh url and splits the branch', () => {
  assert.deepEqual(parseDestination('git:git@github.com:testomatio/doc-map.git#docs'), {
    kind: 'git', target: 'git@github.com:testomatio/doc-map.git#docs', url: 'git@github.com:testomatio/doc-map.git', branch: 'docs',
  });
  assert.equal(parseDestination('git:https://example.com/repo.git').branch, undefined);
});

test('github destination accepts ssh, https and owner/repo', () => {
  assert.equal(parseDestination('github:git@github.com:testomatio/doc-map.git').url, 'git@github.com:testomatio/doc-map.git');
  assert.deepEqual(parseRepo('git@github.com:testomatio/doc-map.git'), { owner: 'testomatio', repo: 'doc-map' });
  assert.deepEqual(parseRepo('https://github.com/testomatio/doc-map'), { owner: 'testomatio', repo: 'doc-map' });
  assert.deepEqual(parseRepo('http://github.com/myorg/mycode/'), { owner: 'myorg', repo: 'mycode' });
  assert.deepEqual(parseRepo('testomatio/doc-map'), { owner: 'testomatio', repo: 'doc-map' });
});

test('confluence destination has a space and optional parent page', () => {
  assert.deepEqual(parseDestination('confluence:QA/123456'), { kind: 'confluence', target: 'QA/123456', space: 'QA', parentId: '123456' });
  assert.equal(parseDestination('confluence:QA').parentId, undefined);
});

test('notion destination extracts the page id from an id or URL', () => {
  const id = '1f2e3d4c5b6a79881726354453627180';
  assert.equal(parseDestination(`notion:${id}`).pageId, id);
  assert.equal(parseDestination(`notion:https://www.notion.so/acme/Requirements-${id}`).pageId, id);
  assert.equal(parseDestination('notion:1f2e3d4c-5b6a-7988-1726-354453627180').pageId, id);
});

test('bare kind reuses the remembered destination', () => {
  const config = { destinations: { notion: '1f2e3d4c5b6a79881726354453627180' } };
  assert.equal(resolveDestination('notion:', config).pageId, '1f2e3d4c5b6a79881726354453627180');
  assert.throws(() => resolveDestination('confluence:', config), /No confluence destination yet/);
  assert.throws(() => parseDestination('dropbox:x'), /Unknown destination/);
});

test('jira target and incremental JQL', () => {
  assert.deepEqual(parseJira('https://acme.atlassian.net/PROJ'), { baseUrl: 'https://acme.atlassian.net', project: 'PROJ' });
  assert.equal(parseJira('https://acme.atlassian.net/jira/software/projects/QA/boards/1').project, 'QA');
  assert.equal(
    withSince('project = QA AND statusCategory = Done ORDER BY created ASC', '2026-10-01T10:00:00Z'),
    '(project = QA AND statusCategory = Done) AND updated >= "2026-10-01" ORDER BY created ASC',
  );
});
