<!-- Values: mode (build | update), name, docs, output, note (how to read the docs, may be empty), skills -->
Build product requirements from user documentation.

Use the `requirements-from-expected` skill (`{{skills}}/requirements-from-expected/SKILL.md`) in `{{mode}}` mode on it as a "User docs" source named `{{name}}`, role Expected.

- Docs, read-only: `{{docs}}`
- Output folder: `{{output}}`

{{note}}

{{> subagents}}

{{> non-interactive}}
