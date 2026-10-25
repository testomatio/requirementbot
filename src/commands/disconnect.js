import { log } from '../branding.js';
import { Command } from './command.js';

export class Disconnect extends Command {
  static command = 'disconnect';
  static description = 'remove a connected source';

  static configure(cmd) {
    return cmd.argument('<name>', 'source name');
  }

  run(name) {
    if (!this.config.sources[name]) throw new Error(`No source named "${name}"`);
    delete this.config.sources[name];
    this.config.save();
    log(`Disconnected ${name}`);
  }
}
