import { resolve } from 'node:path';
import { brand } from '../branding.js';
import { Command } from './command.js';

export class Query extends Command {
  static command = 'query';
  static description = 'query requirements markdown with mdq selectors (no AI)';

  static configure(cmd) {
    return cmd
      .argument('<selector>', 'mdq selector, e.g. \'section("Impact") paragraph[0]\'')
      .argument('[files...]', 'markdown files or folders (default: requirements folder)')
      .option('-j, --json', 'tables as JSON rows')
      .option('-c, --count', 'print match counts only');
  }

  run(selector, files, options) {
    const paths = files.length ? files.map((f) => resolve(this.cwd, f)) : [this.requirements.root];
    const matches = this.requirements.query(selector, paths, { json: options.json });
    if (!matches.length) process.exitCode = 1;
    if (options.count) {
      for (const m of matches) process.stdout.write(`${m.count}\t${m.file}\n`);
      process.stdout.write(`${matches.reduce((n, m) => n + m.count, 0)}\ttotal\n`);
    } else if (options.json) {
      const rows = matches.map(({ file, rows: tableRows, text }) => ({ file, rows: tableRows?.length ? tableRows : undefined, text }));
      process.stdout.write(`${JSON.stringify(rows, null, 2)}\n`);
    } else {
      for (const m of matches) process.stdout.write(`${brand(`── ${m.file}`)}\n${m.text.trim()}\n\n`);
    }
  }
}
