import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { after, test } from 'node:test';
import { Auth, TerminalInteraction } from '../src/agent/auth.js';

const home = mkdtempSync(join(tmpdir(), 'requirementbot-auth-'));
process.env.REQUIREMENTBOT_HOME = home;
process.env.PI_CODING_AGENT_DIR = join(home, 'pi');
after(() => rmSync(home, { recursive: true, force: true }));

/** A terminal that answers prompts with `lines`, one per question. */
function terminal(lines, options = {}) {
  const input = new PassThrough();
  const output = new PassThrough();
  let text = '';
  output.on('data', (chunk) => { text += chunk; });
  const interaction = new TerminalInteraction({ input, output, browser: false, ...options });
  const ask = interaction.ask.bind(interaction);
  interaction.ask = (question, opts) => {
    const answer = ask(question, opts);
    if (lines.length) setImmediate(() => input.write(`${lines.shift()}\n`));
    return answer;
  };
  return { interaction, output: () => text };
}

const options = [{ id: 'browser', label: 'Browser login' }, { id: 'copy_code', label: 'Copy code login' }];

test('select accepts a number, an id, or Enter for the first option', async () => {
  assert.equal(await terminal(['2']).interaction.prompt({ type: 'select', message: 'Method:', options }), 'copy_code');
  assert.equal(await terminal(['browser']).interaction.prompt({ type: 'select', message: 'Method:', options }), 'browser');
  assert.equal(await terminal(['']).interaction.prompt({ type: 'select', message: 'Method:', options }), 'browser');
  await assert.rejects(terminal(['7']).interaction.prompt({ type: 'select', message: 'Method:', options }), /Invalid choice/);
});

test('text, secret and manual-code prompts return the trimmed answer', async () => {
  assert.equal(await terminal(['  code#state ']).interaction.prompt({ type: 'manual_code', message: 'Paste code:' }), 'code#state');
  const t = terminal(['sk-test-123']);
  assert.equal(await t.interaction.prompt({ type: 'secret', message: 'API key:' }), 'sk-test-123');
  assert.equal(await terminal(['']).interaction.prompt({ type: 'manual_code', message: 'Paste code:' }), '');
  await assert.rejects(terminal(['']).interaction.prompt({ type: 'text', message: 'Name:' }), /no value entered/);
});

test('a URL placeholder is not printed, so nobody opens the bare callback address', async () => {
  const t = terminal(['code']);
  await t.interaction.prompt({ type: 'manual_code', message: 'Paste the redirect URL:', placeholder: 'http://127.0.0.1:1455/auth/callback' });
  assert.doesNotMatch(t.output(), /127\.0\.0\.1:1455/);
  const plain = terminal(['abc#def']);
  await plain.interaction.prompt({ type: 'manual_code', message: 'Paste the code:', placeholder: 'code#state' });
  assert.match(plain.output(), /code#state/);
});

test('a pending prompt rejects when its signal aborts (OAuth callback won the race)', async () => {
  const controller = new AbortController();
  const pending = terminal([]).interaction.prompt({ type: 'manual_code', message: 'Paste code:', signal: controller.signal });
  controller.abort();
  await assert.rejects(pending, /aborted/);
});

test('prompt and notify survive the object spread pi applies to the interaction', async () => {
  const t = terminal(['2']);
  const copy = { ...t.interaction, signal: new AbortController().signal };
  assert.equal(await copy.prompt({ type: 'select', message: 'Method:', options }), 'copy_code');
  copy.notify({ type: 'auth_url', url: 'https://example.test/auth' });
  assert.match(t.output(), /example\.test\/auth/);
});

test('auth_url and device_code events print what the user needs', () => {
  const t = terminal([]);
  t.interaction.notify({ type: 'auth_url', url: 'https://claude.ai/oauth/authorize?x=1', instructions: 'Sign in:' });
  t.interaction.notify({ type: 'device_code', userCode: 'ABCD-1234', verificationUri: 'https://github.com/login/device' });
  assert.match(t.output(), /claude\.ai\/oauth\/authorize\?x=1/);
  assert.match(t.output(), /ABCD-1234/);
});

test('subscription providers include Claude Pro/Max, listed before other OAuth providers', async () => {
  const auth = await Auth.create();
  const providers = auth.providers('oauth');
  const anthropic = providers.find((p) => p.id === 'anthropic');
  assert.deepEqual(anthropic, { id: 'anthropic', label: 'Anthropic (Claude Pro/Max)', subscription: true });
  const firstPlain = providers.findIndex((p) => !p.subscription);
  assert.ok(firstPlain === -1 || providers.slice(firstPlain).every((p) => !p.subscription));
  assert.ok(auth.providers('api_key').some((p) => p.id === 'anthropic'));
});

test('login asks for the provider when omitted and passes the flow to pi', async () => {
  const calls = [];
  const runtime = {
    getProviders: () => [
      { id: 'anthropic', auth: { oauth: { name: 'Anthropic (Claude Pro/Max)', isSubscription: true } } },
      { id: 'openrouter', auth: { oauth: { name: 'OpenRouter OAuth' } } },
    ],
    login: async (...args) => { calls.push(args); },
  };
  const auth = new Auth(runtime);
  const { interaction } = terminal(['1']);
  const provider = await auth.login(undefined, 'oauth', interaction);
  assert.equal(provider.id, 'anthropic');
  assert.equal(calls[0][0], 'anthropic');
  assert.equal(calls[0][1], 'oauth');
  await assert.rejects(auth.login('openai', 'oauth', interaction), /Choose one of: anthropic, openrouter/);
});

test('login gives pi its own device id and the app name (needed by Sign in with ChatGPT)', async () => {
  const calls = [];
  const runtime = {
    getProviders: () => [{ id: 'openai', auth: { oauth: { name: 'OpenAI (ChatGPT subscription)', isSubscription: true } } }],
    login: async (...args) => { calls.push(args); },
  };
  await new Auth(runtime).login('chatgpt', 'oauth', terminal([]).interaction);
  const [id, , , options] = calls[0];
  assert.equal(id, 'openai');
  assert.equal(options.agentName, 'requirementbot');
  const deviceId = options.getDeviceId();
  assert.match(deviceId, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[0-9a-f]{4}-[0-9a-f]{12}$/);
  assert.equal(await Auth.deviceId(), deviceId, 'same id on the next login');
});

test('logout fails clearly when nothing is stored', async () => {
  const auth = await Auth.create();
  assert.deepEqual(await auth.credentials(), []);
  await assert.rejects(auth.logout('anthropic'), /No stored credential for "anthropic"/);
});

test('credentials are pi\'s auth.json', () => {
  assert.equal(Auth.path(), join(home, 'pi', 'auth.json'));
});
