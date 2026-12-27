# Agent-facing full-text/keyword search over local text corpus

Fully customizable Deepseek Harness plugins bundle with pluggable search engines.

## Features

- Multiple search tools over different text corpora, each exposed to agents as a `search_corpus`-style tool.
- Keywords-search only; for progressive information retrieval we rely on the DSH built-in `read` tool, so they must be in a readable format (e.g. `*.md`, `*.txt`, `*.html`, source code).
- Customizable tool name, description, and system-prompt section per tool.
- Pluggable search engines — add a compatible engine plugin to swap the provider.

## Settings

Overview of the plugin settings page:

![Plugin settings page](docs/images/Plugin_settings_page_1.png)

Expanded tool settings card view, inline alert, and red toast alert when building a search index for an invalid corpus path:

![Tool settings card with alerts](docs/images/Plugin_settings_page_2.png)

### Configure

Open **Plugins** in the Web UI, click the **Search corpus** bundle card, and
use the **Search tools** section: add a tool setting (name, description,
system-prompt section, engine id, corpus path), then flip its
**Register/Unregister** toggle. A tool becomes available to agents as soon as
registration succeeds; the card shows the outcome diagnostic either way.
Use **Build/Disable Index** to create the search index for a tool's corpus
before first use (building also happens automatically on first registration).

## Install

From the repository root:

```bash
dsh plugin --profile web add .
```

That single bundle installs everything below. Remove it with:

```bash
dsh plugin --profile web remove @quantification/dsh-search-corpus
```

## Architecture (two published units)

- **`@quantification/dsh-search`** (in [`dsh-search/`](dsh-search/)) — the
  seam: search contract types, the abstract `CorpusSearcher`, the
  `SearchEngine` interface, error-code taxonomy, bundle log exporter, and the
  `SearchEngineRegistry` Cordis service that providers register into and
  consumers look engines up through.
- **`@quantification/dsh-search-corpus`** (this package, repository root) —
  the installable bundle. Its `cordis.patch.yml` inserts the seam plugin
  plus its own subpath plugins:
  - `./manager` — owns the editable tool settings (Plugins-page card,
    browser half in `client.js`), per-tool registration toggles and
    index-build controls with persisted diagnostics, and registers
    agent-facing corpus-search tools delegating each call to the
    configured `SearchEngine`;
  - `./lucivy` — the default search engine (Lucivy/BM25 over a local index),
    inserted into the `search-engines` group.

External engine bundles peer-depend on `@quantification/dsh-search` and
insert their plugin row into the same `search-engines` group — no changes to
this bundle are needed to add an engine.


## Develop

From the repository root only:

```bash
npm run build   # tsc -b (seam + bundle)
npm test        # e2e + unit + lifecycle + client + lucivy contract suites
```

`lib/` is a build artifact and is not committed. See
[`docs/LOGGING.md`](docs/LOGGING.md) for error codes, log location
(`$DSH_HOME/logs/dsh-search-corpus.log`), and troubleshooting.

## License

MIT
