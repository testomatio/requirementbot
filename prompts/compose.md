<!-- Values: view, side, source, dir, added, changed, removed, features, map, mapFile, others, layout -->
Compose the feature pages of one source into the shared pages.

The source `{{source}}` was just built into `{{dir}}`. Merge its feature pages into the composed pages in `{{features}}`. Side: `{{side}}`.

{{layout}}

Source pages to place, paths relative to the output folder:

- Added:
{{added}}
- Changed:
{{changed}}
- Removed:
{{removed}}

Pages already composed from this source, as `{ sourcePage: composedPage }`:

{{map}}

Other sources, read-only. Read them to match the same feature:

{{others}}

All paths in this prompt are relative to the working directory, as given. Use them as they are.

Rules:

- Put each added page into the composed page for the same feature. If there is none, create one. The same feature from another source goes into the existing page, not a new one.
- For a changed page, update the composed page it is in. If the source no longer shows a behavior, remove `{{source}}` from that behavior's tag (`combined`) or its `### {{source}}` subsection (`sections`). Drop the behavior when no source is left in its tag.
- In `sections`, remove the old `### {{source}}` content before you write the new one.
- For a removed page, remove `{{source}}` the same way. Remove the page when no source is left.
- Rewrite only the behaviors, tags and `## Sources` lines of `{{source}}`. Keep what other sources wrote as it is.
- A behavior keeps what its source page wrote for it, such as an issue link.
- Never link into `.sources/`. A link to a source feature page points at its composed page. For any other link into a source folder, keep the link text and drop the target.
- Every page has a `# Title`.
- Every folder under `{{features}}` has a `README.md` that indexes its pages. Keep these in step.
- On `expected`, every page, in `sections` too, ends with `## Sources` with at least one item. Write one line per source, `- <source>: links`, as in the example below.
- On `actual`, write no `## Sources` section. Write no file paths or code locations in behaviors: they stay in the hidden catalog under `.sources/`.

```markdown
## Sources
- jira-pay: [PAY-100](https://acme.atlassian.net/browse/PAY-100), [PAY-140](https://acme.atlassian.net/browse/PAY-140)
- docs-user-guide: [Saved cards](https://docs.acme.io/checkout/saved-cards)
```

When done, write a JSON object to `{{mapFile}}`: `{ "<source page path>": "<composed page path>" }` for every source page you placed, added or changed. Use paths relative to the output folder, exactly as given in the lists above. Leave removed pages out.

Check before you finish: each behavior fits the view layout above, no link points into `.sources/`, `## Sources` is there on `expected` and not on `actual`, every page has a title, every folder has a `README.md`.

{{> non-interactive}}
