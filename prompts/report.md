<!-- Values: question, output -->
Answer a question about the requirements in `{{output}}`.

Question: {{question}}

- Use `mdq-cli` to query the markdown (sections, tables, lists, counts) instead of reading whole files when you can. For example, mismatch pages have an `## Impact` section whose first word is the level: `mdq-cli 'section("Impact") paragraph[0]' page.md`.
- Do not modify any file.
- Reply with a brief markdown report only: a one-line answer first, then a table or list with relative links to the pages, then totals. No preamble.
