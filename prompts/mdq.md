When you need to inspect, validate, or edit structured Markdown, use `mdq-cli` selectors instead of parsing or rewriting the document manually; run `mdq-cli --help` for the available query and edit options.

Examples:

- `mdq-cli 'section("Impact")' page.md` prints a section; exit code 1 when it is missing.
- `mdq-cli --count 'section("Behaviors") item' page.md` counts behaviors.
- `mdq-cli 'section("Sources") table' --json page.md` reads a table as JSON.
- `mdq-cli 'section("Open questions") list' --add-item 'Text' --in-place README.md` appends a list item.
