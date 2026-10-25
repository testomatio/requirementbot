<!-- Values: mode (build | update), name, kind, dump, scope, output, skills -->
Build product requirements from the issue tracker source **{{name}}** ({{kind}}).

- Issues: markdown files in `{{dump}}`, one per issue. Front matter holds key, status, created, updated, resolved, parent and url.
- Scope, already applied to the dump: {{scope}}
- Output folder: `{{output}}`

1. Run the `catalog-features` skill (`{{skills}}/catalog-features/SKILL.md`) in `{{mode}}` mode on the dump as an "Issue tracker" source: role Intended, History: Yes. Do not ask for a query; record the scope above in the catalog README. The catalog goes to `{{output}}/features/.catalog/`.
2. Write one feature page per catalog feature into `{{output}}/features/`, mirroring the catalog areas. Use the Feature page shape from `{{skills}}/wiki-from-code/references/layout.md` and the rules in `{{skills}}/wiki-from-code/references/behaviors.md`. Behaviors come from the issues: description, acceptance criteria, comments. When issues disagree, the newest resolved issue wins. Link each behavior to its source issues by key and URL.
3. Write `{{output}}/README.md`: the source, scope, date, a sitemap of the areas, and open questions.

In `update` mode the dump holds only issues changed since the last run: update the affected features and leave the rest.

{{> subagents}}

{{> non-interactive}}
