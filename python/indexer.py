#!/usr/bin/env python3
"""Build or refresh the Xapian full-text index over a text corpus.

Usage:
  python3 indexer.py --docs-dir <DOCS_DIR> --db-path <DB_PATH> [--limit <N>]

Arguments:
  --docs-dir  Root directory containing the .md files to index (required).
  --db-path   Path to the Xapian database directory to create/open (required).
  --limit     Maximum number of documents to index (0 = no limit, default).
"""

import argparse
import os
import sys

import xapian


def build_index(docs_dir, db_path, limit=0):
    if not os.path.isdir(docs_dir):
        print(f"error: docs directory not found: {docs_dir}", file=sys.stderr)
        return 1

    os.makedirs(db_path, exist_ok=True)

    db = xapian.WritableDatabase(db_path, xapian.DB_CREATE_OR_OPEN)
    termgenerator = xapian.TermGenerator()
    termgenerator.set_stemmer(xapian.Stem("en"))

    indexed = 0
    for root, _dirs, files in os.walk(docs_dir):
        for filename in sorted(files):
            if not filename.endswith(".md"):
                continue
            if limit and indexed >= limit:
                break
            filepath = os.path.join(root, filename)
            try:
                with open(filepath, "r", encoding="utf-8") as f:
                    content = f.read()
            except OSError as exc:
                print(f"warning: cannot read {filepath}: {exc}", file=sys.stderr)
                continue

            doc = xapian.Document()
            doc.add_value(0, filepath)  # stored path for retrieval
            doc.add_term(f"Q{filepath}")  # unique identifier term

            termgenerator.set_document(doc)
            termgenerator.index_text(content)

            db.replace_document(f"Q{filepath}", doc)
            indexed += 1

        if limit and indexed >= limit:
            break

    db.commit()
    print(f"indexed {indexed} documents into {db_path}")
    return 0


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--docs-dir", required=True, help="Root directory of the text corpus.")
    parser.add_argument("--db-path", required=True, help="Xapian database directory.")
    parser.add_argument("--limit", type=int, default=0, help="Max documents to index (0 = all).")
    args = parser.parse_args()
    sys.exit(build_index(args.docs_dir, args.db_path, args.limit))


if __name__ == "__main__":
    main()
