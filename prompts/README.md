# Prompts

Every prompt the agent receives is a markdown file here. Edit them freely.

- `{{name}}` inserts a value requirementbot passes in (paths, mode, question). Each prompt lists its values at the top in a comment.
- `{{> name}}` inserts `partials/name.md`.
- `<!-- comments -->` are removed before the prompt is sent.

| File | Used by |
| --- | --- |
| `system.md` | appended to the agent's system prompt in every run |
| `mdq.md` | context file in every run: how to use `mdq-cli` |
| `from-code.md` | `generate:from-code`, `update:from-code` |
| `from-issues.md` | `generate:from-issues`, `update:from-issues` (once per source) |
| `from-docs.md` | `generate:from-docs`, `update:from-docs` (once per source) |
| `compose.md` | after a skill run, when the view is not `separate`: merges the source's pages into the shared pages |
| `view.md` | when the view is `auto` and a side has two sources: picks the view |
| `check.md` | `check` |
| `report.md` | `report` |
| `fix.md` | after a generate run, when pages miss required sections |
| `partials/view-combined.md`, `partials/view-sections.md` | page shape in `compose.md` |
