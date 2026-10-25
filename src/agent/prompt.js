import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PROMPTS_DIR, SKILLS_DIR } from '../config.js';

/**
 * A prompt read from `prompts/<name>.md`. `{{value}}` is replaced by a value, `{{> partial}}` by
 * `prompts/partials/<partial>.md`, and HTML comments are dropped. `{{skills}}` is always available.
 */
export class Prompt {
  constructor(name, values = {}) {
    this.name = name;
    this.values = { skills: SKILLS_DIR, ...values };
  }

  toString() {
    return this.render(Prompt.read(this.name)).replace(/<!--[\s\S]*?-->\n?/g, '').trim();
  }

  render(template) {
    return template
      .replace(/\{\{>\s*([\w-]+)\s*\}\}/g, (_, partial) => this.render(Prompt.read(join('partials', partial)).trim()))
      .replace(/\{\{\s*([\w-]+)\s*\}\}/g, (match, key) => {
        if (!(key in this.values)) throw new Error(`Prompt ${this.name}: no value for {{${key}}}`);
        return String(this.values[key]);
      });
  }

  static read(name) {
    return readFileSync(join(PROMPTS_DIR, `${name}.md`), 'utf8');
  }

  /** Markdown bullet list, for values that hold several lines. */
  static list(items) {
    return items.map((item) => `- ${item}`).join('\n');
  }
}
