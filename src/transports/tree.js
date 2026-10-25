import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, posix } from 'node:path';
import matter from 'gray-matter';
import { projectDir } from '../config.js';
import { slugify } from '../files.js';

/**
 * @typedef {{ path: string, title: string, body: string, children: PageNode[] }} PageNode
 * `path` is relative to the requirements folder, with `/`: `features/checkout/README.md`.
 */

/** Read a markdown folder as a page tree: folders become pages (body from README.md), files become child pages. */
export function readTree(dir, rel = '') {
  const readme = join(dir, 'README.md');
  const { title, body } = existsSync(readme) ? splitTitle(readFileSync(readme, 'utf8')) : { title: undefined, body: '' };
  /** @type {PageNode} */
  const node = { path: posix.join(rel, 'README.md'), title: title || humanize(basename(dir)), body, children: [] };
  const entries = readdirSync(dir, { withFileTypes: true })
    .filter((e) => !e.name.startsWith('.'))
    .sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      node.children.push(readTree(path, posix.join(rel, entry.name)));
    } else if (entry.name.endsWith('.md') && entry.name !== 'README.md') {
      const page = splitTitle(readFileSync(path, 'utf8'));
      node.children.push({ path: posix.join(rel, entry.name), title: page.title || humanize(entry.name.replace(/\.md$/, '')), body: page.body, children: [] });
    }
  }
  return node;
}

/** Write a downloaded page tree back into markdown files. */
export function writeTree(node, dir) {
  mkdirSync(dir, { recursive: true });
  const content = (n) => `# ${n.title}\n\n${n.body.trim()}\n`;
  writeFileSync(join(dir, 'README.md'), content(node));
  const used = new Set(['readme']);
  for (const child of node.children) {
    let name = slugify(child.title);
    while (used.has(name)) name = `${name}-1`;
    used.add(name);
    if (child.children.length) writeTree(child, join(dir, name));
    else writeFileSync(join(dir, `${name}.md`), content(child));
  }
}

export function flatten(node) {
  return [node, ...node.children.flatMap(flatten)];
}

/** Make titles unique across the tree (Confluence requires unique titles per space). */
export function uniqueTitles(root, prefix = '') {
  const seen = new Map();
  const walk = (node, parent) => {
    let title = `${prefix}${node.title}`;
    if (seen.has(title)) title = `${title} (${parent?.title || node.path})`;
    seen.set(title, node.path);
    node.title = title;
    node.children.forEach((child) => walk(child, node));
  };
  walk(root);
  return root;
}

/** Resolve a relative markdown link from the page at `fromPath` to a tree path. */
export function resolveLink(fromPath, href) {
  const [file] = href.split('#');
  const target = posix.normalize(posix.join(posix.dirname(fromPath), file));
  return target.endsWith('/') || !target.endsWith('.md') ? posix.join(target, 'README.md') : target;
}

export function splitTitle(source) {
  const { content } = matter(source);
  const match = content.match(/^\s*#\s+(.+?)\s*#*\s*$/m);
  if (!match || content.slice(0, match.index).trim()) return { title: undefined, body: content.trim() };
  return { title: match[1].trim(), body: content.slice(match.index + match[0].length).trim() };
}

function humanize(name) {
  const text = name.replace(/[-_]+/g, ' ').trim();
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** Page ids per destination, so later pushes update the same pages. */
export function loadIdMap(kind, key, cwd = process.cwd()) {
  const path = join(projectDir(cwd), `${kind}-pages.json`);
  const all = existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : {};
  return {
    ids: all[key] || {},
    save(ids) {
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, `${JSON.stringify({ ...all, [key]: ids }, null, 2)}\n`);
    },
  };
}
