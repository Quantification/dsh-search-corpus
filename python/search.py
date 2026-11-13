#!/usr/bin/env python3
"""Query a Xapian full-text index over a text corpus.

Usage:
  python3 search.py --db-path <DB_PATH> --query <QUERY> [--limit <N>]

Outputs one JSON object per line to stdout.
"""

import argparse
import json
import os
import sys

import xapian


def search_corpus(db_path, query_str, limit=5):
    if not os.path.isdir(db_path):
        return [{"error": f"xapian database not found: {db_path}"}]

    db = xapian.Database(db_path)
    enquire = xapian.Enquire(db)

    queryparser = xapian.QueryParser()
    queryparser.set_stemmer(xapian.Stem("en"))
    queryparser.set_database(db)
    queryparser.set_default_op(xapian.Query.OP_OR)

    query = queryparser.parse_query(query_str)
    enquire.set_query(query)

    matches = enquire.get_mset(0, limit)
    results = []

    for match in matches:
        filepath = match.document.get_value(0)
        preview = "Preview unavailable"
        try:
            with open(filepath, "r", encoding="utf-8") as f:
                preview = f.read(600) + "..."
        except OSError:
            pass

        results.append({
            "score": match.percent,
            "filepath": filepath,
            "preview": preview,
        })
    return results


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--db-path", required=True, help="Xapian database directory.")
    parser.add_argument("--query", required=True, help="Search query string.")
    parser.add_argument("--limit", type=int, default=5, help="Max results to return.")
    args = parser.parse_args()

    results = search_corpus(args.db_path, args.query, args.limit)
    for result in results:
        print(json.dumps(result, ensure_ascii=False))


if __name__ == "__main__":
    main()
