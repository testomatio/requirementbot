/**
 * A place requirements are pushed to and pulled from. Subclasses set `kind`, parse their target
 * in the constructor, and implement `push` and `pull` over a local requirements folder.
 */
export class Transport {
  /** @type {string} */
  static kind;
  /** Target syntax shown in help and errors. */
  static usage = '';

  /** Target used when none is given or remembered, e.g. from an environment variable. */
  static defaultTarget() {
    return undefined;
  }

  /** @param {string} target everything after `<kind>:` */
  constructor(target) {
    this.target = target;
  }

  get kind() {
    return this.constructor.kind;
  }

  toString() {
    return `${this.kind}:${this.target}`;
  }

  /**
   * Send the local folder to the destination.
   * @param {string} dir
   * @param {{ dryRun?: boolean, [key: string]: any }} options
   */
  async push(dir, options) {
    throw new Error(`${this.kind} does not support push`);
  }

  /**
   * Replace the local folder with the destination's content.
   * @param {string} dir
   * @param {{ dryRun?: boolean, [key: string]: any }} options
   */
  async pull(dir, options) {
    throw new Error(`${this.kind} does not support pull`);
  }
}
