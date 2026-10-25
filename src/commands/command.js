import { Config } from '../config.js';
import { Requirements } from '../requirements.js';

/**
 * A CLI command. Subclasses set `command` and `description`, add arguments and options in
 * `configure`, and implement `run(...arguments, options)`.
 */
export class Command {
  /** @type {string} */
  static command;
  /** @type {string} */
  static description;

  /** @param {import('commander').Command} cmd */
  static configure(cmd) {
    return cmd;
  }

  /** @param {import('commander').Command} program */
  static register(program) {
    const cmd = this.configure(program.command(this.command).description(this.description));
    cmd.action((...args) => {
      args.pop();
      const options = args.pop();
      return new this(program.opts()).run(...args, options);
    });
  }

  /** @param {{ output?: string }} globalOptions */
  constructor(globalOptions = {}) {
    this.cwd = process.cwd();
    this.config = Config.load(this.cwd);
    this.config.output = globalOptions.output;
    this.requirements = new Requirements(this.config.outputDir, this.cwd);
  }

  async run() {
    throw new Error(`${this.constructor.command} is not implemented`);
  }
}
