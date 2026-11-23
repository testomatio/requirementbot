import { log, muted } from '../branding.js';
import { Transports } from '../transports/index.js';
import { Command } from './command.js';

export class Push extends Command {
  static command = 'push';
  static description = 'push the requirements folder to a destination';
  direction = 'push';

  static configure(cmd) {
    return cmd
      .argument('[destination]', `${Transports.usage}; the last one when omitted`)
      .option('-p, --path <dir>', 'git/github: folder inside the repository', 'requirements')
      .option('--message <text>', 'git/github: commit message and PR title', 'Update requirements')
      .option('--title-prefix <text>', 'confluence: prefix for page titles (titles are unique per space)', '')
      .option('--expected', 'testomatio: push expected requirements (default)')
      .option('--actual', 'testomatio: push actual requirements')
      .option('--dry-run', 'show what would change without writing');
  }

  async run(destination, options) {
    const transport = Transports.create(destination, this.config);
    if (this.direction === 'push' && !this.requirements.exists) throw new Error(`Nothing to push: ${this.requirements.root} does not exist`);
    const arrow = this.direction === 'push' ? '→' : '←';
    log(`${this.direction === 'push' ? 'Pushing' : 'Pulling'} ${muted(this.requirements.root)} ${arrow} ${transport}`);
    await transport[this.direction](this.requirements.root, options);
    if (options.dryRun) return;
    this.config.rememberDestination(transport.kind, transport.target);
    this.config.save();
  }
}
