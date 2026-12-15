# @quantification/dsh-lucivy

`@quantification/dsh-lucivy` is a Cordis plugin bundle that provides a
**search engine implementation** for `@quantification/dsh-search`, the shared
search contract of the `@quantification/dsh-search-corpus` monorepo. It is
designed as a template for third-party plugins that implement the same
abstract `SearchEngine` class with other backends.

## Role in dsh-corpus-search

The monorepo splits the search capability into three layers:

| Layer | Package | Responsibility |
|---|---|---|
| Contract | `@quantification/dsh-search` | Defines `SearchRequest`, `SearchHit`, `SearchResult`, and the abstract `SearchEngine` (Cordis service id `corpus-search-engine`). |
| Consumer | `@quantification/dsh-search-manager` | Registers the agent-facing `search_corpus` tool, injects `corpus-search-engine`, and delegates calls to it. |
| Provider | `@quantification/dsh-lucivy` | Implements `SearchEngine.search`, registers itself as Cordis service `corpus-search-engine`, and exposes its configuration rows through its own bundle patch. |

`dsh-search` is not a Cordis plugin row and is never mounted separately; the
dependency arrow always points into it (`dsh-lucivy → dsh-search`).

## Cancellation (AbortSignal)

`LucivySearchEngine.search` treats cancellation as a caller-owned, cooperative
contract, not an optional convenience:

- **Required signal** — `search(input, opts)` requires `opts.signal` to be a
  real `AbortSignal` owned by the caller. It is never optional and the engine
  never synthesizes a fallback.
- **Pre-aborted entry** — Query validation runs before the abort pre-check, so
  an argument-materialization failure wins over a pre-aborted signal. A
  pre-aborted signal short-circuits with an `AbortError` (`name: 'AbortError'`),
  never a plain `Error`, so the registry can classify `ABORTED` vs
  `ABORTED_BEFORE_DISPATCH`.
- **Cooperative checkpoint** — `throwIfAborted(opts.signal)` is invoked per
  result during the hit-expansion loop so cancellation mid-work is observed.
- **No racing-and-abandoning** — `lucivy.Index.search` is synchronous and
  signal-unaware, so it cannot be interrupted mid-flight; the engine never
  races the tool promise against cancellation.
- **Readonly borrow** — The engine only reads the signal
  (`signal.aborted`); it never mutates, deletes, or replaces it.

## Build

Build `dsh-lucivy` separately from the repository root:

```bash
# From the repository root (@quantification/dsh-search-corpus)
npm run build --workspace @quantification/dsh-lucivy
```

This compiles `src/` to `lib/` via `tsc -b`. `lib/` is a build artifact and is
not committed. Do not run `npm install` from inside the package directory.

## Install

Installing `dsh-lucivy` is a two-step process: first register it as a profile
dependency, then enable it as a bundle so its Cordis patch layer is applied.

1. Install the package into the profile:

   ```bash
   dsh plugin --profile web add @quantification/dsh-lucivy
   ```

2. Add it to the profile's active bundle list so DSH reads its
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

Remove it from the profile:

```bash
dsh plugin --profile web remove @quantification/dsh-lucivy
```

This drops `dsh-lucivy`'s bundle layer. The empty `search-engines` placeholder
left in the root bundle's `cordis.patch.yml` is harmless and may remain.

## Nested configuration (required)

`dsh-lucivy` **must be installed as a nested config**, preserving the current
`cordis.patch.yml` structure:

- The root bundle (`dsh-search-corpus`) owns the top-level patch. It defines the
  `dsh-search` Cordis group, which isolates the service id `corpus-search-engine`
  (`isolate: corpus-search-engine: true`), and contains `dsh-search-manager` plus
  the `search-engines` subgroup:

  ```yaml
  - insert:
      - id: dsh-search
        name: cordis:group
        group: true
        isolate:
          corpus-search-engine: true
        config:
          - id: dsh-search-manager
            name: "@quantification/dsh-search-manager"
          - id: search-engines
            name: cordis:group
            group: true
            config: []
  ```

- `dsh-lucivy` contributes only its own row, inserted into the existing
  `search-engines` group (`dsh-lucivy/cordis.patch.yml`):

  ```yaml
  - id: search-engines
    insert:
      - id: dsh-lucivy
        name: "@quantification/dsh-lucivy"
  ```

Keeping `dsh-lucivy` nested inside `dsh-search:search-engines` places it in the
same Cordis isolation scope (`#dsh-search`) as `dsh-search-manager`, so the
`corpus-search-engine` service it registers remains visible to the consumer.
Moving `dsh-lucivy` to a top-level row outside `dsh-search` would break service
visibility.

## package.json ↔ cordis.patch.yml interplay

The two files work together:

| Concern | package.json | cordis.patch.yml |
|---|---|---|
| Bundle declaration | `dsh.bundle.patch: "./cordis.patch.yml"` marks the package as a bundle DSH loads | — |
| Patch contents | — | Inserts the `dsh-lucivy` row into `search-engines` |
| Row identity | `export const name = 'dsh-lucivy'` in `src/index.ts` | `id: dsh-lucivy` and `name: "@quantification/dsh-lucivy"` must match |
| Shipped files | `files: ["lib/**", "cordis.patch.yml", "locale/*.json", "README.md"]` | — |
| Exposed resources | `exports: { "./locale/*.json": "./locale/*.json", ... }` | — |

- `dsh.bundle.patch` tells DSH which YAML file to apply as this bundle's patch
  layer. Without it, `dsh-lucivy` would be a plain dependency with no Cordis
  rows.
- The patch `id` (`dsh-lucivy`) matches the plugin's `export const name`, and
  the patch `name` matches the npm package spec (`@quantification/dsh-lucivy`).
- `files` and `exports` ensure the patch file and locale metadata ship with the
  package and are readable by DSH at runtime.

## License

MIT
