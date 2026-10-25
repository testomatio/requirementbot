import { log } from '../branding.js';
import { GitHub } from '../github.js';
import { GitTransport } from './git.js';

/**
 * `github:<url or owner/repo>[#base]` — like git, but pushes a `requirementbot/<time>` branch and opens a pull request.
 */
export class GitHubTransport extends GitTransport {
  static kind = 'github';
  static usage = 'github:<url or owner/repo>[#base]';

  constructor(target) {
    super(target);
    this.github = new GitHub(this.url);
  }

  get cloneUrl() {
    return /^(git@|https?:\/\/|ssh:\/\/)/.test(this.url) ? this.url : `https://github.com/${this.github.fullName}.git`;
  }

  async push(dir, { path, message, dryRun }) {
    await this.withClone(async (repo) => {
      const base = this.branch || this.git(['rev-parse', '--abbrev-ref', 'HEAD'], repo);
      const changes = this.mirror(dir, repo, path);
      if (!changes.length) return log('Nothing to push: destination is up to date');
      this.printChanges(changes);
      const head = `requirementbot/${new Date().toISOString().replace(/[-:]/g, '').replace(/\..*/, '').replace('T', '-')}`;
      if (dryRun) return log(`Dry run: would push ${changes.length} change(s) to branch ${head} and open a PR into ${base}`);
      this.git(['checkout', '-b', head], repo);
      this.git(['commit', '-m', message], repo);
      this.git(['push', 'origin', head], repo, { quiet: false });
      const pr = await this.github.openPullRequest({ head, base, title: message, body: this.pullRequestBody(changes) });
      log(`Opened pull request ${pr}`);
    });
  }

  pullRequestBody(changes) {
    const list = changes.slice(0, 50).map((c) => `- \`${c.slice(3)}\` (${c.slice(0, 2).trim()})`).join('\n');
    const more = changes.length > 50 ? `\n- …and ${changes.length - 50} more` : '';
    return `Requirements updated by [requirementbot](https://github.com/testomatio/requirementbot).\n\n${list}${more}\n`;
  }
}
