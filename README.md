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
| `-m, --model <provider/id>` | Model, e.g. `anthropic/claude-sonnet-5-5`. Default: the newest Claude Sonnet you have a key for. `cursor/<id>` runs Cursor's agent. `requirementbot models` lists them. Also `REQUIREMENTBOT_MODEL` or `"model"` in config. |
| `--thinking <level>` | `off`, `minimal`, `low`, `medium`, `high`. |
| `--no-mcp` | Do not connect MCP servers. |
| `--session` | Keep the agent transcript in `.requirementbot/sessions/`. |
| `-v, --verbose` | Stream the agent's text. |

## Sign in to a model provider

An API key in the environment is enough (see the top of this page). To use a subscription instead, sign in once:

```bash
npx requirementbot login anthropic          # Claude Pro/Max, the subscription Claude Code uses
npx requirementbot login codex              # ChatGPT Plus/Pro through the Codex sign-in (same as `login openai-codex`)
npx requirementbot login cursor             # Cursor subscription, runs Cursor's own agent
npx requirementbot login github-copilot
npx requirementbot login                    # pick from a list
npx requirementbot login anthropic --api-key   # store an API key instead of using the environment
npx requirementbot login --list             # providers and what is stored
npx requirementbot logout anthropic
```

`claude`, `codex`, `chatgpt`, `copilot` and `grok` are accepted as provider names. `chatgpt` (`openai`) is OpenAI's newer Sign in with ChatGPT; some accounts get `invalid_grant` from it, and `codex` works for them. With a ChatGPT plan, Codex serves only some models (for example `openai-codex/gpt-6-luna`, not `gpt-6.1-sol`).

With no `-m`, requirementbot tries the preferred models in order, and when the account refuses one on the first request (a model outside the plan, a subscription that needs extra usage) it says so and moves to the next. A model given with `-m` is never swapped.

`login` opens the provider's sign-in page in your browser (`--no-browser` only prints the URL; for Claude, choose "Copy code login" on a machine without a browser). Credentials are stored in `~/.requirementbot/agent/auth.json` and refreshed automatically; keep that file private. A stored credential wins over environment variables.

With a Claude Pro/Max sign-in, Anthropic bills requests from third-party apps such as requirementbot to the account's extra usage, not to the plan's included limits. Turn on extra usage at claude.ai/settings/usage, or requests fail with "Third-party apps now draw from your extra usage".

In CI, where nobody can sign in, set the provider's API key, `ANTHROPIC_OAUTH_TOKEN` with a token from `claude setup-token` for a Claude subscription, or `CURSOR_API_KEY` (a user or service account key from the Cursor dashboard). Check your provider's terms before using a personal subscription in shared automation.

### Cursor

Cursor has no model API for other agents, so requirementbot hands the whole run to Cursor's local agent through the [Cursor SDK](https://cursor.com/docs/sdk/typescript). It reads and writes this folder, gets the same prompts, bundled skills, mdq and MCP servers, and is billed to your Cursor plan like a run from the IDE.

```bash
npx requirementbot login cursor
npx requirementbot generate:from-code . -m cursor                 # the newest Composer model
npx requirementbot generate:from-code . -m cursor/claude-sonnet-5 # any id from `requirementbot models`
```

`login cursor` mints a Cursor API key (valid 90 days, listed and revocable in the Cursor dashboard) and stores it in `~/.requirementbot/agent/cursor-auth.json`. With no `-m`, Cursor is used only when no other provider is signed in. `--thinking` does not apply to Cursor.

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

## Push and pull

```bash
npx requirementbot push git:git@github.com:testomatio/doc-map.git#main
npx requirementbot push github:git@github.com:testomatio/doc-map.git
npx requirementbot push confluence:DOCS/123456
npx requirementbot push notion:1f2e3d4c5b6a79881726354453627180

npx requirementbot pull notion:      # reuses the last notion destination
npx requirementbot push --dry-run    # reuses the last destination, shows changes only
```

| Destination | Push | Pull |
| --- | --- | --- |
| `git:<url>[#branch]` | Clones, replaces the `requirements/` folder in the repo (`--path`), commits and pushes to the branch. | Copies the folder back. |
| `github:<url or owner/repo>[#base]` | Same as git, but pushes a new `requirementbot/<time>` branch and opens a pull request into `base`, with `gh` or `GITHUB_TOKEN`. | Same as git. |
| `confluence:<SPACE>[/<parentPageId>]` | Mirrors folders as a page tree under the parent page (default: the space home page). Links between pages become Confluence page links. | Downloads the given page and the pages under it as markdown. |
| `notion:<page id or URL>` | Mirrors folders as nested pages under the parent page. | Downloads the given page and its nested pages as markdown. |

For Confluence and Notion, pull treats the target page as the root of the requirements folder.
Push prints the id of the requirements page it creates: `Requirements page id: <id>`.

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
| `~/.requirementbot/agent/` | Agent home: `auth.json` (written by `login`), `models.json`, `mcp.json` (`REQUIREMENTBOT_HOME` moves it) |

## Skills

`npx requirementbot skills` lists the bundled skills. They are copied from [testomatio/skills](https://github.com/testomatio/skills/tree/master/plugins/requirements); see `skills/SOURCE.md` for the commit. Project skills in `.agents/skills/` or `.pi/skills/` are loaded too.

## Prompts

Every prompt the agent receives is a markdown file in [`prompts/`](prompts/README.md): one per command, plus the system rules and mdq instructions. Edit them like any document. `{{value}}` marks a value requirementbot fills in, and `{{> partial}}` includes a file from `prompts/partials/`.

## Development

Code layout:

```
src/commands/      one class per CLI command (Command, AgentCommand base classes)
src/agent/         Agent (pi session + run loop), CursorAgent (same contract on @cursor/sdk), Prompt (prompts/*.md loader), Auth (provider login)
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
