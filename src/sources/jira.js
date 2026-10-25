import { join } from 'node:path';
import { slugify, writeMarkdown } from '../files.js';
import { request } from '../http.js';

/** Parse `https://acme.atlassian.net/PROJ` or `https://acme.atlassian.net/jira/software/projects/PROJ/...`. */
export function parseJira(target) {
  const url = new URL(target.startsWith('http') ? target : `https://${target}`);
  const projectMatch = url.pathname.match(/projects\/([A-Z][A-Z0-9_]+)/) || url.pathname.match(/^\/([A-Z][A-Z0-9_]+)\/?$/) || url.pathname.match(/browse\/([A-Z][A-Z0-9_]+)/);
  if (!projectMatch) throw new Error(`Cannot find a Jira project key in "${target}". Use jira:https://<site>/<PROJECT>`);
  return { baseUrl: url.origin, project: projectMatch[1] };
}

function auth() {
  const token = process.env.JIRA_TOKEN || process.env.JIRA_API_TOKEN;
  if (!token) throw new Error('Set JIRA_TOKEN (and JIRA_EMAIL for Jira Cloud)');
  const email = process.env.JIRA_EMAIL;
  return email ? { cloud: true, header: `Basic ${Buffer.from(`${email}:${token}`).toString('base64')}` } : { cloud: false, header: `Bearer ${token}` };
}

const FIELDS = ['summary', 'description', 'status', 'issuetype', 'priority', 'labels', 'parent', 'created', 'updated', 'resolutiondate', 'resolution', 'comment'];

export const jira = {
  defaultScope: { jql: '', limit: 500, comments: true },

  async validate(target) {
    const { baseUrl, project } = parseJira(target);
    const { cloud, header } = auth();
    const info = await request(`${baseUrl}/rest/api/${cloud ? 3 : 2}/project/${project}`, { headers: { Authorization: header } });
    return `${info.key} — ${info.name}`;
  },

  async fetch(target, scope, dir, { since } = {}) {
    const { baseUrl, project } = parseJira(target);
    const { cloud, header } = auth();
    const jql = withSince(scope.jql || `project = ${project} AND statusCategory = Done ORDER BY created ASC`, since);
    const limit = Number(scope.limit) || 500;
    let written = 0;
    let nextPageToken;
    let startAt = 0;
    while (written < limit) {
      const page = cloud
        ? await request(`${baseUrl}/rest/api/3/search/jql`, { method: 'POST', headers: { Authorization: header }, json: { jql, fields: FIELDS, maxResults: 100, nextPageToken } })
        : await request(`${baseUrl}/rest/api/2/search`, { method: 'POST', headers: { Authorization: header }, json: { jql, fields: FIELDS, maxResults: 100, startAt } });
      for (const issue of page.issues || []) {
        if (written >= limit) break;
        writeIssue(dir, baseUrl, issue, scope.comments !== false);
        written++;
      }
      startAt += page.issues?.length || 0;
      nextPageToken = page.nextPageToken;
      const done = cloud ? !nextPageToken || page.isLast : startAt >= page.total;
      if (done || !page.issues?.length) break;
    }
    return written;
  },
};

export function withSince(jql, since) {
  if (!since) return jql;
  const [, filter, order = ''] = jql.match(/^(.*?)(\s+ORDER BY\s+.*)?$/is);
  return `(${filter.trim()}) AND updated >= "${since.slice(0, 10)}"${order}`;
}

function writeIssue(dir, baseUrl, issue, withComments) {
  const f = issue.fields;
  const body = [`# ${issue.key} ${f.summary}`, '', toMarkdown(f.description) || '_No description._'];
  if (withComments) {
    for (const c of f.comment?.comments || []) {
      body.push('', `## Comment by ${c.author?.displayName} on ${c.created?.slice(0, 10)}`, '', toMarkdown(c.body));
    }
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
    url: `${baseUrl}/browse/${issue.key}`,
  }, body.join('\n'));
}

/** Jira Cloud returns Atlassian Document Format; Jira Server returns wiki text. */
export function toMarkdown(value) {
  if (!value) return '';
  if (typeof value === 'string') return value;
  return adf(value).replace(/\n{3,}/g, '\n\n').trim();
}

function adf(node, ctx = {}) {
  const inner = (sep = '') => (node.content || []).map((child) => adf(child, ctx)).join(sep);
  switch (node.type) {
    case 'doc': return inner('\n\n');
    case 'paragraph': return inner();
    case 'text': return marks(node.text, node.marks);
    case 'hardBreak': return '\n';
    case 'heading': return `${'#'.repeat(Math.min((node.attrs?.level || 1) + 1, 6))} ${inner()}`;
    case 'bulletList': return (node.content || []).map((li) => `- ${adf(li, ctx).replace(/\n/g, '\n  ')}`).join('\n');
    case 'orderedList': return (node.content || []).map((li, i) => `${i + 1}. ${adf(li, ctx).replace(/\n/g, '\n   ')}`).join('\n');
    case 'listItem': return inner('\n');
    case 'codeBlock': return `\`\`\`${node.attrs?.language || ''}\n${inner()}\n\`\`\``;
    case 'blockquote': return inner('\n\n').split('\n').map((l) => `> ${l}`).join('\n');
    case 'rule': return '---';
    case 'mention': return node.attrs?.text || '@user';
    case 'emoji': return node.attrs?.text || '';
    case 'inlineCard': return node.attrs?.url || '';
    case 'table': return table(node);
    default: return inner(node.content?.some((c) => c.type === 'paragraph') ? '\n\n' : '');
  }
}

function marks(text, list = []) {
  return list.reduce((t, m) => {
    if (m.type === 'strong') return `**${t}**`;
    if (m.type === 'em') return `*${t}*`;
    if (m.type === 'code') return `\`${t}\``;
    if (m.type === 'strike') return `~~${t}~~`;
    if (m.type === 'link') return `[${t}](${m.attrs?.href})`;
    return t;
  }, text);
}

function table(node) {
  const rows = (node.content || []).map((row) => (row.content || []).map((cell) => adf(cell).replace(/\n+/g, ' ').replace(/\|/g, '\\|')));
  if (!rows.length) return '';
  const [head, ...rest] = rows;
  return [`| ${head.join(' | ')} |`, `| ${head.map(() => '---').join(' | ')} |`, ...rest.map((r) => `| ${r.join(' | ')} |`)].join('\n');
}
