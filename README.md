# DSH local search tools hub: full-text/keyword search over local text corpus

#### Batteries included: install, select corpus root dir, pick meaningful tool name, adjust the tool description: now your agent has the tool for domain-specific progressive info retrieval.

## Features

- Multiple search tools over text corpora at your choice, exposed to agents as a `search_corpus`-style tool.
- Keywords-search only; for progressive information retrieval we rely on the DSH built-in `read` tool, so the corpus files must be in a compatible readable format (e.g. `*.md`, `*.txt`, `*.html`, source code).
- Customizable texts corpus, agent-facing tool name, description, and system-prompt section. 
- Pluggable search engines — bring your own search engine (BYOSE), use it with any text corpus.
- Built-in [Lucivy search engine](https://github.com/L-Defraiteur/lucivy) is designed to provide maximally precise deterministic search tool to AI-agents. Configurable fuzzy metric (`levenstein` vs. `jaro-winkler`, `min_similarity`, `strict_separators`, regex mode), BM25 parameters.

## Settings

Overview of the **Plugins** -> Installed plugins -> **Search corpus** settings page:

![Plugin settings page](docs/images/Plugin_settings_page_1.png)

The bundle's settings card owns the editable per-tool
settings (name, engine id, corpus path, registration and index toggles). 

Screenshot: expanded tool settings card view, inline alert, and red toast alert when building a search index for an invalid corpus path:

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

IMPORTANT: The Lucivy engine ships as a separate (npm package / dsh package bundle) and must be installed strictly AFTER `dsh-search-corpus` for correct patch composition.
First install `dsh-search-corpus` (the seam and the manager) and only after it `dsh-lucivy` (or any other compatible search engine plugin). 

Clone the repository (`--depth 1` = only the latest commit):
```
git clone --depth 1 https://github.com/Quantification/dsh-search-corpus.git
```

Run from the repository root, strictly in this order:

```bash
dsh plugin --profile web add .
dsh plugin --profile web add ./dsh-lucivy
```

Remove the `dsh-search-corpus` bundle with:

```bash
dsh plugin --profile web remove @quantification/dsh-search-corpus 2>&1
```

Remove Lucivy with:

```bash
dsh plugin --profile web remove @quantification/dsh-lucivy
```

## Lucivy settings

The Lucivy package registers its own settings namespace `dsh-lucivy` with a
single editable field, exposed through a **Lucivy index settings** card on the
Plugins page:

- **`indexes_dir`** (string, default `~/.cache/lucivy-adapter`) — base directory
  where Lucivy corpus indexes are stored. Edits apply without a reload.

## Architecture (three published units)

- **`@quantification/dsh-search`** (in [`dsh-search/`](dsh-search/)) — the
  seam: search contract types, the abstract `CorpusSearcher`, the
  `SearchEngine` interface, error-code taxonomy, bundle log exporter, and the
  `SearchEngineRegistry` Cordis service that providers register into and
  consumers look engines up through.
- **`@quantification/dsh-search-corpus`** (this package, repository root) —
  the installable bundle. Its `cordis.patch.yml` inserts the seam plugin
  plus its own subpath plugin:
  - `./manager` — owns the editable tool settings (Plugins-page card,
    browser half in `client.js`), per-tool registration toggles and
    index-build controls with persisted diagnostics, and registers
    agent-facing corpus-search tools delegating each call to the
    configured `SearchEngine`.
- **`@quantification/dsh-lucivy`** (in [`dsh-lucivy/`](dsh-lucivy/)) — the
  default search engine provider (Lucivy/BM25 over a local index). A standalone
  package whose `cordis.patch.yml` inserts its `dsh-lucivy` row into the
  `search-engines` group, and whose browser half serves a settings card on the
  `dsh-lucivy` namespace (`indexes_dir`).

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
