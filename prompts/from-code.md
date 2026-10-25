<!-- Values: mode (build | update), repo, output, skills -->
Build the product requirements wiki from code.

Use the `wiki-from-code` skill (`{{skills}}/wiki-from-code/SKILL.md`) in `{{mode}}` mode.

- Repository, read-only: `{{repo}}`
- Output folder: `{{output}}`. Every wiki path is inside it. Pass it to `catalog-features` as well: the catalog goes to `{{output}}/features/.catalog/`.
- In `update` mode, use the baseline commit recorded in the output README. If there is none, build from scratch.

{{> subagents}}

{{> non-interactive}}
