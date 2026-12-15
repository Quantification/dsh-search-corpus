import { ToolArgsError } from '@deepseek-ai/dsh-tools'
import {
  SEARCH_FAILED_CODE,
  SearchRequest,
  SearchHit,
  SearchResult,
  SearchContext,
  CorpusSearcher,
  formatErrorChain,
} from '@quantification/dsh-search'
import { Index } from 'lucivy'
import { byteOffsetToLine, openOrBuildIndex, type BundleLogger, type Sidecar } from './indexing.js'
import { LucivyError } from './errors.js'

/**
 * Lucivy-backed CorpusSearcher for `@quantification/dsh-search`.
 *
 * The CorpusSearcher owns a per-corpus-path lucivy index (built once, reused
 * across constructor calls) plus a sidecar that maps docId→path and caches
 * per-file raw lines, line-start byte offsets, and heading-section tables.
 * `search` delegates to lucivy (BM25, OR-per-word), maps byte-offset
 * highlights back to raw-file 1-based line coordinates, attaches the
 * enclosing heading section as `context`, and returns hits in descending
 * relevance order (overlap suppression + top hit per section).
 */
export class LucivyCorpusSearcher extends CorpusSearcher {
  /** Path to the corpus root this CorpusSearcher searches. */
  public readonly path_to_corpus: string

  private index: Index
  private sidecar: Sidecar

  private readonly logger?: BundleLogger

  constructor(path_to_corpus: string, opts?: { indexPath?: string; logger?: BundleLogger }) {
    super()
    this.path_to_corpus = path_to_corpus
    this.logger = opts?.logger
    const { index, sidecar } = openOrBuildIndex(path_to_corpus, opts?.indexPath, opts?.logger)
    this.index = index
    this.sidecar = sidecar
  }

  /** @inheritdoc */
  async search(
    input: SearchRequest,
    opts: { limit?: number; signal: AbortSignal },
  ): Promise<SearchResult> {
    // 1. Query validation: empty/whitespace-only throws (distinct from no matches → []).
    // Runs before the abort pre-check so an argument failure is reported as
    // INVALID_ARGS rather than being masked by cancellation.
    if (typeof input.query !== 'string' || input.query.trim() === '') {
      throw new ToolArgsError(['Search query must be non-empty after trimming'])
    }

    // 2. Abort pre-check: `signal.throwIfAborted()` throws the signal's
    // reason (an AbortError the pipeline classifies as ABORTED).
    opts.signal.throwIfAborted()

    // 3. Call lucivy (synchronous), wrapped in async. A non-positive or
    // non-finite limit is a caller bug, not "no matches": fail loudly.
    const limit = Number(opts?.limit ?? 20)
    if (!Number.isFinite(limit) || limit <= 0) {
      throw new ToolArgsError([`limit must be a positive number, got ${JSON.stringify(opts?.limit)}`])
    }

    let results
    try {
      results = this.index.search(input.query, { limit, highlights: true, fields: false })
    } catch (error) {
      throw new LucivyError(
        `lucivy search failed for corpus "${this.path_to_corpus}": ${formatErrorChain(error)}`,
        SEARCH_FAILED_CODE,
        { cause: error },
      )
    }

    // 4. Expand each lucivy result into candidate hits from byte-offset highlight spans.
    const candidates: Array<{
      path: string
      context?: SearchContext
      start_line: number
      end_line: number
      snippet: string
      score: number
    }> = []

    let dropped = 0
    for (const r of results) {
      // Cooperative abort checkpoint during side-effect-free expansion work.
      opts.signal.throwIfAborted()

      const path = this.sidecar.docs[r.docId]?.path
      if (!path) {
        dropped++
        continue
      }
      const file = this.sidecar.files[path]
      if (!file) {
        dropped++
        continue
      }

      const spans = r.highlights?.body ?? []
      for (const span of spans) {
        const byteStart = span[0]
        const byteEnd = span[1]
        const start_line = byteOffsetToLine(file.lineStartBytes, byteStart)
        const end_line = byteOffsetToLine(file.lineStartBytes, byteEnd - 1)
        const sectionIdx = file.sectionIndexForLine[start_line - 1] ?? -1
        const section = sectionIdx >= 0 ? file.sections[sectionIdx] : undefined
        candidates.push({
          path,
          context: section
            ? { kind: 'section', label: section.label, start_line: section.start_line, end_line: section.end_line }
            : undefined,
          start_line,
          end_line,
          snippet: file.rawLines.slice(start_line - 1, end_line).join('\n'),
          score: r.score,
        })
      }
    }

    // Index/sidecar skew (stale index after corpus edits) drops hits; make
    // it visible once per search instead of silently returning fewer hits.
    if (dropped > 0) {
      this.logger?.warn(
        `dsh-search-corpus: dropped ${dropped} search result(s) with missing index/sidecar entries `
        + `for corpus "${this.path_to_corpus}"; rebuild the index`,
      )
    }

    // 5. Sort: score desc, then path asc, then start_line asc (deterministic ties).
    candidates.sort((a, b) =>
      b.score - a.score ||
      (a.path < b.path ? -1 : a.path > b.path ? 1 : a.start_line - b.start_line),
    )

    // 6. Lucivy dedupe policy (engine's own trade-off, per contract):
    //    suppress any hit overlapping an already-kept hit in the same file,
    //    and keep only the highest-ranked hit per section. Context-less
    //    hits face overlap suppression only, so heading-less files no
    //    longer collapse to a single hit.
    const seenSections = new Set<string>()
    const keptSpans = new Map<string, Array<{ start_line: number; end_line: number }>>()
    const hits: SearchHit[] = []
    for (const c of candidates) {
      const spans = keptSpans.get(c.path) ?? []
      if (spans.some((s) => c.start_line <= s.end_line && s.start_line <= c.end_line)) continue
      if (c.context?.kind === 'section') {
        const key = `${c.path}|${c.context.start_line}`
        if (seenSections.has(key)) continue
        seenSections.add(key)
      }
      spans.push({ start_line: c.start_line, end_line: c.end_line })
      keptSpans.set(c.path, spans)
      hits.push({
        path: c.path,
        ...(c.context ? { context: c.context } : {}),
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

}
