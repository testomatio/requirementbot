import { join, relative } from 'node:path';
import { SKILLS_DIR } from '../config.js';

const NON_INTERACTIVE = `This run is non-interactive: do not ask questions, do not wait for confirmation. Decide, keep going, and list open questions in the final report and in the output README.`;

const SUBAGENTS = `When the skill asks for subagents, use the \`subagent\` tool and run them in parallel. Give each subagent the absolute paths of the skill files it needs (they are under ${SKILLS_DIR}), its scope, and the output folder; children do not see this conversation.`;

/**
 * @param {{ mode: 'build'|'update', repo: string, output: string, cwd: string }} o
 */
export function fromCodePrompt({ mode, repo, output, cwd }) {
  return `Build the product requirements wiki from code.

Use the \`wiki-from-code\` skill (${skillFile('wiki-from-code')}) in \`${mode}\` mode.
- Repository (read-only source): ${repo}
- Output folder: ${rel(cwd, output)} — this is the wiki output folder; every wiki path is inside it. Pass it as the output folder to \`catalog-features\` too (its catalog goes to \`${rel(cwd, join(output, 'features', '.catalog'))}\`).
${mode === 'update' ? '- Use the baseline commit recorded in the output README; if there is none, fall back to `build`.\n' : ''}
${SUBAGENTS}

${NON_INTERACTIVE}`;
}

/**
 * @param {{ mode: 'build'|'update', sources: { name: string, kind: string, dir: string, scope?: object, since?: string }[], output: string, cwd: string }} o
 */
export function fromIssuesPrompt({ mode, sources, output, cwd }) {
  const list = sources
    .map((s) => `- **${s.name}** (${s.kind}): issues dumped as markdown in \`${rel(cwd, s.dir)}\`, one file per issue with front matter (key, status, created, resolved, parent, url). Scope: ${JSON.stringify(s.scope || {})}.${s.since ? ` Changed since ${s.since}: only files with \`updated\` after that date.` : ''} Output folder: \`${rel(cwd, join(output, s.name))}\`.`)
    .join('\n');
  return `Build product requirements from the issue tracker.

Sources:
${list}

For each source:
1. Run the \`catalog-features\` skill (${skillFile('catalog-features')}) in \`${mode}\` mode on the dump, as an "Issue tracker" source (role Intended, History: Yes). The scope is already applied: the dump holds only issues in scope, so do not ask for a query; record the scope above in the catalog README. Catalog goes to \`{output folder}/features/.catalog/\`.
2. Write one feature page per catalog feature into \`{output folder}/features/\`, mirroring the catalog areas, using the page shape of ${join(SKILLS_DIR, 'wiki-from-code', 'references', 'layout.md')} (Feature page) and the behaviors rules of ${join(SKILLS_DIR, 'wiki-from-code', 'references', 'behaviors.md')}. Behaviors come from the issues (description, acceptance criteria, comments); the newest resolved issue wins when issues disagree. Link every behavior's source issues by key and URL.
3. Write \`{output folder}/README.md\`: source, scope, date, a sitemap of the areas, and open questions.

${SUBAGENTS}

${NON_INTERACTIVE}`;
}

/**
 * @param {{ mode: 'build'|'update', docs: string, name: string, output: string, cwd: string }} o
 */
export function fromDocsPrompt({ mode, docs, name, output, cwd }) {
  return `Build product requirements from user documentation.

- Docs (read-only source): ${rel(cwd, docs) || '.'}
- Output folder: ${rel(cwd, output)}

1. Run the \`catalog-features\` skill (${skillFile('catalog-features')}) in \`${mode}\` mode on the docs as a "User docs" source named \`${name}\` (role Documented). Catalog goes to \`${rel(cwd, join(output, 'features', '.catalog'))}\`.
2. Write one feature page per catalog feature into \`${rel(cwd, join(output, 'features'))}\`, mirroring the catalog areas, using the page shape of ${join(SKILLS_DIR, 'wiki-from-code', 'references', 'layout.md')} (Feature page) and the behaviors rules of ${join(SKILLS_DIR, 'wiki-from-code', 'references', 'behaviors.md')}. Link each behavior to the doc page it comes from.
3. Write \`${rel(cwd, join(output, 'README.md'))}\`: source, date, a sitemap of the areas, and open questions.

${SUBAGENTS}

${NON_INTERACTIVE}`;
}

/**
 * @param {{ mode: 'build'|'update', catalogs: { name: string, path: string }[], output: string, cwd: string }} o
 */
export function checkPrompt({ mode, catalogs, output, cwd }) {
  return `Compare what the sources say the product does and record mismatches.

Use the \`detect-product-mismatches\` skill (${skillFile('detect-product-mismatches')}) in \`${mode}\` mode.
- Output folder: ${rel(cwd, output)}
- Sources, each already cataloged (catalog README describes type, role, scope, history):
${catalogs.map((c) => `  - ${c.name}: \`${rel(cwd, c.path)}\``).join('\n')}

The catalogs and feature pages already exist at the paths above: reference them there instead of copying them into \`sources/\`, and list them in \`sources/README.md\` with links.

${SUBAGENTS}

${NON_INTERACTIVE}`;
}

/**
 * @param {{ question: string, output: string, cwd: string }} o
 */
export function reportPrompt({ question, output, cwd }) {
  return `Answer a question about the requirements in \`${rel(cwd, output) || '.'}\`.

Question: ${question}

- Use \`mdq-cli\` to query the markdown (sections, tables, lists, counts) instead of reading whole files when you can. For example, mismatch pages have \`## Impact\` sections whose first word is the level: \`mdq-cli 'section("Impact") paragraph[0]' page.md\`.
- Do not modify any file.
- Reply with a brief markdown report only: a one-line answer first, then a table or list with relative links to the pages, then totals. No preamble.`;
}

/** @param {string[]} problems */
export function fixPrompt(problems) {
  return `The structure check found problems in the files you wrote. Fix them, keeping the skill's layout, then report briefly.

${problems.map((p) => `- ${p}`).join('\n')}`;
}

function skillFile(name) {
  return join(SKILLS_DIR, name, 'SKILL.md');
}

function rel(cwd, path) {
  return relative(cwd, path) || '.';
}
