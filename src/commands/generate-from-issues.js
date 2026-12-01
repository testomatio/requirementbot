import { join } from 'node:path';
import { Prompt } from '../agent/prompt.js';
import { log, muted } from '../branding.js';
import { resetDir } from '../files.js';
import { Sources } from '../sources/index.js';
import { SourceCommand } from './source-command.js';

export class GenerateFromIssues extends SourceCommand {
  static command = 'generate:from-issues';
  static description = 'build requirements from connected issue trackers (GitHub, Jira)';
  mode = 'build';

  static configure(cmd) {
    return super.configure(cmd).option('-s, --source <name>', 'only this connected source');
  }

  async buildSources(options) {
    for (const [name, entry, source] of Sources.connected(this.config, 'issues', options.source)) {
      const tree = this.layout.sourceDir('expected', name);
      const dump = join(this.config.cacheDir, name);
      const mode = this.modeFor('expected', name);
      const since = mode === 'update' ? entry.lastFetch : undefined;
      if (!since) resetDir(dump);
      const startedAt = new Date().toISOString();
      log(`Fetching ${name} ${muted(String(source))}`);
      const count = await source.fetch(dump, { since });
      log(`${count} issue(s) ${since ? `changed since ${since}` : 'in scope'}`);
      entry.lastFetch = startedAt;
      this.config.save();

      const prompt = new Prompt('from-issues', {
        mode,
        name,
        kind: source.kind,
        dump: this.rel(dump),
        scope: JSON.stringify(source.scope),
        output: this.rel(tree),
      });
      await this.build(prompt, options, { side: 'expected', name });
    }
  }
}
