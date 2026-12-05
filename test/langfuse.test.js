import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Langfuse } from '../src/agent/langfuse.js';

const KEYS = { LANGFUSE_PUBLIC_KEY: 'pk', LANGFUSE_SECRET_KEY: 'sk', LANGFUSE_BASE_URL: 'http://localhost:3001/' };

test('tracing stays off until both keys are set', () => {
  assert.equal(Langfuse.config({ LANGFUSE_PUBLIC_KEY: 'pk' }), null);
  assert.equal(Langfuse.config({ LANGFUSE_SECRET_KEY: 'sk' }), null);
  assert.equal(Langfuse.extension({}), null);
  assert.equal(Langfuse.config({ LANGFUSE_PUBLIC_KEY: 'pk', LANGFUSE_SECRET_KEY: 'sk' }).baseUrl, 'https://cloud.langfuse.com');
  assert.equal(Langfuse.config(KEYS).baseUrl, 'http://localhost:3001');
});

test('a prompt is one trace: an agent root with its generation and tool under it', async () => {
  const prompt = '<!-- Values: name -->\nBuild product requirements from the issue tracker source **gh**.\n\nMore.';
  const posted = await runOnce(KEYS, prompt);

  assert.equal(posted.url, 'http://localhost:3001/api/public/otel/v1/traces');
  assert.equal(posted.init.headers.authorization, `Basic ${Buffer.from('pk:sk').toString('base64')}`);

  const spans = JSON.parse(posted.init.body).resourceSpans[0].scopeSpans[0].spans;
  const root = spans.find((span) => !span.parentSpanId);
  assert.equal(spans.length, 3);
  assert.equal(root.name, 'Build product requirements from the issue tracker source **gh**.');
  assert.equal(attr(root, 'langfuse.session.id'), 'session-1');
  assert.equal(attr(root, 'langfuse.trace.output'), 'all good');
  for (const type of ['generation', 'tool']) {
    const child = spans.find((span) => attr(span, 'langfuse.observation.type') === type);
    assert.equal(child.parentSpanId, root.spanId, type);
  }
  const tool = spans.find((span) => span.name === 'bash');
  assert.equal(attr(tool, 'langfuse.observation.level'), 'ERROR');
  const generation = spans.find((span) => span.name === 'llm-generation');
  assert.equal(JSON.parse(attr(generation, 'langfuse.observation.usage_details')).total, 30);
});

test('LANGFUSE_SESSION_ID groups the prompts of several commands', async () => {
  const posted = await runOnce({ ...KEYS, LANGFUSE_SESSION_ID: 'pipeline-7' });
  const root = JSON.parse(posted.init.body).resourceSpans[0].scopeSpans[0].spans.find((span) => !span.parentSpanId);
  assert.equal(attr(root, 'langfuse.session.id'), 'pipeline-7');
});

test('long values are cut, not dropped', () => {
  const text = Langfuse.serialize('x'.repeat(100_010));
  assert.ok(text.endsWith('… (10 more)'));
});

async function runOnce(env, prompt = 'Compose the feature pages') {
  const handlers = {};
  Langfuse.extension(env)({ on: (event, fn) => (handlers[event] = fn) });

  let posted;
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    posted = { url, init };
    return { ok: true, status: 200 };
  };

  const ctx = { cwd: '/work', model: { provider: 'openrouter', id: 'some-model' }, sessionManager: { getSessionId: () => 'session-1' } };
  const assistant = {
    role: 'assistant',
    model: 'some-model',
    content: [{ type: 'text', text: 'all good' }],
    usage: { input: 20, output: 10, cacheRead: 0, cacheWrite: 0, totalTokens: 30, cost: { input: 0.01, output: 0.02, cacheRead: 0, cacheWrite: 0, total: 0.03 } },
  };

  try {
    handlers.before_agent_start({ messageType: 'user', prompt }, ctx);
    handlers.context({ messages: [{ role: 'user', content: prompt }] });
    handlers.message_start({ message: assistant });
    handlers.tool_execution_start({ toolCallId: 'call-1', toolName: 'bash', args: { command: 'ls' } });
    handlers.tool_execution_end({ toolCallId: 'call-1', result: 'boom', isError: true });
    handlers.message_end({ message: assistant });
    handlers.agent_end({ messages: [assistant] });
    await handlers.agent_settled({});
  } finally {
    globalThis.fetch = realFetch;
  }
  return posted;
}

function attr(span, key) {
  return span.attributes.find((one) => one.key === key)?.value.stringValue;
}
