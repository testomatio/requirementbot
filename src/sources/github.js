import { join } from 'node:path';
import { slugify, writeMarkdown } from '../files.js';
import { GitHub } from '../github.js';
import { Source } from './source.js';

/** `github:<repo url or owner/repo>` — closed repository issues that built something (pull requests, open, not planned and duplicate issues excluded). */
export class GitHubSource extends Source {
  static NOT_BUILT = ['not_planned', 'duplicate'];
  static kind = 'github';
  static type = 'issues';
  static usage = 'github:<repo url>';
  static defaultScope = { labels: '', limit: 200, comments: true };

  constructor(target, scope) {
    super(target, scope);
    this.github = new GitHub(target);
  }

  get defaultName() {
    return slugify(`github-${this.github.owner}-${this.github.repo}`);
  }

  async validate() {
    const info = await this.github.api('');
    return `${info.full_name} (${info.open_issues_count} open issues and PRs)`;
  }

  async fetch(dir, { since } = {}) {
    const limit = Number(this.scope.limit) || 200;
    const params = new URLSearchParams({ state: 'closed', per_page: '100', sort: 'updated', direction: 'desc' });
    if (this.scope.labels) params.set('labels', this.scope.labels);
    if (since) params.set('since', since);
    let written = 0;
    for (let page = 1; written < limit; page++) {
      params.set('page', String(page));
      const issues = await this.github.api(`/issues?${params}`);
      if (!issues.length) break;
      for (const issue of issues) {
        if (issue.pull_request || written >= limit) continue;
        if (GitHubSource.NOT_BUILT.includes(issue.state_reason)) continue;
        if (this.scope.stateReason && issue.state_reason !== this.scope.stateReason) continue;
        const comments = this.scope.comments !== false && issue.comments ? await this.github.api(`/issues/${issue.number}/comments?per_page=100`) : [];
        this.write(dir, issue, comments);
        written++;
      }
    }
    return written;
  }

  /** Other issues this one mentions in its body or comments: `#12`, `owner/repo#12`, or an issue URL. */
  references(issue, comments = []) {
    const own = `${this.github.owner}/${this.github.repo}`.toLowerCase();
    const text = [issue.body, ...comments.map((c) => c.body)].filter(Boolean).join('\n');
    const pattern = /(?:https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/issues\/|(?<![\w./-])([\w.-]+\/[\w.-]+)?#)(\d+)\b/g;
    const keys = new Set();
    for (const [, urlRepo, refRepo, number] of text.matchAll(pattern)) {
      const repo = (urlRepo || refRepo || own).toLowerCase();
      const key = repo === own ? `#${number}` : `${repo}#${number}`;
      if (key !== `#${issue.number}`) keys.add(key);
    }
    return [...keys].map((key) => ({ relation: 'mentions', key }));
  }

  write(dir, issue, comments) {
    const body = [`# #${issue.number} ${issue.title}`, '', issue.body || '_No description._'];
    for (const c of comments) body.push('', `## Comment by ${c.user?.login} on ${c.created_at.slice(0, 10)}`, '', c.body || '');
    writeMarkdown(join(dir, `${issue.number}-${slugify(issue.title)}.md`), {
      key: `#${issue.number}`,
      title: issue.title,
      status: issue.state,
      resolution: issue.state_reason,
      labels: issue.labels.map((l) => (typeof l === 'string' ? l : l.name)),
      milestone: issue.milestone?.title,
      links: this.references(issue, comments),
      created: issue.created_at,
      updated: issue.updated_at,
      resolved: issue.closed_at,
      url: issue.html_url,
    }, body.join('\n'));
  }
}
