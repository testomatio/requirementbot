import { Auth, TerminalInteraction } from '../agent/auth.js';
import { brand, log, muted } from '../branding.js';
import { Command } from './command.js';

export class Login extends Command {
  static command = 'login';
  static description = 'sign in to a model provider: a subscription (Claude Pro/Max, ChatGPT/Codex, Copilot) or an API key, using pi\'s login';

  static configure(cmd) {
    return cmd
      .argument('[provider]', 'provider id, e.g. anthropic, codex, github-copilot (asked when omitted)')
      .option('--api-key', 'store an API key instead of signing in with a subscription')
      .option('--no-browser', 'print the sign-in URL without opening a browser')
      .option('--list', 'list providers you can sign in to and stored credentials');
  }

  async run(providerId, options) {
    const auth = await Auth.create();
    const type = options.apiKey ? 'api_key' : 'oauth';
    if (options.list) return this.list(auth, type);

    const controller = new AbortController();
    const cancel = () => controller.abort();
    process.once('SIGINT', cancel);
    try {
      const interaction = new TerminalInteraction({ browser: options.browser, signal: controller.signal });
      const provider = await auth.login(providerId, type, interaction);
      log(`Signed in to ${brand(provider.label)}. Credentials saved in ${muted(Auth.path())}, shared with pi`);
      const models = (await auth.runtime.getAvailable(provider.id)).map((m) => `${m.provider}/${m.id}`);
      if (models.length) log(`${models.length} model(s) available, e.g. ${muted(models.slice(0, 3).join(', '))}`);
    } finally {
      process.off('SIGINT', cancel);
    }
  }

  async list(auth, type) {
    const stored = new Map((await auth.credentials()).map((c) => [c.providerId, c]));
    const line = (id, label, tags) => process.stdout.write(`${id.padEnd(16)} ${label}${tags.length ? `  ${muted(tags.join(', '))}` : ''}\n`);
    for (const p of auth.providers(type)) {
      const credential = stored.get(p.id);
      line(p.id, p.label, [p.subscription && 'subscription', credential && `signed in (${credential.type})`].filter(Boolean));
    }
  }
}
