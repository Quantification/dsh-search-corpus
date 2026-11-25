# @quantification/dsh-search

Service Definition and contract for local-corpus search. Part of the `@quantification/dsh-search-corpus` monorepo bundle.

This package defines the search contract: `SearchRequest`, `SearchHit`, `SearchResult`, and the abstract `SearchService`. It is the boundary between two sides:

- **Providers implement it.** `dsh-lucivy` is the first provider; it depends on `@quantification/dsh-search` and implements `SearchService.search`. Any future engine is a drop-in alternative behind the same contract.
- **Consumers call it.** `dsh-search-manager` is the agent-facing consumer; it resolves the search service and turns the model's `search_corpus` call into a contract request.

The agent-facing `search_corpus` tool is implemented in `@quantification/dsh-search-manager`, not here.

This package imports nothing from any provider or engine and contains no ranking, indexing, or engine-specific logic.

## License

MIT
