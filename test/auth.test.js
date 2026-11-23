import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import { getAgentDir } from '@earendil-works/pi-coding-agent';
import { Auth } from '../src/agent/auth.js';

test('credentials are read from pi\'s auth.json', () => {
  assert.equal(Auth.path(), join(getAgentDir(), 'auth.json'));
});
