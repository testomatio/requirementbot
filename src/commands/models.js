import { Agent } from '../agent/agent.js';
import { Command } from './command.js';

export class Models extends Command {
  static command = 'models';
  static description = 'list models with configured credentials';

  async run() {
    for (const model of await Agent.models()) process.stdout.write(`${model}\n`);
  }
}
