import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const { shell, task, assert } = global.bunosh;
const { say, yell } = global.bunosh;

const SKILLS_REPO = 'https://github.com/testomatio/skills.git';
const SKILLS_PLUGIN = 'plugins/requirements/skills';
const SKILLS_REF = 'dceef3efb893918bbe79a130b908ebd50e3b1c6c';

/**
 * Fetch the skills pinned in SKILLS_REF from testomatio/skills into skills/.
 * @param {string} [ref] - Branch, tag or commit to fetch instead of the pinned one.
 */
export async function skillsFetch(ref = '') {
  ref ||= SKILLS_REF;
  task.stopOnFailures();
  const checkout = mkdtempSync(join(tmpdir(), 'requirementbot-skills-'));
  await task(`Fetch ${SKILLS_REPO}#${ref}`, async () => {
    await shell`git -C ${checkout} init -q`;
    await shell`git -C ${checkout} fetch -q --depth 1 ${SKILLS_REPO} ${ref}`;
    await shell`git -C ${checkout} checkout -q FETCH_HEAD`;
  });
  const source = join(checkout, SKILLS_PLUGIN);
  assert(existsSync(source), `${SKILLS_PLUGIN} not found in ${SKILLS_REPO}`);
  const sha = (await shell`git -C ${checkout} rev-parse HEAD`).output.trim();
  const names = readdirSync(source).sort();
  await task(`Copy ${names.length} skills`, () => replaceSkills(source, names));
  writeSourceNote(sha, names);
  rmSync(checkout, { recursive: true, force: true });
  say(`Skills at ${sha.slice(0, 7)}: ${names.join(', ')}`);
  return sha;
}

/**
 * Fetch the newest skills and pin their commit in SKILLS_REF.
 * @param {string} [ref=master] - Branch or tag to update to.
 */
export async function skillsUpdate(ref = 'master') {
  const sha = await skillsFetch(ref);
  const file = readFileSync('Bunoshfile.js', 'utf8');
  writeFileSync('Bunoshfile.js', file.replace(/^const SKILLS_REF = '[0-9a-f]+';$/m, `const SKILLS_REF = '${sha}';`));
  say(`Pinned SKILLS_REF to ${sha.slice(0, 7)}: commit Bunoshfile.js`);
}

/**
 * Run unit tests.
 */
export async function test() {
  if (!existsSync('skills')) await skillsFetch();
  await shell`node --test test/*.test.js`;
}

/**
 * Syntax-check every source file.
 */
export async function lint() {
  const files = sourceFiles('src').concat(['bin/requirementbot.js', 'Bunoshfile.js']);
  await task(`Check ${files.length} files`, async () => {
    for (const file of files) await shell`node --check ${file}`;
  });
}

/**
 * Test, check the version is unpublished, and publish to npm.
 * @param {object} options
 * @param {boolean} [options.dryRun=false] - Pack and show what would be published without publishing.
 */
export async function releasePublish(options = { dryRun: false }) {
  task.stopOnFailures();
  await skillsFetch();
  await lint();
  await test();
  const { name, version } = JSON.parse(readFileSync('package.json', 'utf8'));
  const published = await task.try(() => shell`npm view ${name}@${version} version`);
  assert(!published, `${name}@${version} is already published: bump the version first`);
  if (options.dryRun) {
    await shell`npm publish --dry-run`;
    return;
  }
  await shell`npm publish --access public`;
  yell(`${name} ${version}`);
}

function replaceSkills(source, names) {
  rmSync('skills', { recursive: true, force: true });
  for (const name of names) cpSync(join(source, name), join('skills', name), { recursive: true, dereference: true });
}

function writeSourceNote(sha, names) {
  const lines = [
    '# Bundled skills',
    '',
    `Copied from [testomatio/skills](https://github.com/testomatio/skills/tree/${sha}/${SKILLS_PLUGIN}) (\`${sha.slice(0, 7)}\`) by \`bunosh skills:fetch\`. Do not edit here.`,
    '',
    ...names.map((name) => `- ${name}`),
    '',
  ];
  writeFileSync(join('skills', 'SOURCE.md'), lines.join('\n'));
}

function sourceFiles(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    return entry.name.endsWith('.js') ? [path] : [];
  });
}
