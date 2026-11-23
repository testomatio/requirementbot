import { ConfluenceTransport } from './confluence.js';
import { GitTransport } from './git.js';
import { GitHubTransport } from './github.js';
import { NotionTransport } from './notion.js';
import { TestomatioTransport } from './testomatio.js';

/** All destinations by kind; `Transports.create('notion:<id>')` returns a ready transport. */
export class Transports {
  static all = [GitTransport, GitHubTransport, ConfluenceTransport, NotionTransport, TestomatioTransport];

  static get usage() {
    return Transports.all.map((t) => t.usage).join(' · ');
  }

  static find(kind) {
    const Type = Transports.all.find((t) => t.kind === kind.toLowerCase());
    if (!Type) throw new Error(`Unknown destination "${kind}". Use one of: ${Transports.all.map((t) => t.kind).join(', ')}`);
    return Type;
  }

  /**
   * Create a transport from `<kind>:<target>`. A bare kind (`notion:` or `notion`) or no value at all
   * reuses the last destination of that kind saved in config.
   * @param {string|undefined} value
   * @param {import('../config.js').Config} [config]
   */
  static create(value, config) {
    const text = String(value || config?.lastDestination || '').trim();
    if (!text) throw new Error(`No destination. Use ${Transports.usage}`);
    const colon = text.indexOf(':');
    const kind = colon < 0 ? text : text.slice(0, colon);
    const Type = Transports.find(kind);
    const target = (colon < 0 ? '' : text.slice(colon + 1).trim()) || config?.destinationFor(Type.kind) || Type.defaultTarget();
    if (!target) throw new Error(`No ${Type.kind} destination yet: pass ${Type.usage} once and it will be remembered`);
    return new Type(target);
  }
}
