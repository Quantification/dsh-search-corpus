# AGENTS.md — `@quantification/dsh-search`

This directory is one package inside an **npm-workspace monorepo**. It is not a standalone project.

## Repository layout

- The **npm workspaces root, git root, and Cordis bundle root** is one directory up: the directory containing `.git/`. There is no `node_modules/` and no `package-lock.json` in this directory; both live at the root.
- The bundle package at the root is the first consumer of anything this package exports (e.g. `../src/manager`, the agent-facing tool plugin; `../src/lucivy`, the default engine plugin). Future external engine bundles peer-depend on this package.
- Shared compiler options live in `../tsconfig.base.json`; this package's `tsconfig.json` extends it.

## Rules

1. **Never run `npm install` from this directory.** Always run it from the monorepo root. Installing here risks creating a nested `node_modules/` and `package-lock.json` that drift from the workspace lockfile.
2. **Out-of-workspace edits need approval.** These files belong to the monorepo, not to this package, and must not be changed casually:
   - the root `package.json` (workspace list, bundle manifest, shared devDependencies)
   - `../tsconfig.base.json`
   - `../cordis.patch.yml`
   - `../README.md`
   - the bundle sources (`../src/`, `../client.js`, `../locale/`)
   Ask before touching any of them.
3. **No `workspace:` protocol.** npm workspaces only. The root bundle package depends on this package as `^0.1.0`.
4. **Do not commit.** Commit only when explicitly asked.

## Build and test

From the monorepo root (preferred):

```bash
npm run build   # root project references this package; builds both units
npm test        # root suites (this package has no suite of its own)
```

From this directory, `npm run build` also works: npm adds every ancestor's `node_modules/.bin` to `PATH`, so the root's `tsc` is found.

## Scope of this package

This is a **contract / Service Definition** package, not an implementation:

- Export types (`SearchRequest`, `SearchHit`, `SearchContext`, `SearchResult`), an abstract `CorpusSearcher`, the `SearchEngine` interface, and the `SearchEngineRegistry` Cordis service class — no algorithms, no ranking, no indexing, no engine-specific client, and no settings/UI DTOs (the bundle-internal `ToolSetting` lives in the bundle package's `src/shared/`).
- No runtime dependencies. `peerDependencies` is `@deepseek-ai/cordis` and `@deepseek-ai/dsh-error` (the `HarnessError` base for coded contract errors); the host supplies both, mirrored in `devDependencies`.
- This package must not import or reference any search engine or provider implementation. Providers import the contract, never the reverse.
- This package also owns the bundle's error taxonomy constants, `OperationOutcome`, `SearchEngineNotFoundError`, and `src/logging.ts` (the `$DSH_HOME/logs/dsh-search-corpus.log` exporter installed in `apply()`, plus the shared `formatErrorChain` renderer). The exporter must never throw. See `docs/LOGGING.md` and the root `AGENTS.md` error-handling conventions.
- **This package now exports a Cordis plugin row (`name = 'dsh-search-registry'`, `inject = []`, `apply()`)** and mounts as plugin `dsh-search-registry`, providing `SearchEngineRegistry` under Cordis service id `search-engine-registry`. Providers (the in-bundle lucivy plugin and future external engine bundles) and consumers (the bundle manager plugin) discover engines through that registry instead of direct service registration. Registration is effect-owned by the provider fiber, re-registering an id replaces it, and the payload-free `search-engine/registry-changed` event plus `listSearchEngines()` are the consumer-facing change surface — there is intentionally no registration-callback setter.