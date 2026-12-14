import { ToolArgsError } from '@deepseek-ai/dsh-tools'
import { SearchRequest, SearchHit, SearchResult, SearchEngine } from '@quantification/dsh-search'
import { Index } from 'lucivy'
import { byteOffsetToLine, openOrBuildIndex, type Sidecar } from './indexing.js'

/**
 * Throw an AbortError when `signal` has fired: `signal.reason` when the caller
 * supplied one, otherwise a DOMException named 'AbortError' (the canonical
 * cancellation error). Never a plain Error — the registry keys off
 * name: 'AbortError' to classify ABORTED vs ABORTED_BEFORE_DISPATCH.
 */
function throwIfAborted(signal: AbortSignal): void {
  if (signal.aborted) {
    throw signal.reason ?? new DOMException('Search aborted', 'AbortError')
  }
}

/**
 * Lucivy-backed search engine for `@quantification/dsh-search`.
 *
 * The engine owns a per-corpus-path lucivy index (built once, reused across
 * constructor calls) plus a sidecar that maps docId→path and caches per-file
 * raw lines, line-start byte offsets, and heading tables. `search` delegates
 * to lucivy (BM25, OR-per-word), maps byte-offset highlights back to raw-file
 * 1-based line coordinates, and returns hits deduped by `(path, heading)` in
 * descending relevance order.
 */
export class LucivySearchEngine extends SearchEngine {
  /** Path to the corpus root this engine searches. */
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

  /** @inheritdoc */
  async search(
    input: SearchRequest,
    opts: { limit?: number; signal: AbortSignal },
  ): Promise<SearchResult> {
    // 1. Query validation: empty/whitespace-only throws (distinct from no matches → []).
    // Runs before the abort pre-check so argument-materialization failure wins
    // over a pre-aborted signal (dsh best practice 2.6).
    if (typeof input.query !== 'string' || input.query.trim() === '') {
      throw new ToolArgsError(['Search query must be non-empty after trimming'])
    }

    // 2. Abort pre-check: pre-aborted entry short-circuits with an AbortError.
    throwIfAborted(opts.signal)

    // 3. Call lucivy (synchronous), wrapped in async.
    const limit = Number(opts?.limit ?? 20)
    if (!Number.isFinite(limit) || limit <= 0) return []

    const results = this.index.search(input.query, { limit, highlights: true, fields: false })

    // 4. Expand each lucivy result into candidate hits from byte-offset highlight spans.
    const candidates: Array<{
      path: string
      heading: string
      start_line: number
      end_line: number
      snippet: string
      score: number
    }> = []

    for (const r of results) {
      // Cooperative abort checkpoint during side-effect-free expansion work.
      throwIfAborted(opts.signal)

      const path = this.sidecar.docs[r.docId]?.path
      if (!path) continue
      const file = this.sidecar.files[path]
      if (!file) continue

      const spans = r.highlights?.body ?? []
      for (const span of spans) {
        const byteStart = span[0]
        const byteEnd = span[1]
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

    // 5. Sort: score desc, then path asc, then start_line asc (deterministic ties).
    candidates.sort((a, b) =>
      b.score - a.score ||
      (a.path < b.path ? -1 : a.path > b.path ? 1 : a.start_line - b.start_line),
    )

    // 6. Dedup by (path, heading): keep only the highest-ranked hit per pair.
    const seen = new Set<string>()
    const hits: SearchHit[] = []
    for (const c of candidates) {
      const key = `${c.path}|${c.heading}`
      if (seen.has(key)) continue
      seen.add(key)
      hits.push({
        path: c.path,
        heading: c.heading,
        start_line: c.start_line,
        end_line: c.end_line,
        snippet: c.snippet,
      })
    }

    // 7. Apply limit.
    return hits.slice(0, limit)
  }

  /** Flush and release this instance's handle to the lucivy index. The index directory persists on disk. */
  close(): void {
    this.index.close()
  }

  /** @inheritdoc */
  build_index(): string {
    return ""
  }
}
