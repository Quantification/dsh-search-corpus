# @quantification/dsh-search-corpus

Full-text search over a local text corpus for DeepSeek Harness agents,
packaged as a DSH bundle with pluggable search engines. Different corpora
can use different engines — each with its own speed / compute / disk /
precision trade-off — exposed to the model as ordinary `search_corpus`-style
tools.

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
  - `./manager` — registers agent-facing corpus-search tools, delegating
    each call to the configured `SearchEngine`;
  - `./webui` — the Plugins-page settings card (host half here, browser
    half in `client.js`): editable tool settings, per-tool registration
    toggles, and index-build controls with persisted diagnostics;
  - `./lucivy` — the default search engine (Lucivy/BM25 over a local index),
    inserted into the `search-engines` group.

External engine bundles peer-depend on `@quantification/dsh-search` and
insert their plugin row into the same `search-engines` group — no changes to
this bundle are needed to add an engine.

## Configure

Open **Plugins** in the Web UI, find the **Search corpus** bundle card, and
use the **Search tools** section: add a tool setting (name, description,
system-prompt section, engine id, corpus path), then flip its
**Register/Unregister** toggle. A tool becomes available to agents as soon as
registration succeeds; the card shows the outcome diagnostic either way.
Use **Build/Disable Index** to create the search index for a tool's corpus
before first use (building also happens automatically on first registration).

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
