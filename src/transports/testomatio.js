import { log, muted, warn } from '../branding.js';
import { requireEnv } from '../config.js';
import { request } from '../http.js';
import { PageIds, PageTree } from './page-tree.js';
import { Transport } from './transport.js';

/**
 * `testomatio:<project_slug>` — one text requirement per markdown page (requirements are flat, so the
 * folder tree is flattened). Ids are kept in `.requirementbot/testomatio-pages.json`, so a second push
 * updates the same requirements. Push only. Needs TESTOMATIO_URL and TESTOMATIO_API_TOKEN.
 */
export class TestomatioTransport extends Transport {
  static kind = 'testomatio';
  static usage = 'testomatio:<project_slug>';
  /** Testomat.io rejects text requirements with a shorter description. */
  static MIN_DESCRIPTION = 500;

  constructor(target) {
    super(target);
    this.project = String(target).trim().replace(/^\/+|\/+$/g, '');
    if (!this.project || this.project.includes('/')) throw new Error(`Use ${TestomatioTransport.usage}`);
  }

  /** Requirements are flat: every page of the tree becomes one requirement, titles made unique. */
  async push(dir, { dryRun }) {
    const pages = PageTree.read(dir).uniqueTitles().pages();
    const [ready, skipped] = [[], []];
    for (const page of pages) (page.body.trim().length >= TestomatioTransport.MIN_DESCRIPTION ? ready : skipped).push(page);
    for (const p of skipped) warn(`skip ${p.path}: description is shorter than ${TestomatioTransport.MIN_DESCRIPTION} characters`);
    const ids = new PageIds('testomatio', this.project);
    if (dryRun) {
      for (const p of ready) process.stderr.write(`  ${ids.get(p.path) ? 'update' : 'create'} ${muted(p.title)} ← ${p.path}\n`);
      return log(`Dry run: ${ready.length} requirement(s) in ${this}`);
    }
    try {
      for (const page of ready) await this.upsert(page, ids);
    } finally {
      ids.save();
    }
    log(`Pushed ${ready.length} requirement(s) to ${this.baseUrl}/projects/${this.project}`);
  }

  /** Update the requirement pushed earlier from this page; create it when there is none or it was deleted. */
  async upsert(page, ids) {
    const json = TestomatioTransport.toRequirement(page);
    const id = ids.get(page.path);
    if (id) {
      const updated = await this.api(`/requirements/${encodeURIComponent(id)}`, { method: 'PATCH', json: { title: json.title, description: json.description, global: json.global } })
        .then(() => true, (err) => (/→ 404\b/.test(err.message) ? false : Promise.reject(err)));
      if (updated) return process.stderr.write(`  updated ${muted(page.title)}\n`);
    }
    const { data } = await this.api('/requirements', { method: 'POST', json });
    ids.set(page.path, data.id);
    process.stderr.write(`  created ${muted(page.title)}\n`);
  }

  async pull() {
    throw new Error('Pull from testomatio is not supported');
  }

  /** @param {PageTree} page */
  static toRequirement(page) {
    return { title: page.title, source_type: 'text', global: true, description: page.body.trim() };
  }

  get baseUrl() {
    return requireEnv('TESTOMATIO_URL')[0].replace(/\/+$/, '');
  }

  api(path, options = {}) {
    const [, token] = requireEnv('TESTOMATIO_URL', 'TESTOMATIO_API_TOKEN');
    return request(`${this.baseUrl}/api/v2/${encodeURIComponent(this.project)}${path}`, { ...options, headers: { Authorization: `Bearer ${token}` } });
  }
}
