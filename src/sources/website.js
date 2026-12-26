import { writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import scrape from 'website-scraper';
import { slugify } from '../files.js';
import { Source } from './source.js';

/**
 * `website:<url>` — a docs website mirrored as it is: raw HTML pages, no cleanup. The agent reads
 * them and decides how to pull the text out. `urls.txt` maps each saved file to its URL.
 */
export class WebsiteSource extends Source {
  static kind = 'website';
  static type = 'docs';
  static usage = 'website:<url>';
  /** depth: link hops from the start page; maxPages: pages to save; include: URL prefix to stay under (default: the start URL's folder); exclude: text that skips any URL containing it. */
  static defaultScope = { depth: 3, maxPages: 500 };

  constructor(target, scope) {
    super(target, scope);
    this.url = new URL(target);
    if (!/^https?:$/.test(this.url.protocol)) throw new Error(`Not a web page: ${target}`);
  }

  get defaultName() {
    return slugify(`website-${this.url.host}${this.url.pathname}`, 40);
  }

  /** Only URLs under this prefix are followed: by default the start URL's folder, so `/guide/intro` stays in `/guide/`. */
  get include() {
    return this.scope.include || `${this.url.origin}${this.url.pathname.replace(/[^/]*$/, '')}`;
  }

  async validate() {
    const res = await fetch(this.url, { redirect: 'follow' });
    const type = res.headers.get('content-type') || '';
    if (res.status === 403 && /just a moment/i.test(await res.clone().text())) {
      throw new Error(`${this.url.host} answers with a bot check (Cloudflare): it cannot be downloaded without a browser`);
    }
    if (!res.ok) throw new Error(`${this.url} → ${res.status} ${res.statusText}`);
    if (!type.includes('html')) throw new Error(`${this.url} is not an HTML page (${type})`);
    return `${this.url} (pages under ${this.include})`;
  }

  /** Mirror the site into `dir`: HTML pages only, as downloaded. */
  async fetch(dir) {
    const max = Number(this.scope.maxPages) || WebsiteSource.defaultScope.maxPages;
    const site = join(dir, 'site');
    const seen = new Set();
    const saved = [];
    const include = this.include;
    const exclude = [].concat(this.scope.exclude || []);
    await scrape({
      urls: [this.url.href],
      directory: site,
      recursive: true,
      maxRecursiveDepth: Number(this.scope.depth ?? WebsiteSource.defaultScope.depth),
      sources: [],
      filenameGenerator: 'bySiteStructure',
      requestConcurrency: 4,
      ignoreErrors: true,
      urlFilter: (url) => {
        if (!url.startsWith(include) || exclude.some((text) => url.includes(text))) return false;
        if (seen.has(url)) return true;
        if (seen.size >= max) return false;
        seen.add(url);
        return true;
      },
      plugins: [new Record(site, saved)],
    });
    writeFileSync(join(dir, 'urls.txt'), saved.map(({ file, url }) => `${file}\t${url}`).join('\n') + '\n');
    return `${saved.length} pages`;
  }
}

/** website-scraper plugin: remembers which file each URL was saved to. */
class Record {
  constructor(site, saved) {
    this.site = site;
    this.saved = saved;
  }

  apply(on) {
    on('onResourceSaved', ({ resource }) => {
      this.saved.push({ file: relative(join(this.site, '..'), join(this.site, resource.getFilename())), url: resource.getUrl() });
    });
  }
}
