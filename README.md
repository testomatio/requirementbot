# requirementbot

AI requirements generator by [Testomat.io](https://testomat.io). It reads your code, issues and documentation and writes product requirements as markdown: one page per feature, with its behaviors and the mismatches between sources. Then it pushes them to Git, GitHub, Confluence or Notion.

requirementbot runs non-interactively, so it fits CI. It is built on the [pi coding agent](https://pi.dev) and bundles the Testomat.io [requirements skills](https://github.com/testomatio/skills/tree/master/plugins/requirements).

```bash
export ANTHROPIC_API_KEY=...        # or OPENAI_API_KEY, OPENROUTER_API_KEY, ...

npx requirementbot generate:from-code .
npx requirementbot push github:testomatio/doc-map
```

## Generate requirements

| Command | What it does |
| --- | --- |
| `generate:from-code [path]` | Builds requirements from the code: feature catalog, feature pages with behaviors, and mismatches between code and comments, docs, specs and configs. Skill: `requirements-from-code`. |
| `update:from-code [path]` | Updates only what changed since the baseline commit recorded in the requirements. |
| `generate:from-issues` | Fetches issues from connected trackers and builds feature pages and mismatches inside the source from them. Skill: `requirements-from-expected`. |
| `update:from-issues` | Fetches only issues changed since the last run and updates the pages. |
| `generate:from-docs [path]` | Builds feature pages from a docs folder, or from connected Confluence/Notion spaces. Skill: `requirements-from-expected`. |
| `check` | Compares code, issues and docs and records what disagrees, what is not implemented, and what is undocumented. Skill: `detect-product-mismatches`. |

Everything is written to `requirements/` (change it with `-o <dir>`):

```
requirements/
  README.md            index
  actual/              how it works now
    <repo>/            generate:from-code
      features/        one page per feature, Behaviors section
      mismatches/      code vs. claims in the repo
  expected/            what was intended to be built
    <source>/          generate:from-issues, generate:from-docs
      features/        one page per feature, Behaviors section
      mismatches/      contradictions inside this source
  mismatches/          check: mismatches between sources
```

`actual` and `expected` are fixed names: every source folder is inside one of them. `<repo>` is the name of the repository folder, `<source>` the name of the connected source or docs folder. See [docs/structure.md](docs/structure.md).

After each run, requirementbot checks that every page has the sections the skill requires, and sends the agent back once to fix any that are missing.

Agent options for every generating command:

| Option | |
| --- | --- |
| `-m, --model <provider/id>` | Model, e.g. `anthropic/claude-sonnet-5-5`. Default: the newest Claude Sonnet you have a key for. `requirementbot models` lists them. Also `REQUIREMENTBOT_MODEL` or `"model"` in config. |
| `--thinking <level>` | `off`, `minimal`, `low`, `medium`, `high`. |
| `--no-mcp` | Do not connect MCP servers. |
| `--session` | Keep the agent transcript in `.requirementbot/sessions/`. |
| `-v, --verbose` | Stream the agent's text. |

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
npx requirementbot sources
```

Only resolved issues are fetched: closed GitHub issues, Jira issues in the Done status category, whatever the query. Issues that built nothing are left out: GitHub "not planned" and "duplicate" when fetched; Jira resolutions such as Won't Do or Duplicate by the agent, since resolution names vary per instance. Each issue is saved with every comment, its linked issues (Jira issue links; GitHub `#123` mentions in the body and comments) and its sub-tasks; `--no-comments` leaves comments out. The scope (labels, state reason, JQL, limit) is stored in `.requirementbot/config.json`, so later runs never stop to ask. Issues are downloaded as markdown into `.requirementbot/cache/` before the agent starts. The agent reads files and makes no network calls of its own.

| Source | Credentials |
| --- | --- |
| GitHub | `GITHUB_TOKEN`, or a logged-in `gh` CLI |
| Jira Cloud | `JIRA_EMAIL` + `JIRA_TOKEN` |
| Jira Server / Data Center | `JIRA_TOKEN` (personal access token) |
| Confluence | `CONFLUENCE_URL` + `CONFLUENCE_EMAIL` + `CONFLUENCE_TOKEN` |
| Notion | `NOTION_TOKEN` (share the parent page with the integration) |
| Testomat.io | `TESTOMATIO_PROJECT_TOKEN` (or `TESTOMATIO_API_TOKEN`), optional `TESTOMATIO_PROJECT_ID`, `TESTOMATIO_BASE_URL` |

## Push and pull

```bash
npx requirementbot push git:git@github.com:testomatio/doc-map.git#main
npx requirementbot push github:git@github.com:testomatio/doc-map.git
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

For Confluence and Notion, pull treats the target page as the root of the requirements folder.
Push prints the id of the requirements page it creates: `Requirements page id: <id>`.
To update pulled pages, push to the parent of the requirements page, not to the requirements page itself.

### Testomat.io

A Testomat.io requirement is one document, so push flattens the folder tree: every folder that has pages besides `README.md` becomes one requirement, named by its path inside `expected/` or `actual/`:

```
expected/
  users/
    user-account.md          →  requirement "users"
    user-registration.md
  workspace/
    users/
      invite.md              →  requirement "workspace-users"
```

The folder's `README.md` comes first, then its other pages, each preceded by a `<!-- requirementbot: <path> -->` comment. Pull uses these comments to write the pages back where they were; it never deletes local files, so `.source/` and `.catalog/` stay. Requirements written in Testomat.io without these comments are pulled into `expected/testomatio/`.

- Hidden folders (`.source`, `.catalog`) and folders with only a `README.md` are skipped. `mismatches/` folders are pushed like any other.
- Testomat.io needs at least 500 characters per text requirement; shorter folders are skipped with a warning.
- A requirement keeps the title it was created with. Push finds it again by the id remembered in `.requirementbot/testomatio-pages.json`, or by title. Unchanged folders are not sent again. Push never deletes requirements.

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

## Configuration

| Path | |
| --- | --- |
| `.requirementbot/config.json` | Output folder, model, connected sources, last destinations |
| `.requirementbot/cache/` | Downloaded issues and pages (git-ignored) |
| `~/.requirementbot/agent/` | Agent home: `models.json`, `mcp.json` (`REQUIREMENTBOT_HOME` moves it) |
| `~/.pi/agent/auth.json` | Model credentials, written by `requirementbot login` or pi's `/login` |

## Skills

`npx requirementbot skills` lists the bundled skills. They are copied from [testomatio/skills](https://github.com/testomatio/skills/tree/master/plugins/requirements); see `skills/SOURCE.md` for the commit. Project skills in `.agents/skills/` or `.pi/skills/` are loaded too.

## Prompts

Every prompt the agent receives is a markdown file in [`prompts/`](prompts/README.md): one per command, plus the system rules and mdq instructions. Edit them like any document. `{{value}}` marks a value requirementbot fills in, and `{{> partial}}` includes a file from `prompts/partials/`.

## Development

Code layout:

```
src/commands/      one class per CLI command (Command, AgentCommand base classes)
src/agent/         Agent (pi session + run loop), Prompt (prompts/*.md loader), Auth (pi login and credentials)
src/sources/       Source base class: GitHubSource, JiraSource, ConfluenceSource, NotionSource
src/transports/    Transport base class: GitTransport, GitHubTransport, ConfluenceTransport, NotionTransport
src/requirements.js  the output folder: mdq queries, structure checks, index
```

A new source or destination is one class with the base class's interface, added to `Sources.all` or `Transports.all`.

Tasks live in the [Bunoshfile](Bunoshfile.js):

```bash
npx bunosh test               # unit tests
npx bunosh lint               # syntax check
npx bunosh skills:update      # refresh bundled skills from testomatio/skills
npx bunosh release:publish --dry-run
```

## License

MIT
