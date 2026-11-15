import { Auth, TerminalInteraction } from '../agent/auth.js';
import { CursorAgent } from '../agent/cursor-agent.js';
import { brand, log, muted } from '../branding.js';
import { Config } from '../config.js';
import { Command } from './command.js';

export class Login extends Command {
  static command = 'login';
  static description = 'sign in to a model provider: a subscription (Claude Pro/Max, ChatGPT/Codex, Copilot, Cursor) or an API key';

  static configure(cmd) {
    return cmd
      .argument('[provider]', 'provider id, e.g. anthropic, codex, cursor, github-copilot (asked when omitted)')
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
      const id = providerId || (type === 'oauth' ? await interaction.prompt(Login.providerPrompt(auth)) : undefined);
      if (id === CursorAgent.PROVIDER) return await this.loginCursor(options, interaction, controller.signal);
      const provider = await auth.login(id, type, interaction);
      log(`Signed in to ${brand(provider.label)}. Credentials saved in ${muted(Config.agentDir())}`);
      const models = (await auth.runtime.getAvailable(provider.id)).map((m) => `${m.provider}/${m.id}`);
      if (models.length) log(`${models.length} model(s) available, e.g. ${muted(models.slice(0, 3).join(', '))}`);
    } finally {
      process.off('SIGINT', cancel);
    }
  }

  /** pi's OAuth providers plus Cursor, which signs in through its own SDK. */
  static providerPrompt(auth) {
    const options = auth.providers('oauth').map((p) => ({ id: p.id, label: p.label, description: p.subscription ? 'subscription' : undefined }));
    const firstPlain = options.findIndex((o) => !o.description);
    options.splice(firstPlain < 0 ? options.length : firstPlain, 0, { id: CursorAgent.PROVIDER, label: 'Cursor', description: 'subscription' });
    return { type: 'select', message: 'Select a provider:', options };
  }

  async loginCursor(options, interaction, signal) {
    if (options.apiKey) throw new Error('For Cursor, set CURSOR_API_KEY instead of --api-key');
    const result = await CursorAgent.login({
      browser: options.browser,
      signal,
      onUrl: (url) => interaction.notify({ type: 'auth_url', url, instructions: 'Sign in to Cursor in your browser:' }),
    });
    log(`Signed in to ${brand('Cursor')}${result.email ? ` as ${result.email}` : ''}. Key saved in ${muted(CursorAgent.store().path)}`);
    log(`Key expires ${muted(new Date(result.apiKeyExpiresAtMs).toISOString().slice(0, 10))}; run login again after that`);
    const models = await CursorAgent.models();
    if (models.length) log(`${models.length} model(s) available, e.g. ${muted(models.slice(0, 3).join(', '))}`);
  }

  async list(auth, type) {
    const stored = new Map((await auth.credentials()).map((c) => [c.providerId, c]));
    const line = (id, label, tags) => process.stdout.write(`${id.padEnd(16)} ${label}${tags.length ? `  ${muted(tags.join(', '))}` : ''}\n`);
    for (const p of auth.providers(type)) {
      const credential = stored.get(p.id);
      line(p.id, p.label, [p.subscription && 'subscription', credential && `signed in (${credential.type})`].filter(Boolean));
    }
    if (type === 'oauth') {
      const status = await CursorAgent.status();
      const signedIn = status.status === 'logged-in' ? `signed in${status.email ? ` as ${status.email}` : ''}` : process.env.CURSOR_API_KEY && 'CURSOR_API_KEY set';
      line(CursorAgent.PROVIDER, 'Cursor', ['subscription', signedIn].filter(Boolean));
    }
  }
}
