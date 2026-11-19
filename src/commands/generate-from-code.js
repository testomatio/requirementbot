import { basename, resolve } from 'node:path';
import { Prompt } from '../agent/prompt.js';
import { AgentCommand } from './agent-command.js';

export class GenerateFromCode extends AgentCommand {
  static command = 'generate:from-code';
  static description = 'build requirements from source code (requirements-from-code skill)';
  mode = 'build';

  static configure(cmd) {
    return super.configure(cmd).argument('[path]', 'repository to read', '.');
  }

  async run(path, options) {
    const repo = resolve(this.cwd, path);
    const tree = this.requirements.actualDir(basename(repo) || 'repo');
    const prompt = new Prompt('from-code', { mode: this.mode, repo, output: this.rel(tree) });
    await this.generate(prompt, options, { tree });
  }
}
