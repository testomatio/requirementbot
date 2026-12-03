import { Command as Program } from 'commander';
import { banner, fail, VERSION } from './branding.js';
import { commands } from './commands/index.js';

export async function main(argv) {
  const program = new Program('requirementbot')
    .description(`${banner()}\n\nGenerate requirements as markdown from code, issues and docs, and sync them to Git, GitHub, Confluence, Notion and Testomat.io.`)
    .version(VERSION, '-V, --version')
    .option('-o, --output <dir>', 'requirements folder (default: "requirements" or config)')
    .showHelpAfterError();

  for (const command of commands) command.register(program);

  if (argv.length <= 2) {
    program.outputHelp();
    return;
  }

  try {
    await program.parseAsync(argv);
  } catch (err) {
    fail(err.message);
    if (process.env.DEBUG) console.error(err);
    process.exitCode = 1;
  }
}
