import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import matter from 'gray-matter';
import { brand, muted } from '../branding.js';
import { Config } from '../config.js';
import { Command } from './command.js';

export class Skills extends Command {
  static command = 'skills';
  static description = 'list bundled skills';

  run() {
    const dir = Config.skillsDir();
    for (const name of readdirSync(dir).sort()) {
      const file = join(dir, name, 'SKILL.md');
      if (!existsSync(file)) continue;
      const { data } = matter(readFileSync(file, 'utf8'));
      process.stdout.write(`${brand(data.name || name)}\n  ${muted(String(data.description || '').split('\n')[0].trim())}\n`);
    }
  }
}
