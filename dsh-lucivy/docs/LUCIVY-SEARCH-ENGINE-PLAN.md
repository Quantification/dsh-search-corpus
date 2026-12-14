# Implementation plan — replace `LucivySearchEngine` stub using lucivy (per-corpus-path index artifact)

**Package:** `@quantification/dsh-lucivy` (`dsh-lucivy/`)
**Files to change:**
- `src/lucivy-search-engine.ts` — rewrite the stub class (constructor delegates to indexing machinery; `search` maps byte spans to contract hits).
- `src/indexing.ts` — **new file**: indexing machinery (walk corpus, build/open lucivy index, sidecar persistence).
- `package.json` — add `"lucivy": "^4.6.2"` to `dependencies` (done).
**Files NOT changed by this task:** `src/index.ts` (factory — out of scope, already registers `search_engine_id: 'lucivy'`), `cordis.patch.yml`, `tests/`, `tmp/`, `docs/SE-contract.md`.
**Guide:** `docs/SE-contract.md` (normative contract) + abstract `SearchEngine` in `../dsh-search/src/index.ts` (lines 193–211).
**External dependency:** the `lucivy` npm package (v4.6.2, napi-rs Node binding) at `~\Work\TestPython\lucivy\`, already installed via npm (resolves from `/home/alex/node_modules/lucivy`). Its binding docs are at `~\Work\TestPython\lucivy\bindings\nodejs\README.md` and the typed API at `~\Work\TestPython\lucivy\bindings\nodejs\index.d.ts`.

---

## 1. Why the stub must be replaced

The stub (`src/lucivy-search-engine.ts`) currently:

- **Constructor throws at runtime.** It reads `new URL('../tmp/stub/corpus-stub.md', import.meta.url)` (`tmp/stub/corpus-stub.md`), but that file does not exist — only `tmp/stub/testing.md` exists. `new LucivySearchEngine(...)` therefore throws, so `makeEngine()` in `tests/search-contract.test.mjs` fails for every test (commit `e90974b` rewrote those tests against `testing.md`).
- **Ignores `path_to_corpus`.** The constructor argument is stored but never used to locate corpus files.
- **Does not use lucivy.** Hits are pre-computed from heading lines only plus a synthetic "Query Handling" hit. No lucivy indexing or search happens at all — violating the requirement to use the lucivy search engine.
- **Would index on every constructor call** (in the previous plan). The new plan fixes this: the lucivy index is a per-corpus-path artifact built once, reused on subsequent constructor calls.

The abstract class requires exactly: `abstract readonly path_to_corpus: string` and `abstract search(input, opts?): Promise<SearchResult>`. The replacement keeps that shape and delegates real search to lucivy.

---

## 2. Normative requirements the replacement must satisfy

From `docs/SE-contract.md` (mirrored in `dsh-search/src/index.ts` doc comment, lines 28–62):

1. Hits in **descending relevance order**; array order is the relevance signal; no `score`/`rank`/`relevance` property on hits.
2. **Deduped by `(path, heading)`** — only the highest-ranked hit per pair is retained.
3. `start_line`/`end_line`: **1-based, inclusive, raw-file lines**, same coordinate space as the harness `read` tool. No shifting from frontmatter removal/reflow/normalization.
4. `end_line >= start_line` and `end_line <= number of raw lines in the file`.
5. `path` directly usable as `file_path` for the harness `read` tool, resolving under the configured corpus root.
6. `snippet` = verbatim substring of `raw[start_line..end_line]`; no synthesized summary or paraphrase.
7. `heading` = nearest enclosing heading of `start_line` in the raw file — ATX `#`…`######` or setext `===`/`---`, **excluding fenced code blocks and YAML frontmatter**, or `""` when none exists.
8. **No matches ⇒ `[]`** (not an error). Fatal failure ⇒ throw.
9. **Invalid query** (empty or whitespace-only after trim) ⇒ throw (consumer maps to `ToolArgsError` INVALID_ARGS). Distinct from no matches.
10. Default cap `limit = 20`; ties broken deterministically (e.g. by `path`, then `start_line`).

`SearchEngine.search` signature: `(input: SearchRequest, opts?: { limit?: number; signal?: AbortSignal }) => Promise<SearchResult>`; `SearchRequest = { query: string }`, `SearchHit = { path, heading, start_line, end_line, snippet }`, `SearchResult = SearchHit[]`.

---

## 3. lucivy indexing facts (from your notes + bindings docs)

- **The index is a directory, not a file.** `Index.create(path, fields)` creates a directory owned by lucivy (shard subdirs under `Lucivy_<name>/shard_<i>`, root files `_shard_config.json`, `_shard_stats.bin`, `meta.json`, etc.). `Index.open(path)` opens an existing index directory.
- **Lucivy does not walk directories.** The adapter enumerates the corpus folder and feeds each file to the index via `index.add(docId, fields)`.
- **Existence check:** at the lucivy level, presence of `meta.json` in the directory means the directory is an index. At the adapter level, existence must mean **both** `meta.json` **and** the adapter sidecar exist and are consistent. If `meta.json` exists but the sidecar is missing → treat as stale and rebuild.
- **Placement best practice:** dedicated directory **outside** the corpus, keyed by a hash of the corpus root absolute path. Default: `~/.cache/lucivy-adapter/<sha256(absPath).slice(0,16)>`. Avoids polluting the corpus, works on read-only corpora, deterministic naming, easy invalidation. Expose an `indexPath` option; the hashed cache default is used when omitted.
- **Open-or-build pattern:** attempt `Index.open(indexPath)` first; if it throws (not a valid index), call `Index.create(indexPath, fields)` and build the sidecar.
- **Sidecar file:** `adapter-sidecar.json` next to `meta.json` inside the index directory. Maps `docId → { path }` and stores per-file data needed at search time (raw lines, line-start byte offsets, heading table). JSON-serializable.

**Verified lucivy API facts (Node binding, `Index` class — synchronous):**
- `Index.create(path, fields)` / `Index.open(path)` — synchronous.
- `index.add(docId, { body, path })` — synchronous; `docId` is a number we choose.
- `index.commit()` — synchronous; lazy commit exists but we call it explicitly.
- `index.search(query, { limit, highlights, fields })` — synchronous, returns `Array<{docId, score, highlights?, fields?}>`. String query ⇒ `contains_split` (OR of `contains` per word). Results sorted by BM25 score descending.
- `index.numDocs`, `index.path` — synchronous getters.
- `index.close()` — synchronous, flushes + releases writer lock.
- **Highlights are byte offsets** into the field text (verified empirically: multibyte `Élément` → `[9, 18)` where 9 and 18 are UTF-8 byte offsets).

---

## 4. Design

### 4.1 Indexing strategy — one lucivy document per raw file

Each corpus file becomes exactly one lucivy document. The entire file content is indexed as the `body` field. `docId` maps 1:1 to a file path via `sidecar.docs[docId].path`.

Why whole-file (not per-line):
- Preserves cross-line matching (phrases spanning newlines, multi-line signatures, SQL, JSX).
- Preserves lucivy's BM25 document-level scoring (length normalization, idf at file granularity).
- One source of truth: path + content live in the index; sidecar is derived metadata, not a second conflicting store.

### 4.2 Index directory placement (per-corpus-path artifact)

```
defaultIndexPath(corpusRoot) = join(homedir(), '.cache', 'lucivy-adapter', sha256(resolve(corpusRoot)).slice(0, 16))
```

- The index directory is **outside** the corpus (never inside it).
- One index per corpus root, keyed by hash of the absolute corpus path — deterministic, collision-free.
- Constructor accepts optional `opts.indexPath` to override the default (opt-in in-corpus placement possible).
- The index directory is **never walked** as part of the corpus (it lives outside the corpus root anyway).

### 4.3 Indexing machinery — new file `src/indexing.ts`

Exports:

```typescript
interface FileRecord {
  path: string                 // absolute path, read-tool usable
  rawLines: string[]           // line N === rawLines[N-1]
  lineStartBytes: number[]     // byte start of each line (1-based line i → [i-1])
  headingForLine: string[]     // nearest heading at/before each line, or ""
}

interface Sidecar {
  docs: Array<{ path: string }>  // docId → path
  files: Record<string, FileRecord>  // abs path → record
}

export function defaultIndexPath(corpusRoot: string): string
export function indexExists(indexPath: string): boolean   // meta.json + adapter-sidecar.json
export function walkCorpus(corpusRoot: string): string[]   // sorted abs paths, skip non-text/binary
export function buildIndex(corpusRoot: string, indexPath: string): { index: Index; sidecar: Sidecar }
export function openOrBuildIndex(corpusRoot: string, indexPath?: string): { index: Index; sidecar: Sidecar }
```

`openOrBuildIndex` (called by the constructor):
1. `resolvedIndexPath = indexPath ?? defaultIndexPath(corpusRoot)`.
2. If `indexExists(resolvedIndexPath)`:
   - `index = Index.open(resolvedIndexPath)`.
   - `sidecar = JSON.parse(readFileSync(join(resolvedIndexPath, 'adapter-sidecar.json'), 'utf-8'))`.
   - Return `{ index, sidecar }`.
3. Else:
   - `result = buildIndex(corpusRoot, resolvedIndexPath)`.
   - Return `result`.

`buildIndex(corpusRoot, indexPath)`:
1. Recursively walk `corpusRoot` for regular files, sorted by absolute path (deterministic).
2. Skip files that throw on read; skip files containing NUL bytes (binary heuristic).
3. For each file:
   - Read as UTF-8 string.
   - `rawLines = content.split('\n')`, drop at most one trailing empty element → `line N === rawLines[N-1]`, CRLF-safe (`\r` stays in line content), missing trailing newline handled naturally.
   - `lineStartBytes[i] = byte start of line i+1`: `lineStartBytes[0] = 0`; each next entry adds `Buffer.byteLength(line, 'utf8') + 1` (the `+1` is the `\n` separator removed by `split('\n')`).
   - Heading table `headingForLine[lineNumber]` per contract §7 (Section 4.4 below).
   - `index.add(docId, { body: content, path: absPath })` with sequential `docId` from 0; push `{ path: absPath }` to `sidecar.docs`; set `sidecar.files[absPath] = { path, rawLines, lineStartBytes, headingForLine }`.
4. `index.commit()`.
5. Write `sidecar` to `join(indexPath, 'adapter-sidecar.json')`.
6. Return `{ index, sidecar }`.

### 4.4 Heading detection (per file, contract §7)

Scan raw lines once per file (done at build time, stored in sidecar):

- **ATX:** lines matching `^#{1,6}\s(.*)$`; heading text = captured group.
- **Setext:** a line of only `===` (level 1) or `---` (level 2) whose previous line is non-empty text → previous line's text is the heading; the setext line itself is not a heading carrier.
- **Exclude fenced code blocks:** ```-delimited; toggle in/out on fence lines.
- **Exclude YAML frontmatter:** if line 1 is exactly `---`, the block ends at the next `---` line; those lines are neither heading carriers nor heading candidates.
- `headingForLine[lineNumber]` = most recent heading at a line `<= lineNumber`, else `""`.

### 4.5 Byte → line conversion

Given a lucivy highlight span `[byteStart, byteEnd)` (byte offsets into the file content, `byteEnd` exclusive):

- **start_line:** 1-based line containing `byteStart`. Binary search on `lineStartBytes`: largest `i` such that `lineStartBytes[i-1] <= byteStart`.
- **end_line:** 1-based line containing the last match byte, `byteEnd - 1`. Same binary search on `byteEnd - 1`.
- Invariant: `end_line >= start_line` (a match has ≥1 byte). `end_line <= total raw lines` (byteEnd is within file content).
- Edge: if `byteEnd === 0` (degenerate, shouldn't happen for a real match), fall back to `start_line` for both.

Handles CRLF correctly (`lineStartBytes` built from actual `Buffer.byteLength(..., 'utf8')` + `\n`) and multibyte UTF-8 (measured in bytes, not characters).

### 4.6 LucivySearchEngine class

```typescript
export class LucivySearchEngine extends SearchEngine {
  public readonly path_to_corpus: string
  private index: Index
  private sidecar: Sidecar

  constructor(path_to_corpus: string, opts?: { indexPath?: string }) {
    super()
    this.path_to_corpus = path_to_corpus
    const { index, sidecar } = openOrBuildIndex(path_to_corpus, opts?.indexPath)
    this.index = index
    this.sidecar = sidecar
  }

  async search(input: SearchRequest, opts?: { limit?: number; signal?: AbortSignal }): Promise<SearchResult> {
    // 1. Query validation
    if (typeof input.query !== 'string' || input.query.trim() === '') {
      throw new Error('Search query must be non-empty after trimming')
    }
    // 2. Abort pre-check
    if (opts?.signal?.aborted) {
      throw new Error('Search aborted')
    }
    // 3. Call lucivy (synchronous), wrapped in async
    const limit = Number(opts?.limit ?? 20) || 20
    if (limit === 0) return []
    const results = this.index.search(input.query, { limit, highlights: true, fields: false })
    // 4. Expand each result into candidate hits from byte spans
    const candidates: Array<{ path, heading, start_line, end_line, snippet, score }> = []
    for (const r of results) {
      const path = this.sidecar.docs[r.docId]?.path
      if (!path) continue
      const file = this.sidecar.files[path]
      if (!file) continue
      const spans = r.highlights?.body ?? []
      for (const [byteStart, byteEnd] of spans) {
        const start_line = byteOffsetToLine(file.lineStartBytes, byteStart)
        const end_line = byteOffsetToLine(file.lineStartBytes, byteEnd - 1)
        candidates.push({
          path,
          heading: file.headingForLine[start_line - 1],
          start_line,
          end_line,
          snippet: file.rawLines.slice(start_line - 1, end_line).join('\n'),
          score: r.score,
        })
      }
    }
    // 5. Sort: score desc, then path asc, then start_line asc (deterministic)
    candidates.sort((a, b) => b.score - a.score || (a.path < b.path ? -1 : a.path > b.path ? 1 : a.start_line - b.start_line))
    // 6. Dedup by (path, heading)
    const seen = new Set<string>()
    const hits: SearchHit[] = []
    for (const c of candidates) {
      const key = `${c.path}|${c.heading}`
      if (seen.has(key)) continue
      seen.add(key)
      hits.push({ path: c.path, heading: c.heading, start_line: c.start_line, end_line: c.end_line, snippet: c.snippet })
    }
    // 7. Apply limit
    return hits.slice(0, limit)
  }

  close() {
    this.index.close()
  }
}
```

### 4.7 Snippet strategy — whole verbatim line(s), no truncation

Snippet = `file.rawLines[start_line - 1 .. end_line - 1].join('\n')` — the complete raw line(s) spanned by the match.

- Single-line match → `start_line === end_line`, snippet is that one whole line — verbatim, no synthesis.
- Cross-line match → snippet is those complete lines joined by `'\n'` — still a verbatim substring of `raw[start_line..end_line]`.
- No truncation, no ellipsis, no summary — even for paragraph-length lines. Satisfies contract rule #6 exactly.

### 4.8 Same-file, multiple hits (OR semantics + dedup)

lucivy string query = `contains_split` (OR of `contains` per word). A file whose keywords fall on different lines still produces a span hit per matching line — no recall loss (AND-per-line would lose such files, which is unsound).

Each highlight span → one candidate hit `(path, heading, start_line, end_line, snippet)`. Dedup by `(path, heading)`:
- Spans under **different headings** → distinct keys → **all kept** (one hit per heading; same file may appear multiple times).
- Spans under the **same heading** → same key → **only the highest-BM25 hit retained**; lower-scored spans dropped (contract-mandated: "for each pair only the highest ranked hit is retained").

Sound: no span under a distinct heading is discarded; per-pair dedup honored exactly.

### 4.9 Lifecycle & concurrency notes

- `close()` — public method (extra, not in abstract class) that calls `this.index.close()` to flush and release this instance's handle. The index directory persists on disk as a shared artifact; other engine instances for the same corpus can still open it.
- **Concurrency limitation (v1):** `Index.open`/`create` take the writer lock. Two live engine instances for the same corpus simultaneously would conflict on the lock. The search manager creates engines per search call and disposes them, so this is acceptable for v1. Noted as a known limitation.
- **Stale index:** index is built once per corpus path. Corpus edits after indexing are not reflected until the index directory is manually deleted (rebuild on next constructor call). Known v1 limitation (fixture F12).

---

## 5. Code changes

### `src/indexing.ts` (new file)

Implements `defaultIndexPath`, `indexExists`, `walkCorpus`, `buildIndex`, `openOrBuildIndex`, plus the `FileRecord`/`Sidecar` interfaces and heading/byte-offset helpers. All synchronous (lucivy `Index` API is synchronous).

### `src/lucivy-search-engine.ts`

| Element | Action |
|---|---|
| `import { SearchRequest, SearchHit, SearchResult, SearchEngine }` | Keep; add `import { Index } from 'lucivy'`; add `import { openOrBuildIndex, type Sidecar } from './indexing.js'`. |
| `path_to_corpus` public readonly | Keep, set from constructor argument. |
| `stubPath`, `rawLines`, `hits` private fields | **Remove.** |
| `_computeHits(rawLines)` private method | **Remove.** |
| New private fields | `index: Index`, `sidecar: Sidecar`. |
| Constructor | Replace stub-file read with `openOrBuildIndex(path_to_corpus, opts?.indexPath)` (Section 4.6). Accept optional `opts?: { indexPath?: string }`. |
| `search(input, opts)` | Replace fixed-hit return with lucivy delegation + byte-span mapping (Sections 4.5–4.8); keep query validation + abort pre-check. |
| `close()` | New public method: `this.index.close()`. |
| Class doc comment | Update to describe real lucivy-backed corpus search under `path_to_corpus`. |
| `package.json` | Add `"lucivy": "^4.6.2"` to `dependencies` (done). |

No change to class name, export, `search` signature, or `extends SearchEngine`. `src/index.ts`'s factory `create: (path_to_corpus) => new LucivySearchEngine(path_to_corpus)` needs no change — it already wires `search_engine_id: 'lucivy'` and the optional `opts` parameter is backwards-compatible.

---

## 6. Assumptions and open decisions

1. **Match semantics:** OR per word via lucivy string query (`contains_split`). AND-per-line rejected as unsound (loses files whose keywords fall on different lines).
2. **Highlight offsets are byte offsets** (verified empirically). If a future lucivy version switches to char offsets, §4.5's binary search would mis-map; a version check would be needed then.
3. **One hit per highlight span**, then dedup by `(path, heading)` (Section 4.8).
4. **Snippet = whole verbatim line(s), no truncation** (Section 4.7). Revisit only if a test demands bounded snippet size.
5. **Index built once per corpus path** (Section 4.9). Stale-index-after-edits is a known v1 limitation.
6. **File scope:** all regular files under the corpus root that read as UTF-8 and contain no NUL bytes. Test corpus only has `testing.md`.
7. **No `fields` passed to lucivy search.** Snippet comes from our sidecar raw-lines cache, so we pass `{ limit, highlights: true, fields: false }`.
8. **Concurrency:** multiple live engine instances for the same corpus conflict on the writer lock (Section 4.9). Acceptable for v1.

---

## 7. Verification (no source edits until this plan is approved)

Run from the **`dsh-lucivy` root** (`/home/alex/Work/TestPython/dsh-search-corpus/dsh-lucivy`), not the repository root:

1. `npm run build` — `tsc -b` with `strict: true` must compile `src/` → `lib/` (project reference to `dsh-search`). `import { Index } from 'lucivy'` requires `lucivy` resolvable; it resolves from `/home/alex/node_modules/lucivy` today, and `package.json` now declares it as a dependency.
2. `npm test` — runs `tsx tests/search-contract.test.mjs` against `tmp/stub/testing.md`; expect all checks to pass, exit 0.
3. Spot-check: `new LucivySearchEngine(STUB_DIR)` must not throw (and must create `~/.cache/lucivy-adapter/<hash>/` with `meta.json` + `adapter-sidecar.json`); a second `new LucivySearchEngine(STUB_DIR)` must open the existing index without rebuilding; search `"Testing policy"` returns a hit at line 1 with heading `"Testing policy"`; search `"zzzqwerty-nonexistent-placeholder"` returns `[]`; empty query throws.

---

## 8. Order of work

1. User approves this plan (or requests changes — e.g. index placement, constructor opts shape).
2. `package.json` dependency added (done).
3. Create `src/indexing.ts` per Sections 3.3–3.5.
4. Rewrite `src/lucivy-search-engine.ts` per Sections 4.6–4.9.
5. Run §7 verification from the `dsh-lucivy` root.
6. Commit (only when explicitly asked).
