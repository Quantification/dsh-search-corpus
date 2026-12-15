# AGENTS.md — `@quantification/dsh-search-corpus`

DSH Cordis bundle providing full-text search over a local text corpus.

## The path to Deepseek Harness (DSH) documentation:
```path
~\.nvm\versions\node\v24.22.2\lib\node_modules\@deepseek-ai\dsh\docs\
``` 

## Project goal

An npm-workspace monorepo (root bundle + 4 member packages) inside one git root. The repository root (`dsh-search-corpus`) and `.git/` are unchanged.

The root package is codeless (no `main`/`types`/`peerDependencies`); its only runtime artifact is `cordis.patch.yml`, which inserts Cordis plugin rows into a host profile. Everything else is implemented by the workspace member packages.

## Architecture (5 packages)

- **(root)** — `@quantification/dsh-search-corpus`: Cordis bundle root; owns `cordis.patch.yml` and `locale/` display metadata.
- **`dsh-search/`** — `@quantification/dsh-search`: Contract + registry host: `SearchRequest`, `SearchHit`, `SearchResult`, abstract `CorpusSearcher`, `SearchEngine`, and Cordis service `SearchEngineRegistry` (`dsh-search-registry`).
- **`dsh-search-manager/`** — `@quantification/dsh-search-manager`: Consumer: Cordis plugin `dsh-search-manager` registering `search_corpus`; injects `search-engine-registry`, looks up a SearchEngine by `search_engine_id`, instantiates a CorpusSearcher and delegates `search` to it.
- **`dsh-lucivy/`** — `@quantification/dsh-lucivy`: Provider: Cordis plugin `dsh-lucivy`; `LucivyCorpusSearcher` extends `CorpusSearcher`; injects `search-engine-registry` and `dsh-search-webui-ready`, and registers its `LucivySearchEngine` in `apply()`.
- **`dsh-search-webui/`** — `@quantification/dsh-search-webui`: Host: Cordis plugin `dsh-search-webui`; owns the editable list of tool settings (`Config.tools`), drives per-tool "register tool" toggles, subscribes to `SearchEngineRegistry` SearchEngine-registration events, and provides `dsh-search-webui-ready` after subscribing.

## Contract split

`@quantification/dsh-search` owns Cordis service SearchEngineRegistry (dsh-search-registry), defines the boundary and depends on neither provider nor consumer:
- **Providers** (`dsh-lucivy`) implement `CorpusSearcher.search`, inject `search-engine-registry`, and register a `SearchEngine` in `apply()`.
- **Consumers** (`dsh-search-manager`) inject `search-engine-registry`, look up a `SearchEngine` by `search_engine_id`, instantiate a `CorpusSearcher`, and turn a model's `search_corpus` call into a contract request delegated to `corpusSearcher.search`.

The dependency arrow always points into `dsh-search`: `dsh-lucivy → dsh-search` and `dsh-search-manager → dsh-search`. `dsh-search` must never import a provider or contain ranking/indexing logic.

## Package dependency conventions

Host-shared built-in DSH packages (e.g. `@deepseek-ai/dsh-tools`) are declared in
`peerDependencies`, supplied by the DSH host at runtime, and mirrored in
`devDependencies` for local development — never in `dependencies`.

## Build and test

Run from the repository root only:

```bash
npm run build --workspaces --if-present   # tsc -b tsconfig.json (project references)
npm test  --workspaces --if-present
```

Each package compiles TypeScript from `src/` to `lib/`; `lib/` is a build artifact and is not committed. Do not run `npm install` from inside a package directory.

DSH add (strictly from the root dir):

```bash
dsh plugin --profile web add .
```

DSH remove:

```bash
dsh plugin --profile web remove @quantification/dsh-search-corpus 2>&1
```


## Cordis / DSH conventions

- Root `package.json` declares `dsh.bundle.patch: "./cordis.patch.yml"` and the `workspaces` list.
- `cordis.patch.yml` inserts plugin rows `dsh-search-registry` (`@quantification/dsh-search`), `dsh-search-manager` (`@quantification/dsh-search-manager`), and `dsh-lucivy` (`@quantification/dsh-lucivy`, inserted into the `search-engines` group via `dsh-lucivy/cordis.patch.yml`); each row id matches its plugin's `export const name`.
- `dsh-search` mounts as Cordis plugin `dsh-search-registry` and provides the `SearchEngineRegistry` Cordis service under id `search-engine-registry`; providers and consumers discover engines through it instead of direct service registration.
- `dsh-search-manager` declares `inject: ['tools', 'systemPrompt', 'search-engine-registry']`; `dsh-search-webui` declares `inject: ['search-engine-registry', 'dsh-search-manager-ready']`; `dsh-lucivy` declares `inject: ['search-engine-registry', 'dsh-search-webui-ready']`. The two `*-ready` services are pure ordering indicators: `dsh-search-manager` provides `dsh-search-manager-ready` after `bindContext()`, and `dsh-search-webui` provides `dsh-search-webui-ready` after subscribing to `SearchEngineRegistry.setOnSearchEngineRegistrationHandler`. This guarantees `dsh-lucivy.apply()` runs only after the manager is bound and the webui handler is subscribed.
- Peer dependencies are declared per package and supplied by the DSH host at runtime.

## Error handling & logging conventions

Operator-facing detail lives in `docs/LOGGING.md`. The invariants future changes must preserve:

- **Route on codes, never message text.** Lifecycle outcomes are structured `OperationOutcome {ok, code, message}` (constants in `@quantification/dsh-search`); thrown failures are `HarnessError`s with stable codes and chained `cause`. Tests assert `name`/`code`/`cause`, never message regexes.
- **Manager passthrough rule:** already-coded errors and abort reasons (`signal.reason` / `AbortError`-named) propagate through `searchCorpus` unchanged; only uncoded failures are wrapped as `SEARCH_FAILED`. Wrapping an abort would break the tool pipeline's ABORTED classification.
- **No silent catches.** Skipped files/dirs are counted and warn-aggregated; a missing/unreadable corpus or index fails coded — never a silently "successful" empty index. Empty results mean "searched, no matches", nothing else.
- **One durable log:** `$DSH_HOME/logs/dsh-search-corpus.log` via the exporter in `dsh-search/src/logging.ts` (installed in `dsh-search-registry` `apply()`). The exporter must never throw. Log at the catching boundary, once; never log query text or snippets.
- **Diagnostic writes are deferred by design — do not "simplify".** The WebUI host must not call `settings.mutate` from the `loader/volatile-update` handler or any continuation spawned inside it: that runs in the client's HMR transaction (`AsyncLocalStorage` guard), and timers spawned there inherit the context and are rejected as nested forever. Writes flush from the apply-time interval instead (created outside any transaction). The host's own toggle flip-backs are marked (`expectedFlipBacks`) so the re-dispatched volatile update isn't mistaken for a user toggle-off overwriting the failure diagnostic.
- **Registration is transactional:** prompt-section rollback if `tools.register` throws; unregister attempts every disposer + searcher `close()` and always removes the entry. `bindContext` is effect-owned (fiber disposal revokes registrations and clears the binding) — do not reintroduce write-once module state.

## Git conventions

- Commit only when explicitly asked by the user.
