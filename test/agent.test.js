import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Agent, ModelRejected } from '../src/agent/agent.js';

const model = (provider, id) => ({ provider, id });

test('candidates: preferred families newest first, then everything else', () => {
  const available = [
    model('openrouter', 'meta/llama'),
    model('openai-codex', 'gpt-6-luna'),
    model('anthropic', 'claude-sonnet-5'),
    model('openai-codex', 'gpt-6.1-sol'),
    model('anthropic', 'claude-sonnet-5-5'),
  ];
  assert.deepEqual(Agent.candidates(available).map((m) => `${m.provider}/${m.id}`), [
    'anthropic/claude-sonnet-5-5',
    'anthropic/claude-sonnet-5',
    'openai-codex/gpt-6.1-sol',
    'openai-codex/gpt-6-luna',
    'openrouter/meta/llama',
  ]);
});

test('a refusal naming the model skips that model; any other skips the provider', () => {
  const plan = new ModelRejected('openai-codex', 'gpt-6.1-sol', "Codex error: The 'gpt-6.1-sol' model is not supported when using Codex with a ChatGPT account.");
  assert.ok(plan.covers(model('openai-codex', 'gpt-6.1-sol')));
  assert.ok(!plan.covers(model('openai-codex', 'gpt-6-luna')));
  const billing = new ModelRejected('anthropic', 'claude-sonnet-5-5', '400 Third-party apps now draw from your extra usage');
  assert.ok(billing.covers(model('anthropic', 'claude-sonnet-5')));
  assert.ok(!billing.covers(model('openai-codex', 'gpt-6-luna')));
});

test('refusal warnings show the provider message, not raw JSON', () => {
  const anthropic = '400 {"type":"error","error":{"type":"invalid_request_error","message":"Third-party apps now draw from your extra usage, not your plan limits. Add more at claude.ai/settings/usage and keep going."}}';
  assert.equal(ModelRejected.summary(anthropic), 'Third-party apps now draw from your extra usage, not your plan limits. Add more at claude.ai/settings/usage and keep going');
  assert.equal(ModelRejected.summary("Codex error: The 'gpt-6-sol' model is not supported."), "Codex error: The 'gpt-6-sol' model is not supported");
});

/** An Agent whose runs fail with the given refusals in order, then succeed. */
function scripted(options, refusals) {
  const agent = new Agent({ cwd: process.cwd(), quiet: true, ...options });
  agent.seen = [];
  agent.runOnce = async (prompt, followUps, rejected) => {
    agent.seen.push(rejected.length);
    const next = refusals.shift();
    if (next) throw next;
    return 'answer';
  };
  return agent;
}

test('an automatically picked model that is refused falls through to the next one', async () => {
  const stderr = process.stderr.write;
  process.stderr.write = () => true;
  try {
    const agent = scripted({}, [
      new ModelRejected('anthropic', 'claude-sonnet-5-5', 'extra usage required'),
      new ModelRejected('openai-codex', 'gpt-6.1-sol', "'gpt-6.1-sol' model is not supported"),
    ]);
    assert.equal(await agent.run('hi'), 'answer');
    assert.deepEqual(agent.seen, [0, 1, 2], 'each retry skips everything refused so far');
  } finally {
    process.stderr.write = stderr;
  }
});

test('a model named with -m is never swapped, and other errors are not retried', async () => {
  const named = scripted({ model: 'openai-codex/gpt-6.1-sol' }, [new ModelRejected('openai-codex', 'gpt-6.1-sol', 'not supported')]);
  await assert.rejects(named.run('hi'), /not supported/);
  assert.deepEqual(named.seen, [0]);
  const broken = scripted({}, [new Error('disk full')]);
  await assert.rejects(broken.run('hi'), /disk full/);
  assert.deepEqual(broken.seen, [0]);
});
