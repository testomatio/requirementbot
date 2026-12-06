import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Agent, ModelRejected } from '../src/agent/agent.js';

const model = (provider, id) => ({ provider, id });

test('candidates: preferred families newest first, then everything else', () => {
  const available = [
    model('openrouter', 'meta/llama'),
    model('openai', 'gpt-6-luna'),
    model('anthropic', 'claude-sonnet-5'),
    model('openai', 'gpt-6.1-sol'),
    model('anthropic', 'claude-sonnet-5-5'),
  ];
  assert.deepEqual(Agent.candidates(available).map((m) => `${m.provider}/${m.id}`), [
    'anthropic/claude-sonnet-5-5',
    'anthropic/claude-sonnet-5',
    'openai/gpt-6.1-sol',
    'openai/gpt-6-luna',
    'openrouter/meta/llama',
  ]);
});

test('a refusal naming the model skips that model; any other skips the provider', () => {
  const access = new ModelRejected('openai', 'gpt-6.1-sol', "The 'gpt-6.1-sol' model is not available for this organization.");
  assert.ok(access.covers(model('openai', 'gpt-6.1-sol')));
  assert.ok(!access.covers(model('openai', 'gpt-6-luna')));
  const billing = new ModelRejected('anthropic', 'claude-sonnet-5-5', '400 Your credit balance is too low');
  assert.ok(billing.covers(model('anthropic', 'claude-sonnet-5')));
  assert.ok(!billing.covers(model('openai', 'gpt-6-luna')));
});

test('refusal warnings show the provider message, not raw JSON', () => {
  const anthropic = '400 {"type":"error","error":{"type":"invalid_request_error","message":"Your credit balance is too low to access the Anthropic API."}}';
  assert.equal(ModelRejected.summary(anthropic), 'Your credit balance is too low to access the Anthropic API');
  assert.equal(ModelRejected.summary("The 'gpt-6-sol' model is not supported."), "The 'gpt-6-sol' model is not supported");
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
      new ModelRejected('anthropic', 'claude-sonnet-5-5', 'credit balance is too low'),
      new ModelRejected('openai', 'gpt-6.1-sol', "'gpt-6.1-sol' model is not supported"),
    ]);
    assert.equal(await agent.run('hi'), 'answer');
    assert.deepEqual(agent.seen, [0, 1, 2], 'each retry skips everything refused so far');
  } finally {
    process.stderr.write = stderr;
  }
});

test('a model named with -m is never swapped, and other errors are not retried', async () => {
  const named = scripted({ model: 'openai/gpt-6.1-sol' }, [new ModelRejected('openai', 'gpt-6.1-sol', 'not supported')]);
  await assert.rejects(named.run('hi'), /not supported/);
  assert.deepEqual(named.seen, [0]);
  const broken = scripted({}, [new Error('disk full')]);
  await assert.rejects(broken.run('hi'), /disk full/);
  assert.deepEqual(broken.seen, [0]);
});

test('Langfuse tracing loads only when both keys are set', () => {
  const names = (env) => Agent.extensionPaths(env).map((path) => path.split('node_modules/').pop());
  assert.deepEqual(names({}), ['pi-subagents']);
  assert.deepEqual(names({ LANGFUSE_PUBLIC_KEY: 'pk' }), ['pi-subagents']);
  assert.deepEqual(names({ LANGFUSE_PUBLIC_KEY: 'pk', LANGFUSE_SECRET_KEY: 'sk' }), ['pi-subagents', '@langfuse/pi-observability-plugin']);
});

test('--prompt or REQUIREMENTBOT_PROMPT joins the system prompt', () => {
  delete process.env.REQUIREMENTBOT_PROMPT;
  assert.equal(Agent.systemPrompts().length, 1);
  assert.ok(Agent.systemPrompts('Use only feature issues.')[1].endsWith('Use only feature issues.'));
  process.env.REQUIREMENTBOT_PROMPT = '  Skip bugs.  ';
  const fromEnv = Agent.systemPrompts();
  const fromOption = Agent.systemPrompts('Use only feature issues.');
  delete process.env.REQUIREMENTBOT_PROMPT;
  assert.ok(fromEnv[1].endsWith('Skip bugs.'));
  assert.ok(fromOption[1].endsWith('Use only feature issues.'));
});
