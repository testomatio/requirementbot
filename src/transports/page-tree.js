import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, posix } from 'node:path';
import matter from 'gray-matter';
import { Config } from '../config.js';
import { slugify } from '../files.js';

/**
 * A markdown folder seen as a tree of pages, for wiki destinations (Confluence, Notion).
 * Folders are pages whose body is their README.md; other `.md` files are child pages.
 * `path` is relative to the root folder with `/`, e.g. `features/checkout/README.md`.
 */
export class PageTree {
  /** @param {{ path: string, title: string, body: string, id?: string, children?: PageTree[] }} page `id` is the remote page id of a pulled page */
  constructor({ path, title, body, id, children = [] }) {
    this.path = path;
    this.title = title;
    this.body = body;
    this.id = id;
    this.children = children;
  }

  static read(dir, rel = '') {
    const readme = join(dir, 'README.md');
    const { title, body } = existsSync(readme) ? PageTree.splitTitle(readFileSync(readme, 'utf8')) : { body: '' };
    const node = new PageTree({ path: posix.join(rel, 'README.md'), title: title || PageTree.humanize(basename(dir)), body });
    const entries = readdirSync(dir, { withFileTypes: true })
      .filter((e) => !e.name.startsWith('.'))
      .sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) {
        node.children.push(PageTree.read(path, posix.join(rel, entry.name)));
      } else if (entry.name.endsWith('.md') && entry.name !== 'README.md') {
        const page = PageTree.splitTitle(readFileSync(path, 'utf8'));
        node.children.push(new PageTree({ path: posix.join(rel, entry.name), title: page.title || PageTree.humanize(entry.name.replace(/\.md$/, '')), body: page.body }));
      }
    }
    return node;
  }

  /** Write the tree as markdown: pages with children become folders with a README.md. */
  write(dir) {
    for (const [page, path] of this.outputPaths()) {
      const file = join(dir, path);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, page.markdown());
    }
  }

  /**
   * The file `write` puts each page in, relative to the folder. A page keeps the name of its `path`
   * (see `PageIds.restorePaths`), other pages are named after their titles. Pages with children,
   * and pages that were a folder before, become folders with a README.md.
   * @returns {Map<PageTree, string>}
   */
  outputPaths(base = '') {
    const paths = new Map([[this, posix.join(base, 'README.md')]]);
    const saved = (page) => page.path?.replace(/\/README\.md$/, '/');
    const used = new Set(['readme']);
    const names = new Map();
    for (const child of this.children) {
      const name = saved(child) && posix.basename(saved(child), '.md');
      if (!name || used.has(name)) continue;
      names.set(child, name);
      used.add(name);
    }
    for (const child of this.children) {
      let name = names.get(child);
      if (!name) {
        name = slugify(child.title);
        while (used.has(name)) name = `${name}-1`;
        used.add(name);
      }
      if (child.children.length || saved(child)?.endsWith('/')) child.outputPaths(posix.join(base, name)).forEach((path, page) => paths.set(page, path));
      else paths.set(child, posix.join(base, `${name}.md`));
    }
    return paths;
  }

  markdown() {
    return `# ${this.title}\n\n${this.body.trim()}\n`;
  }

  /** @returns {PageTree[]} this page and all descendants */
  pages() {
    return [this, ...this.children.flatMap((child) => child.pages())];
  }

  /** Make titles unique across the tree (Confluence requires unique titles per space). */
  uniqueTitles(prefix = '') {
    const seen = new Set();
    const walk = (node, parent) => {
      let title = `${prefix}${node.title}`;
      if (seen.has(title)) title = `${title} (${parent?.title || node.path})`;
      seen.add(title);
      node.title = title;
      node.children.forEach((child) => walk(child, node));
    };
    walk(this);
    return this;
  }

  /** Resolve a relative markdown link from the page at `fromPath` to a page path in the tree. */
  static resolveLink(fromPath, href) {
    const [file] = href.split('#');
    const target = posix.normalize(posix.join(posix.dirname(fromPath), file));
    return target.endsWith('/') || !target.endsWith('.md') ? posix.join(target, 'README.md') : target;
  }

  /** Split the first `# Title` from the body and drop front matter. */
  static splitTitle(source) {
    const { content } = matter(source);
    const match = content.match(/^\s*#\s+(.+?)\s*#*\s*$/m);
    if (!match || content.slice(0, match.index).trim()) return { title: undefined, body: content.trim() };
    return { title: match[1].trim(), body: content.slice(match.index + match[0].length).trim() };
  }

  static humanize(name) {
    const text = name.replace(/[-_]+/g, ' ').trim();
    return text.charAt(0).toUpperCase() + text.slice(1);
  }
}

/** Remote page ids per destination, kept in `.requirementbot/<kind>-pages.json` so pushes update the same pages. */
export class PageIds {
  constructor(kind, key, cwd = process.cwd()) {
    this.path = join(cwd, Config.DIR_NAME, `${kind}-pages.json`);
    this.key = key;
    this.all = existsSync(this.path) ? JSON.parse(readFileSync(this.path, 'utf8')) : {};
    this.ids = { ...this.all[key] };
  }

  get(path) {
    return this.ids[path];
  }

  set(path, id) {
    this.ids[path] = id;
  }

  /** Give pulled pages the paths they were pushed or pulled from, so their files keep their names. */
  restorePaths(tree) {
    const paths = new Map(Object.entries(this.ids).map(([path, id]) => [id, path]));
    for (const page of tree.pages()) page.path = paths.get(page.id) || '';
  }

  /**
   * Record the pages pull wrote: each page id under the file it was written to, so the next push
   * updates the same pages. Older paths of the same pages are dropped.
   * @param {PageTree} tree pulled pages with their `id`
   */
  remember(tree) {
    const pulled = [...tree.outputPaths()].map(([page, path]) => [path, page.id]);
    const ids = new Set(pulled.map(([, id]) => id));
    for (const [path, id] of Object.entries(this.ids)) if (ids.has(id)) delete this.ids[path];
    pulled.forEach(([path, id]) => this.set(path, id));
    this.save();
  }

  save() {
    mkdirSync(dirname(this.path), { recursive: true });
    writeFileSync(this.path, `${JSON.stringify({ ...this.all, [this.key]: this.ids }, null, 2)}\n`);
  }
}
