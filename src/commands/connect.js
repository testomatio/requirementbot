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
      .option('--state <state>', 'GitHub: issue state (open, closed, all)')
      .option('--labels <labels>', 'GitHub: comma-separated labels')
      .option('--state-reason <reason>', 'GitHub: only closed issues with this reason, e.g. completed')
      .option('--jql <jql>', 'Jira: JQL query (default: project issues in Done status)')
      .option('--limit <n>', 'maximum issues to fetch', Number)
      .option('--comments', 'include issue comments');
  }

  async run(value, options) {
    const { name: customName, ...flags } = options;
    const scope = Object.fromEntries(Object.entries(flags).filter(([, v]) => v !== undefined));
    const source = Sources.parse(value, scope);
    const name = customName || source.defaultName;
    const info = await source.validate();
    this.config.sources[name] = { kind: source.kind, target: source.target, scope: source.scope };
    this.config.save();
    log(`Connected ${brand(name)} → ${info}`);
    if (Object.keys(source.scope).length) log(`Scope ${muted(JSON.stringify(source.scope))}`);
    log(`Next: requirementbot ${source.type === 'issues' ? 'generate:from-issues' : 'generate:from-docs'}`);
  }
}
