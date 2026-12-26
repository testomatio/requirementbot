import { brand, log, muted } from '../branding.js';
import { Sources } from '../sources/index.js';
import { Command } from './command.js';

export class Connect extends Command {
  static command = 'connect';
  static description = 'connect an issue tracker or docs space as a requirements source';

  static configure(cmd) {
    return cmd
      .argument('<source>', Sources.usage)
      .option('--name <name>', 'source name (default derived from the target)')
      .option('--labels <labels>', 'GitHub: comma-separated labels')
      .option('--state-reason <reason>', 'GitHub: only closed issues with this reason, e.g. completed')
      .option('--jql <jql>', 'Jira: JQL query (default: project issues); always narrowed to resolved issues')
      .option('--limit <n>', 'maximum issues to fetch', Number)
      .option('--no-comments', 'leave issue comments out')
      .option('--depth <n>', 'website: link hops to follow from the start page (default 3)', Number)
      .option('--max-pages <n>', 'website: maximum pages to download (default 500)', Number)
      .option('--include <prefix>', 'website: only follow URLs that start with this (default: the start URL\'s folder)')
      .option('--exclude <text>', 'website: skip URLs that contain this, e.g. /changelog/ or ?page=; repeatable', (value, previous = []) => [...previous, value]);
  }

  async run(value, options) {
    const { name: customName, ...flags } = options;
    if (flags.comments !== false) delete flags.comments;
    const scope = Object.fromEntries(Object.entries(flags).filter(([, v]) => v !== undefined));
    const source = Sources.parse(value, scope);
    const name = customName || source.defaultName;
    const info = await source.validate();
    const entry = { kind: source.kind, target: source.target, scope: source.scope };
    const previous = this.config.sources[name];
    if (previous?.lastFetch && sameSource(previous, entry)) entry.lastFetch = previous.lastFetch;
    this.config.sources[name] = entry;
    this.config.save();
    log(`Connected ${brand(name)} → ${info}`);
    if (Object.keys(source.scope).length) log(`Scope ${muted(JSON.stringify(source.scope))}`);
    log(`Next: requirementbot ${source.type === 'issues' ? 'generate:from-issues' : 'generate:from-docs'}`);
  }
}

/** Same kind, target and scope: a later fetch can go on from the last one. */
function sameSource(a, b) {
  return a.kind === b.kind && JSON.stringify(a.target) === JSON.stringify(b.target) && JSON.stringify(a.scope) === JSON.stringify(b.scope);
}
