import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, posix } from 'node:path';
import { log, muted, warn } from '../branding.js';
import { slugify } from '../files.js';
import { request } from '../http.js';
import { Requirements } from '../requirements.js';
import { PageIds, PageTree } from './page-tree.js';
import { Transport } from './transport.js';

/**
 * One folder of markdown files flattened into one Testomat.io text requirement.
 * `side` is `expected` or `actual`; `path` is the folder relative to that side, e.g. `features/project/runs`,
 * and gives the title `Project Runs`. Each file in the description is preceded by a marker
 * comment with its path, so a pull can split the requirement back into files.
 */
export class RequirementFolder {
  static MIN_LENGTH = 500;
  static MARKER = /<!--\s*requirementbot:\s*(\S+?)\s*-->/g;
  static SMALL_WORDS = /^(a|an|and|as|at|by|for|from|in|of|on|or|the|to|with)$/i;

  /** @param {{ side: string, path: string, files: { path: string, content: string }[], names?: string[] }} folder `names` holds a readable name per folder of `path` */
  constructor({ side, path, files, names }) {
    this.side = side;
    this.path = path;
    this.files = files;
    this.names = names || path.split('/').map((folder) => RequirementFolder.nameOf(folder));
  }

  /**
   * Every folder under `<root>/<side>` with at least one page besides README.md. Hidden folders
   * (`.source`, `.catalog`) are skipped; folders that only hold a README.md are indexes.
   * @returns {RequirementFolder[]}
   */
  static read(root, side) {
    const folders = [];
    const walk = (rel, names) => {
      const dir = join(root, side, rel);
      const entries = readdirSync(dir, { withFileTypes: true }).filter((e) => !e.name.startsWith('.'));
      const pages = entries.filter((e) => e.isFile() && e.name.endsWith('.md')).map((e) => e.name);
      if (pages.some((name) => name !== 'README.md')) {
        const ordered = [...pages].sort((a, b) => (a === 'README.md' ? -1 : b === 'README.md' ? 1 : a.localeCompare(b)));
        const files = ordered.map((name) => ({ path: posix.join(side, rel, name), content: readFileSync(join(dir, name), 'utf8') }));
        folders.push(new RequirementFolder({ side, path: rel, files, names: rel ? names : undefined }));
      }
      for (const e of entries.filter((e) => e.isDirectory()).sort((a, b) => a.name.localeCompare(b.name))) {
        const readme = join(dir, e.name, 'README.md');
        const heading = existsSync(readme) ? PageTree.splitTitle(readFileSync(readme, 'utf8')).title : undefined;
        walk(posix.join(rel, e.name), [...names, RequirementFolder.nameOf(e.name, heading)]);
      }
    };
    if (existsSync(join(root, side))) walk('', []);
    return folders;
  }

  /**
   * Readable name of one folder: `agent-skills` → `Agent Skills`. When the README heading is the same
   * name, its spelling is used, so `ci-cd` with `# CI/CD` gives `CI/CD`.
   */
  static nameOf(folder, heading = '') {
    const letters = (text) => text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
    const words = (letters(heading) === letters(folder) ? heading : folder).replace(/[-_`*]+/g, ' ').trim().split(/\s+/);
    return words.map((word, i) => (i && RequirementFolder.SMALL_WORDS.test(word) ? word.toLowerCase() : word.charAt(0).toUpperCase() + word.slice(1))).join(' ');
  }

  /** Split a requirement description at its markers. Text before the first marker is dropped. */
  static parse(description) {
    const text = String(description || '');
    const marks = [...text.matchAll(RequirementFolder.MARKER)];
    return marks.map((mark, i) => ({
      path: mark[1],
      content: `${text.slice(mark.index + mark[0].length, marks[i + 1]?.index ?? text.length).trim()}\n`,
    }));
  }

  /** Sides (`expected`, `actual`) a remote description holds files of. */
  static sides(description) {
    return [...new Set(RequirementFolder.parse(description).map((file) => file.path.split('/')[0]))];
  }

  /** Folders a remote description holds files of, as `key`s. */
  static keys(description) {
    return [...new Set(RequirementFolder.parse(description).map((file) => posix.dirname(file.path)))];
  }

  /** Remembered-id key: unique across both sides. */
  get key() {
    return posix.join(this.side, this.path);
  }

  /**
   * Names of the folders in the path. The `features` folder of the layout is left out, and
   * `mismatches/<source>` reads `<Source> Mismatches`.
   */
  get title() {
    if (!this.path) return RequirementFolder.nameOf(this.side);
    const folders = this.path.split('/');
    const names = [...this.names];
    if (folders[0] === 'mismatches') names.push(names.shift());
    const features = folders.slice(0, -1).indexOf('features');
    if (features === 0 || features === 1) names.splice(features, 1);
    return names.join(' ');
  }

  /** Title given by older versions, e.g. `features-project-runs`. */
  get slug() {
    return this.path ? this.path.split('/').join('-') : this.side;
  }

  get description() {
    return this.files.map((file) => `<!-- requirementbot: ${file.path} -->\n\n${file.content.trim()}`).join('\n\n');
  }

  get hash() {
    return createHash('sha256').update(this.description).digest('hex').slice(0, 16);
  }

  get tooShort() {
    return this.description.length < RequirementFolder.MIN_LENGTH;
  }
}

/**
 * `testomatio:<project-id>` — every folder of `requirements/expected` (or `actual`) becomes one text
 * requirement in the project, through the public API v2. Needs TESTOMATIO_PROJECT_TOKEN (or
 * TESTOMATIO_API_TOKEN); TESTOMATIO_BASE_URL defaults to https://app.testomat.io.
 */
export class TestomatioTransport extends Transport {
  static kind = 'testomatio';
  static usage = 'testomatio:<project-id>';
  static SIDES = [Requirements.EXPECTED, Requirements.ACTUAL];
  /** Requirements created in Testomat.io without markers are pulled into this source folder. */
  static PULL_SOURCE = 'testomatio';

  /** Project id from the environment, so `push testomatio` works without a target. */
  static defaultTarget() {
    return process.env.TESTOMATIO_PROJECT_ID;
  }

  constructor(target) {
    super(target);
    this.projectId = String(target).trim().replace(/^\/+|\/+$/g, '');
    if (!this.projectId || this.projectId.includes('/')) throw new Error(`Use ${TestomatioTransport.usage}`);
  }

  /** `--expected` and `--actual` pick the sides; expected alone by default. */
  static sides({ expected, actual } = {}) {
    if (!expected && !actual) return [Requirements.EXPECTED];
    return TestomatioTransport.SIDES.filter((side) => ({ expected, actual })[side]);
  }

  /** @param {{ dryRun?: boolean, expected?: boolean, actual?: boolean }} options */
  async push(dir, options) {
    const sides = TestomatioTransport.sides(options);
    const folders = sides.flatMap((side) => RequirementFolder.read(dir, side));
    if (!folders.length) return log(`Nothing to push: no folders with pages in ${sides.map((s) => join(dir, s)).join(', ')}`);
    const ids = new PageIds(this.kind, this.projectId);
    const remote = await this.list();
    const counts = { created: 0, updated: 0, unchanged: 0, skipped: 0 };
    try {
      for (const folder of folders) counts[await this.upsert(folder, remote, ids, options.dryRun)]++;
    } finally {
      if (!options.dryRun) ids.save();
    }
    const summary = Object.entries(counts).filter(([, n]) => n).map(([what, n]) => `${n} ${what}`).join(', ');
    log(`${options.dryRun ? 'Dry run: ' : 'Pushed '}${folders.length} requirement(s) to ${this.projectUrl}: ${summary}`);
  }

  /** @returns {Promise<'created'|'updated'|'unchanged'|'skipped'>} */
  async upsert(folder, remote, ids, dryRun) {
    const line = (what) => process.stderr.write(`  ${what} ${muted(folder.title)} ← ${folder.key}/\n`);
    if (folder.tooShort) {
      warn(`  skipped ${folder.title}: shorter than ${RequirementFolder.MIN_LENGTH} characters, which Testomat.io requires`);
      return 'skipped';
    }
    const stored = ids.get(folder.key);
    const own = remote.find((r) => r.id === stored?.id) || remote.find((r) => RequirementFolder.keys(r.description).includes(folder.key));
    const named = (name) => remote.find((r) => (r.source_key || r.title) === name);
    const existing = own || named(folder.slug) || named(folder.title);
    if (existing && !own && !TestomatioTransport.adoptable(folder, existing)) {
      const keys = RequirementFolder.keys(existing.description);
      warn(`  skipped ${folder.title}: requirement ${existing.id} has the same name and ${keys.length ? `holds ${keys.join(', ')}` : 'was not written by requirementbot'}`);
      return 'skipped';
    }
    const same = Boolean(existing) && stored?.id === existing.id && stored.hash === folder.hash;
    const rename = existing?.title === folder.slug && folder.slug !== folder.title;
    if (same && !rename) return 'unchanged';
    const what = existing ? 'updated' : 'created';
    line(dryRun ? (existing ? 'update' : 'create') : what);
    if (dryRun) return what;
    const title = { title: folder.title };
    const description = { description: folder.description };
    const { data } = existing
      ? await this.api(`/requirements/${existing.id}`, { method: 'PATCH', json: { ...(rename && title), ...(!same && description) } })
      : await this.api('/requirements', { method: 'POST', json: { ...title, ...description, source_type: 'text' } });
    ids.set(folder.key, { id: data.id, hash: folder.hash });
    return what;
  }

  /**
   * A requirement known only by its name may be overwritten when it has the path title of an older
   * version and no pages of the other side. A readable title may be a requirement a person wrote.
   */
  static adoptable(folder, requirement) {
    if ((requirement.source_key || requirement.title) !== folder.slug) return false;
    const sides = RequirementFolder.sides(requirement.description);
    return !sides.length || sides.includes(folder.side);
  }

  /** @param {{ dryRun?: boolean, expected?: boolean, actual?: boolean }} options */
  async pull(dir, options) {
    const sides = TestomatioTransport.sides(options);
    const ids = new PageIds(this.kind, this.projectId);
    const writes = [];
    for (const requirement of await this.list()) {
      const files = RequirementFolder.parse(requirement.description);
      if (!files.length) {
        if (!sides.includes(Requirements.EXPECTED)) continue;
        const path = posix.join(Requirements.EXPECTED, TestomatioTransport.PULL_SOURCE, `${slugify(requirement.title) || requirement.id}.md`);
        writes.push({ path, content: `# ${requirement.title}\n\n${String(requirement.description || '').trim()}\n` });
        continue;
      }
      const own = files.filter((file) => sides.includes(file.path.split('/')[0]) && TestomatioTransport.safePath(file.path));
      writes.push(...own);
      const folders = new Set(own.map((file) => posix.dirname(file.path)));
      for (const folder of folders) ids.set(folder, { id: requirement.id });
    }
    if (options.dryRun) {
      for (const file of writes) process.stderr.write(`  write ${muted(file.path)}\n`);
      return log(`Dry run: would write ${writes.length} file(s) into ${dir}`);
    }
    for (const file of writes) {
      const target = join(dir, file.path);
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, file.content);
    }
    ids.save();
    log(`Pulled ${writes.length} file(s) from ${this.projectUrl} into ${dir}`);
  }

  /** A marker path from the server must stay inside the requirements folder. */
  static safePath(path) {
    const normalized = posix.normalize(path);
    return normalized === path && !normalized.startsWith('../') && !posix.isAbsolute(normalized) && normalized.endsWith('.md');
  }

  /** All text requirements of the project. */
  async list() {
    const all = [];
    for (let page = 1; ; page++) {
      const { data, meta } = await this.api(`/requirements?source=text&per_page=100&page=${page}`);
      all.push(...data);
      if (!meta?.has_more) return all;
    }
  }

  get baseUrl() {
    return (process.env.TESTOMATIO_BASE_URL || 'https://app.testomat.io').replace(/\/+$/, '');
  }

  get projectUrl() {
    return `${this.baseUrl}/projects/${this.projectId}/requirements`;
  }

  get token() {
    const token = process.env.TESTOMATIO_PROJECT_TOKEN || process.env.TESTOMATIO_API_TOKEN;
    if (!token) throw new Error('Missing environment variable: TESTOMATIO_PROJECT_TOKEN (or TESTOMATIO_API_TOKEN)');
    return token;
  }

  api(path, options = {}) {
    return request(`${this.baseUrl}/api/v2/${encodeURIComponent(this.projectId)}${path}`, { ...options, headers: { Authorization: `Bearer ${this.token}` } });
  }
}
