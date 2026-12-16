# AGENTS.md — `@quantification/dsh-search-corpus`

DSH Cordis bundle providing full-text search over a local text corpus.

## The path to Deepseek Harness (DSH) documentation:
```path
~\.nvm\versions\node\v24.22.2\lib\node_modules\@deepseek-ai\dsh\docs\
``` 

## Project goal

Two published npm units inside one git root / npm-workspace monorepo: the bundle package at the repository root and the seam package in `dsh-search/`. The repository root (`dsh-search-corpus`) and `.git/` are unchanged.

The root package is the installable bundle: it owns `cordis.patch.yml`, `client.js`, `locale/` display metadata, and the subpath Cordis plugins under `src/` (`manager`, `webui`, `lucivy`). It declares the seam package as an ordinary dependency (the bundle is the guarantor that the seam is present in the profile); future external engine bundles instead peer-depend on the seam.

## Architecture (2 published packages)

- **(root)** — `@quantification/dsh-search-corpus`: Cordis bundle package. Its patch inserts the seam plugin row plus its own subpath plugins: `./manager` (Cordis plugin `dsh-search-manager`: registering `search_corpus`; injects `search-engine-registry`, looks up a SearchEngine by `search_engine_id`, instantiates a CorpusSearcher and delegates `search` to it), `./webui` (Cordis plugin `dsh-search-webui`: owns the editable list of tool settings (`Config.tools`), drives per-tool "register tool" toggles, subscribes to `SearchEngineRegistry` SearchEngine-registration events, provides `dsh-search-webui-ready` after subscribing; browser half is root `client.js`), and `./lucivy` (Cordis plugin `dsh-lucivy`: the default provider; `LucivyCorpusSearcher` extends `CorpusSearcher`; injects `search-engine-registry` and `dsh-search-webui-ready`, registers its `LucivySearchEngine` in `apply()`). Bundle-internal shared DTOs (including `ToolSetting`) live in `src/shared/`.
- **`dsh-search/`** — `@quantification/dsh-search`: Seam package: `SearchRequest`, `SearchHit` (with optional `SearchContext`), `SearchResult`, abstract `CorpusSearcher`, `SearchEngine`, error-code constants and `OperationOutcome`, the bundle log exporter (`src/logging.ts`), and Cordis service `SearchEngineRegistry` (`dsh-search-registry`). It contains no settings/UI DTOs, ranking, or indexing logic.

## Contract split

`@quantification/dsh-search` owns Cordis service SearchEngineRegistry (dsh-search-registry), defines the boundary and depends on neither provider nor consumer:
- **Providers** (the in-bundle lucivy engine in `src/lucivy/`, and future external engine bundles) implement `CorpusSearcher.search`, inject `search-engine-registry`, and register a `SearchEngine` in `apply()`. External engines peer-depend on the seam package.
- **Consumers** (the bundle manager plugin in `src/manager/`) inject `search-engine-registry`, look up a `SearchEngine` by `search_engine_id`, instantiate a `CorpusSearcher`, and turn a model's `search_corpus` call into a contract request delegated to `corpusSearcher.search`.

The dependency arrow always points into `dsh-search`: bundle subpath plugins import the seam by package name (`@quantification/dsh-search`), never by relative path into `dsh-search/` — that is what keeps exactly one seam module instance shared with the loader-mounted registry plugin. `dsh-search` must never import a provider, the bundle, or contain ranking/indexing logic.

## Package dependency conventions

Host-shared built-in DSH packages (e.g. `@deepseek-ai/dsh-tools`) are declared in
`peerDependencies`, supplied by the DSH host at runtime, and mirrored in
`devDependencies` for local development — never in `dependencies`. The one
exception by design: `@quantification/dsh-search` (the seam) is a regular
`dependencies` entry of the bundle package, which guarantees its presence in
the profile; external engine packages peer-depend on it instead.

## Build and test

Run from the repository root only:

```bash
npm run build        # tsc -b tsconfig.json (root bundle project references the seam)
npm test             # root suites: e2e + unit + lifecycle + client + lucivy contract
npm run test:lucivy  # lucivy contract suite only (also part of the root chain above)
```

Each published unit compiles TypeScript from `src/` to `lib/` (bundle subpaths compile to `lib/manager`, `lib/webui`, `lib/lucivy`); `lib/` is a build artifact and is not committed. Do not run `npm install` from inside `dsh-search/`.

DSH add (strictly from the root dir):

```bash
dsh plugin --profile web add .
```

DSH remove:

```bash
dsh plugin --profile web remove @quantification/dsh-search-corpus 2>&1
```


## Cordis / DSH conventions

- Root `package.json` declares `dsh.bundle.patch: "./cordis.patch.yml"`, the `dsh.client` inject list, and the `workspaces` list (`["dsh-search"]`).
- `cordis.patch.yml` inserts plugin rows `dsh-search-corpus` (`@quantification/dsh-search-corpus` — the minimal root plugin in `src/index.ts`, whose job is anchoring `dsh.client` discovery: the client scan only qualifies exact-package rows, subpath rows are skipped), `dsh-search-registry` (`@quantification/dsh-search`), `dsh-search-manager` (`@quantification/dsh-search-corpus/manager`), `dsh-search-webui` (`@quantification/dsh-search-corpus/webui`), and `dsh-lucivy` (`@quantification/dsh-search-corpus/lucivy`, inside the `search-engines` group in the same patch — external engine bundles insert their rows into that group); each row id matches its plugin's `export const name`. The browser client's `__ModuleLoader__.load` id must be the bundle package name `@quantification/dsh-search-corpus`.
- `dsh-search` mounts as Cordis plugin `dsh-search-registry` and provides the `SearchEngineRegistry` Cordis service under id `search-engine-registry`; providers and consumers discover engines through it instead of direct service registration.
- `dsh-search-manager` declares `inject: ['tools', 'systemPrompt', 'search-engine-registry']`; `dsh-search-webui` declares `inject: ['search-engine-registry', 'dsh-search-manager-ready']`; `dsh-lucivy` declares `inject: ['search-engine-registry', 'dsh-search-webui-ready']`. The two `*-ready` services are pure ordering indicators: `dsh-search-manager` provides `dsh-search-manager-ready` after `bindContext()`, and `dsh-search-webui` provides `dsh-search-webui-ready` after subscribing to `SearchEngineRegistry.setOnSearchEngineRegistrationHandler`. This guarantees `dsh-lucivy.apply()` runs only after the manager is bound and the webui handler is subscribed.
- Peer dependencies (host-shared `@deepseek-ai/*` packages) are supplied by the DSH host at runtime; the seam package is supplied by the bundle package's `dependencies` (see above).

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
