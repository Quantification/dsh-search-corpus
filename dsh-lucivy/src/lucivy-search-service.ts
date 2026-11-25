import { Service, type Context } from '@deepseek-ai/cordis'
import { SearchRequest, SearchHit, SearchResult, SearchEngine } from '@quantification/dsh-search'
import { readFileSync } from 'node:fs'

/**
 * Stub search-service provider for `dsh-lucivy`.
 *
 * Registered as Cordis service `'corpus-search-engine'` (auto-removed with the owning fiber).
 * Constructing this instance registers it through the inherited `Service` constructor, so
 * no manual `ctx.reflect.provide()` is needed. The `search` implementation returns
 * deterministic fixed hits derived from `dsh-lucivy/tmp/stub/corpus-stub.md`; no ranking
 * or indexing is performed.
 */
export class LucivySearchService extends SearchEngine {
  /** Service version. */
  public readonly version = '0.1.0-stub'

  /** Stable logical identifier of this SearchEngine provider. */
  public readonly providerId = 'lucivy'

  /** Human-readable provider name displayed in the WebUI. */
  public readonly name = 'Lucivy'

  /** Optional human-readable description of the provider. */
  public readonly description = 'Stub Lucivy-backed search engine for @quantification/dsh-search'

  /** The stub markdown file path, resolved relative to this module's URL. */
  private readonly stubPath: string
  /** Raw lines of the stub file (index 0 = line 1). */
  private readonly rawLines: string[]

  /** Pre-computed fixed hits, keyed by (path, heading) for dedupe. */
  private readonly hits: SearchHit[]

  constructor(ctx: Context) {
    super(ctx)

    // Resolve stub corpus file path (works from both src/ and built lib/).
    this.stubPath = new URL('../tmp/stub/corpus-stub.md', import.meta.url).pathname

    // Read the stub file raw lines synchronously.
    let content: string
    try {
      content = readFileSync(this.stubPath!, 'utf-8')
    } catch (_err) {
      throw new Error(
        `dsh-lucivy: unable to read stub corpus file: ${this.stubPath}`,
      )
    }
    // Remove a single trailing empty element so line N maps to lines[N-1].
    this.rawLines = content.split('\n')
    if (this.rawLines.length > 0 && this.rawLines[this.rawLines.length - 1] === '') {
      this.rawLines.pop()
    }
    // Pre-compute the fixed hits from the actual raw lines.
    this.hits = this._computeHits(this.rawLines)
  }

  /** Compute fixed stub hits from raw lines. */
  private _computeHits(rawLines: string[]): SearchHit[] {
    // The absolute path usable directly as `file_path` for the harness `read` tool.
    const absPath = this.stubPath

    // Helper: find nearest enclosing ATX heading at/before the given 1-based line.
    const headingAtOrBefore = (line1based: number): string => {
      const zeroBased = line1based - 1
      if (zeroBased < 0 || zeroBased >= rawLines.length) return ''
      for (let i = zeroBased; i >= 0; i--) {
        if (/^#{1,6}\s/.test(rawLines[i])) {
          const m = rawLines[i].match(/^#{1,6}\s(.*)$/)
          return m ? m[1] : ''
        }
      }
      return ''
    }

    // Helper: find nearest enclosing ATX heading after the given 1-based line.
    const headingAtOrBelow = (startLine1based: number): string => {
      const zeroBased = startLine1based - 1
      if (zeroBased >= rawLines.length) return ''
      for (let i = zeroBased; i < rawLines.length; i++) {
        if (/^#{1,6}\s/.test(rawLines[i])) {
          const m = rawLines[i].match(/^#{1,6}\s(.*)$/)
          return m ? m[1] : ''
        }
      }
      return ''
    }

    const seen = new Set<string>()
    const results: SearchHit[] = []

    // Iterate lines and create hits for each ATX heading line found.
    for (let i = 0; i < rawLines.length; i++) {
      const heading = /^#{1,6}\s/.test(rawLines[i])
        ? headingAtOrBelow(i + 1)
        : ''

      const start = i + 1 // 1-based
      const end = i + 1 // 1-based (single-line hit)

      if (start > end) continue
      if (end > rawLines.length) continue

      const dedupeKey = `${absPath}|${heading}`
      if (seen.has(dedupeKey)) continue
      seen.add(dedupeKey)

      // Snippet = verbatim contiguous substring of raw[start_line..end_line].
      const snippet = rawLines.slice(start - 1, end).join('\n')

      results.push({
        path: absPath,
        heading: heading || '',
        start_line: start,
        end_line: end,
        snippet,
      })
    }

    // Also add a "query-handling" hit that references the full corpus.
    const phraseHit: SearchHit = {
      path: absPath,
      heading: 'Query Handling',
      start_line: 1,
      end_line: rawLines.length,
      snippet: rawLines.slice(0, 3).join('\n'),
    }
    const phraseKey = `${absPath}|${phraseHit.heading}`
    if (!seen.has(phraseKey)) {
      seen.add(phraseKey)
      results.push(phraseHit)
    }

    // Insertion order = descending relevance signal (no scores exposed).
    return results
  }

  /** @inheritdoc */
  async search(
    input: SearchRequest,
    opts?: { limit?: number; signal?: AbortSignal },
  ): Promise<SearchResult> {
    // Precondition: query must be non-empty after trimming.
    if (typeof input.query !== 'string' || input.query.trim() === '') {
      throw new Error('Search query must be non-empty after trimming')
    }

    // Propagate abort signal.
    if (opts?.signal?.aborted) {
      throw new Error('Search aborted')
    }

    // Return the pre-computed fixed hits, capped at opts.limit (default 20).
    const limit = Number(opts?.limit ?? 20)
    return this.hits.slice(0, limit) as SearchResult
  }
}
