# AGENTS.md — `@quantification/dsh-search-corpus`


DeepSeek Harness (DSH) Cordis plugins bundle providing full-text keywords search over a local text corpus.

## Relevant facts discovery

To discover facts about DeepSeek Harness (DSH) itself, such as how a feature, setting, plugin, agent preset, tool, or Cordis API of the running installation works:
 - When within Deepseek Harness in Creator mode: use `/dsh-docs` skill 
 - otherwise use `grep` and `read`or similar text files search and read tools to access the DSH documentation and source code starting with:
```path
~\.nvm\versions\node\v24.22.2\lib\node_modules\@deepseek-ai\dsh\docs\
``` 

To access the actual DSH/Cordis configuration, run 
```bash
dsh --profile web --dump-config > ./dump-dsh-config.yml
```
and inspect the last lines of `dump-dsh-config.yml` (`dsh-search-corpus`-related config rows are appended at the the file end).

## Project structure overview

Three published npm units inside one git root / npm-workspace monorepo: the bundle package at the repository root, the seam package in `dsh-search/`, and the Lucivy engine package in `dsh-lucivy/`. The repository root (`dsh-search-corpus`) and `.git/` are unchanged.

The root package is the installable bundle: it owns `cordis.patch.yml`, `client.js`, `locale/` display metadata, and the subpath Cordis plugin under `src/` (`manager`). It declares the seam package as an ordinary dependency (the bundle is the guarantor that the seam is present in the profile); future external engine bundles instead peer-depend on the seam.

The `dsh-lucivy/` package is a standalone bundle: it owns its own `cordis.patch.yml`, `client.js`, `locale/`, host plugin (`src/index.ts`) and indexing/searcher sources. It peer-depends on the seam and inserts its own `dsh-lucivy` row into the `search-engines` group.

## Architecture (3 published packages)

- **(root)** — `@quantification/dsh-search-corpus`: Cordis bundle package. Its patch inserts the seam plugin row plus its own subpath plugin:
    - `./manager` (Cordis plugin `dsh-search-manager`: owns the editable tool-settings list (`Config.tools`, settings namespace `dsh-search-manager`) and the live registration set; the `SearchToolManager` service level-reconciles desired toggles against registered engines on settings volatile-updates and `search-engine/registry-changed` events, instantiates a CorpusSearcher per registered tool and delegates `search` to it; browser half is root `client.js`).
- **`dsh-lucivy/`** — `@quantification/dsh-lucivy`: standalone bundle / default provider. Its patch inserts the `dsh-lucivy` row into the `search-engines` group; its host plugin (`src/index.ts`, name `dsh-lucivy`, injects `search-engine-registry`) registers a `LucivySearchEngine` exposing the editable `indexes_dir` setting; its browser half (`client.js`) serves the Lucivy index settings card on the `dsh-lucivy` namespace.
- **`dsh-search/`** — `@quantification/dsh-search`: Seam package: `SearchRequest`, `SearchHit` (with optional `SearchContext`), `SearchResult`, abstract `CorpusSearcher`, `SearchEngine`, error-code constants and `OperationOutcome`, the bundle log exporter (`src/logging.ts`), and Cordis service `SearchEngineRegistry` (`dsh-search-registry`). It contains no settings/UI DTOs, ranking, or indexing logic.

## Contract split

`@quantification/dsh-search` owns Cordis service SearchEngineRegistry (dsh-search-registry), defines the boundary and depends on neither provider nor consumer:
- **Providers** (the standalone lucivy engine package in `dsh-lucivy/`, and future external engine bundles) implement `CorpusSearcher.search`, inject `search-engine-registry`, and register a `SearchEngine` in `apply()`. External engines peer-depend on the seam package.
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

Each published unit compiles TypeScript from `src/` to `lib/` (bundle subpaths compile to `lib/manager`; `dsh-lucivy` compiles to `dsh-lucivy/lib/`); `lib/` is a build artifact and is not committed. Do not run `npm install` from inside `dsh-search/` or `dsh-lucivy/`.

## DSH add/remove plugins

DSH add (strictly from the root dir):
IMPORTANT: The Lucivy engine `dsh-lucivy` (or any other compatible search engine plugin) must be installed strictly AFTER `dsh-search-corpus` for correct patch composition.
```bash
dsh plugin --profile web add .
dsh plugin --profile web add ./dsh-lucivy
```

DSH remove:

```bash
dsh plugin --profile web remove @quantification/dsh-search-corpus 2>&1
dsh plugin --profile web remove @quantification/dsh-lucivy
```


## Cordis / DSH conventions

- Root `package.json` declares `dsh.bundle.patch: "./cordis.patch.yml"`, the `dsh.client` inject list, and the `workspaces` list (`["dsh-search", "dsh-lucivy"]`).
- `cordis.patch.yml` inserts plugin rows 
    - `dsh-search-corpus` (`@quantification/dsh-search-corpus` — the minimal root plugin in `src/index.ts`, whose job is anchoring `dsh.client` discovery: the client scan only qualifies exact-package rows, subpath rows are skipped), 
    - `dsh-search-registry` (`@quantification/dsh-search`), 
    - `dsh-search-manager` (`@quantification/dsh-search-corpus/manager`); each row id matches its plugin's `export const name`. 
    - `dsh-lucivy` is NOT a root bundle row: it is inserted into the `search-engines` group by the standalone `@quantification/dsh-lucivy` package's own `cordis.patch.yml` (its row id matches its plugin's `export const name = 'dsh-lucivy'`).
- The browser client's `__ModuleLoader__.load` id must be the bundle package name `@quantification/dsh-search-corpus`.
- `dsh-search` mounts as Cordis plugin `dsh-search-registry` and provides the `SearchEngineRegistry` Cordis service under id `search-engine-registry`; providers and consumers discover engines through it instead of direct service registration.
- `dsh-search-manager` declares `inject: ['tools', 'systemPrompt', 'search-engine-registry']`; `dsh-lucivy` declares `inject: ['search-engine-registry']`. There are no readiness/ordering services: `SearchEngineRegistry.register()` is effect-owned by the provider fiber and emits the payload-free `search-engine/registry-changed` event after each mutation; consumers re-read `listSearchEngines()` and reconcile, so apply order between engines and the manager does not matter (late subscribers see current engines on their first list read).
- Peer dependencies (host-shared `@deepseek-ai/*` packages) are supplied by the DSH host at runtime; the seam package is supplied by the bundle package's `dependencies` (see above).

## Error handling & logging conventions

Operator-facing detail lives in `docs/LOGGING.md`. The invariants future changes must preserve:

- **Route on codes, never message text.** Lifecycle outcomes are structured `OperationOutcome {ok, code, message}` (constants in `@quantification/dsh-search`); thrown failures are `HarnessError`s with stable codes and chained `cause`. Tests assert `name`/`code`/`cause`, never message regexes.
- **Manager passthrough rule:** already-coded errors and abort reasons (`signal.reason` / `AbortError`-named) propagate through `searchCorpus` unchanged; only uncoded failures are wrapped as `SEARCH_FAILED`. Wrapping an abort would break the tool pipeline's ABORTED classification.
- **No silent catches.** Skipped files/dirs are counted and warn-aggregated; a missing/unreadable corpus or index fails coded — never a silently "successful" empty index. Empty results mean "searched, no matches", nothing else.
- **One durable log:** `$DSH_HOME/logs/dsh-search-corpus.log` via the exporter in `dsh-search/src/logging.ts` (installed in `dsh-search-registry` `apply()`). The exporter must never throw. Log at the catching boundary, once; never log query text or snippets.
- **Diagnostic writes are deferred by design — do not "simplify".** The manager service must not call `settings.mutate` from the `loader/volatile-update` handler or any continuation spawned inside it: that runs in the client's HMR transaction (`AsyncLocalStorage` guard), and timers spawned there inherit the context and are rejected as nested forever. Writes flush from the apply-time interval instead (created outside any transaction). A failed turn-on flips the toggle back (including a user turn-on against a missing engine); that flip-back commit re-enters reconcile as "desired off, not registered" — a no-op — so it cannot overwrite the failure diagnostic with a benign NOT_REGISTERED outcome. Standing intent with a missing engine is pending, never a flip-back: no attempt is made for a toggle already on (the initial pass routinely runs before providers register), the toggle stays on, and the tool registers when the engine arrives.
- **Registration is transactional:** prompt-section rollback if `tools.register` throws; unregister attempts every disposer + searcher `close()` and always removes the entry. Registration state lives on the `SearchToolManager` service instance (fiber disposal revokes registrations and clears diagnostics flushes) — do not reintroduce module-level binding state.

## Git conventions

- Commit only when explicitly asked by the user.
