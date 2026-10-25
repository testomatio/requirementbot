import { readFileSync } from 'node:fs';
import chalk from 'chalk';

const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));

export const NAME = 'requirementbot';
export const VERSION = pkg.version;
export const TAGLINE = 'AI requirements from code, issues and docs · by Testomat.io';

export const brand = chalk.hex('#7c5cff');
export const muted = chalk.gray;

export function banner() {
  return `${brand.bold('▣ requirementbot')} ${muted(`v${VERSION}`)}\n${muted(TAGLINE)}`;
}

export function log(message) {
  process.stderr.write(`${brand('▣')} ${message}\n`);
}

export function warn(message) {
  process.stderr.write(`${chalk.yellow('!')} ${message}\n`);
}

export function fail(message) {
  process.stderr.write(`${chalk.red('✗')} ${message}\n`);
}
