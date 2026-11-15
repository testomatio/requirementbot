import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Prompt } from '../agent/prompt.js';
import { AgentCommand } from './agent-command.js';

export class Report extends AgentCommand {
  static command = 'report';
  static description = 'answer a question about the requirements with a brief markdown report';

  static configure(cmd) {
    return super.configure(cmd)
      .argument('<question...>', 'what to report, e.g. "all High priority mismatches"')
      .option('-f, --file <path>', 'also save the report to a file');
  }

  async run(words, options) {
    if (!this.requirements.exists) throw new Error(`No requirements in ${this.rel(this.requirements.root)}. Generate them first.`);
    const prompt = new Prompt('report', { question: words.join(' '), output: this.rel(this.requirements.root) });
    const answer = (await (await this.agent(options, { quiet: !options.verbose })).run(prompt)).trim();
    process.stdout.write(`${answer}\n`);
    if (options.file) writeFileSync(resolve(this.cwd, options.file), `${answer}\n`);
  }
}
