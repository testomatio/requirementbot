import { Transports } from '../transports/index.js';
import { Push } from './push.js';

export class Pull extends Push {
  static command = 'pull';
  static description = 'pull requirements from a destination into the requirements folder';
  direction = 'pull';

  static configure(cmd) {
    return cmd
      .argument('[destination]', `${Transports.usage}; the last one when omitted`)
      .option('-p, --path <dir>', 'git/github: folder inside the repository', 'requirements')
      .option('--expected', 'testomatio: pull expected requirements (default)')
      .option('--actual', 'testomatio: pull actual requirements')
      .option('--dry-run', 'show what would change without writing');
  }
}
