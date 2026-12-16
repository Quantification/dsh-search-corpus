# @quantification/dsh-search

The seam package for local-corpus search in DeepSeek Harness: the shared
contract between search-engine providers and the consumers that call them.
Part of the `@quantification/dsh-search-corpus` monorepo.

## What it provides

- **Types:** `SearchRequest`, `SearchHit` (with optional `SearchContext`),
  `SearchResult`, `IndexBuildResult`, `OperationOutcome`.
- **`CorpusSearcher`** — the abstract class providers implement
  (`search(input, { limit, signal })`).
- **`SearchEngine`** — the interface a provider registers: stable id, display
  name/description, `create(path_to_corpus)`, and `build_index(path_to_corpus)`.
- **`SearchEngineRegistry`** — the Cordis service (`search-engine-registry`,
  plugin row `dsh-search-registry`) through which providers register engines
  and consumers look them up by `search_engine_id`.
- **Error taxonomy:** stable machine-routable code constants
  (`SEARCH_FAILED`, lifecycle `OperationOutcome` codes, …) and
  `SearchEngineNotFoundError`. Route on codes, never on message text.
- **Bundle logging:** `registerBundleLogExporter` / `formatErrorChain`
  (the `$DSH_HOME/logs/dsh-search-corpus.log` exporter, installed by the
  registry plugin's `apply()`).

The normative contract — hit coordinates in raw-file line space, verbatim
snippets, context regions, overlap suppression, error and abort behaviour,
the `limit` rules — is documented in the module JSDoc in
[`src/index.ts`](src/index.ts). This package contains no ranking, indexing,
settings, or UI logic, and imports nothing from any provider or consumer.

## Who depends on whom

- The bundle package `@quantification/dsh-search-corpus` declares this
  package as a regular dependency, guaranteeing exactly one seam instance in
  the profile.
- **External engine bundles peer-depend on `@quantification/dsh-search`** and
  import it by package name — never by relative path — so providers and
  consumers share the one registry instance the loader mounts.
- This package depends on neither side; the arrow always points into it.

## Develop

From the repository root (this package is not standalone):

```bash
npm run build   # builds seam + bundle via project references
npm test        # root suites (this package has no suite of its own)
```

## License

MIT
