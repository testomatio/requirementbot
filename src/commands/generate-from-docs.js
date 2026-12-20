import { basename, join, resolve } from 'node:path';
import { Prompt } from '../agent/prompt.js';
import { log, muted } from '../branding.js';
import { resetDir, slugify } from '../files.js';
import { Sources } from '../sources/index.js';
import { WebsiteSource } from '../sources/website.js';
import { SourceCommand } from './source-command.js';

const WEBSITE_NOTE = 'These docs are a raw mirror of a website: HTML pages exactly as downloaded, with menus, scripts and other page chrome still in them. `urls.txt` maps each file to its URL. Decide yourself how to read them; for many pages, write a script that pulls out the text you need.';

export class GenerateFromDocs extends SourceCommand {
  static command = 'generate:from-docs';
  static description = 'build requirements from user documentation';
  mode = 'build';

  static configure(cmd) {
    return super.configure(cmd)
      .argument('[path]', 'local docs folder or website URL; connected docs sources when omitted')
      .option('--name <name>', 'source name for a folder or URL (default: derived from it)')
      .option('--depth <n>', 'website: link hops to follow from the start page (default 3)', Number)
      .option('--max-pages <n>', 'website: maximum pages to download (default 500)', Number)
      .option('--include <prefix>', 'website: only follow URLs that start with this (default: the start URL\'s folder)')
      .option('--exclude <text>', 'website: skip URLs that contain this, e.g. /changelog/ or ?page=; repeatable', (value, previous = []) => [...previous, value]);
  }

  async buildSources(path, options) {
    for (const { name, docs, website } of await this.docs(path, options)) {
      const tree = this.layout.sourceDir('expected', name);
      const prompt = new Prompt('from-docs', { mode: this.modeFor('expected', name), name, docs: this.rel(docs), output: this.rel(tree), note: website ? WEBSITE_NOTE : '' });
      await this.build(prompt, options, { side: 'expected', name });
    }
  }

  /** A local folder, a website, or every connected docs source downloaded into the cache. */
  async docs(path, options = {}) {
    if (/^https?:\/\//i.test(path || '')) {
      const scope = Object.fromEntries(['depth', 'maxPages', 'include', 'exclude'].filter((k) => options[k] !== undefined).map((k) => [k, options[k]]));
      const source = new WebsiteSource(path, scope);
      await source.validate();
      const name = options.name || source.defaultName;
      return [{ name, docs: await this.download(name, source), website: true }];
    }
    if (path) return [{ name: options.name || slugify(basename(resolve(this.cwd, path))), docs: resolve(this.cwd, path) }];
    const docs = [];
    for (const [name, , source] of Sources.connected(this.config, 'docs')) {
      docs.push({ name, docs: await this.download(name, source), website: source instanceof WebsiteSource });
    }
    return docs;
  }

  async download(name, source) {
    const dir = join(this.config.cacheDir, name);
    log(`Fetching ${name} ${muted(String(source))}`);
    resetDir(dir);
    const got = await source.fetch(dir);
    if (got) log(`Fetched ${name}: ${got}`);
    return dir;
  }
}
