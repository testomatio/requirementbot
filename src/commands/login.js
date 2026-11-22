import { Auth, TerminalInteraction } from '../agent/auth.js';
import { brand, log, muted } from '../branding.js';
import { Config } from '../config.js';
import { Command } from './command.js';

export class Login extends Command {
  static command = 'login';
  static description = 'store an API key for a model provider';

  static configure(cmd) {
    return cmd
      .argument('[provider]', 'provider id, e.g. anthropic, openai, openrouter (asked when omitted)')
      .option('--list', 'list providers that accept an API key and stored credentials');
  }

  async run(providerId, options) {
    const auth = await Auth.create();
    if (options.list) return this.list(auth);

    const controller = new AbortController();
    const cancel = () => controller.abort();
    process.once('SIGINT', cancel);
    try {
      const provider = await auth.login(providerId, new TerminalInteraction({ signal: controller.signal }));
      log(`Saved the ${brand(provider.label)} key in ${muted(Config.agentDir())}`);
      const models = (await auth.runtime.getAvailable(provider.id)).map((m) => `${m.provider}/${m.id}`);
      if (models.length) log(`${models.length} model(s) available, e.g. ${muted(models.slice(0, 3).join(', '))}`);
    } finally {
      process.off('SIGINT', cancel);
    }
  }

  async list(auth) {
    const stored = new Map((await auth.credentials()).map((c) => [c.providerId, c]));
    for (const p of auth.providers()) {
      const credential = stored.get(p.id);
      process.stdout.write(`${p.id.padEnd(16)} ${p.label}${credential ? `  ${muted(`stored (${credential.type})`)}` : ''}\n`);
    }
  }
}
