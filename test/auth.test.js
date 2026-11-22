import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { after, test } from 'node:test';
import { Auth, TerminalInteraction } from '../src/agent/auth.js';

const home = mkdtempSync(join(tmpdir(), 'requirementbot-auth-'));
process.env.REQUIREMENTBOT_HOME = home;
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

const options = [{ id: 'anthropic', label: 'Anthropic' }, { id: 'openai', label: 'OpenAI' }];

test('select accepts a number, an id, or Enter for the first option', async () => {
  assert.equal(await terminal(['2']).interaction.prompt({ type: 'select', message: 'Provider:', options }), 'openai');
  assert.equal(await terminal(['anthropic']).interaction.prompt({ type: 'select', message: 'Provider:', options }), 'anthropic');
  assert.equal(await terminal(['']).interaction.prompt({ type: 'select', message: 'Provider:', options }), 'anthropic');
  await assert.rejects(terminal(['7']).interaction.prompt({ type: 'select', message: 'Provider:', options }), /Invalid choice/);
});

test('secret prompts return the trimmed answer and reject an empty one', async () => {
  assert.equal(await terminal(['  sk-test-123 ']).interaction.prompt({ type: 'secret', message: 'API key:' }), 'sk-test-123');
  await assert.rejects(terminal(['']).interaction.prompt({ type: 'secret', message: 'API key:' }), /no value entered/);
});

test('a pending prompt rejects when its signal aborts', async () => {
  const controller = new AbortController();
  const pending = terminal([]).interaction.prompt({ type: 'secret', message: 'API key:', signal: controller.signal });
  controller.abort();
  await assert.rejects(pending, /aborted/);
});

test('prompt survives the object spread pi applies to the interaction', async () => {
  const t = terminal(['2']);
  const copy = { ...t.interaction, signal: new AbortController().signal };
  assert.equal(await copy.prompt({ type: 'select', message: 'Provider:', options }), 'openai');
});

test('providers are the ones that accept an API key', async () => {
  const auth = await Auth.create();
  const providers = auth.providers();
  assert.ok(providers.some((p) => p.id === 'anthropic'));
  assert.ok(!providers.some((p) => p.id === 'openai-codex'), 'subscription-only providers are not listed');
});

test('login asks for the provider when omitted and stores an API key', async () => {
  const calls = [];
  const runtime = {
    getProviders: () => [
      { id: 'anthropic', auth: { apiKey: { name: 'Anthropic', login: true }, oauth: { name: 'Anthropic (Claude Pro/Max)' } } },
      { id: 'openai-codex', auth: { oauth: { name: 'ChatGPT', isSubscription: true } } },
      { id: 'openrouter', auth: { apiKey: { name: 'OpenRouter', login: true } } },
    ],
    login: async (...args) => { calls.push(args); },
  };
  const auth = new Auth(runtime);
  const provider = await auth.login(undefined, terminal(['1']).interaction);
  assert.equal(provider.id, 'anthropic');
  assert.equal(calls[0][0], 'anthropic');
  assert.equal(calls[0][1], 'api_key');
  await assert.rejects(auth.login('openai-codex', terminal([]).interaction), /Choose one of: anthropic, openrouter/);
});

test('models signed in with OAuth are not available', async () => {
  const runtime = {
    getAvailable: async () => [{ provider: 'anthropic', id: 'a' }, { provider: 'github-copilot', id: 'b' }],
    isUsingOAuth: (provider) => provider === 'github-copilot',
  };
  assert.deepEqual((await Auth.available(runtime)).map((m) => m.provider), ['anthropic']);
});

test('logout fails clearly when nothing is stored', async () => {
  const auth = await Auth.create();
  assert.deepEqual(await auth.credentials(), []);
  await assert.rejects(auth.logout('anthropic'), /No stored credential for "anthropic"/);
});
