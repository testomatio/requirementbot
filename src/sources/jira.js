import { join } from 'node:path';
import { slugify, writeMarkdown } from '../files.js';
import { request } from '../http.js';
import { Adf } from './adf.js';
import { Source } from './source.js';

/**
 * `jira:<site>/<PROJECT>` — issues matching a JQL query (default: the project's Done issues).
 * Jira Cloud: JIRA_EMAIL + JIRA_TOKEN. Server/Data Center: JIRA_TOKEN as a personal access token.
 */
export class JiraSource extends Source {
  static kind = 'jira';
  static type = 'issues';
  static usage = 'jira:<site>/<PROJECT>';
  static defaultScope = { jql: '', limit: 500, comments: true };
  static FIELDS = ['summary', 'description', 'status', 'issuetype', 'priority', 'labels', 'parent', 'created', 'updated', 'resolutiondate', 'resolution', 'comment'];

  constructor(target, scope) {
    super(target, scope);
    const url = new URL(target.startsWith('http') ? target : `https://${target}`);
    const project = url.pathname.match(/projects\/([A-Z][A-Z0-9_]+)/) || url.pathname.match(/^\/([A-Z][A-Z0-9_]+)\/?$/) || url.pathname.match(/browse\/([A-Z][A-Z0-9_]+)/);
    if (!project) throw new Error(`Cannot find a Jira project key in "${target}". Use ${JiraSource.usage}`);
    this.baseUrl = url.origin;
    this.project = project[1];
  }

  get defaultName() {
    return slugify(`jira-${this.project}`);
  }

  get cloud() {
    return Boolean(process.env.JIRA_EMAIL);
  }

  async validate() {
    const info = await this.api(`/project/${this.project}`);
    return `${info.key} — ${info.name}`;
  }

  async fetch(dir, { since } = {}) {
    const jql = JiraSource.withSince(this.scope.jql || `project = ${this.project} AND statusCategory = Done ORDER BY created ASC`, since);
    const limit = Number(this.scope.limit) || 500;
    let written = 0;
    let nextPageToken;
    let startAt = 0;
    while (written < limit) {
      const page = this.cloud
        ? await this.api('/search/jql', { method: 'POST', json: { jql, fields: JiraSource.FIELDS, maxResults: 100, nextPageToken } })
        : await this.api('/search', { method: 'POST', json: { jql, fields: JiraSource.FIELDS, maxResults: 100, startAt } });
      for (const issue of page.issues || []) {
        if (written >= limit) break;
        this.write(dir, issue);
        written++;
      }
      startAt += page.issues?.length || 0;
      nextPageToken = page.nextPageToken;
      const done = this.cloud ? !nextPageToken || page.isLast : startAt >= page.total;
      if (done || !page.issues?.length) break;
    }
    return written;
  }

  write(dir, issue) {
    const f = issue.fields;
    const body = [`# ${issue.key} ${f.summary}`, '', Adf.toMarkdown(f.description) || '_No description._'];
    if (this.scope.comments !== false) {
      for (const c of f.comment?.comments || []) body.push('', `## Comment by ${c.author?.displayName} on ${c.created?.slice(0, 10)}`, '', Adf.toMarkdown(c.body));
    }
    writeMarkdown(join(dir, `${issue.key}-${slugify(f.summary)}.md`), {
      key: issue.key,
      title: f.summary,
      type: f.issuetype?.name,
      status: f.status?.name,
      resolution: f.resolution?.name,
      priority: f.priority?.name,
      labels: f.labels,
      parent: f.parent?.key,
      created: f.created,
      updated: f.updated,
      resolved: f.resolutiondate,
      url: `${this.baseUrl}/browse/${issue.key}`,
    }, body.join('\n'));
  }

  api(path, options = {}) {
    const token = process.env.JIRA_TOKEN || process.env.JIRA_API_TOKEN;
    if (!token) throw new Error('Set JIRA_TOKEN (and JIRA_EMAIL for Jira Cloud)');
    const auth = this.cloud ? `Basic ${Buffer.from(`${process.env.JIRA_EMAIL}:${token}`).toString('base64')}` : `Bearer ${token}`;
    return request(`${this.baseUrl}/rest/api/${this.cloud ? 3 : 2}${path}`, { ...options, headers: { Authorization: auth } });
  }

  /** Add `updated >= since` to a JQL query, keeping its ORDER BY. */
  static withSince(jql, since) {
    if (!since) return jql;
    const [, filter, order = ''] = jql.match(/^(.*?)(\s+ORDER BY\s+.*)?$/is);
    return `(${filter.trim()}) AND updated >= "${since.slice(0, 10)}"${order}`;
  }
}
