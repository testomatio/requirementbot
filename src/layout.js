import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync } from 'node:fs';
import { basename, join, relative, sep } from 'node:path';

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

  /** Move every source to where `view` puts it, drop composed pages and forget them. No AI. */
  relayout(view) {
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

  dropEmptyHidden(base) {
    const hidden = join(base, Layout.HIDDEN);
    if (existsSync(hidden) && readdirSync(hidden).length === 0) rmSync(hidden, { recursive: true });
  }
}
