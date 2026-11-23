import { Service, type Context } from '@deepseek-ai/cordis'

/**
 * `@quantification/dsh-search` — the search contract.
 *
 * This is the interface between a search-engine provider (which implements it)
 * and its consumers (which call it). Providers import this package; it imports
 * nothing from any provider or engine.
 *
 * ## Normative contract
 *
 * The engine plugin's implementation of {@link SearchEngine.search} MUST satisfy:
 *  - Hits MUST be returned in descending relevance order; array order is the
 *    relevance signal — no score is exposed.
 *  - Hits MUST be deduped by `(path, heading)`; for each pair only the highest
 *    ranked hit is retained.
 *  - `start_line`/`end_line` MUST be 1-based, inclusive, raw-file lines in the
 *    same coordinate space as the harness `read` tool. Internal transformations
 *    (frontmatter removal, reflow, whitespace normalization, synthetic context)
 *    MUST NOT shift these numbers; an explicit offset→line map MUST exist and
 *    chunk spans MUST be mapped back to raw coordinates.
 *  - `end_line >= start_line` and `end_line` MUST NOT exceed the number of
 *    lines in the raw file.
 *  - `path` MUST be directly usable as `file_path` for the harness `read` tool
 *    and MUST resolve under a configured corpus root.
 *  - `snippet` MUST be a contiguous substring of `raw[start_line..end_line]`,
 *    or a sequence of such substrings separated by an ellipsis (`…` or `...`),
 *    with no synthesized summary or paraphrase.
 *  - `heading` MUST be the nearest enclosing heading of `start_line` in the raw
 *    file (ATX `#`…`######` or setext `===`/`---`, excluding fenced code blocks
 *    and YAML frontmatter), or `""` when none exists.
 *  - No matches => return `[]`, not an error. Fatal failure => throw; the
 *    consumer maps the throw into a tool error.
 *  - Default result cap: `limit = 20`. Ties SHOULD be broken deterministically
 *    (e.g. by `path`, then `start_line`) so repeated queries return stable order.
 *
 * Conformance fixtures F1–F12 (line coordinates under YAML frontmatter, CRLF,
 * missing trailing newline, fenced code blocks, heading-less files,
 * chunked-heading-boundary spans, same-file multi-section matches,
 * `(path, heading)` dedupe, empty result, `read` round-trip, stale index after
 * corpus edits) are the load-bearing gate for `start_line`/`end_line` semantics.
 */

/**
 * Input to a search. `query` MUST be non-empty after trimming; the consumer
 * rejects empty queries before calling the engine.
 */
export interface SearchRequest {
  /** Natural-language or keyword query. Non-empty after trimming. */
  query: string;
}

/**
 * A single search hit, in coordinates usable directly with the harness `read`
 * tool: `read(path, { offset: start_line, limit: end_line - start_line + 1 })`.
 */
export interface SearchHit {
  /** Path usable directly as `file_path` for the harness `read` tool. */
  path: string;
  /** Nearest enclosing heading of `start_line`; `""` if none. */
  heading: string;
  /** 1-based, inclusive, raw-file line. */
  start_line: number;
  /** 1-based, inclusive, raw-file line. `end_line >= start_line`. */
  end_line: number;
  /** Verbatim (possibly elided) excerpt of raw[start_line..end_line]. */
  snippet: string;
}

/** Output of a search: an array of hits in descending relevance order. */
export type SearchResult = SearchHit[];

/**
 * Abstract search service implemented by a search-engine plugin and consumed
 * by the agent-facing plugin.
 *
 * The engine owns everything below this interface: index, ranking, snippets,
 * headings, and raw-line coordinates. The consumer owns tool registration,
 * schema, system prompt, error mapping, and `path` validation under the corpus
 * root.
 */
/**
 * Cordis service id under which every search engine registers. Consumers
 * discover and inject the engine through this stable id.
 */
export const SEARCH_SERVICE_ID = 'corpus-search-engine'

export abstract class SearchEngine extends Service {
  /** Cordis service provide key — every engine registers as `corpus-search-engine`. */
  static readonly provide = SEARCH_SERVICE_ID

  constructor(ctx: Context) {
    super(ctx, SearchEngine.provide)
  }

  /** Service version. */
  abstract readonly version: string

  /**
   * Execute a search against the configured corpus.
   *
   * @param input   the agent-supplied query; non-empty after trim.
   * @param opts.limit  optional result cap; the engine MAY apply its own
   *                    default (recommended: 20).
   * @param opts.signal optional abort signal.
   * @returns hits in descending relevance order, deduped by `(path, heading)`,
   *          or `[]` when there are no matches.
   */
  abstract search(
    input: SearchRequest,
    opts?: { limit?: number; signal?: AbortSignal },
  ): Promise<SearchResult>;
}
