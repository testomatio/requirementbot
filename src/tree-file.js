import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * The `.requirementbot.json` file at the requirements root: the chosen view and the pages it built.
 */
export class TreeFile {
  static NAME = '.requirementbot.json';
  static VIEWS = ['combined', 'sections', 'separate', 'auto'];

  constructor(root) {
    this.root = root;
    /** @type {string | undefined} */
    this.view = undefined;
    /** @type {Record<string, { page: string, hash: string }>} */
    this.pages = {};
    if (!this.exists) return;
    const data = this.read();
    this.view = data.view;
    this.pages = data.pages || {};
  }

  get file() {
    return join(this.root, TreeFile.NAME);
  }

  get exists() {
    return existsSync(this.file);
  }

  /** The view compose uses: `auto` composes as `combined`. */
  get composing() {
    if (this.view === 'auto') return 'combined';
    return this.view;
  }

  save() {
    writeFileSync(this.file, `${JSON.stringify({ view: this.view, pages: this.pages }, null, 2)}\n`);
  }

  /**
   * Decide the view from `--view`, the stored file and the tree state; store it.
   * On `--rebuild`, only return the view: the caller stores it once the folders moved.
   * @param {string | undefined} requested
   * @param {{ rebuild: boolean, composed: boolean, legacy: boolean }} state
   */
  resolve(requested, { rebuild, composed, legacy }) {
    if (requested && !TreeFile.VIEWS.includes(requested)) {
      throw new Error(`Unknown view "${requested}". Use ${TreeFile.VIEWS.slice(0, -1).join(', ')} or ${TreeFile.VIEWS.at(-1)}.`);
    }
    if (rebuild && !requested) throw new Error('--rebuild needs --view <view>.');
    if (rebuild) return requested;
    if (!this.view && composed) {
      throw new Error(`Requirements in ${this.root} have no ${TreeFile.NAME}. Pass --view <view> --rebuild.`);
    }
    if (!this.view && legacy) this.view = 'separate';
    if (this.view && requested && requested !== this.view) {
      throw new Error(`Requirements use the ${this.view} view. Pass --rebuild to switch.`);
    }
    return this.store(this.view || requested || 'auto');
  }

  /** Set the view and save the file. */
  store(view) {
    this.view = view;
    this.save();
    return view;
  }

  read() {
    try {
      return JSON.parse(readFileSync(this.file, 'utf8'));
    } catch (err) {
      throw new Error(`Cannot read ${this.file}: ${err.message}`);
    }
  }
}
