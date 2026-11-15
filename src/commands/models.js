import { Agent } from '../agent/agent.js';
import { CursorAgent } from '../agent/cursor-agent.js';
import { warn } from '../branding.js';
import { Command } from './command.js';

export class Models extends Command {
  static command = 'models';
  static description = 'list models with configured credentials';

  async run() {
    for (const model of await Agent.models()) process.stdout.write(`${model}\n`);
    try {
      for (const model of await CursorAgent.models()) process.stdout.write(`${model}\n`);
    } catch (err) {
      warn(`Cursor models unavailable: ${err.message}`);
    }
  }
}
