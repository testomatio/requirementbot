import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { ModelRuntime } from '@earendil-works/pi-coding-agent';
import { Config } from '../config.js';

/**
 * Model credentials. requirementbot uses provider API keys from the environment; pi also reads
 * `~/.requirementbot/agent/auth.json`. Subscription (OAuth) credentials found there are ignored.
 */
export class Auth {
  /** The pi model runtime backed by the agent home. */
  static runtime() {
    const dir = Config.agentDir();
    mkdirSync(dir, { recursive: true });
    return ModelRuntime.create({ authPath: join(dir, 'auth.json'), modelsPath: join(dir, 'models.json') });
  }

  /**
   * Models backed by an API key. Providers signed in with OAuth (a subscription) are left out.
   * @param {ModelRuntime} runtime
   */
  static async available(runtime) {
    return (await runtime.getAvailable()).filter((m) => !runtime.isUsingOAuth(m.provider));
  }
}
