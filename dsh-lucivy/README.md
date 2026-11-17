# @quantification/dsh-lucivy

Lucivy-backed search engine provider for `@quantification/dsh-search`. Part of the `@quantification/dsh-search-corpus` monorepo bundle.

This package provides a **stub** implementation of the `@quantification/dsh-search` contract,
backed by a fixed corpus stored at `dsh-lucivy/tmp/stub/corpus-stub.md`. It is intended
as a callable placeholder until a real Lucivy (or other engine) integration is implemented.

## Stub behaviour

- Registered as Cordis service `'dsh-lucivy'` (auto-removed with the owning fiber).
- `apply(ctx)` constructs a `LucivySearchService` instance.
- `search({ query })` returns deterministic fixed hits derived from the stub markdown file.
- No ranking, indexing, or engine-specific logic is performed.
- Hits are in insertion order (array order = descending relevance signal).
- Default result cap is `limit = 20`; ties are broken by `(path, heading)` order.
- An empty query after trimming throws; an abort signal throws.

## Stub corpus

The fixed results come from `dsh-lucivy/tmp/stub/corpus-stub.md`. Every hit's
`snippet` is a verbatim contiguous substring of the raw file lines
`[start_line..end_line]` (1-based, inclusive). The `heading` for each hit is the
nearest enclosing ATX heading at/before `start_line`, or `""` when none exists.
Deduplication is performed by `(path, heading)` — only the first occurrence is kept.

## License

MIT
