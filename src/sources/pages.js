import { ConfluenceTransport } from '../transports/confluence.js';
import { NotionTransport } from '../transports/notion.js';
import { Source } from './source.js';

/** A docs space read through its transport's `pull`. */
class PagesSource extends Source {
  static type = 'docs';
  /** @type {typeof import('../transports/transport.js').Transport} */
  static Transport;

  constructor(target, scope) {
    super(target, scope);
    this.transport = new this.constructor.Transport(target);
  }

  async fetch(dir) {
    await this.transport.pull(dir, {});
    return 'pages';
  }
}

/** `confluence:<SPACE>[/<pageId>]` — a Confluence page tree. */
export class ConfluenceSource extends PagesSource {
  static kind = 'confluence';
  static usage = ConfluenceTransport.usage;
  static Transport = ConfluenceTransport;

  /**
   * Check the credentials and the space or page with one request before the source is saved;
   * returns `SPACE / Page title`.
   */
  async validate() {
    if (!this.transport.parentId) {
      const space = await this.transport.api(`/space/${encodeURIComponent(this.transport.space)}?expand=homepage`).catch((err) => {
        throw /→ 404\b/.test(err.message) ? new Error(`Space ${this.transport.space} not found in Confluence`) : err;
      });
      return `${this.transport.space} / ${space.homepage?.title || space.name}`;
    }
    const id = this.transport.parentId;
    const page = await this.transport.api(`/content/${id}?expand=space`).catch((err) => {
      throw /→ 404\b/.test(err.message) ? new Error(`Page ${id} not found in Confluence (draft pages cannot be read: publish it first)`) : err;
    });
    const key = page.space?.key;
    if (key && key.toLowerCase() !== this.transport.space.toLowerCase()) throw new Error(`Page ${id} is in space ${key}, not ${this.transport.space}`);
    return `${this.transport.space} / ${page.title}`;
  }
}

/** `notion:<page id or URL>` — a Notion page and its subpages. */
export class NotionSource extends PagesSource {
  static kind = 'notion';
  static usage = NotionTransport.usage;
  static Transport = NotionTransport;

  /** Check the token and the page with one request before the source is saved; returns the page title. */
  async validate() {
    const id = this.transport.pageId;
    const page = await this.transport.client.pages.retrieve({ page_id: id }).catch((err) => {
      throw err.code === 'object_not_found'
        ? new Error(`Notion page ${id} not found: check the id and share the page with the integration (••• → Connections)`)
        : err;
    });
    if (page.archived || page.in_trash) throw new Error(`Notion page ${id} is archived or in trash: restore it first`);
    const title = Object.values(page.properties || {}).find((p) => p.type === 'title')?.title?.map((t) => t.plain_text).join('');
    return title || id;
  }
}
