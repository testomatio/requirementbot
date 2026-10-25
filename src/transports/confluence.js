import { marked } from 'marked';
import TurndownService from 'turndown';
import { log, muted } from '../branding.js';
import { requireEnv } from '../config.js';
import { request } from '../http.js';
import { flatten, loadIdMap, readTree, resolveLink, uniqueTitles, writeTree } from './tree.js';

/** `confluence:SPACE/123456` (parent page id) or `confluence:SPACE` (space home page). */
export function parseConfluence(target) {
  const [space, parentId] = String(target).split('/');
  if (!space) throw new Error('Use confluence:<SPACE>[/<parentPageId>]');
  return { space, parentId };
}

function client() {
  const [base, email, token] = requireEnv('CONFLUENCE_URL', 'CONFLUENCE_EMAIL', 'CONFLUENCE_TOKEN');
  const url = base.replace(/\/+$/, '');
  const root = /atlassian\.net$/.test(new URL(url).host) && !url.endsWith('/wiki') ? `${url}/wiki` : url;
  const headers = { Authorization: `Basic ${Buffer.from(`${email}:${token}`).toString('base64')}` };
  const api = (path, options = {}) => request(`${root}/rest/api${path}`, { ...options, headers });
  return { api, root };
}

async function rootPageId(api, { space, parentId }) {
  if (parentId) return parentId;
  const info = await api(`/space/${encodeURIComponent(space)}?expand=homepage`);
  return info.homepage.id;
}

/** Markdown to Confluence storage format; links to other pages in the tree become page links. */
export function toStorage(markdown, fromPath, titles) {
  const html = marked.parse(markdown, { async: false, gfm: true });
  return html
    .replace(/<(br|hr|img)([^>]*?)\s*\/?>/g, '<$1$2 />')
    .replace(/<input([^>]*?)\s*\/?>/g, '<input$1 />')
    .replace(/<a href="([^"#:]+\.md(?:#[^"]*)?|[^"#:]+\/)">([\s\S]*?)<\/a>/g, (match, href, text) => {
      const title = titles.get(resolveLink(fromPath, href));
      if (!title) return match;
      return `<ac:link><ri:page ri:content-title="${escapeXml(title)}" /><ac:plain-text-link-body><![CDATA[${text.replace(/<[^>]+>/g, '')}]]></ac:plain-text-link-body></ac:link>`;
    });
}

export function fromStorage(html) {
  const turndown = new TurndownService({ headingStyle: 'atx', codeBlockStyle: 'fenced', bulletListMarker: '-' });
  turndown.addRule('confluenceLink', {
    filter: (node) => node.nodeName === 'AC:LINK',
    replacement: (content, node) => content || node.querySelector?.('ri\\:page')?.getAttribute('ri:content-title') || '',
  });
  return turndown.turndown(html || '').replace(/^(\s*)(-|\d+\.)\s{2,}/gm, '$1$2 ');
}

function escapeXml(text) {
  return text.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
}

export const confluenceTransport = {
  async push(dir, dest, { dryRun, titlePrefix = '' }) {
    const { api, root } = client();
    const tree = uniqueTitles(readTree(dir), titlePrefix);
    const pages = flatten(tree);
    const titles = new Map(pages.map((p) => [p.path, p.title]));
    const key = `${dest.space}/${dest.parentId || 'home'}`;
    const map = loadIdMap('confluence', key);
    if (dryRun) {
      for (const p of pages) process.stderr.write(`  ${map.ids[p.path] ? 'update' : 'create'} ${muted(p.title)} ← ${p.path}\n`);
      return log(`Dry run: ${pages.length} page(s) under ${key}`);
    }
    const parent = await rootPageId(api, dest);
    const ids = { ...map.ids };
    const upsert = async (node, parentId) => {
      const body = { storage: { value: toStorage(node.body, node.path, titles), representation: 'storage' } };
      let id = ids[node.path];
      const existing = id ? await api(`/content/${id}?expand=version`).catch(() => undefined) : undefined;
      if (existing) {
        await api(`/content/${id}`, { method: 'PUT', json: { type: 'page', title: node.title, version: { number: existing.version.number + 1 }, ancestors: [{ id: parentId }], body } });
        process.stderr.write(`  updated ${muted(node.title)}\n`);
      } else {
        const created = await api('/content', { method: 'POST', json: { type: 'page', title: node.title, space: { key: dest.space }, ancestors: [{ id: parentId }], body } });
        id = created.id;
        ids[node.path] = id;
        process.stderr.write(`  created ${muted(node.title)}\n`);
      }
      for (const child of node.children) await upsert(child, id);
    };
    try {
      await upsert(tree, parent);
    } finally {
      map.save(ids);
    }
    log(`Pushed ${pages.length} page(s) to ${root}/pages/viewpage.action?pageId=${ids[tree.path]}`);
  },

  async pull(dir, dest, { dryRun }) {
    const { api } = client();
    const rootId = await rootPageId(api, dest);
    const fetchNode = async (id) => {
      const page = await api(`/content/${id}?expand=body.storage`);
      const node = { path: '', title: page.title, body: fromStorage(page.body?.storage?.value), children: [] };
      for (let start = 0; ; start += 100) {
        const kids = await api(`/content/${id}/child/page?limit=100&start=${start}`);
        for (const kid of kids.results) node.children.push(await fetchNode(kid.id));
        if (kids.size < 100) break;
      }
      return node;
    };
    const tree = await fetchNode(rootId);
    const count = flatten(tree).length;
    if (dryRun) return log(`Dry run: would write ${count} page(s) into ${dir}`);
    writeTree(tree, dir);
    log(`Pulled ${count} page(s) into ${dir}`);
  },
};
