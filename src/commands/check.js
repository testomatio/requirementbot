import { existsSync } from 'node:fs';
import { Prompt } from '../agent/prompt.js';
import { AgentCommand } from './agent-command.js';

export class Check extends AgentCommand {
  static command = 'check';
  static description = 'compare code, issues and docs requirements and record mismatches (detect-product-mismatches skill)';

  static configure(cmd) {
    return super.configure(cmd).option('--update', 'only re-check what changed since the last check');
  }

  async run(options) {
    const catalogs = this.requirements.catalogs();
    if (catalogs.length < 2) {
      throw new Error(`Need at least two cataloged sources in ${this.rel(this.requirements.root)} (found ${catalogs.length}). Run generate:from-code and generate:from-issues or generate:from-docs first.`);
    }
    const tree = this.requirements.mismatchesDir;
    const prompt = new Prompt('check', {
      mode: options.update && existsSync(tree) ? 'update' : 'build',
      catalogs: Prompt.list(catalogs.map((c) => `${c.name}: \`${this.rel(c.path)}\``)),
      output: this.rel(tree),
    });
    await this.generate(prompt, options, { tree, kind: 'product-mismatches' });
  }
}
