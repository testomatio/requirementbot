<!-- Values: mode (build | update), name, docs, output, skills -->
Build product requirements from user documentation.

- Docs, read-only: `{{docs}}`
- Output folder: `{{output}}`

1. Run the `catalog-features` skill (`{{skills}}/catalog-features/SKILL.md`) in `{{mode}}` mode on the docs as a "User docs" source named `{{name}}`, role Documented. The catalog goes to `{{output}}/features/.catalog/`.
2. Write one feature page per catalog feature into `{{output}}/features/`, mirroring the catalog areas. Use the Feature page shape from `{{skills}}/wiki-from-code/references/layout.md` and the rules in `{{skills}}/wiki-from-code/references/behaviors.md`. Link each behavior to the doc page it comes from.
3. Write `{{output}}/README.md`: the source, date, a sitemap of the areas, and open questions.

{{> subagents}}

{{> non-interactive}}
