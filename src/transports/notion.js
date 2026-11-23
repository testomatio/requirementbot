import { Client } from '@notionhq/client';
import { markdownToBlocks } from '@tryfabric/martian';
import { NotionToMarkdown } from 'notion-to-md';
import { log, muted } from '../branding.js';
import { requireEnv } from '../config.js';
import { PageIds, PageTree } from './page-tree.js';
import { Transport } from './transport.js';

/**
 * `notion:<page id or URL>` — mirrors the folder as nested pages under the parent page. Needs NOTION_TOKEN.
 */
export class NotionTransport extends Transport {
  static kind = 'notion';
  static usage = 'notion:<page id or URL>';

  constructor(target) {
    super(target);
    const hex = String(target).replace(/-/g, '').match(/([0-9a-f]{32})(?:\?.*)?$/i);
    if (!hex) throw new Error(`Use ${NotionTransport.usage}`);
    this.pageId = hex[1].toLowerCase();
  }

  get client() {
    this._client ||= new Client({ auth: requireEnv('NOTION_TOKEN')[0] });
    return this._client;
  }

  async push(dir, { dryRun }) {
    const tree = PageTree.read(dir);
    const pages = tree.pages();
    const ids = new PageIds('notion', this.pageId);
    if (dryRun) {
      for (const p of pages) process.stderr.write(`  ${ids.get(p.path) ? 'update' : 'create'} ${muted(p.title)} ← ${p.path}\n`);
      return log(`Dry run: ${pages.length} page(s) under ${this.pageId}`);
    }
    try {
      await this.upsert(tree, this.pageId, ids);
    } finally {
      ids.save();
    }
    const rootId = ids.get(tree.path).replace(/-/g, '');
    log(`Pushed ${pages.length} page(s) to https://www.notion.so/${rootId}`);
    log(`Requirements page id: ${rootId}`);
  }

  async upsert(node, parentId, ids) {
    const blocks = NotionTransport.dropRelativeLinks(markdownToBlocks(node.body));
    let id = ids.get(node.path);
    const existing = id ? await this.client.pages.retrieve({ page_id: id }).catch(() => undefined) : undefined;
    if (existing && !existing.archived && !existing.in_trash) {
      await this.client.pages.update({ page_id: id, properties: this.titleProperty(node.title) });
      for (const block of await this.children(id)) {
        if (block.type !== 'child_page' && block.type !== 'child_database') await this.client.blocks.delete({ block_id: block.id });
      }
      await this.append(id, blocks);
      process.stderr.write(`  updated ${muted(node.title)}\n`);
    } else {
      id = (await this.client.pages.create({ parent: { page_id: parentId }, properties: this.titleProperty(node.title), children: blocks.slice(0, 100) })).id;
      ids.set(node.path, id);
      await this.append(id, blocks.slice(100));
      process.stderr.write(`  created ${muted(node.title)}\n`);
    }
    for (const child of node.children) await this.upsert(child, id, ids);
  }

  async pull(dir, { dryRun }) {
    const converter = new NotionToMarkdown({ notionClient: this.client });
    converter.setCustomTransformer('child_page', () => '');
    converter.setCustomTransformer('child_database', () => '');
    const page = await this.client.pages.retrieve({ page_id: this.pageId });
    const title = Object.values(page.properties || {}).find((p) => p.type === 'title')?.title?.map((t) => t.plain_text).join('');
    const tree = await this.download(converter, page.id, title || 'Requirements');
    const count = tree.pages().length;
    if (dryRun) return log(`Dry run: would write ${count} page(s) into ${dir}`);
    // ids are kept under the parent of the pulled page: a push to that parent updates the same pages
    const ids = page.parent?.type === 'page_id' ? new PageIds('notion', page.parent.page_id.replace(/-/g, '')) : undefined;
    ids?.restorePaths(tree);
    tree.write(dir);
    ids?.remember(tree);
    log(`Pulled ${count} page(s) into ${dir}`);
  }

  async download(converter, id, title) {
    const body = converter.toMarkdownString(await converter.pageToMarkdown(id)).parent || '';
    const node = new PageTree({ path: '', id, title, body });
    for (const block of await this.children(id)) {
      if (block.type === 'child_page') node.children.push(await this.download(converter, block.id, block.child_page.title));
    }
    return node;
  }

  async children(blockId) {
    const blocks = [];
    let cursor;
    do {
      const page = await this.client.blocks.children.list({ block_id: blockId, start_cursor: cursor, page_size: 100 });
      blocks.push(...page.results);
      cursor = page.has_more ? page.next_cursor : undefined;
    } while (cursor);
    return blocks;
  }

  async append(blockId, blocks) {
    for (let i = 0; i < blocks.length; i += 100) {
      await this.client.blocks.children.append({ block_id: blockId, children: blocks.slice(i, i + 100) });
    }
  }

  titleProperty(title) {
    return { title: { title: [{ type: 'text', text: { content: title.slice(0, 2000) } }] } };
  }

  /**
   * Notion rejects the whole request on a link that is not an absolute URL (`Invalid URL for link`):
   * relative links (`checkout.md`, `mismatches/`, `#section`) keep only their text.
   */
  static dropRelativeLinks(blocks) {
    const walk = (value) => {
      if (Array.isArray(value)) return value.forEach(walk);
      if (!value || typeof value !== 'object') return;
      if (value.text?.link && !/^(https?|mailto):/i.test(value.text.link.url)) delete value.text.link;
      Object.values(value).forEach(walk);
    };
    walk(blocks);
    return blocks;
  }
}
