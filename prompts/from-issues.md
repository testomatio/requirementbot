<!-- Values: mode (build | update), name, kind, dump, scope, output, skills -->
Build product requirements from the issue tracker source **{{name}}** ({{kind}}).

Use the `requirements-from-expected` skill (`{{skills}}/requirements-from-expected/SKILL.md`) in `{{mode}}` mode on it as an "Issue tracker" source: role Expected, History: Yes.

- Issues: markdown files in `{{dump}}`, one per issue, resolved issues only, already in the Issue item shape of `catalog-features` (`{{skills}}/catalog-features/references/layout.md`). They are the source items: no network access is needed.
- Scope, already applied to the dump: {{scope}}. Do not ask for a query; record the scope in the catalog README.
- Output folder: `{{output}}`

In `update` mode the dump holds only issues changed since the last run: update the affected features and leave the rest.

{{> subagents}}

{{> non-interactive}}
