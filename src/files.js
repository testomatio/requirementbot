import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import matter from 'gray-matter';

export function slugify(text, max = 60) {
  return String(text)
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^\w\s-]/g, '')
    .trim()
    .replace(/[\s_-]+/g, '-')
    .slice(0, max)
    .replace(/-+$/, '') || 'untitled';
}

export function writeMarkdown(path, data, body) {
  mkdirSync(dirname(path), { recursive: true });
  const clean = Object.fromEntries(Object.entries(data).filter(([, v]) => v !== undefined && v !== null && !(Array.isArray(v) && !v.length)));
  writeFileSync(path, matter.stringify(`${body.trim()}\n`, clean));
}

export function resetDir(dir) {
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
}
