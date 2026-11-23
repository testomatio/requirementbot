import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Auth } from '../src/agent/auth.js';

test('models signed in with OAuth are not available', async () => {
  const runtime = {
    getAvailable: async () => [{ provider: 'anthropic', id: 'a' }, { provider: 'github-copilot', id: 'b' }],
    isUsingOAuth: (provider) => provider === 'github-copilot',
  };
  assert.deepEqual((await Auth.available(runtime)).map((m) => m.provider), ['anthropic']);
});
