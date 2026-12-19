# Cordis/DSH Configuration & Deployment Manual

A structured, session-grounded guide to how DeepSeek Harness (DSH) and Cordis load, compose, isolate, and activate plugin configuration across bundle layers, profile patches, and package manifests.

---

## Contents

1. [Issues at a Glance](#issues-at-a-glance)
2. [The Two Patch Files: `cordis.yml` vs `cordis.patch.yml`](#the-two-patch-files-cordisyml-vs-cordispatchyml)
3. [Config Loading Order and Logic](#config-loading-order-and-logic)
4. [Configuration Rows and Nesting](#configuration-rows-and-nesting)
5. [Cordis Groups vs Plain Nested Config](#cordis-groups-vs-plain-nested-config)
6. [The `isolate` Directive in Groups](#the-isolate-directive-in-groups)
7. [Package/Bundle Layer: `package.json` × `cordis.patch.yml`](#packagebundle-layer-packagejson--cordispatchyml)
8. [Ordered Bundles List in Profile `package.json`](#ordered-bundles-list-profile-packagejson)
9. [Overlay of Bundle Settings](#overlay-of-bundle-settings)
10. [Service Isolation and `corpus-search-engine`](#service-isolation-and-corpus-search-engine)
11. [Walkthrough: Moving `dsh-lucivy` Out of the Root Bundle](#walkthrough-moving-dsh-lucivy-out-of-the-root-bundle)
12. [Other Notable Mechanics](#other-notable-mechanics)
13. [Diagnostics and Logs (dsh-search-corpus)](#diagnostics-and-logs-dsh-search-corpus)
14. [Quick Reference Cheat Sheet](#quick-reference-cheat-sheet)

---

## Issues at a Glance

| # | Issue | Why it matters |
|---|-------|----------------|
| 1 | `cordis.yml` vs `cordis.patch.yml` | Two distinct files with different ownership and mutability rules; confusing which to edit. |
| 2 | Bundle patches apply before the profile patch | Bundle layers stack in `dsh.profile.bundles` order, then the profile's own patch is applied last. |
| 3 | Insert-by-id targets existing groups only | A patch can only `insert` into a group entry that already exists earlier in the composed tree. |
| 4 | `cordis:group` is not a plain nested object | A group entry mounts a live Cordis `Group` service that reconciles its `config` array dynamically; plain nesting is just data. |
| 5 | `isolate` scopes service names by symbol | Services provided under an `isolate` label are registered under a scope-specific symbol, invisible to consumers outside that scope unless they share it. |
| 6 | Bundle activation requires `dsh.bundle.patch` + bundle-list membership | A package is only a "bundle" if its `package.json` declares `dsh.bundle.patch` AND its name appears in the profile's `dsh.profile.bundles`. |
| 7 | Profile bundle order is an architectural flaw | The ordered list in `dsh.profile.bundles` determines patch composition order, yet it is a manual, position-sensitive list that breaks if reordered. |
| 8 | `applyPatches` mutates in place by entry `id` | Non-insert patches locate an entry by `id` across all layers and overwrite its keys; later layers win by insertion order. |
| 9 | Profile writes are locked (`package.json.lock`) | `dsh plugin add/remove` takes a file lock on the profile manifest; sandboxed or read-only profiles cannot be modified via CLI. |
| 10 | `lib/` is a build artifact, not committed | TypeScript compiles to `lib/`; only `cordis.patch.yml`, `locale/*.json`, and `README.md` are shipped in `files`. |

---

## The Two Patch Files: `cordis.yml` vs `cordis.patch.yml`

### `cordis.yml` — the empty root anchor

Every profile directory contains a `cordis.yml` that is **always an empty entry list `[]`**. It is not meant to be edited. Its only purpose is to give the Cordis Loader a real file path to anchor `baseUrl` and to serve as the include root. The DSH boot process rewrites it on every start so that composed rows are not baked back into it (which would duplicate inserts on next boot).

```yaml
# dsh profile root — an empty entry list.
# The tree is composed as patches:
#   each bundle in package.json's dsh.profile.bundles,
#   then cordis.patch.yml, then any --patch overlays.
# Edit cordis.patch.yml, not this file.
[]
```

### `cordis.patch.yml` — the profile's own user layer

This is the profile-level patch file, applied **after** every bundle layer. It is a top-level YAML array of loader patch entries:

- `id`-targeted config overrides
- `disabled` toggles
- `insert` lists (push entries into existing groups)
- `!!js` expressions

Example from the `web` profile (truncated):

```yaml
- id: skill-office
  name: '@deepseek-ai/dsh-skill-office'
  disabled: true
- id: ui-settings-general
  name: "@deepseek-ai/dsh-client-ui-settings-general"
  config:
    welcomeNoticeVersion: 2026-09-28.1
```

**Key rule:** Never hand-edit `cordis.yml`. Always edit `cordis.patch.yml` for profile-level changes.

---

## Config Loading Order and Logic

The composition happens in `dsh-app-boot` (`loadProfileDirectory` → `readBundlePatches` → `readProfilePatches` → `prepareProfilePatches`). The stack order is:

1. **Bundle layers** — in `dsh.profile.bundles` order. Each bundle's `dsh.bundle.patch` file(s) are read and flattened.
2. **Profile user layer** — `cordis.patch.yml` in the profile directory.
3. **Home-level user layer** — `$DSH_HOME/cordis.patch.yml` (applies to every profile, outranks per-profile).
4. **`--patch` overlays** — CLI-supplied overlay files, in argv order.
5. **Telemetry switch** — auto-generated `session-telemetry-otel` disable patch if telemetry is disabled and no row exists.

All layers are cloned and passed through `applyPatches([], layers, warn)`, which builds an `entryMap` keyed by `entry.id` across **all nested groups**, then applies each patch:

- `insert` without `id` → push to the root data array.
- `insert` with `id` → find the existing group entry in `entryMap`, push cloned entries into its `config`.
- Non-insert patch → find entry by `id`, override matching keys (name mismatch is skipped).

```js
// Simplified from dsh-app-boot/lib/index.js applyPatches
function applyPatches(data, patches, warn) {
  const entryMap = new Map();
  const buildMap = (entries) => {
    for (const entry of entries) {
      if (entry.id) entryMap.set(entry.id, entry);
      if (entry.group && Array.isArray(entry.config)) buildMap(entry.config);
    }
  };
  buildMap(data);
  for (const patch of patches) {
    const { id, insert, name, ...overrides } = patch;
    if (insert) {
      if (id) {
        const target = entryMap.get(id);
        if (!target || !target.group) { warn(...); continue; }
        target.config.push(...structuredClone(insert));
      } else {
        data.push(...structuredClone(insert));
      }
      continue;
    }
    // non-insert: override keys on existing entry by id
    const target = entryMap.get(id);
    if (target) Object.assign(target, overrides);
  }
  return data;
}
```

After composition, `prepareProfilePatches` wraps the result in a single `{ insert: rows }` patch, and `mountRootInclude` mounts it via a `cordis:include` entry whose `config.patches` carries the prepared rows. The Loader then mounts entries recursively: groups create `EntryGroup` instances that import and start each child plugin.

---

## Configuration Rows and Nesting

Each row is an entry object with these canonical fields:

| Field | Meaning |
|-------|---------|
| `id` | Stable id inside the containing entry tree; used for patch targeting. |
| `name` | Module specifier imported by the entry tree (npm package or `cordis:` builtin). |
| `group` | `true` marks this entry as a nested group of child entries. |
| `config` | Array of child entries (only meaningful when `group: true`). |
| `disabled` | `true` prevents this entry and descendants from running. |
| `inject` | Required services or intercept config for this entry. |

Rows can nest arbitrarily. A group's `config` array holds child rows, and those children can themselves be groups, producing a tree. The Loader resolves nested ids by splitting on `:` (`EntryTree.sep`).

**Root bundle example** (`cordis.patch.yml` after the refactor):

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

The `insert` at the root pushes the `dsh-search` group into the composed root array. Inside it, `search-engines` is a child group with an empty `config` — a placeholder waiting for `dsh-lucivy`'s patch to `insert` into it.

**`dsh-lucivy/cordis.patch.yml`**:

```yaml
- id: search-engines
  insert:
    - id: dsh-lucivy
      name: "@quantification/dsh-lucivy"
```

This targets the existing `search-engines` group (found by `id` in `entryMap`) and pushes `dsh-lucivy` into its `config`. Because bundle patches are applied before the profile patch, and `dsh-lucivy` is listed after `dsh-search-corpus` in `dsh.profile.bundles`, the group exists before this insert runs.

---

## Cordis Groups vs Plain Nested Config

This is a critical distinction that trips up many authors.

### Plain nested config (just data)

```yaml
- id: my-plugin
  name: "@local/my-plugin"
  config:
    timeout: 5000
    retries: 3
```

Here `config` is opaque data passed to the plugin. The Loader does not interpret it; the plugin's `apply(ctx, config)` receives it directly.

### `cordis:group` (live runtime structure)

```yaml
- id: search-engines
  name: cordis:group
  group: true
  config:
    - id: dsh-lucivy
      name: "@quantification/dsh-lucivy"
```

When `group: true`, the Loader mounts a `cordis-plugin-group` `Group` service instance. This `EntryGroup`:

1. Lives in the entry tree as a mutable group with `data: EntryOptions[]`.
2. On init, calls `this.update(this.config)` to create each child entry.
3. On `internal/update(config)`, reconciles: creates new entries, removes deleted ones, updates changed ones.
4. On `stop()`, disposes all child fibers.

Groups are **live, reconciled, lifecycle-managed containers**, not static config blobs. A non-group entry's `config` is passed verbatim to the plugin; a group entry's `config` is the source of truth for its child entry list.

---

## The `isolate` Directive in Groups

`isolate` is a group-level option that scopes service names. It appears under a group entry:

```yaml
isolate:
  corpus-search-engine: true
```

### What it does

In Cordis, services are registered under isolation symbols. When a group declares `isolate: { "service-name": true }`, the Loader's `isolate` plugin installs hooks that:

1. Create a `LocalRealm` for the entry (suffix = `#` + entry id).
2. For each isolated name, generate a scope-specific symbol (e.g., `Symbol("corpus-search-engine#dsh-search")`).
3. When a provider inside the group calls `ctx.reflect.provide("corpus-search-engine", instance)`, it registers under that scope's symbol.
4. When a consumer inside the same group reads `ctx["corpus-search-engine"]`, it resolves under the same scope's symbol.

Services provided outside the group (or in a differently-isolated group) are **invisible** to consumers inside, because they resolve under a different symbol.

### The label form

`isolate` can also use a string label instead of `true`:

```yaml
isolate:
  corpus-search-engine: "@shared-engine"
```

Entries sharing the same label use a `GlobalRealm`, so they see each other's services. `true` creates a local realm unique to the entry.

### Why it matters here

`dsh-search` isolates `corpus-search-engine`. `dsh-lucivy` (provider) and `dsh-search-manager` (consumer) are both nested inside `dsh-search`, so they share the scope `#dsh-search`. If `dsh-lucivy` were moved to a top-level row outside `dsh-search`, it would register under `Symbol("corpus-search-engine")` (root scope), and `dsh-search-manager` reading under `#dsh-search` would never find it — the search tool would break at runtime.

---

## Package/Bundle Layer: `package.json` × `cordis.patch.yml`

A package becomes a DSH **bundle** only when both conditions hold:

1. Its `package.json` declares `dsh.bundle.patch`.
2. Its name is listed in the profile's `dsh.profile.bundles`.

### `dsh-lucivy/package.json` (after refactor)

```json
{
  "name": "@quantification/dsh-lucivy",
  "version": "0.1.0",
  "type": "module",
  "main": "lib/index.js",
  "types": "lib/index.d.ts",
  "exports": {
    ".": { "types": "./lib/index.d.ts", "default": "./lib/index.js" },
    "./locale/*.json": "./locale/*.json",
    "./package.json": "./package.json"
  },
  "files": ["lib/**", "cordis.patch.yml", "locale/*.json", "README.md"],
  "engines": { "node": ">=24.9.0", "dsh": ">=0.2.2-rc.1" },
  "dsh": {
    "bundle": {
      "patch": "./cordis.patch.yml"
    }
  },
  "peerDependencies": { "@deepseek-ai/cordis": "~4.1.0" },
  "dependencies": { "@quantification/dsh-search": "^0.1.0" }
}
```

### How `dsh.bundle.patch` is consumed

`bundlePatchFiles(bundle)` reads the string (or array of strings) and `bundlePatchPaths` joins each to the package directory. `readBundlePatches` calls `loadOverlayPatches` for each path and collects them into the bundle's layer. These layers are flattened in `dsh.profile.bundles` order and fed to `applyPatches`.

If `dsh.bundle.patch` is missing, `loadProfileDirectory` throws:
```
dsh: profile bundle "..." declares no dsh.bundle in its package.json
```
and the bundle is skipped (listed in `skippedBundles`).

### `files` and `exports`

Only files listed in `files` are shipped/packed. `cordis.patch.yml` and `locale/*.json` must be in `files` for DSH to read them at runtime. `exports` exposes locale JSON to the host so Plugin Manager can read `meta.title`/`meta.description` without activating the plugin.

---

## Ordered Bundles List in Profile `package.json`

The profile manifest (`/home/alex/.dsh/profiles/web/package.json`) declares:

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

### Why this is an architectural flaw

1. **Order determines semantics.** Bundle patches compose sequentially; a bundle listed before another can create groups that later bundles insert into. Reordering the list changes which groups exist when inserts run, silently breaking patches.
2. **Manual maintenance.** Adding a new bundle requires editing the profile manifest by hand (or via `dsh plugin add`, which runs pnpm and then reconciliation must activate it). There is no declarative dependency graph between bundles — only position.
3. **Fragile to removal.** If `dsh-search-corpus` were removed before `dsh-lucivy`, the `search-engines` group would never exist, and `dsh-lucivy`'s insert would emit a warning and be skipped.
4. **No validation.** There is no check that bundle N's patches depend on groups created by bundle M < N. The system trusts the author to get the order right.

The ordered list is the single most brittle part of DSH bundle deployment: it couples bundle activation order to patch composition order with no static verification.

---

## Overlay of Bundle Settings

Layers overlay each other by entry `id`. Later layers can override earlier entries' keys (except `id`), and `insert` patches append to existing groups' `config`. The profile's own `cordis.patch.yml` is applied last among non-overlay layers, so it can override any bundle row.

Example from `web` profile `cordis.patch.yml`:

```yaml
- id: agent-default-model
  name: "@deepseek-ai/dsh-agent-default-model"
  config:
    provider: openrouter
    model: nvidia/nemotron-3.5-super-vl:free
    reasoningEffort: high
```

This overrides the `config` of the `agent-default-model` entry that was inserted by a bundle layer earlier. Later overlays (`--patch`) and the telemetry switch come after.

### Precedence summary (later wins)

```
bundle layers (dsh.profile.bundles order)
  → profile cordis.patch.yml
  → $DSH_HOME/cordis.patch.yml
  → --patch overlays (argv order)
  → telemetry switch (auto)
```

Non-insert patches require an exact `name` match; if the name differs, the patch is skipped with a warning. Insert patches require the target to exist and be a group.

---

## Service Isolation and `corpus-search-engine`

## Service Isolation and `search-engine-registry`

`dsh-search/src/index.ts` mounts as Cordis plugin `dsh-search-registry` and provides Cordis service `SearchEngineRegistry` under service id `search-engine-registry`:

```ts
export function apply(ctx: Context): void {
  new SearchEngineRegistry(ctx)
}
```

`SearchEngineRegistry extends Service` and the `Service` constructor calls:

```ts
self.ctx.reflect.provide(name, self, this[symbols.check])
```

So `search-engine-registry` is registered via Cordis `reflect.provide`. Because `dsh-search` group isolates `search-engine-registry`, the symbol is scope-specific (`#dsh-search`). Providers (`dsh-lucivy`) and consumers (`dsh-search-manager`) inject `search-engine-registry` under the same scope, so resolution succeeds.

`dsh-lucivy/src/index.ts` injects `search-engine-registry` and registers its `LucivySearchEngine` (which implements `SearchEngine`) in `apply()`:

```ts
export function apply(ctx: Context): void {
  const registry = ctx['search-engine-registry']
  registry.register(new LucivySearchEngine())
}
```

`LucivyCorpusSearcher implements CorpusSearcher` is the per-corpus searcher instance created by `LucivySearchEngine.create(path_to_corpus)`; it owns the lucivy index, ranking, snippets, headings, and raw-line coordinates.

`reflect.provide` throws if the name is already provided in the same scope (`service "X" has been registered at ...`). This means two bundles cannot both provide `search-engine-registry` inside the same isolation scope without conflict — a form of singleton enforcement per scope.

---

## Walkthrough: Moving `dsh-lucivy` Out of the Root Bundle

### Before

Root `cordis.patch.yml` contained `dsh-lucivy` inline:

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
          config:
            - id: dsh-lucivy
              name: "@quantification/dsh-lucivy"
```

`dsh-lucivy` had no `cordis.patch.yml`, no `dsh.bundle.patch`, and was not independently installable.

### After

**Root `cordis.patch.yml`** — `dsh-lucivy` removed; `search-engines` kept as placeholder:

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

**`dsh-lucivy/cordis.patch.yml`** — new standalone patch:

```yaml
- id: search-engines
  insert:
    - id: dsh-lucivy
      name: "@quantification/dsh-lucivy"
```

**`dsh-lucivy/package.json`** — bundle declaration added:

```json
"dsh": { "bundle": { "patch": "./cordis.patch.yml" } }
```

**Profile `package.json`** — bundle list updated:

```json
"bundles": [
  "@deepseek-ai/dsh-base",
  "@deepseek-ai/dsh-web-app",
  "@quantification/dsh-search-corpus",
  "@quantification/dsh-lucivy"
]
```

### Verification (from regenerated `dump-dsh-config.yml`)

```
# == @quantification/dsh-search-corpus, patched by @quantification/dsh-lucivy
- id: dsh-search
  name: cordis:group
  group: true
  isolate:
    corpus-search-engine: true
  config:
    - id: dsh-search-manager
      name: '@quantification/dsh-search-manager'
    - id: search-engines
      name: cordis:group
      group: true
      config:
        - id: dsh-lucivy
          name: '@quantification/dsh-lucivy'
```

The comment header confirms both bundles contributed; `dsh-lucivy` is nested under `search-engines` under `dsh-search`, preserving isolation scope.

---

## Other Notable Mechanics

### `lib/` is not committed

TypeScript compiles `src/` → `lib/`. The `files` array intentionally excludes `lib/` in some packages? No — in this repo `files` includes `lib/**` for `dsh-lucivy` and `dsh-search-manager`. But the AGENTS.md note says `lib/` is a build artifact and is not committed; `.gitignore` handles it. The `files` array controls what ships to consumers, not what is in git.

### File locks block profile writes

`dsh plugin add/remove` uses `withFileLock` on `profileDir/package.json` with a 120s wait. If the profile directory is read-only or sandboxed (as in this environment), the lock file cannot be created and the command fails with `EACCES`. Manual manifest edits also fail under sandbox restrictions.

### `cordis:include` mounts the composed patch

`mountRootInclude` creates a root `cordis:include` entry whose `config.path` points to `cordis.yml` and whose `config.patches` carries all prepared rows. The Loader imports the include, reads the file, and applies patches over the empty root. This is how the entire composition becomes a live entry tree.

### Skipped bundles

If a bundle fails platform assertion, compatibility, or `dsh.bundle` resolution, it is pushed to `skippedBundles` and reported once per start via `reportSkippedBundles`. The profile continues without it.

### Locale metadata is read without activation

Plugin Manager reads `meta.title`/`meta.description` from exported locale JSON and icons from exported resources **without activating plugins**. So a bundle can show a title/detail page even if its `cordis.patch.yml` has not been applied yet.

---

## Diagnostics and Logs (dsh-search-corpus)

The bundle's log file, error codes, alert surfacing, and
troubleshooting recipes are documented in **[LOGGING.md](LOGGING.md)**
(the short version: `$DSH_HOME/logs/dsh-search-corpus.log`, JSONL,
codes + cause chains, no query text — and failures also surface as
settings-card alerts and app-wide toasts).

---

## Quick Reference Cheat Sheet

| Task | Command / File |
|------|----------------|
| Edit profile-level config | `~/.dsh/profiles/<name>/cordis.patch.yml` |
| Add a bundle to profile | `dsh plugin --profile <name> add <pkg>` then add to `dsh.profile.bundles` |
| Remove a bundle | `dsh plugin --profile <name> remove <pkg>` |
| Dump composed config | `dsh --profile <name> --dump-config` |
| Declare a bundle | `"dsh": { "bundle": { "patch": "./cordis.patch.yml" } }` in package.json |
| Insert into a group | `{ id: <group-id>, insert: [ { id: ..., name: ... } ] }` |
| Isolate a service | `isolate: { <service-name>: true }` under a group |
| Build a workspace package | `npm run build --workspace <pkg>` from repo root |
| Bundle log file | `$DSH_HOME/logs/dsh-search-corpus.log` (JSONL; see Diagnostics and Logs) |
| Never edit | `cordis.yml` (always regenerated empty) |

---

*End of manual.*
