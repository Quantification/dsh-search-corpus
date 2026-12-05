# AGENTS.md — `@quantification/dsh-search-corpus`

DSH Cordis bundle providing full-text search over a local text corpus.

## Project goal

An npm-workspace monorepo (root bundle + 3 member packages) inside one git root. The repository root (`dsh-search-corpus`) and `.git/` are unchanged.

The root package is codeless (no `main`/`types`/`peerDependencies`); its only runtime artifact is `cordis.patch.yml`, which inserts Cordis plugin rows into a host profile. Everything else is implemented by the workspace member packages.

## Architecture (3 packages)

| Directory             | Package                              | Role                                                     |
| --------------------- | ------------------------------------ | -------------------------------------------------------- |
| (root)                | `@quantification/dsh-search-corpus`  | Cordis bundle root; owns `cordis.patch.yml` and          |
|                       |                                      | `locale/` display metadata                               |
| `dsh-search/`         | `@quantification/dsh-search`         | Contract + registry host: `SearchRequest` , `SearchHit` , |
|                       |                                      | `SearchResult` , abstract `SearchEngine` , `SearchEngineFactory`, |
|                       |                                      | and Cordis service `SearchEngineRegistry` (`dsh-search-registry`). |
| `dsh-search-manager/` | `@quantification/dsh-search-manager` | Consumer: Cordis plugin `dsh-search-manager` registering |
|                       |                                      | `search_corpus` ; injects `search-engine-registry` , takes |
|                       |                                      | the first registered `SearchEngineFactory` , instantiates  |
|                       |                                      | an engine and delegates `search` to it.                  |
| `dsh-lucivy/`         | `@quantification/dsh-lucivy`         | Provider: Cordis plugin `dsh-lucivy` ; `LucivySearchService` |
|                       |                                      | extends `SearchEngine` ; injects `search-engine-registry` |
|                       |                                      | and registers its `SearchEngineFactory` in `apply()` .   |

## Contract split

`@quantification/dsh-search` defines the boundary and depends on neither provider nor consumer:
- **Providers** (`dsh-lucivy`) implement `SearchEngine.search`, inject `search-engine-registry`, and register a `SearchEngineFactory` in `apply()`.
- **Consumers** (`dsh-search-manager`) inject `search-engine-registry`, take the first registered `SearchEngineFactory`, instantiate an engine, and turn a model's `search_corpus` call into a contract request delegated to `engine.search`.

The dependency arrow always points into `dsh-search`: `dsh-lucivy → dsh-search` and `dsh-search-manager → dsh-search`. `dsh-search` must never import a provider or contain ranking/indexing logic.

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

## Git conventions

- Commit only when explicitly asked by the user.
