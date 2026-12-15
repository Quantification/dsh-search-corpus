# `dsh-lucivy` conformance fixtures

Fixtures describing `start_line`/`end_line` semantics for the search corpus contract:

- line coordinates under YAML frontmatter
- CRLF line endings
- missing trailing newline
- fenced code blocks
- heading-less files
- chunked-heading-boundary spans
- same-file multi-section matches
- `(path, heading)` dedupe
- empty result
- empty query => `ToolArgsError` (INVALID_ARGS)
- `read` round-trip
- stale index after corpus edits

These are the load-bearing gate for `start_line`/`end_line` semantics on `SearchHit` (see `@quantification/dsh-search`).
