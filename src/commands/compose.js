import { log } from '../branding.js';
import { SourceCommand } from './source-command.js';

export class Compose extends SourceCommand {
  static command = 'compose';
  static description = 'compose shared feature pages from the source folders (no skill run)';

  /** Compose, and say so when the separate view has nothing to compose. */
  async compose(options) {
    await super.compose(options);
    if (this.tree.view === 'separate') log('Separate view: nothing to compose.');
  }
}
