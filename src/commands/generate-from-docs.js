import { basename, join, resolve } from 'node:path';
import { Prompt } from '../agent/prompt.js';
import { log, muted } from '../branding.js';
import { resetDir, slugify } from '../files.js';
import { Sources } from '../sources/index.js';
import { SourceCommand } from './source-command.js';

export class GenerateFromDocs extends SourceCommand {
  static command = 'generate:from-docs';
  static description = 'build requirements from user documentation';
  mode = 'build';

  static configure(cmd) {
    return super.configure(cmd).argument('[path]', 'local docs folder; connected Confluence/Notion sources when omitted').option('--name <name>', 'source name for a local folder (default: the folder name)');
  }

  async buildSources(path, options) {
    for (const { name, docs } of await this.docs(path, options.name)) {
      const tree = this.layout.sourceDir('expected', name);
      const prompt = new Prompt('from-docs', { mode: this.modeFor('expected', name), name, docs: this.rel(docs), output: this.rel(tree) });
      await this.build(prompt, options, { side: 'expected', name });
    }
  }

  /** A local folder, or every connected docs source downloaded into the cache. */
  async docs(path, name) {
    if (path) return [{ name: name || slugify(basename(resolve(this.cwd, path))), docs: resolve(this.cwd, path) }];
    const docs = [];
    for (const [name, , source] of Sources.connected(this.config, 'docs')) {
      const dir = join(this.config.cacheDir, name);
      log(`Fetching ${name} ${muted(String(source))}`);
      resetDir(dir);
      await source.fetch(dir);
      docs.push({ name, docs: dir });
    }
    return docs;
  }
}
