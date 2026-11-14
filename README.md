# dsh-search-corpus

DSH plugin bundle providing full-text search over a local text corpus.

This repository is an npm-workspace monorepo with four packages. The text corpus and any generated index are external/runtime data and are not stored in this repo.

## Packages

| Directory | Package | Role |
|---|---|---|
| (root) | `@quantification/dsh-search-corpus` | Git + Cordis bundle root (codeless) |
| `dsh-search/` | `@quantification/dsh-search` | Service Definition and contract for local-corpus search (bare skeleton) |
| `dsh-lucivy/` | `@quantification/dsh-lucivy` | Lucivy-backed search engine provider for `@quantification/dsh-search` (no-op scaffold) |
| `dsh-search-tool/` | `@quantification/dsh-search-tool` | Agent-facing tool plugin for local-corpus search |

## Build and test

Install workspace dependencies (creates the workspace symlinks):

```bash
npm install
```

Build all packages that have a build step:

```bash
npm run build --workspaces --if-present
```

Run tests:

```bash
npm test --workspaces --if-present
```

## Migration notes

- The bundle Cordis row id changed from `search-corpus` to `dsh-search-tool` (tool) plus a new `search-lucivy` row (provider). Existing profiles referencing `search-corpus` break — update them to the new ids; no compat shim is provided.
- `icon.svg`, `locale/`, and the leftover Python helpers (`engine/python/`) were removed. They are not relocated or replaced; no instructions fetch them from another path.
- The repository root directory name (`dsh-search-corpus`) and `.git/` are unchanged; moved files keep their history (`git log --follow`).

## License

MIT
