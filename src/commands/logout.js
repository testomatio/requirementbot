import { Auth } from '../agent/auth.js';
import { CursorAgent } from '../agent/cursor-agent.js';
import { log } from '../branding.js';
import { Command } from './command.js';

export class Logout extends Command {
  static command = 'logout';
  static description = 'remove a stored provider credential';

  static configure(cmd) {
    return cmd.argument('<provider>', 'provider id, e.g. anthropic, codex, cursor');
  }

  async run(providerId) {
    if (providerId === CursorAgent.PROVIDER) {
      if ((await CursorAgent.status()).status !== 'logged-in') throw new Error('No stored credential for "cursor"');
      await CursorAgent.logout();
    } else {
      await (await Auth.create()).logout(providerId);
    }
    log(`Signed out of ${providerId}`);
  }
}
