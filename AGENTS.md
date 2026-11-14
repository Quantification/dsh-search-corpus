# AGENTS.md — `@quantification/dsh-search-corpus`

DSH plugin bundle providing full-text search over a local text corpus.

## Project goal

A four-package npm-workspace monorepo inside one git root. The repository root directory name (`dsh-search-corpus`) and `.git/` are unchanged and must not be moved.

This is a **DSH Cordis bundle**: the root package is codeless (no `main`/`types`/`peerDependencies`) and its only runtime artifact is `cordis.patch.yml`, which inserts Cordis plugin rows into the host profile. Everything else is npm-workspace member packages that implement the bundle's plugins.

**Out of scope for now:** `SearchRequest`/`SearchResult` vocabulary, ranking, snippets, citations, the abstract `SearchService`, a `./cordis` sub-entry for `dsh-search`, real Lucivy (or any engine) integration, wiring `dsh-search-tool` to a search service via `inject`, `icon.svg`, publishing, version bumps beyond `0.1.0`.

## Architecture (4 packages)

| Directory | Package | Role |
|---|---|---|
| (root) | `@quantification/dsh-search-corpus` | Git + Cordis bundle root (codeless); owns only `cordis.patch.yml` and display metadata in `locale/` |
| `dsh-search/` | `@quantification/dsh-search` | **The contract**: the interface between a search engine provider (which implements it) and its consumers (which call it). Bare skeleton — TODO-only, exports nothing yet |
| `dsh-search-tool/` | `@quantification/dsh-search-tool` | Consumer side, agent-facing: Cordis plugin `name = "dsh-search-tool"` registering the `search_corpus` tool |
| `dsh-lucivy/` | `@quantification/dsh-lucivy` | Provider side: no-op scaffold that will implement the contract for Lucivy |

### The contract, and what sits on each side of it

`@quantification/dsh-search` defines the boundary between two roles, and depends on neither:

- **Providers implement it.** `dsh-lucivy` is the first one; it depends on `@quantification/dsh-search` (`^0.1.0`) and will register a service satisfying the contract. Any future engine (Xapian, SQLite FTS, remote service) implements the same interface and is a drop-in alternative.
- **Consumers call it.** `dsh-search-tool` is the agent-facing consumer that will resolve the service from the Cordis context and turn a model's `search_corpus` call into a contract request.

The dependency arrow therefore always points *into* `dsh-search`: `dsh-lucivy → dsh-search` and `dsh-search-tool → dsh-search`. `dsh-search` must never import a provider, name an engine, or contain ranking/indexing logic.

Today the contract is empty, so nothing is wired: `dsh-search-tool` still delegates to the host-registered `search-corpus:search` Cordis tool, and `dsh-lucivy`'s `apply` is a no-op.

## Repository map

```
dsh-search-corpus/                    # git root + npm workspaces root + bundle root
├─ .git/                              # untouched
├─ package.json                       # codeless bundle manifest; workspaces list
├─ cordis.patch.yml                   # inserts dsh-search-tool + search-lucivy rows
├─ tsconfig.base.json                 # shared compiler options (ESNext, strict, declarations)
├─ locale/en.json                     # bundle display metadata (meta.title, meta.description)
├─ README.md                          # monorepo overview + migration note
├─ AGENTS.md                          # this file
├─ package-lock.json                  # single workspace lockfile
├─ dsh-search/
│  ├─ package.json  # @quantification/dsh-search  (peerDeps: cordis only)
│  ├─ tsconfig.json
│  ├─ src/index.ts  # TODO-only contract skeleton
│  ├─ lib/          # compiled output (committed)
│  └─ README.md
├─ dsh-search-tool/
│  ├─ package.json  # @quantification/dsh-search-tool  (peerDeps: cordis, dsh-llm, dsh-tools, schemastery)
│  ├─ tsconfig.json
│  ├─ src/index.ts  # renamed from lib/index.js via git mv (history preserved)
│  ├─ src/tools/search_corpus.ts  # unchanged search_corpus tool schema
│  ├─ lib/          # compiled output (committed)
│  └─ README.md
└─ dsh-lucivy/
   ├─ package.json  # @quantification/dsh-lucivy  (dep: @quantification/dsh-search ^0.1.0)
   ├─ tsconfig.json
   ├─ src/index.ts  # no-op provider scaffold
   ├─ lib/          # compiled output (committed)
   └─ README.md
```



## Build and test

From the root (the only supported place to run `npm install`):

```bash
npm install
npm run build --workspaces --if-present   # tsc -p tsconfig.json in each workspace
npm test  --workspaces --if-present       # placeholder "exit 0" in each workspace
```

Each package compiles TypeScript from `src/` to `lib/` with declarations. Built `lib/` output is committed (matches prior convention).

Do **not** run `npm install` from inside a package directory — it risks a nested `node_modules/`/`package-lock.json` drift.

## Cordis / DSH conventions

- **Root `package.json`** is codeless: no `main`, no `types`, no `peerDependencies`. It declares `dsh.bundle.patch: "./cordis.patch.yml"` and the `workspaces` list.
- **Root `exports`** exposes `./locale/*.json` (bundle display metadata) and `./package.json` only. No `.` entry, no `./icon`.
- **`cordis.patch.yml`** uses the Loader `insert` dialect, in pipeline order (tool row, then provider row):
  ```yaml
  - insert:
      - id: dsh-search-tool
        name: "@quantification/dsh-search-tool"
      - id: search-lucivy
        name: "@quantification/dsh-lucivy"
  ```
- **No profile currently references this bundle**, so the rename from the old single-package row id breaks nothing today. A profile would have to be updated if it had installed the pre-refactor package (its own `cordis.patch.yml` under `~/.dsh/profiles/<name>/`, or a stale `node_modules/@quantification/dsh-search-corpus` link). Verify with:
  `grep -rn "quantification" ~/.dsh/profiles/*/cordis.patch.yml`
- **Peer dependencies** (`@deepseek-ai/cordis ~4.1.0`, `@deepseek-ai/dsh-llm >=0.2.2-rc.1`, `@deepseek-ai/dsh-tools >=0.2.2-rc.1`, `@deepseek-ai/schemastery ~3.19.0`) are declared per package where that package imports them; the host supplies them at runtime. npm normally also auto-installs peers when it can resolve them — if that becomes a problem, run `npm install --legacy-peer-deps`.
- **One row id must match its plugin's `export const name`.** `id: dsh-search-tool` ↔ `name = "dsh-search-tool"`.
- **No `workspace:` protocol** anywhere — npm workspaces only; sibling dependencies use `^0.1.0`.
- **ESM**: all packages are `"type": "module"` and compile to ESNext module output (`moduleResolution: "bundler"`).
- **`dsh-subprocess-local`** was dropped from `dsh-search-tool` peerDependencies — no source file imports it.

## Git conventions

- Moves use `git mv` so `git log --follow` continues to show history (verified: `dsh-search-tool/src/index.ts` shows `3a468eb → 7d42bc1 → b707949`).
- Deletions use `git rm -r`.
- Do not rename the repository root or move `.git/`.
- Commit only when explicitly asked by the user.

## Guardrails / invariants

- Tool plugin runtime behaviour, agent-facing tool schema (`search_corpus`), and tool registration are unchanged.
- No search vocabulary, no ranking, no real Lucivy integration, no wiring of the tool to a search service.
- `dsh-search` has no invented types; `dsh-lucivy` depends on `@quantification/dsh-search@^0.1.0`.
- Bundle runtime inserts the tool plugin **and** the no-op provider scaffold.

## Settled decisions

1. **Contract vocabulary** — stays TODO-only for now; do not add `SearchRequest`/`SearchResult`/`SearchService` until asked.
2. **Tool wiring** — leave `dsh-search-tool` as-is; no `inject`/service wiring.
3. **DSH peer versions** — leave peer ranges as written (host supplies them; local resolution may differ).
4. **Display metadata** — a minimal `locale/en.json` is present at the bundle root; no icon is restored, so rows/artwork fall back to `package.json` name/description and the panel default.
