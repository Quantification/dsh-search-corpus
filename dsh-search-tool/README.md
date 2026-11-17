# @quantification/dsh-search-tool

Agent-facing tool plugin for local-corpus search. Part of the `@quantification/dsh-search-corpus` monorepo bundle.

## What it provides

- `search_corpus` — locates relevant sections in the configured text corpus (returns compact pointers).
- A system-prompt hint so agents know when to use the tool.

This plugin discovers the search engine through the Cordis context and delegates
retrieval to its `SearchService.search` implementation. Registration and ranking
are owned by the engine plugin; this adapter owns tool registration, schema,
system prompt, agent I/O, and error mapping.

## Configure

No plugin configuration is required.

## License

MIT
