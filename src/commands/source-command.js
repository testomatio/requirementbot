import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { Prompt } from '../agent/prompt.js';
import { log, warn } from '../branding.js';
import { Layout } from '../layout.js';
import { TreeFile } from '../tree-file.js';
import { AgentCommand } from './agent-command.js';

/** A command that builds sources into the view's layout, then composes their pages into shared ones. */
export class SourceCommand extends AgentCommand {
  static DECIDED = ['combined', 'sections', 'separate'];

  static configure(cmd) {
    return super.configure(cmd)
      .option('--view <view>', 'output view: combined, sections, separate or auto')
      .option('--rebuild', 'switch to --view: move source folders and compose again, without running skills');
  }

  /** Resolve the view, then build the sources. With `--rebuild`, only re-compose: no skill, no fetch. */
  async run(...args) {
    const options = args.at(-1);
    this.prepare(options);
    if (options.rebuild) return this.compose(options);
    return this.buildSources(...args);
  }

  /** Fetch and build each source through `build`. The base only composes. */
  async buildSources(options) {
    await this.compose(options);
  }

  /** Resolve the view and keep the tree file and layout on `this`. On `--rebuild`, move the folders. */
  prepare(options) {
    mkdirSync(this.requirements.root, { recursive: true });
    this.tree = new TreeFile(this.requirements.root);
    this.layout = new Layout(this.requirements, this.tree);
    const rebuild = Boolean(options.rebuild);
    const view = this.tree.resolve(options.view, { rebuild, composed: this.layout.composed, legacy: this.layout.legacy });
    if (!rebuild) return;
    this.layout.relayout(view);
    this.tree.store(view);
  }

  /** `update` on a source with no folder yet builds it. */
  modeFor(side, name) {
    if (this.mode === 'update' && !existsSync(this.layout.sourceDir(side, name))) return 'build';
    return this.mode;
  }

  /** Run a skill prompt into the source folder, then compose. */
  async build(prompt, options, { side, name }) {
    await this.generate(prompt, options, { tree: this.layout.sourceDir(side, name) });
    await this.compose(options);
  }

  /** Merge pending source pages into `<side>/features`, copy mismatches and write the index. */
  async compose(options) {
    if (this.tree.view === 'auto' && Layout.SIDES.some((side) => this.layout.sources(side).length >= 2)) {
      const view = await this.decideView(options);
      if (view !== 'combined') this.layout.relayout(view);
      this.tree.store(view);
    }
    if (this.tree.view === 'separate') {
      this.requirements.writeIndex('separate');
      return;
    }
    for (const side of Layout.SIDES) {
      for (const name of this.layout.sources(side)) await this.composeSource(side, name, options);
    }
    for (const side of Layout.SIDES) {
      for (const name of this.layout.sources(side)) this.layout.copyMismatches(side, name);
    }
    this.requirements.writeIndex(this.tree.view);
  }

  /** Ask the agent which view fits the sources. */
  async decideView(options) {
    const catalogs = Layout.SIDES.flatMap((side) => this.layout.sources(side).map((name) => {
      const dir = this.layout.sourceDir(side, name);
      return `${name} (${side}): catalog \`${this.rel(join(dir, 'features', '.catalog'))}\`, README \`${this.rel(join(dir, 'README.md'))}\``;
    }));
    const prompt = new Prompt('view', { catalogs: listOrNone(catalogs) });
    const answer = (await (await this.agent(options)).run(prompt)).trim();
    const [first, ...rest] = answer.split('\n');
    const view = first.trim().split(' ')[0].toLowerCase().replace(/[^a-z]/g, '');
    if (!SourceCommand.DECIDED.includes(view)) throw new Error(`Could not decide the view: "${answer}". Run requirementbot compose to retry.`);
    log(`View: ${view}. ${rest.join(' ').trim()}`);
    return view;
  }

  async composeSource(side, name, options) {
    const pending = this.layout.pending(side, name);
    if (!pending.added.length && !pending.changed.length && !pending.removed.length) return;
    const root = this.requirements.root;
    const features = join(root, side, 'features');
    const mapFile = join(root, side, '.compose.json');
    const sources = this.layout.sources(side);
    const hashes = this.layout.hashes(side, name);
    const prompt = new Prompt('compose', {
      view: this.tree.composing,
      side,
      source: name,
      dir: this.rel(this.layout.sourceDir(side, name)),
      added: listOrNone(pending.added.map((path) => this.fromOutput(path))),
      changed: listOrNone(pending.changed.map((path) => this.fromOutput(path))),
      removed: listOrNone(pending.removed.map((path) => this.fromOutput(path))),
      features: this.rel(features),
      map: JSON.stringify(this.mapOf(side, name), null, 2),
      mapFile: this.rel(mapFile),
      others: listOrNone(sources.filter((other) => other !== name).map((other) => `${other}: \`${this.rel(this.layout.sourceDir(side, other))}\``)),
      layout: Prompt.read(`partials/view-${this.tree.composing}`),
    });
    rmSync(mapFile, { force: true });
    await this.generate(prompt, options, { tree: features, kind: 'composed', sources, view: this.tree.composing });
    if (!existsSync(mapFile)) {
      warn(`Compose of ${name} wrote no page map; its pages stay pending`);
      return;
    }
    const map = this.readMap(mapFile);
    rmSync(mapFile);
    if (!map) {
      warn(`Compose of ${name} wrote an unreadable page map; its pages stay pending`);
      return;
    }
    const placed = [...pending.added, ...pending.changed];
    for (const [src, page] of Object.entries(map)) {
      const key = this.toOutput(src);
      if (placed.includes(key)) this.tree.pages[key] = { page: this.toOutput(page), hash: hashes[key] };
    }
    for (const path of pending.removed) delete this.tree.pages[path];
    this.tree.save();
  }

  readMap(file) {
    try {
      return JSON.parse(readFileSync(file, 'utf8'));
    } catch {
      return undefined;
    }
  }

  /** This source's `{ sourcePage: composedPage }`, with paths relative to the working directory. */
  mapOf(side, name) {
    const prefix = `${this.toOutput(this.layout.sourceDir(side, name))}/`;
    const entries = Object.entries(this.tree.pages).filter(([src]) => src.startsWith(prefix));
    return Object.fromEntries(entries.map(([src, { page }]) => [this.fromOutput(src), this.fromOutput(page)]));
  }

  fromOutput(path) {
    return this.rel(join(this.requirements.root, path));
  }

  toOutput(path) {
    return relative(this.requirements.root, resolve(this.cwd, path)).split(sep).join('/');
  }
}

function listOrNone(items) {
  if (!items.length) return '- none';
  return Prompt.list(items);
}
