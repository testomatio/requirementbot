import { resolve } from 'node:path';
import { Prompt } from '../agent/prompt.js';
import { AgentCommand } from './agent-command.js';

export class GenerateFromCode extends AgentCommand {
  static command = 'generate:from-code';
  static description = 'build requirements from source code (wiki-from-code skill)';
  mode = 'build';

  static configure(cmd) {
    return super.configure(cmd).argument('[path]', 'repository to read', '.');
  }

  async run(path, options) {
    const tree = this.requirements.codeDir;
    const prompt = new Prompt('from-code', { mode: this.mode, repo: resolve(this.cwd, path), output: this.rel(tree) });
    await this.generate(prompt, options, { tree });
  }
}
