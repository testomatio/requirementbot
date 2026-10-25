import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const { shell, task, assert } = global.bunosh;
const { say, yell } = global.bunosh;

const SKILLS_REPO = 'https://github.com/testomatio/skills.git';
const SKILLS_PLUGIN = 'plugins/requirements/skills';

/**
 * Update bundled skills from testomatio/skills (plugins/requirements).
 * @param {string} [ref=master] - Branch, tag or commit to copy from.
 */
export async function skillsUpdate(ref = 'master') {
  task.stopOnFailures();
  const checkout = mkdtempSync(join(tmpdir(), 'requirementbot-skills-'));
  await task(`Clone ${SKILLS_REPO}#${ref}`, () => shell`git clone --depth 1 --branch ${ref} ${SKILLS_REPO} ${checkout}`);
  const source = join(checkout, SKILLS_PLUGIN);
  assert(existsSync(source), `${SKILLS_PLUGIN} not found in ${SKILLS_REPO}`);
  const sha = (await shell`git -C ${checkout} rev-parse HEAD`).output.trim();
  const names = readdirSync(source).sort();
  await task(`Copy ${names.length} skills`, () => replaceSkills(source, names));
  writeSourceNote(ref, sha, names);
  rmSync(checkout, { recursive: true, force: true });
  say(`Skills updated to ${sha.slice(0, 7)}: ${names.join(', ')}`);
}

/**
 * Run unit tests.
 */
export async function test() {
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

function writeSourceNote(ref, sha, names) {
  const lines = [
    '# Bundled skills',
    '',
    `Copied from [testomatio/skills](https://github.com/testomatio/skills/tree/${sha}/${SKILLS_PLUGIN}) (\`${ref}\`, \`${sha.slice(0, 7)}\`) by \`bunosh skills:update\`. Do not edit here.`,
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
