import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { Auth } from '../src/agent/auth.js';
import { CursorAgent, expandEnv } from '../src/agent/cursor-agent.js';
import { Login } from '../src/commands/login.js';

const home = mkdtempSync(join(tmpdir(), 'requirementbot-cursor-'));
process.env.REQUIREMENTBOT_HOME = home;
delete process.env.CURSOR_API_KEY;
after(() => rmSync(home, { recursive: true, force: true }));

test('cursor/<model> and bare cursor select the Cursor engine', () => {
  assert.ok(CursorAgent.handles('cursor/composer-2'));
  assert.ok(CursorAgent.handles('cursor'));
  assert.ok(!CursorAgent.handles('anthropic/claude-sonnet-5-5'));
  assert.ok(!CursorAgent.handles('cursorish/x'));
  assert.ok(!CursorAgent.handles(undefined));
});

test('model choice: named model must exist; bare cursor prefers the newest composer', () => {
  const available = ['auto', 'claude-sonnet-5', 'composer-2', 'composer-2.5', 'gpt-6'];
  assert.equal(CursorAgent.pickModel('cursor/gpt-6', available), 'gpt-6');
  assert.throws(() => CursorAgent.pickModel('cursor/nope', available), /Unknown Cursor model "nope"/);
  assert.equal(CursorAgent.pickModel('cursor', available), 'composer-2.5');
  assert.equal(CursorAgent.pickModel(undefined, ['gpt-6', 'claude-sonnet-5']), 'claude-sonnet-5');
  assert.equal(CursorAgent.pickModel('cursor', ['gpt-6']), 'gpt-6');
  assert.throws(() => CursorAgent.pickModel('cursor', []), /no models/);
});

test('API key comes from CURSOR_API_KEY, else from an unexpired stored login', async () => {
  assert.equal(await CursorAgent.apiKey(), undefined);
  const store = CursorAgent.store();
  assert.equal(store.path, join(home, 'agent', 'cursor-auth.json'));
  const saved = { version: 1, backendUrl: 'https://api2.cursor.sh', apiKey: 'key_stored', createdAtMs: Date.now() };
  await store.save({ ...saved, apiKeyExpiresAtMs: Date.now() - 1000 });
  assert.equal(await CursorAgent.apiKey(), undefined, 'expired key is ignored');
  await store.save({ ...saved, apiKeyExpiresAtMs: Date.now() + 60_000 });
  assert.equal(await CursorAgent.apiKey(), 'key_stored');
  process.env.CURSOR_API_KEY = 'key_env';
  try {
    assert.equal(await CursorAgent.apiKey(), 'key_env');
  } finally {
    delete process.env.CURSOR_API_KEY;
    await store.clear();
  }
});

test('the first message carries the system prompt, bundled skills with paths, and mdq', () => {
  const preamble = new CursorAgent({ cwd: process.cwd() }).preamble();
  assert.match(preamble, /You are requirementbot by Testomat\.io/);
  assert.match(preamble, /- requirements-from-code: .+ \(\/.+\/skills\/requirements-from-code\/SKILL\.md\)/);
  assert.match(preamble, /mdq/);
  for (const skill of CursorAgent.skills()) assert.ok(skill.name && skill.description, skill.path);
});

test('MCP config strings get environment values', () => {
  process.env.RB_TEST_TOKEN = 'secret';
  const config = { command: 'npx', args: ['-y', 'x'], env: { TOKEN: '${RB_TEST_TOKEN}', MISSING: '$RB_NOT_SET' }, port: 3 };
  assert.deepEqual(expandEnv(config), { command: 'npx', args: ['-y', 'x'], env: { TOKEN: 'secret', MISSING: '' }, port: 3 });
});

/** A fake @cursor/sdk agent whose runs replay `events` and finish with `result`. */
function fakeSdkAgent(results) {
  const sent = [];
  return {
    sent,
    async send(text) {
      sent.push(text);
      const { events = [], result } = results.shift();
      return {
        async *stream() { yield* events; },
        wait: async () => result,
        cancel: async () => {},
      };
    },
  };
}

test('a turn prints tool calls and returns the final text; a failed run throws', async () => {
  const agent = new CursorAgent({ cwd: process.cwd(), quiet: false });
  const printed = [];
  agent.printTool = (event) => printed.push(`${event.toolName} ${event.args.path || ''}`.trim());
  const sdk = fakeSdkAgent([
    {
      events: [
        { type: 'tool_call', name: 'read', status: 'running', args: { path: 'src/cli.js' } },
        { type: 'tool_call', name: 'read', status: 'completed' },
        { type: 'assistant', message: { content: [{ type: 'text', text: 'done' }] } },
      ],
      result: { status: 'finished', result: 'Wrote 3 pages' },
    },
    { result: { status: 'error', error: { message: 'usage limit reached' } } },
  ]);
  assert.equal(await agent.turn(sdk, 'hello', () => {}), 'Wrote 3 pages');
  assert.deepEqual(printed, ['read src/cli.js']);
  await assert.rejects(agent.turn(sdk, 'again', () => {}), /Cursor run error: usage limit reached/);
});

test('SDK console logs go to stderr when verbose, nowhere otherwise, and console is restored', () => {
  const original = console.log;
  let written = '';
  const stream = { write: (text) => { written += text; } };
  const restore = CursorAgent.redirectConsole(true, stream);
  console.info('INFO  LocalCursorRulesService load completed');
  restore();
  assert.match(written, /LocalCursorRulesService/);
  assert.equal(console.log, original);
  written = '';
  const restoreQuiet = CursorAgent.redirectConsole(false, stream);
  console.log('hidden');
  restoreQuiet();
  assert.equal(written, '');
});

test('login offers Cursor among the subscriptions; codex and chatgpt map to the OpenAI sign-ins', async () => {
  const auth = await Auth.create();
  const { options } = Login.providerPrompt(auth);
  const ids = options.map((o) => o.id);
  assert.ok(ids.includes('cursor'));
  assert.ok(options.slice(0, ids.indexOf('cursor') + 1).every((o) => o.description === 'subscription'));
  assert.equal(Auth.ALIASES.codex, 'openai-codex');
  assert.equal(Auth.ALIASES.chatgpt, 'openai');
  for (const alias of ['codex', 'chatgpt']) assert.ok(auth.providers('oauth').some((p) => p.id === Auth.ALIASES[alias]), alias);
});
