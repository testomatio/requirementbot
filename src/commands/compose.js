import { SourceCommand } from './source-command.js';

export class Compose extends SourceCommand {
  static command = 'compose';
  static description = 'compose shared feature pages from the source folders (no skill run)';

  async run(options) {
    this.prepare(options);
    await this.compose(options);
  }
}
