import { marked } from 'marked';
import TurndownService from 'turndown';
import { log, muted } from '../branding.js';
import { requireEnv } from '../config.js';
import { request } from '../http.js';
import { PageIds, PageTree } from './page-tree.js';
import { Transport } from './transport.js';

/**
 * `confluence:<SPACE>[/<parentPageId>]` — mirrors the folder as a page tree under the parent page
 * (the space home page by default). Needs CONFLUENCE_URL, CONFLUENCE_EMAIL, CONFLUENCE_TOKEN.
 */
export class ConfluenceTransport extends Transport {
  static kind = 'confluence';
  static usage = 'confluence:<SPACE>[/<parentPageId>]';

  constructor(target) {
    super(target);
    const [space, parentId] = String(target).split('/');
    if (!space) throw new Error(`Use ${ConfluenceTransport.usage}`);
    this.space = space;
    this.parentId = parentId;
  }

  /** @param {{ dryRun?: boolean, titlePrefix?: string }} options */
  async push(dir, { dryRun, titlePrefix = '' }) {
    const tree = PageTree.read(dir).uniqueTitles(titlePrefix);
    const pages = tree.pages();
    const ids = new PageIds('confluence', `${this.space}/${this.parentId || 'home'}`);
    if (dryRun) {
      for (const p of pages) process.stderr.write(`  ${ids.get(p.path) ? 'update' : 'create'} ${muted(p.title)} ← ${p.path}\n`);
      return log(`Dry run: ${pages.length} page(s) under ${this}`);
    }
    const titles = new Map(pages.map((p) => [p.path, p.title]));
    try {
      await this.upsert(tree, await this.rootPageId(), ids, titles);
    } finally {
      ids.save();
    }
    const rootId = ids.get(tree.path);
    log(`Pushed ${pages.length} page(s) to ${this.baseUrl}/pages/viewpage.action?pageId=${rootId}`);
    log(`Requirements page id: ${rootId}`);
  }

  async upsert(node, parentId, ids, titles) {
    const body = { storage: { value: ConfluenceTransport.toStorage(node.body, node.path, titles), representation: 'storage' } };
    let id = ids.get(node.path);
    const existing = id ? await this.api(`/content/${id}?expand=version`).catch(() => undefined) : undefined;
    if (existing) {
      await this.api(`/content/${id}`, { method: 'PUT', json: { type: 'page', title: node.title, version: { number: existing.version.number + 1 }, ancestors: [{ id: parentId }], body } });
      process.stderr.write(`  updated ${muted(node.title)}\n`);
    } else {
      id = (await this.api('/content', { method: 'POST', json: { type: 'page', title: node.title, space: { key: this.space }, ancestors: [{ id: parentId }], body } })).id;
      ids.set(node.path, id);
      process.stderr.write(`  created ${muted(node.title)}\n`);
    }
    for (const child of node.children) await this.upsert(child, id, ids, titles);
  }

  async pull(dir, { dryRun }) {
    const tree = await this.download(await this.rootPageId());
    const count = tree.pages().length;
    if (dryRun) return log(`Dry run: would write ${count} page(s) into ${dir}`);
    tree.write(dir);
    log(`Pulled ${count} page(s) into ${dir}`);
  }

  async download(id) {
    const page = await this.api(`/content/${id}?expand=body.storage`);
    const node = new PageTree({ path: '', title: page.title, body: ConfluenceTransport.fromStorage(page.body?.storage?.value) });
    for (let start = 0; ; start += 100) {
      const kids = await this.api(`/content/${id}/child/page?limit=100&start=${start}`);
      for (const kid of kids.results) node.children.push(await this.download(kid.id));
      if (kids.size < 100) break;
    }
    return node;
  }

  async rootPageId() {
    if (this.parentId) return this.parentId;
    return (await this.api(`/space/${encodeURIComponent(this.space)}?expand=homepage`)).homepage.id;
  }

  get baseUrl() {
    const [base] = requireEnv('CONFLUENCE_URL');
    const url = base.replace(/\/+$/, '');
    return /atlassian\.net$/.test(new URL(url).host) && !url.endsWith('/wiki') ? `${url}/wiki` : url;
  }

  api(path, options = {}) {
    const [, email, token] = requireEnv('CONFLUENCE_URL', 'CONFLUENCE_EMAIL', 'CONFLUENCE_TOKEN');
    return request(`${this.baseUrl}/rest/api${path}`, { ...options, headers: { Authorization: `Basic ${Buffer.from(`${email}:${token}`).toString('base64')}` } });
  }

  /** Markdown to Confluence storage format; links to other pages in the tree become page links. */
  static toStorage(markdown, fromPath, titles) {
    const html = marked.parse(markdown, { async: false, gfm: true });
    return html
      .replace(/<(br|hr|img)([^>]*?)\s*\/?>/g, '<$1$2 />')
      .replace(/<input([^>]*?)\s*\/?>/g, '<input$1 />')
      .replace(/<a href="([^"#:]+\.md(?:#[^"]*)?|[^"#:]+\/)">([\s\S]*?)<\/a>/g, (match, href, text) => {
        const title = titles.get(PageTree.resolveLink(fromPath, href));
        if (!title) return match;
        const escaped = title.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
        return `<ac:link><ri:page ri:content-title="${escaped}" /><ac:plain-text-link-body><![CDATA[${text.replace(/<[^>]+>/g, '')}]]></ac:plain-text-link-body></ac:link>`;
      });
  }

  static fromStorage(html) {
    const turndown = new TurndownService({ headingStyle: 'atx', codeBlockStyle: 'fenced', bulletListMarker: '-' });
    turndown.addRule('confluenceLink', { filter: (node) => node.nodeName === 'AC:LINK', replacement: (content) => content });
    turndown.addRule('table', { filter: 'table', replacement: (_, table) => ConfluenceTransport.tableToMarkdown(table, turndown) });
    return turndown.turndown(html || '').replace(/^(\s*)(-|\d+\.)\s{2,}/gm, '$1$2 ');
  }

  /**
   * Turndown has no tables: write an HTML table as a markdown table. The first row is always
   * the header, since a markdown table needs one; each cell is flattened to one line.
   */
  static tableToMarkdown(table, turndown) {
    const rows = ConfluenceTransport.tableRows(table).map((tr) => [...tr.childNodes]
      .filter((cell) => cell.nodeName === 'TH' || cell.nodeName === 'TD')
      .map((cell) => turndown.turndown(cell).replace(/\s*\n+\s*/g, ' ').replace(/\|/g, '\\|').trim()));
    if (!rows.length) return '';
    const width = Math.max(...rows.map((row) => row.length));
    const line = (cells) => `| ${Array.from({ length: width }, (_, i) => cells[i] ?? '').join(' | ')} |`;
    const [head, ...rest] = rows;
    return `\n\n${[line(head), line(Array(width).fill('---')), ...rest.map(line)].join('\n')}\n\n`;
  }

  /** Rows of a table (inside thead/tbody/tfoot too), without rows of tables nested in its cells. */
  static tableRows(node) {
    return [...node.childNodes].flatMap((child) => {
      if (child.nodeName === 'TR') return [child];
      return ['THEAD', 'TBODY', 'TFOOT'].includes(child.nodeName) ? ConfluenceTransport.tableRows(child) : [];
    });
  }
}
