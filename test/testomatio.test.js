import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { Transports } from '../src/transports/index.js';
import { RequirementFolder, TestomatioTransport } from '../src/transports/testomatio.js';

const long = (text) => `${text}\n\n${'The user can do this and that. '.repeat(20)}`;

let cwd;
let previousCwd;

beforeEach(() => {
  previousCwd = process.cwd();
  cwd = mkdtempSync(join(tmpdir(), 'requirementbot-testomatio-'));
  process.chdir(cwd);
  process.env.TESTOMATIO_PROJECT_TOKEN = 'testomat_token';
});

afterEach(() => {
  process.chdir(previousCwd);
  rmSync(cwd, { recursive: true, force: true });
  delete process.env.TESTOMATIO_PROJECT_TOKEN;
});

function write(files) {
  for (const [path, content] of Object.entries(files)) {
    const file = join(cwd, 'requirements', path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, content);
  }
}

/** A transport whose API keeps requirements in memory and records every request. */
function stubTestomatio(requirements = []) {
  const transport = new TestomatioTransport('my-project');
  transport.requests = [];
  transport.store = requirements;
  transport.api = async (path, { method = 'GET', json } = {}) => {
    transport.requests.push({ method, path, json });
    if (method === 'GET') return { data: transport.store, meta: { has_more: false } };
    if (method === 'POST') {
      const created = { id: `req${transport.store.length + 1}`, source_key: json.title, ...json };
      transport.store.push(created);
      return { data: created };
    }
    const existing = transport.store.find((r) => path.endsWith(`/${r.id}`));
    Object.assign(existing, json);
    return { data: existing };
  };
  return transport;
}

test('testomatio destination takes the project id, or TESTOMATIO_PROJECT_ID', () => {
  assert.equal(Transports.create('testomatio:my-project').projectId, 'my-project');
  process.env.TESTOMATIO_PROJECT_ID = 'from-env';
  try {
    assert.equal(Transports.create('testomatio').projectId, 'from-env');
  } finally {
    delete process.env.TESTOMATIO_PROJECT_ID;
  }
  assert.throws(() => Transports.create('testomatio:a/b'), /testomatio:<project-id>/);
});

test('each folder with pages becomes one requirement with a readable name', () => {
  write({
    'expected/users/user-account.md': '# Account\n',
    'expected/users/user-registration.md': '# Registration\n',
    'expected/users/README.md': '# Users\n',
    'expected/workspace/README.md': '# Workspace index\n',
    'expected/workspace/users/invite.md': '# Invite\n',
    'expected/workspace/.catalog/index.md': '# hidden\n',
  });
  const folders = RequirementFolder.read(join(cwd, 'requirements'), 'expected');
  assert.deepEqual(folders.map((f) => f.title), ['Users', 'Workspace Users']);
  assert.deepEqual(folders[0].files.map((f) => f.path), ['expected/users/README.md', 'expected/users/user-account.md', 'expected/users/user-registration.md']);
});

test('titles read as names: no layout folders, README spelling when it is the same name', () => {
  const title = (path) => new RequirementFolder({ side: 'expected', path, files: [] }).title;
  assert.equal(title('features/project/runs'), 'Project Runs');
  assert.equal(title('features/project-runs'), 'Project Runs');
  assert.equal(title('features/inputs-and-functions'), 'Inputs And Functions');
  assert.equal(title('features/e2e-tests'), 'E2e Tests');
  assert.equal(title('docs/features/project_runs'), 'Docs Project Runs');
  assert.equal(title('docs/features'), 'Docs Features');
  assert.equal(title('features'), 'Features');
  assert.equal(title('mismatches/docs'), 'Docs Mismatches');
  assert.equal(title('docs/mismatches'), 'Docs Mismatches');
  assert.equal(title(''), 'Expected');
  assert.equal(RequirementFolder.nameOf('github', 'GitHub'), 'GitHub');
  assert.equal(RequirementFolder.nameOf('import-export', 'Import & export'), 'Import & Export');
  assert.equal(RequirementFolder.nameOf('check-tests', '`check-tests`'), 'Check Tests');

  write({
    'expected/features/ci-cd/README.md': '# CI/CD\n',
    'expected/features/ci-cd/api-tokens/README.md': '# API tokens\n',
    'expected/features/ci-cd/api-tokens/create.md': '# Create\n',
    'expected/features/runs/README.md': '# Everything about running tests\n',
    'expected/features/runs/launch.md': '# Launch\n',
  });
  const folders = RequirementFolder.read(join(cwd, 'requirements'), 'expected');
  assert.deepEqual(folders.map((f) => f.title), ['CI/CD API Tokens', 'Runs']);
});

test('the description splits back into the same files', () => {
  const folder = new RequirementFolder({ side: 'actual', path: 'shop/checkout', files: [
    { path: 'actual/shop/checkout/README.md', content: '# Checkout\n\nIntro\n' },
    { path: 'actual/shop/checkout/save-card.md', content: '# Save card\n\n- saves the card\n' },
  ] });
  assert.equal(folder.title, 'Shop Checkout');
  assert.deepEqual(RequirementFolder.parse(folder.description), folder.files);
  assert.deepEqual(RequirementFolder.sides(folder.description), ['actual']);
});

test('push creates, then updates only changed folders, and skips short ones', async () => {
  write({
    'expected/users/account.md': long('# Account'),
    'expected/billing/invoice.md': '# Invoice\n\nToo short.\n',
    'actual/repo/features/login.md': long('# Login'),
  });
  const transport = stubTestomatio();
  const root = join(cwd, 'requirements');
  await transport.push(root, {});
  const posts = transport.requests.filter((r) => r.method === 'POST');
  assert.deepEqual(posts.map((r) => r.json.title), ['Users']);
  assert.equal(posts[0].json.source_type, 'text');

  transport.requests = [];
  await transport.push(root, {});
  assert.equal(transport.requests.filter((r) => r.method !== 'GET').length, 0);

  write({ 'expected/users/account.md': long('# Account v2') });
  await transport.push(root, {});
  const patch = transport.requests.find((r) => r.method === 'PATCH');
  assert.equal(patch.path, '/requirements/req1');
  assert.match(patch.json.description, /Account v2/);
});

test('push renames a requirement that still has its path as title, and keeps a title changed by hand', async () => {
  write({ 'expected/features/project/runs/launch.md': long('# Launch') });
  const root = join(cwd, 'requirements');
  const [folder] = RequirementFolder.read(root, 'expected');
  const transport = stubTestomatio([{ id: 'abc12345', title: 'features-project-runs', source_key: 'features-project-runs', description: folder.description }]);
  mkdirSync(join(cwd, '.requirementbot'));
  writeFileSync(join(cwd, '.requirementbot/testomatio-pages.json'), JSON.stringify({ 'my-project': { [folder.key]: { id: 'abc12345', hash: folder.hash } } }));
  const changes = () => transport.requests.filter((r) => r.method !== 'GET');

  await transport.push(root, { dryRun: true });
  assert.deepEqual(changes(), []);
  await transport.push(root, {});
  assert.deepEqual(changes(), [{ method: 'PATCH', path: '/requirements/abc12345', json: { title: 'Project Runs' } }]);

  transport.requests = [];
  await transport.push(root, {});
  assert.deepEqual(changes(), []);

  transport.store[0].title = 'Test runs';
  write({ 'expected/features/project/runs/launch.md': long('# Launch v2') });
  await transport.push(root, {});
  assert.deepEqual(changes().map((r) => Object.keys(r.json)), [['description']]);
});

test('push finds a requirement by its page markers when no id is remembered', async () => {
  write({ 'expected/features/project/runs/launch.md': long('# Launch') });
  const root = join(cwd, 'requirements');
  const [folder] = RequirementFolder.read(root, 'expected');
  const transport = stubTestomatio([{ id: 'abc12345', title: 'Renamed by hand', source_key: 'Something', description: folder.description }]);
  await transport.push(root, {});
  assert.deepEqual(transport.requests.filter((r) => r.method !== 'GET').map((r) => `${r.method} ${r.path}`), ['PATCH /requirements/abc12345']);
  assert.equal(transport.store[0].title, 'Renamed by hand');
});

test('push never overwrites a requirement a person wrote under the same name', async () => {
  write({ 'expected/features/project/runs/launch.md': long('# Launch') });
  const transport = stubTestomatio([{ id: 'abc12345', title: 'Project Runs', source_key: 'Project Runs', description: 'Written by hand' }]);
  await transport.push(join(cwd, 'requirements'), {});
  assert.equal(transport.requests.filter((r) => r.method !== 'GET').length, 0);
});

test('push --actual adopts an existing requirement with the same path title', async () => {
  write({ 'actual/repo/features/login.md': long('# Login') });
  const transport = stubTestomatio([{ id: 'abc12345', title: 'repo-features', source_key: 'repo-features', description: 'old' }]);
  await transport.push(join(cwd, 'requirements'), { actual: true });
  assert.deepEqual(transport.requests.filter((r) => r.method !== 'GET').map((r) => `${r.method} ${r.path}`), ['PATCH /requirements/abc12345']);
});

test('push never overwrites a requirement that holds the other side', async () => {
  write({ 'actual/users/account.md': long('# Account') });
  const other = new RequirementFolder({ side: 'expected', path: 'users', files: [{ path: 'expected/users/account.md', content: long('# Account') }] });
  const transport = stubTestomatio([{ id: 'abc12345', title: 'users', source_key: 'users', description: other.description }]);
  await transport.push(join(cwd, 'requirements'), { actual: true });
  assert.equal(transport.requests.filter((r) => r.method !== 'GET').length, 0);

  Object.assign(transport.store[0], { title: 'Users', source_key: 'Users' });
  await transport.push(join(cwd, 'requirements'), { actual: true });
  assert.equal(transport.requests.filter((r) => r.method !== 'GET').length, 0);
});

test('pull writes the chosen side and keeps local files it does not know', async () => {
  const expected = new RequirementFolder({ side: 'expected', path: 'users', files: [{ path: 'expected/users/account.md', content: '# Account\n' }] });
  const actual = new RequirementFolder({ side: 'actual', path: 'repo', files: [{ path: 'actual/repo/login.md', content: '# Login\n' }] });
  write({ 'expected/users/.source/raw.md': 'raw\n' });
  const transport = stubTestomatio([
    { id: 'a', title: 'users', description: expected.description },
    { id: 'b', title: 'repo', description: actual.description },
    { id: 'c', title: 'Written in Testomat.io', description: 'Some text' },
    { id: 'd', title: 'evil', description: '<!-- requirementbot: expected/../../etc/x.md -->\n\nhi' },
  ]);
  const root = join(cwd, 'requirements');
  await transport.pull(root, {});
  assert.equal(readFileSync(join(root, 'expected/users/account.md'), 'utf8'), '# Account\n');
  assert.equal(readFileSync(join(root, 'expected/testomatio/written-in-testomatio.md'), 'utf8'), '# Written in Testomat.io\n\nSome text\n');
  assert.ok(existsSync(join(root, 'expected/users/.source/raw.md')));
  assert.ok(!existsSync(join(root, 'actual')));
  assert.ok(!existsSync(join(cwd, 'etc')));

  await transport.pull(root, { actual: true });
  assert.equal(readFileSync(join(root, 'actual/repo/login.md'), 'utf8'), '# Login\n');
});
