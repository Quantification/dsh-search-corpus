# @quantification/dsh-lucivy

`@quantification/dsh-lucivy` is a standalone Cordis bundle that provides the
**Lucivy search engine** for `@quantification/dsh-search`, the shared search
contract of the `@quantification/dsh-search-corpus` monorepo. It is designed as
a template for third-party plugins that implement the abstract `SearchEngine`
with other backends.

## Role in dsh-corpus-search

The monorepo splits the search capability into three layers:

| Layer | Package | Responsibility |
|---|---|---|
| Contract | `@quantification/dsh-search` | Defines `SearchRequest`, `SearchHit`, `SearchContext`, `SearchResult`, the abstract `CorpusSearcher`, the `SearchEngine` interface, and the `SearchEngineRegistry` Cordis service (id `search-engine-registry`). |
| Consumer | `@quantification/dsh-search-corpus` (bundle) | Registers the agent-facing `search_corpus` tool (`dsh-search-manager`) and delegates calls to a discovered engine. |
| Provider | `@quantification/dsh-lucivy` | Implements `SearchEngine` (Lucivy/BM25), registers itself into `search-engine-registry`, and exposes its own editable `indexes_dir` setting through a Plugins-page card. |

`dsh-search` is not a Cordis plugin row and is never mounted separately; the
dependency arrow always points into it (`dsh-lucivy → dsh-search`). Providers
peer-depend on the seam package.

## Settings

`dsh-lucivy` registers its own settings namespace `dsh-lucivy` (matching its
Loader row id) with a single editable field:

- **`indexes_dir`** (string, default `~/.cache/lucivy-adapter`) — base directory
  where Lucivy corpus indexes are stored. Each corpus index lives at
  `join(indexes_dir, sha256(corpus).slice(0, 16))`.

The field is edited through the **Lucivy index settings** card on the Plugins
page. The engine reads `config.indexes_dir.get()` at each index-path
computation time, so edits apply without a reload.

## Build

Build `dsh-lucivy` from the repository root:

```bash
# From the repository root (@quantification/dsh-search-corpus)
npm run build --workspace @quantification/dsh-lucivy
```

This compiles `src/` to `lib/` via `tsc -b` (project references build the seam
`dsh-search` first). `lib/` is a build artifact and is not committed. Do not
run `npm install` from inside the package directory.

## Install

Installing `dsh-lucivy` is separate from installing the bundle:

```bash
dsh plugin --profile web add @quantification/dsh-lucivy
```

Then add it to the profile's active bundle list so DSH reads its
`cordis.patch.yml`. Edit the profile manifest
(`/home/alex/.dsh/profiles/web/package.json`) and append it to
`dsh.profile.bundles`, after `@quantification/dsh-search-corpus`:

```json
{
  "dsh": {
    "profile": {
      "bundles": [
        "@deepseek-ai/dsh-base",
        "@deepseek-ai/dsh-web-app",
        "@quantification/dsh-search-corpus",
        "@quantification/dsh-lucivy"
      ]
    }
  }
}
```

Bundle patches are composed in `dsh.profile.bundles` order, so listing
`dsh-lucivy` after `dsh-search-corpus` guarantees the `search-engines` group
exists before `dsh-lucivy`'s patch runs.

## Uninstall

```bash
dsh plugin --profile web remove @quantification/dsh-lucivy
```

This drops `dsh-lucivy`'s bundle layer. The empty `search-engines` placeholder
left in the root bundle's `cordis.patch.yml` is harmless and may remain.

## package.json ↔ cordis.patch.yml interplay

| Concern | package.json | cordis.patch.yml |
|---|---|---|
| Bundle declaration | `dsh.bundle.patch: "./cordis.patch.yml"` marks the package as a bundle DSH loads | — |
| Patch contents | — | Inserts the `dsh-lucivy` row into the existing `search-engines` group |
| Row identity | `export const name = 'dsh-lucivy'` in `src/index.ts` | `id: dsh-lucivy` and `name: "@quantification/dsh-lucivy"` must match |
| Shipped files | `files: ["lib/**", "client.js", "cordis.patch.yml", "locale/**/*.json", "README.md"]` | — |
| Browser half | `exports: { "./client": "./client.js" }` plus `dsh.client.inject` | — |

- `dsh.bundle.patch` tells DSH which YAML file to apply as this bundle's patch
  layer. Without it, `dsh-lucivy` would be a plain dependency with no Cordis
  rows.
- The patch `id` (`dsh-lucivy`) matches the plugin's `export const name`, and
  the patch `name` matches the npm package spec (`@quantification/dsh-lucivy`).
- `files` and `exports` ensure the patch file, client bundle, and locale
  metadata ship with the package and are readable by DSH at runtime.

## License

MIT
