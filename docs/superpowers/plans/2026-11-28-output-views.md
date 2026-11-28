# Output Views Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add `--view combined | sections | separate | auto` so several sources write into one requirements tree, without changing any skill.

**Architecture:** Skills run unchanged into a hidden per-source folder `<side>/.sources/<source>/`. A requirementbot prompt then composes shared pages in `<side>/features/`. The view, the page map and per-page hashes live in `requirements/.requirementbot.json`. `separate` keeps today's layout and skips compose.

**Tech Stack:** Node ≥ 22, ES modules, commander, mdq-cli, the pi agent (`src/agent/agent.js`), `node --test` through `bunosh test`.

**Spec:** `docs/superpowers/specs/2026-11-28-output-views-design.md`

## Global Constraints

- Do not edit anything in `skills/`.
- Views: `combined`, `sections`, `separate`, `auto`. Default `auto` when there is no flag and no tree file.
- Tree file: `requirements/.requirementbot.json` (inside the output folder), `{ "view": string, "pages": { [sourcePagePath]: { "page": string, "hash": string } } }`, paths relative to the output folder.
- Sides: `actual`, `expected`. Reserved source names: `features`, `mismatches`.
- Composed pages never link into `.sources/`.
- Error texts, exactly:
  - `Requirements use the <view> view. Pass --rebuild to switch.`
  - `Requirements in <dir> have no .requirementbot.json. Pass --view <view> --rebuild.`
  - `Unknown view "<value>". Use combined, sections, separate or auto.`
  - `--rebuild needs --view <view>.`
  - `"<name>" is a reserved name. Rename the source.`
  - `Could not decide the view: "<answer>".`
- Follow the existing style: one class per role, JSDoc on public methods, `node:test` + `node:assert/strict`, temp dirs with `mkdtempSync(join(tmpdir(), 'rb-'))`.
- Run `npx bunosh lint` and `npm test` before every commit.

## Review Focus

1. Re-running `update:*` when the source did not change: no compose agent call, tree file unchanged. Test in Task 6.
2. Compose agent finishes without writing its map file: hashes are not recorded, the pages stay pending, and a warning names the source. Test in Task 6.
3. A legacy tree (`actual/shop/`, no tree file) run with `--view combined` and no `--rebuild`: refused, nothing moved. Test in Task 1.
4. A source page removed from `.sources/<source>/features/`: its `pages` entry is reported as removed and dropped after compose. Test in Task 2.
5. `check` on a composed tree finds catalogs under `.sources/`. Test in Task 4.

---

### Task 1: Tree file and view resolution

**Files:**
- Create: `src/tree-file.js`
- Test: `test/views.test.js`

**Interfaces:**
- Produces:
  - `class TreeFile`
    - `static NAME = '.requirementbot.json'`
    - `static VIEWS = ['combined', 'sections', 'separate', 'auto']`
    - `constructor(root: string)`, keeps `this.root`
    - `get file(): string`, `get exists(): boolean`
    - `view: string | undefined`, `pages: Record<string, { page: string, hash: string }>`, loaded in the constructor when the file exists
    - `save(): void`
    - `resolve(requested: string | undefined, { rebuild: boolean, composed: boolean, legacy: boolean }): string`. Sets `this.view`, saves, returns the view.
    - `get composing(): string` returns the view compose uses: `combined` while `view` is `auto`, else `view`.

- [ ] **Step 1: Write the failing tests**

```js
test('empty tree defaults to auto and writes the file', () => {
  const root = tmp();
  const tree = new TreeFile(root);
  assert.equal(tree.resolve(undefined, { rebuild: false, composed: false, legacy: false }), 'auto');
  assert.equal(JSON.parse(readFileSync(join(root, '.requirementbot.json'), 'utf8')).view, 'auto');
});

test('stored view wins; a different --view is refused', () => {
  const root = tmp();
  writeFileSync(join(root, '.requirementbot.json'), JSON.stringify({ view: 'combined', pages: {} }));
  const tree = new TreeFile(root);
  assert.equal(tree.resolve(undefined, flags()), 'combined');
  assert.equal(tree.resolve('combined', flags()), 'combined');
  assert.throws(() => tree.resolve('separate', flags()), /^Error: Requirements use the combined view\. Pass --rebuild to switch\.$/);
  assert.equal(tree.resolve('separate', flags({ rebuild: true })), 'separate');
});

test('legacy tree without a file is separate, and refuses another view', () => {
  const tree = new TreeFile(tmp());
  assert.equal(tree.resolve(undefined, flags({ legacy: true })), 'separate');
  assert.throws(() => new TreeFile(tree.root).resolve('combined', flags({ legacy: true })), /use the separate view/);
});

test('composed tree without a file stops', () => {
  const root = tmp();
  assert.throws(() => new TreeFile(root).resolve(undefined, flags({ composed: true })), new RegExp(`Requirements in ${root} have no \\.requirementbot\\.json\\. Pass --view <view> --rebuild\\.`));
  assert.equal(new TreeFile(root).resolve('sections', flags({ composed: true, rebuild: true })), 'sections');
});

test('unknown view and --rebuild without --view are errors', () => {
  assert.throws(() => new TreeFile(tmp()).resolve('merged', flags()), /Unknown view "merged"\. Use combined, sections, separate or auto\./);
  assert.throws(() => new TreeFile(tmp()).resolve(undefined, flags({ rebuild: true })), /--rebuild needs --view <view>\./);
});

test('auto composes as combined', () => {
  const tree = new TreeFile(tmp());
  tree.resolve('auto', flags());
  assert.equal(tree.composing, 'combined');
});
```

`tmp()` and `flags(over)` are local helpers: `flags` returns `{ rebuild: false, composed: false, legacy: false, ...over }`.

- [ ] **Step 2: Run and see them fail**

Run: `node --test test/views.test.js`
Expected: FAIL, `Cannot find module '../src/tree-file.js'`

- [ ] **Step 3: Implement `TreeFile` in `src/tree-file.js`**

Resolution order, matching the spec's "Resolving the view": validate `requested` against `VIEWS`, `--rebuild` without `requested` → error, rebuild → `requested`, stored view → refuse a different `requested`, no file and `composed` → error, no file and `legacy` → `separate` (then the same refusal), else `requested || 'auto'`.

- [ ] **Step 4: Run the tests**

Run: `node --test test/views.test.js`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/tree-file.js test/views.test.js
git commit -m "Tree file: store and resolve the requirements view"
```

---

### Task 2: Layout: source folders, moves, pending pages

**Files:**
- Create: `src/layout.js`
- Test: `test/views.test.js`

**Interfaces:**
- Consumes: `TreeFile` (Task 1), `Requirements#files(path)`.
- Produces:
  - `class Layout`
    - `static SIDES = ['actual', 'expected']`
    - `static RESERVED = ['features', 'mismatches']`
    - `constructor(requirements: Requirements, tree: TreeFile)`
    - `sourceDir(side: string, name: string): string`: `<root>/<side>/<name>` in `separate`, else `<root>/<side>/.sources/<name>`. Throws the reserved-name error.
    - `sources(side: string): string[]`: source names in the current layout, sorted.
    - `get composed(): boolean`: `actual/features`, `expected/features` or any `.sources/` exists.
    - `get legacy(): boolean`: a non-hidden, non-reserved folder exists under `actual/` or `expected/`.
    - `relayout(view: string): void`: moves every source folder on both sides to where `view` puts it, deletes `<side>/features/` and `<side>/mismatches/`, and sets `tree.pages = {}`. No AI.
    - `hashes(side: string, name: string): Record<string, string>`: sha256 hex of each feature page (`.md` under `<source>/features/`, README.md excluded). Keys are paths relative to the output folder.
    - `pending(side: string, name: string): { added: string[], changed: string[], removed: string[] }`, compared with `tree.pages` entries under that source's prefix.

- [ ] **Step 1: Write the failing tests**

```js
test('source folder follows the view', () => {
  const { layout, root } = layoutFor('combined');
  assert.equal(layout.sourceDir('actual', 'api'), join(root, 'actual', '.sources', 'api'));
  assert.equal(layoutFor('separate').layout.sourceDir('actual', 'api').endsWith(join('actual', 'api')), true);
  assert.throws(() => layout.sourceDir('actual', 'features'), /"features" is a reserved name\. Rename the source\./);
});

test('legacy and composed trees are told apart', () => {
  const { layout, root } = layoutFor('auto');
  mkdirSync(join(root, 'actual', 'shop'), { recursive: true });
  assert.equal(layout.legacy, true);
  assert.equal(layout.composed, false);
  mkdirSync(join(root, 'actual', 'features'));
  assert.equal(layout.composed, true);
});

test('relayout moves sources and clears composed pages', () => {
  const { layout, root, tree } = layoutFor('combined');
  page(root, 'actual/.sources/api/features/auth/login.md');
  page(root, 'actual/features/auth/login.md');
  tree.pages = { 'actual/.sources/api/features/auth/login.md': { page: 'actual/features/auth/login.md', hash: 'x' } };
  layout.relayout('separate');
  assert.ok(existsSync(join(root, 'actual/api/features/auth/login.md')));
  assert.ok(!existsSync(join(root, 'actual/features')));
  assert.deepEqual(tree.pages, {});
});

test('pending lists added, changed and removed feature pages', () => {
  const { layout, root, tree } = layoutFor('combined');
  page(root, 'actual/.sources/api/features/auth/login.md', 'v1');
  page(root, 'actual/.sources/api/features/README.md');
  const hashes = layout.hashes('actual', 'api');
  assert.deepEqual(Object.keys(hashes), ['actual/.sources/api/features/auth/login.md']);
  tree.pages = {
    'actual/.sources/api/features/auth/login.md': { page: 'actual/features/auth/login.md', hash: 'old' },
    'actual/.sources/api/features/auth/logout.md': { page: 'actual/features/auth/logout.md', hash: 'x' },
    'actual/.sources/web/features/auth/sign-in.md': { page: 'actual/features/auth/login.md', hash: 'y' },
  };
  page(root, 'actual/.sources/api/features/cart/add.md');
  assert.deepEqual(layout.pending('actual', 'api'), {
    added: ['actual/.sources/api/features/cart/add.md'],
    changed: ['actual/.sources/api/features/auth/login.md'],
    removed: ['actual/.sources/api/features/auth/logout.md'],
  });
});
```

`layoutFor(view)` makes a temp root, a `TreeFile` with that `view`, and a `Layout`. `page(root, rel, text = '# Page\n')` writes a file and its folders.

- [ ] **Step 2: Run and see them fail**

Run: `node --test test/views.test.js`
Expected: FAIL, `Cannot find module '../src/layout.js'`

- [ ] **Step 3: Implement `Layout` in `src/layout.js`**

Use `node:crypto` `createHash('sha256')`. List source pages with `readdirSync(..., { recursive: true })` under `<source>/features`, skipping any path segment that starts with `.`, so `.catalog/` is left out.

- [ ] **Step 4: Run the tests**

Run: `node --test test/views.test.js`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/layout.js test/views.test.js
git commit -m "Layout: source folders per view, moves, pending pages"
```

---

### Task 3: Copy mismatches with rewritten links

**Files:**
- Modify: `src/layout.js`
- Test: `test/views.test.js`

**Interfaces:**
- Produces: `Layout#copyMismatches(side: string, name: string): void`. Replaces `<side>/mismatches/<name>/` with a copy of `<sourceDir>/mismatches/`, and removes the copy when the source has none.

- [ ] **Step 1: Write the failing test**

```js
test('copied mismatches link composed pages, never .sources', () => {
  const { layout, root, tree } = layoutFor('combined');
  page(root, 'actual/.sources/api/mismatches/README.md', '# Mismatches\n');
  page(root, 'actual/.sources/api/mismatches/limit.md',
    '# Limit\n\nSee [login](../features/auth/login.md), [catalog](../features/.catalog/auth.yaml) and [site](https://x.io).\n');
  tree.pages = { 'actual/.sources/api/features/auth/login.md': { page: 'actual/features/auth/login.md', hash: 'h' } };
  layout.copyMismatches('actual', 'api');
  const text = readFileSync(join(root, 'actual/mismatches/api/limit.md'), 'utf8');
  assert.ok(text.includes('[login](../../features/auth/login.md)'));
  assert.ok(text.includes('catalog and'));
  assert.ok(text.includes('[site](https://x.io)'));
  assert.ok(!text.includes('.sources'));
  assert.ok(existsSync(join(root, 'actual/mismatches/api/README.md')));
});
```

- [ ] **Step 2: Run and see it fail**

Run: `node --test test/views.test.js`
Expected: FAIL, `layout.copyMismatches is not a function`

- [ ] **Step 3: Implement `copyMismatches`**

For each relative markdown link `[text](target)`, resolve the target from the file's original folder. If that path is a key in `tree.pages`, link the composed page relative to the copy's folder. If it is inside the source folder, keep only `text`. Leave absolute URLs and anchors as they are.

- [ ] **Step 4: Run the tests**

Run: `node --test test/views.test.js`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/layout.js test/views.test.js
git commit -m "Copy source mismatches next to composed pages"
```

---

### Task 4: Requirements: catalogs, index and validation for composed trees

**Files:**
- Modify: `src/requirements.js` (`catalogs()` :47-53, `validate()` :90-110, `requiredSections()`, `writeIndex()` :117-128)
- Test: `test/views.test.js`

**Interfaces:**
- Consumes: `Layout` (Task 2).
- Produces:
  - `Requirements#catalogs()` also returns `{ name, path }` for every `<side>/.sources/<name>/features/.catalog`.
  - `Requirements#validate(dir, kind = 'source', sources: string[] = [])` with a new `kind` `'composed'`. The side is the name of `dir`'s parent folder (`actual` or `expected`). Composed pages need `Requirements.FEATURE_SECTIONS`; expected pages also need `## Sources`, and actual pages must not have one.
  - `Requirements#writeIndex(view = 'separate')`.

- [ ] **Step 1: Write the failing tests**

```js
test('check finds catalogs in .sources', () => {
  const root = tmp();
  mkdirSync(join(root, 'actual/.sources/api/features/.catalog'), { recursive: true });
  mkdirSync(join(root, 'expected/.sources/github-web/features/.catalog'), { recursive: true });
  assert.deepEqual(new Requirements(root, root).catalogs().map((c) => c.name).sort(), ['api', 'github-web']);
});

test('composed pages need source tags or known sections, and no .sources links', () => {
  const root = tmp();
  page(root, 'actual/features/README.md', '# Features\n');
  page(root, 'actual/features/login.md', '# Login\n\n## Behaviors\n- Sign in ([PAY-1](https://x.io/PAY-1)) [api, web]\n- Lockout\n- Reset [see](../.sources/api/features/login.md) [api]\n');
  page(root, 'actual/features/cart.md', '# Cart\n\n## Behaviors\n### api\n- Add item\n### ios\n- Swipe\n');
  const problems = new Requirements(root, root).validate(join(root, 'actual/features'), 'composed', ['api', 'web']);
  assert.ok(problems.some((p) => p.includes('login.md') && p.includes('"Lockout"') && p.includes('no source tag')));
  assert.ok(!problems.some((p) => p.includes('"Sign in')), 'an issue link before the tag is fine');
  assert.ok(problems.some((p) => p.includes('login.md') && p.includes('links into .sources')));
  assert.ok(problems.some((p) => p.includes('cart.md') && p.includes('unknown source "ios"')));
  assert.ok(!problems.some((p) => p.includes('"## Sources"')), 'actual pages need no Sources');
});

test('expected pages list their sources; actual pages must not', () => {
  const root = tmp();
  page(root, 'expected/features/README.md', '# Features\n');
  page(root, 'expected/features/card.md', '# Card\n\n## Behaviors\n- Up to 10 cards [jira-pay]\n');
  page(root, 'expected/features/limit.md', '# Limit\n\n## Behaviors\n- Limit [jira-pay]\n\n## Sources\n- jira-pay: [PAY-1](https://x.io/PAY-1)\n');
  page(root, 'actual/features/README.md', '# Features\n');
  page(root, 'actual/features/login.md', '# Login\n\n## Behaviors\n- Sign in [api]\n\n## Sources\n- api: `src/login.ts`\n');
  const reqs = new Requirements(root, root);
  const expected = reqs.validate(join(root, 'expected/features'), 'composed', ['jira-pay']);
  assert.ok(expected.some((p) => p.includes('card.md') && p.includes('missing "## Sources"')));
  assert.ok(!expected.some((p) => p.includes('limit.md')));
  const actual = reqs.validate(join(root, 'actual/features'), 'composed', ['api']);
  assert.ok(actual.some((p) => p.includes('login.md') && p.includes('"## Sources" is for expected pages only')));
});

test('index of a composed tree links features and source mismatches', () => {
  const root = tmp();
  page(root, 'actual/features/README.md', '# How it works\n');
  page(root, 'expected/features/README.md', '# What was planned\n');
  page(root, 'actual/mismatches/api/README.md', '# Mismatches\n');
  new Requirements(root, root).writeIndex('combined');
  const index = readFileSync(join(root, 'README.md'), 'utf8');
  assert.ok(index.includes('- [How it works](actual/features/README.md)'));
  assert.ok(index.includes('- [What was planned](expected/features/README.md)'));
  assert.ok(index.includes('- [api](actual/mismatches/api/README.md)'));
});
```

- [ ] **Step 2: Run and see them fail**

Run: `node --test test/views.test.js`
Expected: FAIL on all three.

- [ ] **Step 3: Implement**

`'composed'` validation: `# Title`, `## Behaviors` with items or `###`. Each `## Behaviors` item must end with `[a, b]` naming only `sources`, unless it sits under a `###`, which must name a known source. No link target may contain `.sources/`. On `expected`, `## Sources` is required (`<rel>: missing "## Sources" section`); on `actual` it is an error (`<rel>: "## Sources" is for expected pages only`). Messages: `<rel>: behavior "<text>" has no source tag`, `<rel>: unknown source "<name>"`, `<rel>: links into .sources`. In `separate` the existing index stays exactly as today.

- [ ] **Step 4: Run all tests, the existing ones in `test/markdown.test.js` included**

Run: `npm test`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/requirements.js test/views.test.js
git commit -m "Requirements: catalogs, index and validation for composed trees"
```

---

### Task 5: Compose and view prompts

**Files:**
- Create: `prompts/compose.md`, `prompts/view.md`, `prompts/partials/view-combined.md`, `prompts/partials/view-sections.md`
- Modify: `prompts/README.md` (list the new prompts)
- Test: `test/prompts.test.js`

**Interfaces:**
- Produces:
  - `new Prompt('compose', { view, side, source, dir, added, changed, removed, features, map, mapFile, others, layout })`
    - `layout` is the text of `prompts/partials/view-<view>.md`, read by the caller with `Prompt.read`.
    - `added`, `changed` and `removed` are `Prompt.list` strings, or `- none`.
    - `map` is the JSON of this source's `pages` entries, as `{ sourcePage: composedPage }`.
    - `mapFile` is where the agent writes `{ sourcePage: composedPage }` for every page it placed: `<side>/.compose.json`, relative to the cwd.
  - `new Prompt('view', { catalogs })`: the agent answers with one word, `combined`, `sections` or `separate`, then one line of reason.

- [ ] **Step 1: Write the failing test**

```js
test('compose prompt carries the view layout and the map file', () => {
  const layout = Prompt.read('partials/view-sections');
  const text = String(new Prompt('compose', { view: 'sections', side: 'actual', source: 'api', dir: 'r/actual/.sources/api', added: '- a.md', changed: '- none', removed: '- none', features: 'r/actual/features', map: '{}', mapFile: 'r/actual/.compose.json', others: '- web: `r/actual/.sources/web`', layout }));
  assert.ok(text.includes('r/actual/.compose.json'));
  assert.ok(text.includes('### <source>'));
  assert.ok(text.includes('.sources/'), 'forbids links into .sources');
  assert.ok(text.includes('## Sources'), 'says when a Sources section is written');
  const combined = Prompt.read('partials/view-combined');
  assert.ok(combined.includes('[api, web]'));
  const view = String(new Prompt('view', { catalogs: '- api: `x`' }));
  for (const word of ['combined', 'sections', 'separate']) assert.ok(view.includes(word));
});
```

- [ ] **Step 2: Run and see it fail**

Run: `node --test test/prompts.test.js`
Expected: FAIL, `ENOENT ... prompts/compose.md`

- [ ] **Step 3: Write the prompts**

Each prompt starts with `<!-- Values: ... -->`, so the existing "every prompt file renders" test covers it. `compose.md` carries the rules from the spec's Compose section word for word, and ends with `{{> non-interactive}}`. `view.md` carries the three rules from "Deciding auto" and says to answer with the word first. The partials show the page shapes from the spec's "The views". `compose.md` says: on `expected`, end each page with `## Sources` listing the issues and doc pages per source; on `actual`, no `## Sources` and no code paths.

- [ ] **Step 4: Run the tests**

Run: `npm test`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add prompts test/prompts.test.js
git commit -m "Prompts to compose shared pages and decide the view"
```

---

### Task 6: SourceCommand: resolve, build, decide, compose

**Files:**
- Create: `src/commands/source-command.js`, `src/commands/compose.js`
- Modify: `src/commands/generate-from-code.js`, `generate-from-issues.js`, `generate-from-docs.js` (extend `SourceCommand` and write into `this.layout.sourceDir(...)`), `src/commands/index.js` (add `Compose` after `UpdateFromDocs`), `src/commands/agent-command.js` (`generate` passes `target.sources` to `validate` and the view to `writeIndex`)
- Test: `test/compose.test.js`

**Interfaces:**
- Consumes: `TreeFile`, `Layout`, `Requirements` (Tasks 1–4), and the `compose` and `view` prompts (Task 5).
- Produces:
  - `class SourceCommand extends AgentCommand`
    - `static configure(cmd)` adds `--view <view>` and `--rebuild`
    - `prepare(options): void` sets `this.tree` and `this.layout`, calls `tree.resolve(options.view, { rebuild, composed, legacy })`, and on rebuild calls `layout.relayout(view)` and saves
    - `build(prompt, options, { side, name }): Promise<void>` runs `generate(prompt, options, { tree: sourceDir })`, then `compose(options)`
    - `compose(options): Promise<void>`
    - `decideView(options): Promise<string>`
  - `class Compose extends SourceCommand`, with `static command = 'compose'` and `static description = 'compose shared feature pages from the source folders (no skill run)'`. Its `run(options)` calls `prepare`, then `compose`.

`compose(options)`, in order:

1. Return when the view is `separate`.
2. If the view is `auto` and either side has two or more sources, call `decideView`. If the answer is `separate`, call `layout.relayout('separate')`, save, write the index and return. Otherwise store the answer and save.
3. For each side and source with pending pages:
   - run `generate(new Prompt('compose', ...), options, { tree: '<side>/features', kind: 'composed', sources })`;
   - read `mapFile`, set `tree.pages[src] = { page, hash }` for each entry, delete the entries in `removed`, delete `mapFile`, save;
   - if `mapFile` is missing, call `warn('Compose of <source> wrote no page map; its pages stay pending')` and record nothing.
4. Run `layout.copyMismatches` for every source, then `writeIndex(tree.view)`.

- [ ] **Step 1: Write the failing tests**

The tests use a subclass whose `agent()` returns a fake: `{ run: async (prompt) => script(String(prompt)) }`. `script` writes files and returns an answer, and the test records every prompt it got.

```js
test('first compose places pages and records their hashes', async () => {
  const { cmd, root, prompts } = fixture('combined', (p) => {
    if (p.includes('Compose')) { page(root, 'actual/features/auth/login.md', COMPOSED); writeMap(root, 'actual', { 'actual/.sources/api/features/auth/login.md': 'actual/features/auth/login.md' }); }
    return 'done';
  });
  page(root, 'actual/.sources/api/features/auth/login.md');
  await cmd.compose({});
  assert.equal(prompts.length, 1);
  assert.equal(cmd.tree.pages['actual/.sources/api/features/auth/login.md'].page, 'actual/features/auth/login.md');
  assert.ok(!existsSync(join(root, 'actual/.compose.json')));
});

test('nothing changed: no agent call', async () => {
  const { cmd, root, prompts } = composedFixture();
  await cmd.compose({});
  assert.equal(prompts.length, 0);
});

test('no map file: pages stay pending', async () => {
  const { cmd, root } = fixture('combined', () => 'done');
  page(root, 'actual/.sources/api/features/auth/login.md');
  await cmd.compose({});
  assert.deepEqual(cmd.tree.pages, {});
  assert.equal(cmd.layout.pending('actual', 'api').added.length, 1);
});

test('auto with two sources decides once; separate moves folders back', async () => {
  const { cmd, root, prompts } = fixture('auto', () => 'separate\nUnrelated services.');
  page(root, 'actual/.sources/api/features/a.md');
  page(root, 'actual/.sources/billing/features/b.md');
  await cmd.compose({});
  assert.equal(cmd.tree.view, 'separate');
  assert.ok(existsSync(join(root, 'actual/billing/features/b.md')));
  assert.equal(prompts.length, 1);
});

test('auto answer outside the three views is an error', async () => {
  const { cmd, root } = fixture('auto', () => 'maybe combined');
  page(root, 'actual/.sources/api/features/a.md');
  page(root, 'actual/.sources/web/features/b.md');
  await assert.rejects(cmd.compose({}), /Could not decide the view: "maybe combined"\./);
});

test('generate:from-code writes into .sources in a composed view', () => {
  const { cmd } = fixture('combined');
  assert.equal(cmd.layout.sourceDir('actual', 'shop'), join(cmd.requirements.root, 'actual', '.sources', 'shop'));
});
```

- `fixture(view, script)` makes a temp output folder, writes the tree file with `view`, and creates a `TestCompose` with `{ output: root }`, then calls `prepare({})`.
- `composedFixture()` is a fixture whose tree file already holds the current hash of one source page.
- `writeMap(root, side, map)` writes `<side>/.compose.json`.
- `COMPOSED` is a valid composed page: `# Login`, `## Behaviors` with `- Sign in [api]`.

- [ ] **Step 2: Run and see them fail**

Run: `node --test test/compose.test.js`
Expected: FAIL, `Cannot find module '../src/commands/source-command.js'`

- [ ] **Step 3: Implement `SourceCommand`, `Compose`, and switch the three generate commands**

Each generate command's `run` calls `this.prepare(options)` first and builds through `this.build(prompt, options, { side, name })`. The `update:*` commands inherit this unchanged.

`decideView` runs `new Prompt('view', { catalogs })` through `(await this.agent(options)).run(prompt)` and takes the first word in lowercase. It prints the reason with `log`.

- [ ] **Step 4: Run all tests and lint**

Run: `npx bunosh lint && npm test`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/commands test/compose.test.js
git commit -m "Compose shared pages after each source run; compose command"
```

---

### Task 7: Docs

**Files:**
- Modify: `README.md` (options table: `--view`, `--rebuild`; new `compose` row; a "Views" section with the four views and the layout tree; the note on Testomat.io identities after a rebuild; pulls from Confluence, Notion and Testomat.io are for reading)
- Modify: `docs/structure.md` (`.sources/`, composed `features/`, `mismatches/<source>/`, `.requirementbot.json`)

- [ ] **Step 1: Write the docs from the spec's "The views", "Layout", "Publishing" and "Rebuild" sections**

- [ ] **Step 2: Check the commands and paths in the docs against `src/commands/index.js` and `Layout`**

Run: `node bin/requirementbot.js --help | grep compose && node bin/requirementbot.js generate:from-code --help | grep -- --view`
Expected: both lines print.

- [ ] **Step 3: Commit**

```bash
git add README.md docs/structure.md
git commit -m "Docs: output views"
```
