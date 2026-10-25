import { slugify } from '../files.js';

/**
 * Where requirements come from: an issue tracker or a docs space. Subclasses set `kind`, `type`
 * and `defaultScope`, and implement `validate` and `fetch`, which dumps the source as markdown
 * files the agent reads.
 */
export class Source {
  /** @type {string} */
  static kind;
  /** @type {'issues'|'docs'} */
  static type;
  static usage = '';
  /** Options stored at `connect` time so later runs never ask. */
  static defaultScope = {};

  /**
   * @param {string} target everything after `<kind>:`
   * @param {Record<string, any>} [scope]
   */
  constructor(target, scope = {}) {
    this.target = target;
    this.scope = { ...this.constructor.defaultScope, ...scope };
  }

  get kind() {
    return this.constructor.kind;
  }

  get type() {
    return this.constructor.type;
  }

  /** Name used in config and as the output folder, e.g. `github-testomatio-check-tests`. */
  get defaultName() {
    return slugify(`${this.kind}-${this.target}`, 40);
  }

  toString() {
    return `${this.kind}:${this.target}`;
  }

  /**
   * Check the target and credentials.
   * @returns {Promise<string>} a short description of what was found
   */
  async validate() {
    return String(this);
  }

  /**
   * Write the source as markdown files into `dir`.
   * @param {string} dir
   * @param {{ since?: string }} [options] only items changed since this ISO date
   * @returns {Promise<number|string>} what was written, for the log
   */
  async fetch(dir, options) {
    throw new Error(`${this.kind} cannot be fetched`);
  }
}
