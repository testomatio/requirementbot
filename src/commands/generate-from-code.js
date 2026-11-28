import { basename, resolve } from 'node:path';
import { Prompt } from '../agent/prompt.js';
import { SourceCommand } from './source-command.js';

export class GenerateFromCode extends SourceCommand {
  static command = 'generate:from-code';
  static description = 'build requirements from source code (requirements-from-code skill)';
  mode = 'build';

  static configure(cmd) {
    return super.configure(cmd).argument('[path]', 'repository to read', '.');
  }

  async run(path, options) {
    this.prepare(options);
    const repo = resolve(this.cwd, path);
    const name = basename(repo) || 'repo';
    const tree = this.layout.sourceDir('actual', name);
    const prompt = new Prompt('from-code', { mode: this.mode, repo, output: this.rel(tree) });
    await this.build(prompt, options, { side: 'actual', name });
  }
}
