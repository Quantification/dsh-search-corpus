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
| `dsh-search/`         | `@quantification/dsh-search`         | Contract: `SearchRequest` , `SearchHit` , `SearchResult` |
|                       |                                      | , abstract `SearchEngine` (extends Cordis `Service` ,    |
|                       |                                      | provide id `corpus-search-engine` )                      |
| `dsh-search-manager/` | `@quantification/dsh-search-manager` | Consumer: Cordis plugin `dsh-search-manager` registering |
|                       |                                      | `search_corpus` ; injects `corpus-search-engine` and     |
|                       |                                      | delegates to its `search`                                |
| `dsh-lucivy/`         | `@quantification/dsh-lucivy`         | Provider: `LucivySearchService extends SearchEngine` ,   |
|                       |                                      | registers as Cordis service `corpus-search-engine`       |

## Contract split

`@quantification/dsh-search` defines the boundary and depends on neither provider nor consumer:
- **Providers** (`dsh-lucivy`) implement `SearchEngine.search` and register as Cordis service `corpus-search-engine`.
- **Consumers** (`dsh-search-manager`) inject `corpus-search-engine` and turn a model's `search_corpus` call into a contract request.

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
- `cordis.patch.yml` inserts plugin rows `dsh-search-manager` and `dsh-lucivy` (each row id matches its plugin's `export const name`).
- `dsh-search` is the shared contract package; it is **not** a Cordis plugin row and is not mounted separately.
- The engine service id is `corpus-search-engine`; `dsh-search-manager` declares it in `inject` and accesses it as `ctx["corpus-search-engine"]`.
- Peer dependencies are declared per package and supplied by the DSH host at runtime.

## Git conventions

- Commit only when explicitly asked by the user.
