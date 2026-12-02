import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, posix, relative, sep } from 'node:path';

/**
 * Where each source's skill output lives, per view:
 * `<side>/<name>/` in `separate`, `<side>/.sources/<name>/` otherwise.
 */
export class Layout {
  static SIDES = ['actual', 'expected'];
  static RESERVED = ['features', 'mismatches'];
  static HIDDEN = '.sources';

  /**
   * @param {import('./requirements.js').Requirements} requirements
   * @param {import('./tree-file.js').TreeFile} tree
   */
  constructor(requirements, tree) {
    this.requirements = requirements;
    this.tree = tree;
  }

  /** Folder of one source in the current view. Throws on a reserved name. */
  sourceDir(side, name) {
    if (Layout.RESERVED.includes(name)) throw new Error(`"${name}" is a reserved name. Rename the source.`);
    return this.dirFor(this.tree.view, side, name);
  }

  /** Source names in the current layout, sorted. */
  sources(side) {
    return this.names(this.parentFor(this.tree.view, side));
  }

  /** True when composed pages or hidden source folders exist. */
  get composed() {
    const root = this.requirements.root;
    return Layout.SIDES.some((side) => existsSync(join(root, side, 'features')) || existsSync(join(root, side, Layout.HIDDEN)));
  }

  /** True when a plain source folder exists under a side. */
  get legacy() {
    return Layout.SIDES.some((side) => this.names(join(this.requirements.root, side)).length > 0);
  }

  /** Move every source to where `view` puts it, drop composed pages and forget them. No AI. Refuses a source folder with a reserved name. */
  relayout(view) {
    const taken = Layout.SIDES.flatMap((side) => Layout.RESERVED.map((name) => `${side}/${name}`))
      .find((rel) => this.isSourceOutput(join(this.requirements.root, rel)));
    if (taken) throw new Error(`${taken} is a source folder with a reserved name. Rename or move it, then run again.`);
    for (const side of Layout.SIDES) {
      const base = join(this.requirements.root, side);
      const found = [...this.names(base), ...this.names(join(base, Layout.HIDDEN))];
      for (const name of found) this.move(side, name, view);
      for (const reserved of Layout.RESERVED) rmSync(join(base, reserved), { recursive: true, force: true });
      this.dropEmptyHidden(base);
    }
    this.tree.pages = {};
  }

  /** sha256 of each feature page of a source, keyed by path relative to the output folder. */
  hashes(side, name) {
    const dir = join(this.sourceDir(side, name), 'features');
    if (!existsSync(dir)) return {};
    const hashes = {};
    const files = readdirSync(dir, { recursive: true })
      .filter((rel) => rel.endsWith('.md') && basename(rel) !== 'README.md')
      .filter((rel) => !rel.split(sep).some((part) => part.startsWith('.')))
      .sort();
    for (const rel of files) {
      const key = relative(this.requirements.root, join(dir, rel)).split(sep).join('/');
      hashes[key] = createHash('sha256').update(readFileSync(join(dir, rel))).digest('hex');
    }
    return hashes;
  }

  /** Feature pages of a source added, changed or removed since the last compose. */
  pending(side, name) {
    const now = this.hashes(side, name);
    const prefix = `${relative(this.requirements.root, this.sourceDir(side, name)).split(sep).join('/')}/features/`;
    const before = Object.entries(this.tree.pages).filter(([path]) => path.startsWith(prefix));
    const known = Object.fromEntries(before);
    return {
      added: Object.keys(now).filter((path) => !known[path]).sort(),
      changed: Object.keys(now).filter((path) => known[path] && known[path].hash !== now[path]).sort(),
      removed: Object.keys(known).filter((path) => !now[path]).sort(),
    };
  }

  /** Replace `<side>/mismatches/<name>/` with a copy of the source's mismatches; no link points into `.sources`. */
  copyMismatches(side, name) {
    const sourceDir = this.sourceDir(side, name);
    const from = join(sourceDir, 'mismatches');
    const to = join(this.requirements.root, side, 'mismatches', name);
    rmSync(to, { recursive: true, force: true });
    if (!existsSync(from)) return;
    for (const rel of readdirSync(from, { recursive: true, withFileTypes: true })) {
      if (!rel.isFile()) continue;
      const src = join(rel.parentPath, rel.name);
      const dest = join(to, relative(from, src));
      mkdirSync(dirname(dest), { recursive: true });
      if (!rel.name.endsWith('.md')) {
        writeFileSync(dest, readFileSync(src));
        continue;
      }
      writeFileSync(dest, this.rewriteLinks(readFileSync(src, 'utf8'), src, dest, { from, to }));
    }
  }

  dirFor(view, side, name) {
    return join(this.parentFor(view, side), name);
  }

  parentFor(view, side) {
    const base = join(this.requirements.root, side);
    if (view === 'separate') return base;
    return join(base, Layout.HIDDEN);
  }

  names(dir) {
    if (!existsSync(dir)) return [];
    return readdirSync(dir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && !entry.name.startsWith('.') && !Layout.RESERVED.includes(entry.name))
      .map((entry) => entry.name)
      .sort();
  }

  move(side, name, view) {
    const base = join(this.requirements.root, side);
    const target = this.dirFor(view, side, name);
    const from = [join(base, name), join(base, Layout.HIDDEN, name)].find((dir) => existsSync(dir));
    if (from === target) return;
    mkdirSync(this.parentFor(view, side), { recursive: true });
    renameSync(from, target);
  }

  rewriteLinks(text, src, dest, { from, to }) {
    const srcFolder = this.posixRel(dirname(src));
    const destFolder = this.posixRel(dirname(dest));
    const mismatchesRoot = this.posixRel(from);
    const copyRoot = this.posixRel(to);
    const sourceRoot = posix.dirname(mismatchesRoot);
    return text.replace(/(!?)\[([^\]]*)\]\(([^)\s]+)\)/g, (whole, bang, label, target) => {
      if (target.startsWith('#') || /^[a-z][a-z0-9+.-]*:/i.test(target)) return whole;
      const [path, ...hash] = target.split('#');
      const resolved = posix.normalize(posix.join(srcFolder, path));
      const composed = this.tree.pages[resolved]?.page;
      if (composed) return `${bang}[${label}](${[posix.relative(destFolder, composed), ...hash].join('#')})`;
      if (resolved.startsWith(`${mismatchesRoot}/`)) {
        const copied = posix.join(copyRoot, resolved.slice(mismatchesRoot.length + 1));
        return `${bang}[${label}](${[posix.relative(destFolder, copied), ...hash].join('#')})`;
      }
      if (resolved.startsWith(`${sourceRoot}/`)) return label;
      return `${bang}[${label}](${[posix.relative(destFolder, resolved), ...hash].join('#')})`;
    });
  }

  posixRel(path) {
    return relative(this.requirements.root, path).split(sep).join('/');
  }

  isSourceOutput(dir) {
    if (existsSync(join(dir, 'features', '.catalog'))) return true;
    return existsSync(join(dir, 'README.md')) && existsSync(join(dir, 'features'));
  }

  dropEmptyHidden(base) {
    const hidden = join(base, Layout.HIDDEN);
    if (existsSync(hidden) && readdirSync(hidden).length === 0) rmSync(hidden, { recursive: true });
  }
}
