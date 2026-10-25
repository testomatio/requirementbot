import { brand, log, muted } from '../branding.js';
import { Command } from './command.js';

export class ListSources extends Command {
  static command = 'sources';
  static description = 'list connected sources';

  run() {
    const entries = Object.entries(this.config.sources);
    if (!entries.length) return log('No sources connected. Try: requirementbot connect github:<repo url>');
    for (const [name, s] of entries) {
      const fetched = s.lastFetch ? muted(`  fetched ${s.lastFetch}`) : '';
      process.stdout.write(`${brand(name)}  ${s.kind}:${s.target}  ${muted(JSON.stringify(s.scope || {}))}${fetched}\n`);
    }
  }
}
