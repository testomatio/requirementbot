import { slugify } from '../files.js';
import { confluenceTransport, parseConfluence } from '../transports/confluence.js';
import { notionTransport, parseNotion } from '../transports/notion.js';
import { github, parseRepo } from './github.js';
import { jira, parseJira } from './jira.js';

const pages = (transport, parse) => ({
  type: 'docs',
  defaultScope: {},
  validate: async (target) => (parse(target), target),
  fetch: async (target, scope, dir) => {
    await transport.pull(dir, parse(target), {});
    return 'pages';
  },
});

export const SOURCES = {
  github: { type: 'issues', ...github },
  jira: { type: 'issues', ...jira },
  confluence: pages(confluenceTransport, parseConfluence),
  notion: pages(notionTransport, parseNotion),
};

/** Default source name: `github-testomatio-check-tests`, `jira-proj`, … */
export function sourceName(kind, target) {
  if (kind === 'github') {
    const { owner, repo } = parseRepo(target);
    return slugify(`${kind}-${owner}-${repo}`);
  }
  if (kind === 'jira') return slugify(`jira-${parseJira(target).project}`);
  return slugify(`${kind}-${target}`, 40);
}
