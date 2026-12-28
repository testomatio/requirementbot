# requirementbot

AI requirements generator by [Testomat.io](https://testomat.io). It reads your code, issues and documentation and writes product requirements as markdown: one page per feature, with its behaviors, and the mismatches between what was planned and what was built. Then it publishes them to Git, GitHub, Confluence, Notion or Testomat.io.

![How requirementbot works: read code, issues and docs; analyze them with an AI agent and QA skills; write feature pages and mismatches; publish to Git, Confluence, Notion and Testomat.io](docs/how-it-works.png)

Requirements drift. Code changes faster than tickets and wikis, and nobody compares the three. requirementbot keeps two views of the product side by side:

- **actual**: how it works now, read from the code;
- **expected**: what was meant to be built, read from closed issues and docs;

and records where they disagree. Feature pages are plain markdown, so they diff in Git, render on GitHub and are readable by people and agents alike.

requirementbot runs non-interactively, so it fits CI and scheduled jobs. It is built on the [pi coding agent](https://pi.dev) and ships the Testomat.io [requirements skills](https://github.com/testomatio/skills/tree/master/plugins/requirements).

## Quick start

### Install with Claude Code or Codex

The easiest way to set requirementbot up is to let your coding agent do it. Open Claude Code or Codex in your project and ask:

```
Set up requirementbot (https://github.com/testomatio/requirementbot) for this project:
read its README, sign me in, connect our issue tracker and docs,
generate requirements from the code and push them where our team reads docs.
```

### Install by hand

Sign in with a subscription you already have:

```bash
npx requirementbot login claude      # Claude Pro/Max
npx requirementbot login codex       # ChatGPT Plus/Pro
```

Or set an API key instead, as in CI: `export ANTHROPIC_API_KEY=...` (or `OPENAI_API_KEY`, `OPENROUTER_API_KEY`, ...). See [Model credentials](#model-credentials).

Then build the requirements and publish them:

```bash
npx requirementbot generate:from-code .
npx requirementbot push github:myorg/requirements
```

## Generate requirements

| Command | What it does |
| --- | --- |
| `generate:from-code [path]` | Builds requirements from the code: feature catalog, feature pages with behaviors, and mismatches between code and comments, docs, specs and configs. Skill: `requirements-from-code`. |
| `update:from-code [path]` | Updates only what changed since the baseline commit recorded in the requirements. |
| `generate:from-issues` | Fetches issues from connected trackers and builds feature pages and mismatches inside the source from them. Skill: `requirements-from-expected`. |
| `update:from-issues` | Fetches only issues changed since the last run and updates the pages. |
| `generate:from-docs [path]` | Builds feature pages from a docs folder, a docs website URL, or connected Confluence/Notion/website sources. Skill: `requirements-from-expected`. |
| `update:from-docs [path]` | Updates the pages from docs that changed since the last run. |
| `compose` | Composes the shared feature pages from the source folders, without running a skill. See [Views](#views). |
| `check` | Compares code, issues and docs and records what disagrees, what is not implemented, and what is undocumented. Skill: `detect-product-mismatches`. |

An `update:*` command builds a source that is not in the tree yet, so a scheduled job can always call `update`. `--name <name>` on `from-code` and on `from-docs <path>` names the source; the default is the folder's name.

Everything is written to `requirements/` (change it with `-o <dir>`). A new tree uses the `auto` view: each source is built into a hidden folder and composed into shared pages in `<side>/features/`:

```
requirements/
  README.md            index
  actual/              how it works now
    .sources/<repo>/   generate:from-code (hidden)
    features/          one page per feature, Behaviors section
    mismatches/<repo>/ code vs. claims in the repo
  expected/            what was intended to be built
    .sources/<source>/ generate:from-issues, generate:from-docs (hidden)
    features/          one page per feature, Behaviors section
    mismatches/<source>/ contradictions inside this source
  mismatches/          check: mismatches between sources
```

Trees made before views stay `separate`, with a folder per source:

```
requirements/
  actual/<repo>/features/, actual/<repo>/mismatches/
  expected/<source>/features/, expected/<source>/mismatches/
  mismatches/
```

See [Views](#views).

`actual` and `expected` are fixed names: every source folder is inside one of them. `<repo>` is the name of the repository folder, `<source>` the name of the connected source or docs folder. See [docs/structure.md](docs/structure.md).

After each run, requirementbot checks that every page has the sections the skill requires, and sends the agent back once to fix any that are missing.

Agent options for every generating command:

| Option | |
| --- | --- |
| `--view <view>` | `combined`, `sections`, `separate` or `auto`. Default: `auto`. See [Views](#views). |
| `--rebuild` | Switch to `--view`: move source folders and compose every source again. Runs no skill and fetches nothing. |
| `-m, --model <provider/id>` | Model, e.g. `anthropic/claude-sonnet-5-5`. Default: the newest Claude Sonnet you have a key for. `requirementbot models` lists them. Also `REQUIREMENTBOT_MODEL` or `"model"` in config. |
| `--prompt <text>` | Extra instructions for the agent in every task, e.g. `--prompt "Use only feature issues."`. Also `REQUIREMENTBOT_PROMPT`. |
| `--thinking <level>` | `off`, `minimal`, `low`, `medium`, `high`. |
| `--no-mcp` | Do not connect MCP servers. |
| `--session` | Keep the agent transcript in `.requirementbot/sessions/`. |
| `-v, --verbose` | Stream the agent's text. |

## Views

A product often has several sources: a backend and its web and mobile clients, issues and docs. With a folder per source, Login lives on three pages that nobody compares. A view puts a feature on one page, and each source adds its part to it. New trees default to `auto` and compose into `<side>/features/`. Trees made before views stay `separate`.

| View | Feature pages | Fits |
| --- | --- | --- |
| `combined` | One page per feature. `## Behaviors` is one list, each behavior tagged with its sources: `[api, web]`. | Clients of the same backend. |
| `sections` | One page per feature. `## Behaviors` has a `### <source>` subsection per source. | One product whose parts overlap little. |
| `separate` | A folder per source. | Unrelated services. |
| `auto` | The AI picks one of the three. Default. | |

The view is stored in `requirements/.requirementbot.json` and used by every later run. `auto` composes a single source as `combined`. When either side first has two sources, the AI picks the view once, and the choice is stored. `actual` and `expected` always use the same view.

A `combined` page:

```markdown
# Login
Auth › Login

Signing in with email and password.

## Behaviors
- Email and password sign-in [api, web]
- Account locks after 5 failed tries [api]
- "Remember me" keeps the session for 30 days [web]
```

**Build per source, then compose.** The skills run unchanged, each source into its own hidden folder, and a separate compose step merges the changed pages into the shared ones. Skills, their updates and `check` keep working on folders they understand; switching views only composes again; a run touches only the pages its source changed. Each source page's hash is stored in `.requirementbot.json`, so a failed or interrupted compose is picked up by the next run.

**A view never changes by accident.** It is stored in the tree, a different `--view` is refused, and an existing tree is never reshuffled without `--rebuild`.

In `combined` and `sections`, the layout is:

```
requirements/
  .requirementbot.json   view and page map (hidden)
  README.md
  actual/
    .sources/<source>/   skill output per source (hidden)
    features/            composed pages
    mismatches/<source>/ copy of each source's mismatches
  expected/
    .sources/<source>/
    features/
    mismatches/<source>/
  mismatches/            check: between sources
```

Pages composed from code have no `## Sources`. Pages from issues and docs end with `## Sources`: the issues and doc pages the feature came from.

A different `--view` than the stored one is refused: `Requirements use the <view> view. Pass --rebuild to switch.` To switch, run any generating command, or `compose`, with `--view <view> --rebuild`. A rebuild only moves folders and composes every source again, so it costs AI calls for composing but runs no skill. `compose` without `--rebuild` composes again into the current view, for example after a failed compose.

Trees built before views are read as `separate` and keep working. If a composed tree has lost `.requirementbot.json`, the run stops: pass `--view <view> --rebuild`.

## Model credentials

An API key in the environment is enough (see the top of this page). To use a subscription instead, sign in once:

```bash
npx requirementbot login anthropic          # Claude Pro/Max
npx requirementbot login codex              # ChatGPT Plus/Pro through the Codex sign-in
npx requirementbot login github-copilot
npx requirementbot login                    # pick from a list
npx requirementbot login anthropic --api-key   # store an API key instead of using the environment
npx requirementbot login --list             # providers and what is stored
npx requirementbot logout anthropic
```

`login` runs [pi](https://pi.dev)'s own sign-in flows and stores the credential in pi's `~/.pi/agent/auth.json` (`PI_CODING_AGENT_DIR` moves it). The credential is shared both ways: a sign-in made with `/login` inside pi works in requirementbot too. `claude`, `codex`, `chatgpt`, `copilot` and `grok` are accepted as provider names. `--no-browser` only prints the sign-in URL. Keep `auth.json` private.

In CI, where nobody can sign in, set the provider's API key. Check your provider's terms before using a personal subscription in shared automation.

With no `-m`, requirementbot tries the preferred models in order, and when the account refuses one on the first request (a model the account cannot access, no credit left) it says so and moves to the next. A model given with `-m` is never swapped.

## Connect sources

```bash
npx requirementbot connect github:https://github.com/myorg/mycode --state-reason completed
npx requirementbot connect jira:https://acme.atlassian.net/PROJ --jql 'project = PROJ AND component = Payments'
npx requirementbot connect confluence:DOCS/123456
npx requirementbot connect notion:https://www.notion.so/acme/Product-docs-1f2e3d4c5b6a79881726354453627180
npx requirementbot connect website:https://docs.acme.com/guide/   # follows links under /guide/ only
npx requirementbot connect website:https://docs.acme.com/ --exclude /changelog/ --exclude '?page='
npx requirementbot sources
```

Only resolved issues are fetched: closed GitHub issues, Jira issues in the Done status category, whatever the query. Issues that built nothing are left out: GitHub "not planned" and "duplicate" when fetched; Jira resolutions such as Won't Do or Duplicate by the agent, since resolution names vary per instance. Each issue is saved with every comment, its linked issues (Jira issue links; GitHub `#123` mentions in the body and comments) and its sub-tasks; `--no-comments` leaves comments out. The scope (labels, state reason, JQL, limit) is stored in `.requirementbot/config.json`, so later runs never stop to ask. Connecting a source again with the same target and scope keeps its last fetch, so the next update still fetches only what changed. Issues are downloaded as markdown into `.requirementbot/cache/` before the agent starts. The agent reads files and makes no network calls of its own.

| Source | Credentials |
| --- | --- |
| GitHub | `GITHUB_TOKEN`, or a logged-in `gh` CLI |
| Jira Cloud | `JIRA_EMAIL` + `JIRA_TOKEN` |
| Jira Server / Data Center | `JIRA_TOKEN` (personal access token) |
| Confluence | `CONFLUENCE_URL` + `CONFLUENCE_EMAIL` + `CONFLUENCE_TOKEN` |
| Notion | `NOTION_TOKEN` (share the parent page with the integration) |
| Website | none: public pages only, downloaded as raw HTML; sites behind a bot check (Cloudflare) are refused |
| Testomat.io | `TESTOMATIO_PROJECT_TOKEN` (or `TESTOMATIO_API_TOKEN`), optional `TESTOMATIO_PROJECT_ID`, `TESTOMATIO_BASE_URL` |

## Push and pull

```bash
npx requirementbot push git:git@github.com:myorg/requirements.git#main
npx requirementbot push github:git@github.com:myorg/requirements.git
npx requirementbot push confluence:DOCS/123456
npx requirementbot push notion:1f2e3d4c5b6a79881726354453627180
npx requirementbot push testomatio:my-project            # expected requirements
npx requirementbot push testomatio:my-project --actual   # actual instead (pass both flags for both)

npx requirementbot pull notion:      # reuses the last notion destination
npx requirementbot push --dry-run    # reuses the last destination, shows changes only
```

| Destination | Push | Pull |
| --- | --- | --- |
| `git:<url>[#branch]` | Clones, replaces the `requirements/` folder in the repo (`--path`), commits and pushes to the branch. | Copies the folder back. |
| `github:<url or owner/repo>[#base]` | Same as git, but pushes a new `requirementbot/<time>` branch and opens a pull request into `base`, with `gh` or `GITHUB_TOKEN`. | Same as git. |
| `confluence:<SPACE>[/<parentPageId>]` | Mirrors folders as a page tree under the parent page (default: the space home page). Links between pages become Confluence page links. | Downloads the given page and the pages under it as markdown. |
| `notion:<page id or URL>` | Mirrors folders as nested pages under the parent page. | Downloads the given page and its nested pages as markdown. |
| `testomatio:<project-id>` | Turns each folder of `expected/` (`--expected`, default) or `actual/` (`--actual`) into one text requirement of the project. | Writes the pages of the chosen side back into their folders. |

Git and GitHub carry the hidden files (`.sources/`, `.requirementbot.json`), so a clone continues updates where the last run stopped. The `.requirementbot/` folder is never pushed. Confluence, Notion and Testomat.io get only readable pages. Pages pulled from them are for reading. Pull never deletes local files, so a local tree keeps its hidden files as they were.

For Confluence and Notion, pull treats the target page as the root of the requirements folder.
Push prints the id of the requirements page it creates: `Requirements page id: <id>`.
To update pulled pages, push to the parent of the requirements page, not to the requirements page itself.

### Testomat.io

A Testomat.io requirement is one document, so push flattens the folder tree: every folder that has pages besides `README.md` becomes one requirement, named after its folders inside `expected/` or `actual/`:

```
expected/
  users/
    user-account.md          →  requirement "Users"
    user-registration.md
  features/
    project/
      runs/
        launch.md            →  requirement "Project Runs"
  mismatches/
    docs/
      card-limit.md          →  requirement "Docs Mismatches"
```

The `features` folder is left out of the name. When a folder's `README.md` heading is the same name, its spelling is used: `ci-cd/` with `# CI/CD` gives "CI/CD".

The folder's `README.md` comes first, then its other pages, each preceded by a `<!-- requirementbot: <path> -->` comment. Pull uses these comments to write the pages back where they were; it never deletes local files, so hidden folders such as `.sources/` and `.catalog/` stay. Requirements written in Testomat.io without these comments are pulled into `expected/testomatio/`.

- Hidden folders (`.sources`, `.source`, `.catalog`) and folders with only a `README.md` are skipped. `mismatches/` folders are pushed like any other.
- Testomat.io needs at least 500 characters per text requirement; shorter folders are skipped with a warning.
- Push finds a requirement again by the id remembered in `.requirementbot/testomatio-pages.json`, or by the `requirementbot:` comments in its text. Unchanged folders are not sent again. Push never deletes requirements.
- A requirement keeps its title, so you can rename it in Testomat.io. Only path titles from older versions, such as `features-project-runs`, are replaced with the readable name on the next push.
- A folder is skipped with a warning when another requirement, such as one written by hand, already has its name.
- A `--rebuild` between `separate` and a composed view changes the folders. It creates new requirements and leaves the old ones in Testomat.io.

Set `TESTOMATIO_PROJECT_TOKEN` (or `TESTOMATIO_API_TOKEN`). `TESTOMATIO_PROJECT_ID` is used when no project is given, and `TESTOMATIO_BASE_URL` defaults to `https://app.testomat.io`.

Confluence and Notion page ids are remembered in `.requirementbot/<kind>-pages.json`, so a second push updates the same pages. Commit that file if your team pushes from several machines.

## Query and report

[mdq](https://www.npmjs.com/package/mdq-cli) is bundled for structured markdown queries. `query` runs a selector over the requirements without AI:

```bash
npx requirementbot query 'section("Impact") paragraph(~"High")'
npx requirementbot query --count 'section("Behaviors") item'
npx requirementbot query --json 'section("Sources") table' requirements/actual/<repo>/mismatches
```

`report` asks the agent, which also uses mdq, for a short markdown answer:

```bash
npx requirementbot report "all High priority mismatches"
npx requirementbot report "features without tests" -f report.md
```

## MCP servers

The agent can use MCP tools through pi's native MCP support. Add servers in the standard `mcpServers` format to:

- `~/.requirementbot/agent/mcp.json` for your own servers and credentials
- `.requirementbot/mcp.json` for servers the project needs

```json
{
  "mcpServers": {
    "testomatio": { "command": "npx", "args": ["-y", "@testomatio/mcp"], "env": { "TESTOMATIO_API_KEY": "${TESTOMATIO_API_KEY}" } },
    "atlassian": { "url": "https://mcp.atlassian.com/v1/mcp" }
  }
}
```

## Subagents

Large repositories are split by area, and each area goes to a child agent ([pi-subagents](https://github.com/nicobailon/pi-subagents)) running in parallel.

## Tracing

Set `LANGFUSE_PUBLIC_KEY` and `LANGFUSE_SECRET_KEY` and every agent prompt is sent to [Langfuse](https://langfuse.com) as a trace, through Langfuse's [pi extension](https://github.com/langfuse/pi-observability-plugin). `LANGFUSE_BASE_URL` points at another region or a self-hosted instance; without it traces go to Langfuse Cloud (EU).

```bash
LANGFUSE_PUBLIC_KEY=pk-lf-xxx LANGFUSE_SECRET_KEY=sk-lf-xxx npx requirementbot generate:from-issues
```

Each trace has the turn at the root, a generation for every model call with its tokens and cost, and an observation for every tool call with its arguments and result. Langfuse keys and other secrets in tool output are redacted. `LANGFUSE_TRACING_ENVIRONMENT`, `LANGFUSE_RELEASE` and `LANGFUSE_USER_ID` label the traces; see the extension's README for the rest.

## Configuration

| Path | |
| --- | --- |
| `.requirementbot/config.json` | Output folder, model, connected sources, last destinations |
| `.requirementbot/cache/` | Downloaded issues and pages (git-ignored) |
| `~/.requirementbot/agent/` | Agent home: `models.json`, `mcp.json` (`REQUIREMENTBOT_HOME` moves it) |
| `~/.pi/agent/auth.json` | Model credentials, written by `requirementbot login` or pi's `/login` |

## Skills

The agent's know-how lives in the Testomat.io [requirements skills](https://github.com/testomatio/skills/tree/master/plugins/requirements), maintained in their own repository. The npm package ships them; `npx requirementbot skills` lists them, and `skills/SOURCE.md` in the package names the commit.

Skills in your project's `.agents/skills/` or `.pi/skills/` are loaded too, so you can add your own. Your global pi skills are not.

## Prompts

Every prompt the agent receives is a markdown file in [`prompts/`](prompts/README.md): one per command, plus the system rules and mdq instructions. Edit them like any document. `{{value}}` marks a value requirementbot fills in, and `{{> partial}}` includes a file from `prompts/partials/`.

## Development

```bash
git clone https://github.com/testomatio/requirementbot.git
cd requirementbot
npm install
npx bunosh skills:fetch       # skills are not kept in git
node bin/requirementbot.js --help
```

`skills/` is git-ignored. `skills:fetch` downloads the skills at the commit pinned in `SKILLS_REF` in the [Bunoshfile](Bunoshfile.js); `bunosh test` and `bunosh release:publish` fetch them when needed.

Code layout:

```
src/commands/      one class per CLI command (Command, AgentCommand base classes)
src/agent/         Agent (pi session + run loop), Prompt (prompts/*.md loader), Auth (pi login and credentials)
src/sources/       Source base class: GitHubSource, JiraSource, ConfluenceSource, NotionSource
src/transports/    Transport base class: GitTransport, GitHubTransport, ConfluenceTransport, NotionTransport, TestomatioTransport
prompts/           every prompt the agent receives, as markdown
src/requirements.js  the output folder: mdq queries, structure checks, index
```

A new source or destination is one class with the base class's interface, added to `Sources.all` or `Transports.all`.

Tasks live in the [Bunoshfile](Bunoshfile.js):

```bash
npx bunosh test               # unit tests
npx bunosh lint               # syntax check
npx bunosh skills:fetch       # download the pinned skills
npx bunosh skills:update      # move the pin to the newest testomatio/skills and fetch
npx bunosh release:publish --dry-run
```

A GitHub release publishes the package to npm ([publish.yml](.github/workflows/publish.yml)).

Issues and pull requests are welcome. Changes to the skills themselves go to [testomatio/skills](https://github.com/testomatio/skills).

## License

MIT
