import { Client } from '@notionhq/client';
import { markdownToBlocks } from '@tryfabric/martian';
import { NotionToMarkdown } from 'notion-to-md';
import { log, muted } from '../branding.js';
import { requireEnv } from '../config.js';
import { flatten, loadIdMap, readTree, writeTree } from './tree.js';

/** `notion:<page id or URL>` → 32-hex page id. */
export function parseNotion(target) {
  const hex = String(target).replace(/-/g, '').match(/([0-9a-f]{32})(?:\?.*)?$/i);
  if (!hex) throw new Error('Use notion:<parent page id or URL>');
  return { pageId: hex[1].toLowerCase() };
}

function client() {
  const [auth] = requireEnv('NOTION_TOKEN');
  return new Client({ auth });
}

function titleProperty(title) {
  return { title: { title: [{ type: 'text', text: { content: title.slice(0, 2000) } }] } };
}

async function listChildren(notion, blockId) {
  const blocks = [];
  let cursor;
  do {
    const page = await notion.blocks.children.list({ block_id: blockId, start_cursor: cursor, page_size: 100 });
    blocks.push(...page.results);
    cursor = page.has_more ? page.next_cursor : undefined;
  } while (cursor);
  return blocks;
}

async function appendBlocks(notion, blockId, blocks) {
  for (let i = 0; i < blocks.length; i += 100) {
    await notion.blocks.children.append({ block_id: blockId, children: blocks.slice(i, i + 100) });
  }
}

export const notionTransport = {
  async push(dir, dest, { dryRun }) {
    const tree = readTree(dir);
    const pages = flatten(tree);
    const map = loadIdMap('notion', dest.pageId);
    if (dryRun) {
      for (const p of pages) process.stderr.write(`  ${map.ids[p.path] ? 'update' : 'create'} ${muted(p.title)} ← ${p.path}\n`);
      return log(`Dry run: ${pages.length} page(s) under ${dest.pageId}`);
    }
    const notion = client();
    const ids = { ...map.ids };
    const upsert = async (node, parentId) => {
      const blocks = markdownToBlocks(node.body);
      let id = ids[node.path];
      const existing = id ? await notion.pages.retrieve({ page_id: id }).catch(() => undefined) : undefined;
      if (existing && !existing.archived && !existing.in_trash) {
        await notion.pages.update({ page_id: id, properties: titleProperty(node.title) });
        for (const block of await listChildren(notion, id)) {
          if (block.type !== 'child_page' && block.type !== 'child_database') await notion.blocks.delete({ block_id: block.id });
        }
        await appendBlocks(notion, id, blocks);
        process.stderr.write(`  updated ${muted(node.title)}\n`);
      } else {
        const created = await notion.pages.create({ parent: { page_id: parentId }, properties: titleProperty(node.title), children: blocks.slice(0, 100) });
        id = created.id;
        ids[node.path] = id;
        await appendBlocks(notion, id, blocks.slice(100));
        process.stderr.write(`  created ${muted(node.title)}\n`);
      }
      for (const child of node.children) await upsert(child, id);
    };
    try {
      await upsert(tree, dest.pageId);
    } finally {
      map.save(ids);
    }
    log(`Pushed ${pages.length} page(s) to https://www.notion.so/${ids[tree.path].replace(/-/g, '')}`);
  },

  async pull(dir, dest, { dryRun }) {
    const notion = client();
    const n2m = new NotionToMarkdown({ notionClient: notion });
    n2m.setCustomTransformer('child_page', () => '');
    n2m.setCustomTransformer('child_database', () => '');
    const fetchNode = async (id, title) => {
      const markdown = n2m.toMarkdownString(await n2m.pageToMarkdown(id)).parent || '';
      const node = { path: '', title, body: markdown, children: [] };
      for (const block of await listChildren(notion, id)) {
        if (block.type === 'child_page') node.children.push(await fetchNode(block.id, block.child_page.title));
      }
      return node;
    };
    const page = await notion.pages.retrieve({ page_id: dest.pageId });
    const titleProp = Object.values(page.properties || {}).find((p) => p.type === 'title');
    const tree = await fetchNode(dest.pageId, titleProp?.title?.map((t) => t.plain_text).join('') || 'Requirements');
    const count = flatten(tree).length;
    if (dryRun) return log(`Dry run: would write ${count} page(s) into ${dir}`);
    writeTree(tree, dir);
    log(`Pulled ${count} page(s) into ${dir}`);
  },
};
