# dsh-xapian-search

DSH plugin (bundle) that wraps [Xapian](https://xapian.org/) full-text search over an arbitrary text corpus.

This repository contains the **plugin package only**. The text corpus and the generated Xapian index are external/runtime data and are not stored in this repo.

## What it provides

- `search_docs` — locates relevant sections in the configured text corpus (returns compact pointers).
- `read_doc_lines` — fetches exact, line-numbered content from a specific section of a corpus file.
- A system-prompt hint so agents know when to use the tools.

Bundled Python helpers live in [python/indexer.py](python/indexer.py) and [python/search.py](python/search.py).

## Prerequisites

- A DSH runtime compatible with this bundle (`engines.dsh` in [package.json](package.json)).
- Python 3 available on the host.
- The Python Xapian bindings installed for that interpreter (package name varies by platform, e.g. `python3-xapian`).
- A local text corpus directory. The corpus is configured at runtime; it is **not** part of this plugin.

## Install

Install the bundle from this repository (local path or Git URL), for example with DSH plugin management for the target profile:

```bash
dsh plugin install /absolute/path/to/dsh-xapian-search
# or, once published/hosted:
# dsh plugin install github:yourname/dsh-xapian-search
```

The package is a DSH bundle ([cordis.patch.yml](cordis.patch.yml)) and can also be installed via `plugin_manager` with `action: install_bundle` and this package directory as `target`.

## Configure

Set plugin configuration for the inserted `xapian-search` entry (profile patch / plugin config UI):

```yaml
docsDir: /absolute/path/to/your/text-corpus
# Optional: defaults to ~/.local/share/dsh/xapian-search/xapian_db
# dbPath: /absolute/path/to/xapian_db
# Optional: defaults to python3
# python: python3
```

- `docsDir` (required): absolute path to the text corpus root.
- `dbPath` (optional): absolute path to the Xapian database directory. If omitted, the plugin uses a per-user data path under `~/.local/share/dsh/xapian-search/xapian_db`.
- `python` (optional): Python interpreter used to run the bundled scripts; it must be able to `import xapian`.

## Usage

Use the `search_docs` tool to locate relevant sections in the configured text corpus, then `read_doc_lines` to fetch the exact, line-numbered content of a hit's path/line range.

The bundled Python helpers (`python/indexer.py`, `python/search.py`) remain available for manual corpus indexing/searching if needed outside DSH.

Keep the corpus available at the same paths if you want previews/file references to resolve.

## Repository layout

```text
.
├─ cordis.patch.yml      # DSH bundle patch (inserts the plugin entry)
├─ package.json          # bundle manifest and display resource exports
├─ icon.svg              # plugin icon
├─ locale/
│  └─ en.json            # display metadata and strings
├─ lib/
│  ├─ index.js           # plugin implementation (tools + prompt section)
│  └─ types/index.d.ts   # TypeScript declarations
├─ python/
│  ├─ indexer.py         # builds/refreshes the Xapian index
│  └─ search.py          # queries the Xapian index
└─ README.md
```

## Notes

- The Xapian index stores absolute document paths from indexing time; reindex if the corpus moves.
- Indexing currently walks the corpus and indexes `.md` files (simple refresh model that replaces documents by path).
- License: see [package.json](package.json).
