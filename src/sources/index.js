import { GitHubSource } from './github.js';
import { JiraSource } from './jira.js';
import { ConfluenceSource, NotionSource } from './pages.js';
import { WebsiteSource } from './website.js';

/** All sources by kind. */
export class Sources {
  static all = [GitHubSource, JiraSource, ConfluenceSource, NotionSource, WebsiteSource];

  static get usage() {
    return Sources.all.map((s) => s.usage).join(' · ');
  }

  /** Create a source from `<kind>:<target>`. */
  static parse(value, scope) {
    const colon = value.indexOf(':');
    const Type = Sources.all.find((s) => s.kind === value.slice(0, colon).toLowerCase());
    if (colon < 0 || !Type || !value.slice(colon + 1)) throw new Error(`Use one of: ${Sources.usage}`);
    return new Type(value.slice(colon + 1), scope);
  }

  /** Create a source from a saved config entry. */
  static fromConfig({ kind, target, scope }) {
    return Sources.parse(`${kind}:${target}`, scope);
  }

  /**
   * Connected sources of one type, as `[name, entry, source]`.
   * @param {import('../config.js').Config} config
   * @param {'issues'|'docs'} type
   */
  static connected(config, type, only) {
    const entries = Object.entries(config.sources)
      .map(([name, entry]) => [name, entry, Sources.fromConfig(entry)])
      .filter(([name, , source]) => source.type === type && (!only || name === only));
    if (!entries.length) {
      const kinds = Sources.all.filter((s) => s.type === type).map((s) => `connect ${s.usage}`).join(' or ');
      throw new Error(`No ${type} sources${only ? ` named "${only}"` : ''} connected. Run: requirementbot ${kinds}`);
    }
    return entries;
  }
}
