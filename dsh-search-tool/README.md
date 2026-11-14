# @quantification/dsh-search-tool

Agent-facing tool plugin for local-corpus search. Part of the `@quantification/dsh-search-corpus` monorepo bundle.

## What it provides

- `search_corpus` — locates relevant sections in the configured text corpus (returns compact pointers).
- A system-prompt hint so agents know when to use the tool.

This plugin delegates retrieval to the search-engine plugin that owns the `search-corpus:search` tool (registration and ranking are out of scope here).

## Configure

Set plugin configuration for the inserted `dsh-search-tool` entry:

```yaml
docsDir: /absolute/path/to/your/text-corpus
```

- `docsDir` (required): absolute path to the text corpus root. Defaults to `../dsh-docs`.

## License

MIT
