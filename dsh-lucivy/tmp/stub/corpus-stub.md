# DSH Stub Corpus

A small fixed corpus used by `dsh-lucivy` as a stub search provider.
Every non-empty search query returns the same deterministic hits derived from this file.

## Lucivy Provider Stub

This section exists so the stub search service has content to return.
The phrase "stub search" appears in the first heading for matching.

### Configuration

The provider reads corpus-stub.md from `dsh-lucivy/tmp/stub/corpus-stub.md`.
No ranking is applied; hits are returned in insertion order (array order = relevance signal).

## Query Handling

Every non-empty query receives the same fixed stub hits.
The snippet for each hit is a verbatim contiguous substring of the raw file lines
between `start_line` and `end_line` (1-based, inclusive).

### Index entries

- `path` = absolute path of this markdown file
- `heading` = nearest enclosing ATX heading at/before `start_line`, or `""` when none
- `start_line` / `end_line` = 1-based, inclusive, raw-file lines
- `snippet` = raw text from `start_line` through `end_line`, verbatim (possibly elided, no synthesis)