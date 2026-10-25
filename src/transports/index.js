import { confluenceTransport, parseConfluence } from './confluence.js';
import { gitTransport } from './git.js';
import { githubTransport } from './github.js';
import { notionTransport, parseNotion } from './notion.js';

export const TRANSPORTS = {
  git: gitTransport,
  github: githubTransport,
  confluence: confluenceTransport,
  notion: notionTransport,
};

/**
 * Parse `<kind>:<target>`. A bare kind (`notion:` or `notion`) has an empty target.
 *   git:git@github.com:org/repo.git#branch
 *   github:org/repo#base · github:https://github.com/org/repo
 *   confluence:SPACE/123456 · notion:<page id or URL>
 */
export function parseDestination(value) {
  const text = String(value || '').trim();
  const colon = text.indexOf(':');
  const kind = (colon < 0 ? text : text.slice(0, colon)).toLowerCase();
  const target = colon < 0 ? '' : text.slice(colon + 1).trim();
  if (!TRANSPORTS[kind]) throw new Error(`Unknown destination "${kind}". Use one of: ${Object.keys(TRANSPORTS).join(', ')}`);
  if (!target) return { kind, target };
  if (kind === 'git' || kind === 'github') {
    const hash = target.lastIndexOf('#');
    return { kind, target, url: hash < 0 ? target : target.slice(0, hash), branch: hash < 0 ? undefined : target.slice(hash + 1) || undefined };
  }
  if (kind === 'confluence') return { kind, target, ...parseConfluence(target) };
  return { kind, target, ...parseNotion(target) };
}

/** Fill an empty target from the last destination of the same kind saved in config. */
export function resolveDestination(value, config) {
  const parsed = parseDestination(value || config.destination || '');
  if (parsed.target) return parsed;
  const saved = config.destinations?.[parsed.kind];
  if (!saved) throw new Error(`No ${parsed.kind} destination yet: pass ${parsed.kind}:<target> once and it will be remembered`);
  return parseDestination(`${parsed.kind}:${saved}`);
}
