# Requirements folder structure

The tree below is the `separate` view: a folder per source. For `combined` and `sections` see [Composed layout](#composed-layout).

```
requirements/
  README.md                        index

  expected/                        what was intended to be built
    {source-name}/                 e.g. `jira-{project-name}`
      README.md                    source summary: source name, scope, sitemap, open questions
      features/                    one page per feature, its requirements (aggregated from source items)
        {area}/                    area: related features; optional; multi-level (depending on complexity)
          {feature}.md             feature name, its requirements, its status
          .catalog/                catalog of features (for navigation, search; used by AI mostly)
      .source/                     raw source content (issues, pages, etc.)
        README.md                  every issue, its status and its feature
        {source-item}.md           raw source item content
        {source-item}.md
        ...
      mismatches/                  contradictions inside this source

  actual/                          how it works now
    {source-name}/
      README.md                    summary
      features/
        {area}/
          {feature}.md
        .catalog/
      mismatches/                  code vs claims in this repo

  mismatches/                      mismatches between sources
```

## EXAMPLES
```
    jira-abc-123/                     e.g. `jira-abc-123`
      README.md 
      features/
        auth/
          {feature}.md
        dashboard/
          {feature-1}.md
          {feature-2}.md
          {feature-3}.md
        .catalog/
      .source/
        README.md
        login/
          login-issue-1.md
          login-issue-2.md
          login-issue-3.md
        signup/
          signup-issue-1.md
          signup-issue-2.md
        ...
      mismatches/

    confluence-docs/
      README.md
      features/
        {area}/
          {feature-1}.md
          ...
        .catalog/
      .source/
        README.md
        {area}/
          {page-1}.md
          {page-2}.md
          {page-3}.md
      mismatches/
```

## Composed layout

`combined` and `sections` put each feature on one page. The skill writes each source into a hidden folder, and requirementbot composes the shared pages from it.

```
requirements/
  .requirementbot.json             view and page map (hidden, not pushed to Confluence, Notion, Testomat.io)
  README.md                        index

  actual/
    .sources/                      skill output, one folder per source, as in the separate layout
      {source-name}/
        README.md                  summary, baseline commit
        features/
          .catalog/
        mismatches/
    features/                      composed pages, one per feature
      README.md
      {area}/
        README.md
        {feature}.md
    mismatches/
      {source-name}/               copy of the source's mismatches

  expected/
    .sources/
      {source-name}/
        README.md
        features/
        .source/
        mismatches/
    features/                      composed pages, end with `## Sources`
    mismatches/
      {source-name}/

  mismatches/                      mismatches between sources
```

- `.requirementbot.json` holds the `view` (`combined`, `sections`, `separate` or `auto` while undecided) and `pages`: each source page, the composed page it went into, and its hash.
- `features` and `mismatches` cannot be source names.
- In `separate` there is no `.sources/` and no composed `features/`: sources are in `actual/{source-name}/` and `expected/{source-name}/`.
- Composed pages never link into `.sources/`.
- `query`, `report` and `check` skip hidden folders, except that `check` reads the catalogs in `.sources/`.
