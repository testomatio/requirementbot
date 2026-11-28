The view is `sections`. One page per feature. `## Behaviors` has one `### <source>` subsection per source, holding that source's behaviors. A behavior has no source tag.

```markdown
# Login
Auth › Login

Signing in with email and password.

## Behaviors
### api
- Email and password sign-in
- Account locks after 5 failed tries

### web
- Email and password sign-in
- "Remember me" keeps the session for 30 days
```

Add a `### <source>` subsection only for a source that has behaviors on the page. The heading is the exact source name.
