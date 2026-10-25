<!-- Values: mode (build | update), catalogs (one line per source), output, skills -->
Compare what the sources say the product does and record mismatches.

Use the `detect-product-mismatches` skill (`{{skills}}/detect-product-mismatches/SKILL.md`) in `{{mode}}` mode.

- Output folder: `{{output}}`
- Sources, each already cataloged. The catalog README of each one gives its type, role, scope and history:

{{catalogs}}

The catalogs and feature pages already exist at these paths. Reference them where they are instead of copying them into `sources/`, and list them in `sources/README.md` with links.

{{> subagents}}

{{> non-interactive}}
