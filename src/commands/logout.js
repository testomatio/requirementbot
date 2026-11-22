import { Auth } from '../agent/auth.js';
import { log } from '../branding.js';
import { Command } from './command.js';

export class Logout extends Command {
  static command = 'logout';
  static description = 'remove a stored provider credential';

  static configure(cmd) {
    return cmd.argument('<provider>', 'provider id, e.g. anthropic, openai');
  }

  async run(providerId) {
    await (await Auth.create()).logout(providerId);
    log(`Removed the ${providerId} credential`);
  }
}
