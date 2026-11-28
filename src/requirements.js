import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { mdq } from 'mdq-cli';
import { Layout } from './layout.js';
import { PageTree } from './transports/page-tree.js';

/**
 * The requirements folder: where each generator writes, mdq queries over its pages,
 * structure checks, and the root index.
 *
 *   actual/<repo>/       generate:from-code (its mismatches/: code vs claims in the repo)
 *   expected/<source>/   generate:from-issues, generate:from-docs (its mismatches/: contradictions inside the source)
 *   mismatches/          check: mismatches between sources
 *
 * `actual` and `expected` are strict names (docs/structure.md): every source folder is inside one of them.
 */
export class Requirements {
  static ACTUAL = 'actual';
  static EXPECTED = 'expected';
  static FEATURE_SECTIONS = ['Behaviors'];
  static SOURCE_MISMATCH_SECTIONS = ['Difference', 'Impact', 'Solution', 'Sources'];
  static PRODUCT_MISMATCH_SECTIONS = ['Difference', 'Impact', 'Likely cause', 'Solution', 'Sources'];

  constructor(root, cwd = process.cwd()) {
    this.root = root;
    this.cwd = cwd;
  }

  get exists() {
    return existsSync(this.root);
  }

  /** How it works now: one folder per code repository. */
  actualDir(repo) {
    return join(this.root, Requirements.ACTUAL, repo);
  }

  /** What was intended to be built: one folder per issue tracker or docs source. */
  expectedDir(source) {
    return join(this.root, Requirements.EXPECTED, source);
  }

  get mismatchesDir() {
    return join(this.root, 'mismatches');
  }

  /** Cataloged sources, for `check`. */
  catalogs() {
    const catalogs = [];
    const add = (name, dir) => existsSync(join(dir, 'features', '.catalog')) && catalogs.push({ name, path: join(dir, 'features', '.catalog') });
    const sources = (side) => this.subdirs(side).filter((name) => !Layout.RESERVED.includes(name));
    for (const name of sources(Requirements.ACTUAL)) add(name, this.actualDir(name));
    for (const name of sources(Requirements.EXPECTED)) add(name, this.expectedDir(name));
    for (const side of Layout.SIDES) {
      const hidden = join(this.root, side, Layout.HIDDEN);
      if (!existsSync(hidden)) continue;
      for (const entry of readdirSync(hidden, { withFileTypes: true }).filter((e) => e.isDirectory()).sort((a, b) => a.name.localeCompare(b.name))) {
        add(entry.name, join(hidden, entry.name));
      }
    }
    return catalogs;
  }

  /** Markdown files under `path`, skipping hidden folders such as `.catalog`. */
  files(path = this.root) {
    if (!existsSync(path)) return [];
    if (statSync(path).isFile()) return path.endsWith('.md') ? [path] : [];
    return readdirSync(path, { withFileTypes: true })
      .filter((entry) => !entry.name.startsWith('.'))
      .sort((a, b) => a.name.localeCompare(b.name))
      .flatMap((entry) => {
        const child = join(path, entry.name);
        if (entry.isDirectory()) return this.files(child);
        return entry.name.endsWith('.md') ? [child] : [];
      });
  }

  /**
   * Run an mdq selector over markdown files.
   * @returns {{ file: string, count: number, text: string, rows?: object[] }[]}
   */
  query(selector, paths = [this.root], { json = false } = {}) {
    return paths.flatMap((path) => this.files(path)).flatMap((file) => {
      const result = mdq(readFileSync(file, 'utf8')).query(selector);
      const count = result.count();
      if (!count) return [];
      const match = { file: relative(this.cwd, file), count, text: result.text() };
      if (json) match.rows = result.rows();
      return [match];
    });
  }

  /**
   * Check generated pages for the sections their skill layout requires.
   * @param {string} dir a generated tree: a source folder in `actual/` or `expected/`, or product mismatches
   * @param {'source'|'product-mismatches'|'composed'} kind `composed`: shared feature pages in `<side>/features`
   * @param {string[]} sources known source names, for `composed`
   * @param {'combined'|'sections'} [view] page shape a `composed` tree must have
   * @returns {string[]} problems
   */
  validate(dir, kind = 'source', sources = [], view = undefined) {
    const problems = [];
    if (!existsSync(join(dir, 'README.md'))) problems.push(`${relative(this.cwd, dir)}/README.md is missing`);
    for (const file of this.files(dir).filter((f) => basename(f) !== 'README.md')) {
      const rel = relative(this.cwd, file);
      const inMismatches = rel.split(/[\\/]/).includes('mismatches');
      if (kind === 'product-mismatches' && !inMismatches) continue;
      const text = readFileSync(file, 'utf8');
      const doc = mdq(text);
      if (kind === 'composed') {
        problems.push(...new ComposedPage(rel, doc, text, basename(dirname(resolve(dir))), sources, view).problems());
        continue;
      }
      if (!doc.query('h1').exists()) problems.push(`${rel}: no "# Title" heading`);
      for (const section of this.requiredSections(kind, inMismatches)) {
        if (!doc.section(section).exists()) problems.push(`${rel}: missing "## ${section}" section`);
      }
      if (!inMismatches && doc.section('Behaviors').exists() && !doc.query('section("Behaviors") item').exists() && !doc.query('section("Behaviors") h3').exists()) {
        problems.push(`${rel}: "## Behaviors" lists no behaviors`);
      }
    }
    return problems;
  }

  requiredSections(kind, inMismatches) {
    if (!inMismatches) return Requirements.FEATURE_SECTIONS;
    return kind === 'product-mismatches' ? Requirements.PRODUCT_MISMATCH_SECTIONS : Requirements.SOURCE_MISMATCH_SECTIONS;
  }

  /** Write the root README.md: one link per generated tree. */
  writeIndex(view = 'separate') {
    if (view !== 'separate') return this.writeComposedIndex();
    const lines = ['# Requirements', '', 'Generated by [requirementbot](https://github.com/testomatio/requirementbot).', ''];
    const section = (heading, entries) => entries.length && lines.push(`## ${heading}`, '', ...entries, '');
    const sources = (role) => this.subdirs(role).map((name) => this.link(`${role}/${name}`, name));
    section('Actual: how it works now', sources(Requirements.ACTUAL));
    section('Expected: what was intended to be built', sources(Requirements.EXPECTED));
    section('Mismatches inside sources', [Requirements.ACTUAL, Requirements.EXPECTED].flatMap((role) => this.subdirs(role)
      .filter((name) => existsSync(join(this.root, role, name, 'mismatches', 'README.md')))
      .map((name) => `- [${name}](${role}/${name}/mismatches/README.md)`)));
    section('Mismatches between sources', existsSync(this.mismatchesDir) ? [this.link('mismatches', 'Mismatches')] : []);
    if (lines.length > 4) writeFileSync(join(this.root, 'README.md'), `${lines.join('\n').trim()}\n`);
  }

  /** Root README.md of a composed tree: shared feature pages and mismatches per source. */
  writeComposedIndex() {
    const lines = ['# Requirements', '', 'Generated by [requirementbot](https://github.com/testomatio/requirementbot).', ''];
    const section = (heading, entries) => entries.length && lines.push(`## ${heading}`, '', ...entries, '');
    const features = (side) => (existsSync(join(this.root, side, 'features', 'README.md')) ? [this.link(`${side}/features`, 'Features')] : []);
    section('Actual: how it works now', features(Requirements.ACTUAL));
    section('Expected: what was intended to be built', features(Requirements.EXPECTED));
    section('Mismatches inside sources', Layout.SIDES.flatMap((side) => this.subdirs(`${side}/mismatches`)
      .filter((name) => existsSync(join(this.root, side, 'mismatches', name, 'README.md')))
      .map((name) => `- [${name}](${side}/mismatches/${name}/README.md)`)));
    section('Mismatches between sources', existsSync(join(this.mismatchesDir, 'README.md')) ? [this.link('mismatches', 'Mismatches')] : []);
    if (lines.length > 4) writeFileSync(join(this.root, 'README.md'), `${lines.join('\n').trim()}\n`);
  }

  link(rel, fallback) {
    const readme = join(this.root, rel, 'README.md');
    const title = existsSync(readme) ? PageTree.splitTitle(readFileSync(readme, 'utf8')).title : undefined;
    return `- [${title || fallback}](${rel}/README.md)`;
  }

  subdirs(group) {
    const dir = join(this.root, group);
    if (!existsSync(dir)) return [];
    return readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory() && !e.name.startsWith('.')).map((e) => e.name).sort();
  }
}

/** Structure checks of one shared feature page (a `composed` tree). */
class ComposedPage {
  constructor(rel, doc, text, side, sources, view) {
    this.rel = rel;
    this.doc = doc;
    this.text = text;
    this.side = side;
    this.sources = sources;
    this.view = view;
  }

  problems() {
    const problems = [];
    if (!this.doc.query('h1').exists()) problems.push(`${this.rel}: no "# Title" heading`);
    if (!this.doc.section('Behaviors').exists()) {
      problems.push(`${this.rel}: missing "## Behaviors" section`);
    } else if (!this.doc.query('section("Behaviors") item').exists() && !this.doc.query('section("Behaviors") h3').exists()) {
      problems.push(`${this.rel}: "## Behaviors" lists no behaviors`);
    }
    problems.push(...this.behaviors());
    if (this.linkTargets().some((target) => target.split(/[\\/]/).includes(Layout.HIDDEN))) problems.push(`${this.rel}: links into .sources`);
    const hasSources = this.doc.section('Sources').exists();
    if (this.side === Requirements.EXPECTED && !hasSources) problems.push(`${this.rel}: missing "## Sources" section`);
    if (this.side === Requirements.EXPECTED && hasSources && !this.doc.query('section("Sources") item').exists()) {
      problems.push(`${this.rel}: "## Sources" lists no sources`);
    }
    if (this.side === Requirements.ACTUAL && hasSources) problems.push(`${this.rel}: "## Sources" is for expected pages only`);
    return problems;
  }

  /** Targets of `[text](target)` links, outside inline code. */
  linkTargets() {
    const prose = this.text.split('`').filter((_, i) => i % 2 === 0).join(' ');
    return prose.split('](').slice(1).map((part) => part.split(')')[0].trim().split(' ')[0].split('#')[0]);
  }

  behaviors() {
    const problems = [];
    let grouped = false;
    for (const line of this.doc.query('section("Behaviors")').text().split('\n')) {
      if (line.startsWith('### ')) {
        grouped = true;
        const name = line.slice(4).trim();
        if (!this.sources.includes(name)) problems.push(`${this.rel}: unknown source "${name}"`);
        if (this.view === 'combined') problems.push(`${this.rel}: "### ${name}" groups are for the sections view; tag each behavior instead`);
        continue;
      }
      if (!line.startsWith('- ')) continue;
      const behavior = line.slice(2).trim();
      if (this.view === 'sections') {
        if (!grouped) problems.push(`${this.rel}: behavior "${behavior}" is outside a "### <source>" group`);
        if (ComposedPage.tag(line.trim())) problems.push(`${this.rel}: behavior "${behavior}" has a source tag; the sections view uses "### <source>" groups`);
        continue;
      }
      if (grouped && !this.view) continue;
      const names = ComposedPage.tag(line.trim());
      if (!names) {
        problems.push(`${this.rel}: behavior "${behavior}" has no source tag`);
        continue;
      }
      for (const name of names.filter((n) => !this.sources.includes(n))) problems.push(`${this.rel}: unknown source "${name}"`);
    }
    return problems;
  }

  /** Names in a trailing `[a, b]`; a link ends with `)`, so it is never a tag. */
  static tag(line) {
    if (!line.endsWith(']')) return undefined;
    const start = line.lastIndexOf('[');
    if (start < 0) return undefined;
    const names = line.slice(start + 1, -1).split(',').map((n) => n.trim()).filter(Boolean);
    return names.length ? names : undefined;
  }
}
