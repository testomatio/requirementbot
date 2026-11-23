import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { getAgentDir, ModelRuntime } from '@earendil-works/pi-coding-agent';
import { Config } from '../config.js';

/**
 * Model credentials are pi's own: provider API keys from the environment, and whatever was stored
 * with pi's `/login` (API keys or subscriptions) in pi's `auth.json`.
 */
export class Auth {
  /** pi's credential file, `~/.pi/agent/auth.json` (`PI_CODING_AGENT_DIR` moves it). */
  static path() {
    return join(getAgentDir(), 'auth.json');
  }

  /** The pi model runtime: pi's credentials, requirementbot's `models.json`. */
  static runtime() {
    const dir = Config.agentDir();
    mkdirSync(dir, { recursive: true });
    return ModelRuntime.create({ authPath: Auth.path(), modelsPath: join(dir, 'models.json') });
  }

  /** @param {ModelRuntime} runtime */
  static async available(runtime) {
    return runtime.getAvailable();
  }
}
