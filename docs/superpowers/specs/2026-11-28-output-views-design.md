# Output views: one requirements tree for many sources

## Why

A product often spans several repositories (a backend and its web and mobile clients) and several expected sources (GitHub issues, a docs folder). Today requirementbot writes every source into its own folder: `actual/api/`, `actual/web/`, `expected/github-web/`. The same feature, such as Login, then lives on three pages that nobody compares.

We want one tree where a feature is one page, and each source adds its view to that page. This is a requirementbot output option. The Testomat.ai hub will use it later: a Requirements workspace runs one requirementbot agent per source on a schedule, all of them writing into the same tree kept in R2. The hub part is out of scope here.

## Goals

- `--view combined | sections | separate | auto` on every generating command.
- One view per tree, stored in the tree itself, reused by later runs.
- `auto` lets the AI choose the view from the sources.
- Several sources update the same feature pages, each run touching only what its source changed.

## Non-goals

- Any change to the skills in `skills/`. They are copied from testomatio/skills and stay as they are.
- Mixed views in one tree (some sources combined, some separate).
- Migrating pages between views with AI. Switching views re-composes from the source folders.
- The hub: workspaces, schedules, R2, the tree viewer.
- Moving `lastFetch` from `.requirementbot/config.json` into the tree (the hub will need it; later).

## Anti-goals

- A change of view that happens by accident: a typo or a missing flag must never reshuffle an existing tree.
- Breaking existing trees built in today's layout.
- Pages whose layout flips between runs.

## The views

| View | Feature pages | Fits |
| --- | --- | --- |
| `combined` | One page per feature. `## Behaviors` is one list; each behavior is tagged with the sources that show it. | Clients of the same backend: web and mobile apps over one API. |
| `sections` | One page per feature. `## Behaviors` has a `### <source>` subsection per source. | One product whose parts overlap little: a web app and a very different mobile app. |
| `separate` | A folder per source, exactly today's layout. | Unrelated services: microservices. |
| `auto` | The AI picks one of the three. | Default. |

`combined` page:

```markdown
# Login
Auth › Login

Signing in with email and password.

## Behaviors
- Email and password sign-in [api, web]
- Account locks after 5 failed tries [api]
- "Remember me" keeps the session for 30 days [web]
```

`sections` page: the same, but `## Behaviors` holds `### api` and `### web` with each source's behaviors.

**Actual** pages (from code) have no `## Sources` section: they do not list code paths. Where a feature lives in code stays in the hidden per-source catalog (`.sources/<source>/features/.catalog/`).

**Expected** pages (from issues and docs) end with `## Sources`: the issues and doc pages the feature came from, grouped by source.

```markdown
# Save a card
Checkout › Save a card

## Behaviors
- Customer can save up to 10 cards ([PAY-140](https://acme.atlassian.net/browse/PAY-140)) [jira-pay, docs-user-guide]

## Sources
- jira-pay: [PAY-100](https://acme.atlassian.net/browse/PAY-100), [PAY-140](https://acme.atlassian.net/browse/PAY-140)
- docs-user-guide: [Saved cards](https://docs.acme.io/checkout/saved-cards)
```

On both sides, a behavior keeps what its source page wrote for it, such as an issue link, and gets a tag naming its sources. Composed pages never link into `.sources/`, so they read the same in Confluence or Notion, where `.sources/` is not published.

The view applies to the whole tree: `actual/` and `expected/` use the same one.

## Approaches

- **A. Prompts override the layout.** Each run's prompt tells the skill to write straight into the shared pages. One AI pass per run, but the prompt contradicts the skill's layout rules, so the agent may follow either. Validation and `check` would need new paths.
- **B. Build per source, then compose (chosen).** The skill runs unchanged into a hidden per-source folder. A requirementbot prompt then composes the shared pages from the source folders. Costs one more AI step per run and keeps each source's pages twice on disk. Skills, their update logic and `check` keep working on folders they already understand, and switching views only re-composes.
- **C. Teach the upstream skills about views.** Cleanest long term, but requirementbot would wait on a testomatio/skills release, and the user wants the skills kept separate from this output option.

Chosen: B. The view is an output step of requirementbot; skills stay untouched.

## Layout

```
requirements/
  .requirementbot.json       view and page map (hidden: never pushed)
  README.md                  index
  actual/
    .sources/                skill output, one folder per source, today's layout
      api/  README.md (baseline commit)  features/  features/.catalog/  mismatches/
      web/  ...
    features/                composed pages (combined, sections)
      README.md
      auth/README.md  auth/login.md
    mismatches/              per-source mismatches, copied
      api/  web/
  expected/
    .sources/github-web/  .sources/docs-user-guide/
    features/
    mismatches/
  mismatches/                check: between sources
```

In `separate` there is no `.sources/` and no composed `features/`: the skill writes to `actual/<source>/` as today.

## Publishing

Dot-files (`.sources/`, `.requirementbot.json`, `.catalog/`) are what later updates need, and are not end-user documentation.

- **Git, GitHub:** push and pull the whole folder, dot-files included, as today. A repo is a full copy: clone it and `update:*` continues from where the last run stopped. No change.
- **Confluence, Notion, Testomat.io:** they already skip dot-files, and get only composed pages and indexes. No change.
- **Pull from Confluence, Notion, Testomat.io:** it brings back readable pages only. If `.requirementbot.json` is then missing, the next run stops (rule 2 under Resolving the view). README says these pulls are for reading, not for continuing updates.
- `Requirements.files()`, `query` and `report` skip dot-folders, so they see composed pages only.

## The tree file

`requirements/.requirementbot.json`:

```json
{
  "view": "combined",
  "pages": {
    "actual/.sources/api/features/auth/login.md": { "page": "actual/features/auth/login.md", "hash": "3f2a…" },
    "actual/.sources/web/features/auth/sign-in.md": { "page": "actual/features/auth/login.md", "hash": "9c1d…" }
  }
}
```

- `view`: `combined`, `sections`, `separate`, or `auto` while still undecided.
- `pages`: for each source page, the composed page it went into and its content hash as of its last successful compose. Compose reads it to update the same page on later runs. It is how a removed source page is taken out of the right composed page.

Because the hashes are stored, what needs composing is always "source pages whose hash differs from the tree file, plus pages missing from it, plus entries whose source page is gone". A failed or interrupted compose is picked up by the next run or by `compose`. There is no in-memory snapshot.

`features` and `mismatches` are reserved names: no source may be called that.

Each source's progress stays where the skill keeps it: the baseline commit in `.sources/<source>/README.md`, `lastFetch` in `.requirementbot/config.json`.

## Resolving the view

Done once per command, before the agent starts.

1. Tree file exists: its view is used. If `--view` is given and differs, stop: `Requirements use the combined view. Pass --rebuild to switch.`
2. No tree file, but `actual/features/`, `expected/features/` or a `.sources/` folder exists: stop. `Requirements in <dir> have no .requirementbot.json. Pass --view <view> --rebuild.` The tree was composed, and its state is lost.
3. No tree file, but the tree has source folders in today's layout (`actual/<repo>/`, `expected/<source>/`): it is `separate`. Write the file. Old trees keep working and keep their Testomat.io, Confluence and Notion pages.
4. No tree file, empty tree: `--view`, default `auto`. Write the file.

## A run

`generate:from-code`, `update:from-code`, `generate:from-issues`, `update:from-issues`, `generate:from-docs`, `update:from-docs`:

1. Resolve the view.
2. Source folder: `actual/<source>/` in `separate`, otherwise `actual/.sources/<source>/` (`expected/` likewise).
3. Run the skill prompt into the source folder, as today, with its structure check and fix loop.
4. If the view is `separate`, stop here.
5. If the view is `auto` and either side now has two or more sources, decide the view (below).
6. Find the pages to compose from the hashes in the tree file: added, changed, removed.
7. Compose them into the shared tree (below). Update `pages` in the tree file only after compose succeeds.
8. Copy the source's `mismatches/` to `<side>/mismatches/<source>/`, replacing the old copy. No AI. Relative links in the copies are rewritten: a link to a source feature page points at its composed page from `pages`; any other link into the source folder becomes plain text, so no link points into `.sources/`.
9. Validate the composed tree, send the agent back once to fix, write the index.

`update:*` on a source whose folder is missing behaves like `generate:*` for that source.

## Deciding `auto`

A new prompt, `prompts/view.md`. It runs when either side first has two sources. The agent reads the catalogs (`features/.catalog/`) and READMEs of every source on both sides, and answers with one word, `combined`, `sections` or `separate`, plus one line on why:

- same features seen from different clients → `combined`
- same product, features overlap little → `sections`
- unrelated products or services → `separate`

requirementbot writes the view to the tree file and prints the reason. If the answer is not one of the three, stop with an error; nothing is composed.

With one source the view stays `auto`, and that source is composed as `combined`. When the decision is `combined`, the pages already composed stay. When it is `sections`, the composed `features/` and `mismatches/` are deleted along with `pages`, and every source is composed again in the `sections` shape. When the decision is `separate`, on both sides the source folders move from `.sources/<source>/` to `<source>/`, and the composed `features/` and `mismatches/` are deleted along with `pages`. These are file moves, without AI.

The decision is made once. Later runs read it from the tree file.

## Compose

A new prompt, `prompts/compose.md`, with a partial per view: `prompts/partials/view-combined.md`, `prompts/partials/view-sections.md`. It is given:

- the view and the side (`actual` or `expected`)
- the source name and its folder
- the added, changed and removed source pages
- the composed `features/` folder and the `pages` map from the tree file
- the other sources' folders, read-only, to match features

It must:

- Put each added source page into the composed page for the same feature, or create one. The same feature from another source goes into the existing page, not a new one.
- Rewrite only this source's behaviors and links on the pages it touches. Other sources' behaviors stay as they are.
- For a removed source page, remove this source from the composed page. Remove the page when no source is left.
- Keep the composed area folders and their `README.md` indexes in step.
- Write the updated `pages` map back into the tree file.

## Rebuild

`--rebuild` with `--view <view>`, on any generating command or on the new `compose` command:

- Moves source folders between `<source>/` and `.sources/<source>/` as the new view needs.
- Deletes the composed `features/` and `mismatches/` of both sides and the `pages` map.
- Composes every source from scratch. Skills are not run again.
- Writes the new view.

`requirementbot compose [--view <view>] [--rebuild]` composes all sources without running a skill. Without `--rebuild` it re-composes into the current view, which is useful after a failed compose.

## Other commands

- `check`: `Requirements.catalogs()` also looks in `<side>/.sources/<source>/features/.catalog/`. It compares sources as today; its output stays in `mismatches/`.
- `writeIndex`: in `combined` and `sections` it links `actual/features`, `expected/features` and the copied mismatches per source; in `separate` it stays as today.
- `query`, `report`: they read through `Requirements.files()`, which skips hidden folders, so they see composed pages. No change.
- `push`, `pull`: see Publishing.
- Testomat.io: it makes one requirement per folder. A `--rebuild` between `separate` and a composed view changes the folders, so the old remote requirements are left and new ones are created. Accepted: a rebuild is explicit, and old trees stay `separate` unless rebuilt. README says so.

## Validation

Composed pages keep the rules of today's feature pages: a `# Title` and a `## Behaviors` that lists items or `###` subsections. In addition:

- `combined`: every behavior item ends with a tag of known source names, like `[api, web]`.
- `sections`: every `###` under `## Behaviors` names a known source.
- No link points into `.sources/`.
- `expected/`: `## Sources` exists and lists at least one item.
- `actual/`: no `## Sources` section.

## Code changes

- `src/requirements.js`: the tree file (read, write), view resolution, source folder by view, folder moves for `separate` and rebuild, snapshot and diff, mismatch copy, `catalogs()` and `writeIndex()` for both layouts, validation of composed pages.
- `src/commands/agent-command.js`: `--view` and `--rebuild` options; after the skill pass, decide `auto` and compose.
- `src/commands/generate-from-*.js`: write into the source folder the view gives.
- `src/commands/compose.js` and its entry in `src/commands/index.js`.
- `prompts/compose.md`, `prompts/view.md`, `prompts/partials/view-combined.md`, `prompts/partials/view-sections.md`.
- `README.md`, `docs/structure.md`: the views.
- Tests: view resolution and the refusal, old trees read as `separate`, source folder paths, snapshot diff, folder moves, mismatch copy, index, validation of composed pages, rendered prompts.

## Left to the builder

- Class and method names, and whether the view logic is its own class beside `Requirements`.
- Exact wording of the prompts and partials, within the rules above.
- Hashing method for the snapshot.
- Output of `compose` and of the `auto` decision on the console.
