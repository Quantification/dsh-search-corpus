# Refactor Log — 2026-11-14

## Summary

Implemented the search contract in `@quantification/dsh-search` and aligned the consumer side to a default result limit of 20, per the `search_docs` contract v1 adopted as Variant A (tool name kept as `search_corpus`; vocabulary `SearchRequest`/`SearchHit`/`SearchResult`/`SearchService`; no `SearchEnginePlugin`; no `D8` reference).

## Files changed

### `dsh-search/src/index.ts`
Replaced the single-line TODO skeleton with the implemented contract:
- `SearchRequest` interface — `{ query: string }`, non-empty after trimming
- `SearchHit` interface — `path`, `heading`, `start_line`, `end_line`, `snippet` with normative raw-line coordinate rules
- `SearchResult` type — `SearchHit[]`
- Abstract `SearchService` class with `search(input, opts?)`, plus `name` and `version` members
- JSDoc normative contract rules: descending relevance order, dedupe by `(path, heading)`, default `limit = 20`, 1-based inclusive raw-file line coordinates, `path` directly usable as `file_path` for the harness `read` tool, verbatim snippets, `heading` nearest enclosing heading or `""`, `[]` for no matches, throw on fatal error

### `dsh-search-tool/src/tools/search_corpus.ts`
Updated tool description text: "up to 10 hits" → "up to 20 hits".

### `dsh-search-tool/src/index.ts`
Changed delegation argument `limit: 10` → `limit: 20` in the `ctx.tools.execute` call to `search-corpus:search`.

### `dsh-search/README.md`
Replaced the "skeleton — exports nothing yet" description with:
- Exports `SearchRequest`, `SearchHit`, `SearchResult`, and abstract `SearchService`
- Contract sides: providers implement (`dsh-lucivy` first), consumers call (`dsh-search-tool`)
- The agent-facing `search_corpus` tool is implemented in `@quantification/dsh-search-tool`, not in this package

### `dsh-search/AGENTS.md`
Added `SearchHit` to the exported types list in the Scope section: `SearchRequest`, `SearchHit`, `SearchResult`.

## Unchanged (by design)
- Tool name remains `search_corpus` everywhere (no rename to `search_docs`)
- `ENGINE_SEARCH_TOOL` / `search-corpus:search` delegation left intact
- No `SearchEnginePlugin` anywhere in `dsh-search`
- No `D8` reference
- `dsh-lucivy` untouched (plugin metadata and lifecycle deferred)
- Build/test (stage 4) intentionally skipped
