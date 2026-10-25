import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, join, relative } from 'node:path';
import { mdq } from 'mdq-cli';

/** Markdown files under `dir`, skipping hidden folders such as `.catalog`. */
export function markdownFiles(dir) {
  if (!existsSync(dir)) return [];
  if (statSync(dir).isFile()) return dir.endsWith('.md') ? [dir] : [];
  return readdirSync(dir, { withFileTypes: true })
    .filter((entry) => !entry.name.startsWith('.'))
    .sort((a, b) => a.name.localeCompare(b.name))
    .flatMap((entry) => {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) return markdownFiles(path);
      return entry.name.endsWith('.md') ? [path] : [];
    });
}

/**
 * Run an mdq selector over files and collect matches.
 * @returns {{ file: string, count: number, text: string, rows?: object[] }[]}
 */
export function queryFiles(selector, files, { json = false, cwd = process.cwd() } = {}) {
  return files.flatMap((file) => {
    const result = mdq(readFileSync(file, 'utf8')).query(selector);
    const count = result.count();
    if (!count) return [];
    const match = { file: relative(cwd, file), count, text: result.text() };
    if (json) match.rows = result.rows();
    return [match];
  });
}

const FEATURE_SECTIONS = ['Behaviors'];
const WIKI_MISMATCH_SECTIONS = ['Difference', 'Impact', 'Solution', 'Sources'];
const PRODUCT_MISMATCH_SECTIONS = ['Difference', 'Impact', 'Likely cause', 'Solution', 'Sources'];

/**
 * Check generated pages for the sections their skill layout requires.
 * @param {string} dir a generated tree (code wiki, issues or docs source, or product mismatches)
 * @param {{ kind: 'wiki'|'product-mismatches' }} options
 * @returns {string[]} problems
 */
export function validateTree(dir, { kind = 'wiki' } = {}) {
  const problems = [];
  if (!existsSync(join(dir, 'README.md'))) problems.push(`${relative(process.cwd(), dir)}/README.md is missing`);
  const pages = markdownFiles(dir).filter((file) => basename(file) !== 'README.md');
  for (const file of pages) {
    const rel = relative(process.cwd(), file);
    const doc = mdq(readFileSync(file, 'utf8'));
    if (!doc.query('h1').exists()) problems.push(`${rel}: no "# Title" heading`);
    const inMismatches = rel.split(/[\\/]/).includes('mismatches');
    const required = inMismatches ? (kind === 'product-mismatches' ? PRODUCT_MISMATCH_SECTIONS : WIKI_MISMATCH_SECTIONS) : FEATURE_SECTIONS;
    if (kind === 'product-mismatches' && !inMismatches) continue;
    for (const section of required) {
      if (!doc.section(section).exists()) problems.push(`${rel}: missing "## ${section}" section`);
    }
    if (!inMismatches && doc.section('Behaviors').exists() && !doc.query('section("Behaviors") item').exists() && !doc.query('section("Behaviors") h3').exists()) {
      problems.push(`${rel}: "## Behaviors" lists no behaviors`);
    }
  }
  return problems;
}
