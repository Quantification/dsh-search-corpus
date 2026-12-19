/**
 * Contract types shared by search-engine providers and consumers.
 *
 * Providers (`dsh-lucivy`, future external engine bundles) implement
 * `CorpusSearcher` and register a `SearchEngine`; consumers look up the
 * engine by `search_engine_id` and delegate `search_corpus` calls to a
 * `CorpusSearcher`. No Cordis imports, no registry machinery — just the
 * shared type boundary. This is the module future search engines depend on.
 */

/**
 * Abstracts away search engine implementation and adapts its API to the one used in this bundle. Owns indexing machinery.
 * Creates a {@link CorpusSearcher} instance bound to a Cordis context and to a specific texts corpus directory (uses index behind the scene).
 * Consumers can discover and instantiate search engines without depending on their concrete classes.
 */
export interface SearchEngine {
  /** Stable identifier of this search engine in SearchEngineRegistry. */
  readonly search_engine_id: string

  /** Human-readable provider name displayed in the WebUI. */
  readonly name: string

  /** Optional human-readable description of the provider. */
  readonly description?: string

  /** Create a CorpusSearcher instance. */
  create(path_to_corpus: string): CorpusSearcher

  /**
   * Force build (or rebuild) the search index for `path_to_corpus`.
   * To be used after the corpus changes.
   *
   * @param path_to_corpus - path to the corpus root this engine searches.
   * @returns `IndexBuildResult` describing the built index location, creation
   *          timestamp, and a human-readable diagnostic.
   * @throws a coded `HarnessError` when `path_to_corpus` is missing/not a
   *         directory or the index cannot be built. There is no failure
   *         result: `create()` relies on this propagation and never
   *         constructs a searcher over a failed build.
   */
  build_index(path_to_corpus: string): IndexBuildResult
}

/** Result of `SearchEngine.build_index`. */
export interface IndexBuildResult {
  /** Absolute path to the built index directory or artifact. */
  path_to_index: string
  /** Index creation timestamp (ISO-8601). */
  build_timestamp: string
  /** Human-readable diagnostic; contains "created ${creation_datetime}". Failures throw instead of returning a result. */
  diagnostic_msg: string
}

/**
 * Input to a search. `query` MUST be non-empty after trimming; the engine
 * rejects empty queries before searching by throwing `ToolArgsError`
 * (INVALID_ARGS). This is distinct from "no matches", which returns `[]`.
 */
export interface SearchRequest {
  /** Natural-language or keyword query. Non-empty after trimming. */
  query: string;
}

/** Container kind of a {@link SearchContext} region. */
export type SearchContextKind = 'section' | 'symbol' | 'block' | 'file'

/**
 * The region enclosing a hit's match span, in raw-file coordinates.
 * Navigation aid for the consumer/model: read the hit's own span first,
 * then this extent only when more surrounding context is needed.
 */
export interface SearchContext {
  /** What sort of region this is. */
  kind: SearchContextKind;
  /** Heading text, or qualified symbol name (e.g. `ClassName.methodName`). */
  label: string;
  /** 1-based, inclusive, raw-file line where the region begins. */
  start_line: number;
  /** 1-based, inclusive, raw-file line where the region ends; full extent, best-effort derivation. */
  end_line: number;
}

export interface SearchHit {
  /** Path usable directly as `file_path` for the harness `read` tool. */
  path: string;
  /** Enclosing region of the match, when the engine can determine one; omitted otherwise. */
  context?: SearchContext;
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
 * The CorpusSearcher owns everything below this interface: index, ranking,
 * snippets, contexts, raw-line coordinates and `path` validation under the
 * corpus root. The consumer owns tool registration,
 * schema, system prompt, error mapping.
 */
export interface CorpusSearcher {
  /** Path to the corpus root this CorpusSearcher searches. */
  readonly path_to_corpus: string

  /**
   * Execute a search against the configured corpus.
   *
   * @param input   the agent-supplied query; non-empty after trim.
   * @param opts.limit  optional result cap; the CorpusSearcher MAY apply its own
   *                    default (recommended: 20) when omitted. A provided limit
   *                    MUST be a positive finite number; otherwise the search
   *                    MUST throw `ToolArgsError` (`INVALID_ARGS`) rather than
   *                    return `[]`.
   * @param opts.signal required, readonly, caller-owned AbortSignal. The CorpusSearcher
   *                    must observe cancellation (never synthesize a fallback)
   *                    and must let any AbortError propagate unchanged so the
   *                    registry can classify ABORTED vs ABORTED_BEFORE_DISPATCH.
   *                    Already-coded `HarnessError`s likewise propagate
   *                    unchanged; the consumer wraps only uncoded failures.
   * @returns hits in descending relevance order, with overlapping hits
   *          suppressed, or `[]` when there are no matches.
   */
  search(
    input: SearchRequest,
    opts: { limit?: number; signal: AbortSignal },
  ): Promise<SearchResult>;
}