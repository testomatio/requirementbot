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
}

/** `notion:<page id or URL>` — a Notion page and its subpages. */
export class NotionSource extends PagesSource {
  static kind = 'notion';
  static usage = NotionTransport.usage;
  static Transport = NotionTransport;
}
