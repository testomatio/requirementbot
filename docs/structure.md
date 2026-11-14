# Requirements folder structure

```
requirements/
  README.md                        index

  expected/                        what was intended to be built
    {source-name}/                 e.g. `jira-{project-name}`
      README.md                    source summary: source name, scope, sitemap, open questions
      features/                    one page per feature, its requirements (aggregated from source items)
        {area}/                    used for grouping features; optional; multi-level (depending on complexity)
          {feature}.md             feature name, its requirements, its status
          .catalog/                catalog of features (for navigation, search; used by AI mostly)
      .source/                     raw source content (issues, pages, etc.)
        README.md                  every issue, its status and its feature
        {source-item}.md           raw source item content
        {source-item}.md
        ...
      mismatches/                  contradictions inside this source

  actual/                          how it works now
    {repo-name}/
      README.md                    summary
      features/
        {area}/
          {feature}.md
        .catalog/
      mismatches/                  code vs claims in this repo

  mismatches/                      mismatches between sources
```

# EXAMPLES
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