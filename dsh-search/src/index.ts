import { Service, type Context } from '@deepseek-ai/cordis'
import { HarnessError } from '@deepseek-ai/dsh-error'
import { formatErrorChain, registerBundleLogExporter } from './logging.js'

export { formatErrorChain, registerBundleLogExporter, BUNDLE_LOG_PREFIX } from './logging.js'

declare module '@deepseek-ai/cordis' {
  interface Events {
    /**
     * The set of registered search engines changed: one engine registered,
     * was replaced, or its registration was disposed. Payload-free;
     * consumers re-read `listSearchEngines()` for the new state. Fires
     * after each committed registry mutation. Observer failures are
     * contained and cannot veto the mutation.
     * @mode emit
     */
    'search-engine/registry-changed'(): void
  }
}

/** Cordis plugin identity. Matches the bundle row id `dsh-search-registry`. */
export const name = 'dsh-search-registry';
/** DSH services this plugin requires before it can mount. */
export const inject = [];

/**
 * Bootstrap the SearchEngineRegistry Cordis service at mount.
 *
 * Instantiates `SearchEngineRegistry` and provides it under the service id
 * `search-engine-registry`, so providers (`dsh-lucivy`) and consumers
 * (`dsh-search-manager`) can inject it and discover/search engine factories.
 *
 * @param ctx - the Cordis context to register the service in.
 */
export function apply(ctx: Context): void {
  // First plugin to mount: install the bundle's durable log file exporter
  // before any other package logs through its dsh-search-corpus.* loggers.
  registerBundleLogExporter(ctx);
  new SearchEngineRegistry(ctx);
}

/**
 * `@quantification/dsh-search` — the search contract.
 *
 * This is the interface between a search-engine provider (which implements it)
 * and its consumers (which call it). Providers import this package; it imports
 * nothing from any provider or engine.
 *
 * ## Normative contract
 *
 * The engine plugin's implementation of {@link CorpusSearcher.search} MUST satisfy:
 *  - Hits MUST be returned in descending relevance order; array order is the
 *    relevance signal — no score is exposed.
 *  - Exact-duplicate and overlapping hits within one file MUST be suppressed
 *    (only the highest-ranked retained). Any further dedupe or capping
 *    policy (e.g. one hit per context) is the engine's own trade-off.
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
 *  - `context`, when present, MUST describe the region enclosing `start_line`
 *    in raw coordinates: a `kind` (`section` = heading-delimited region in
 *    markup/text; `symbol` = named code declaration such as a function,
 *    method, class or namespace; `block` = a delimited block without a
 *    name; `file` = the whole file), a `label` (heading text, or qualified
 *    symbol name such as `ClassName.methodName`), and a full extent
 *    `[start_line..end_line]` within the raw file. Extent derivation is
 *    best-effort per engine and document kind, but coordinates MUST be
 *    valid raw lines; an engine MUST omit `context` rather than guess
 *    when no enclosing region can be determined. For Markdown, `section`
 *    is the nearest heading (ATX `#`…`######` or setext `===`/`---`,
 *    excluding fenced code blocks and YAML frontmatter) and wins over
 *    fenced code blocks within the section.
 *  - No matches => return `[]`, not an error. Fatal failure => throw a coded
 *    `HarnessError`. The consumer (dsh-search-manager) lets already-coded
 *    errors, `ToolArgsError`s, and abort reasons pass through unchanged, and
 *    wraps any other failure in its own coded error with the original as
 *    `cause`; the tool pipeline then records name/code on the tool result.
 *  - Invalid queries (empty or whitespace-only after trimming) MUST throw
 *    `ToolArgsError` (INVALID_ARGS) from the engine. This is distinct from
 *    "no matches", which returns `[]`.
 *  - Result cap: when `opts.limit` is omitted the engine MAY apply its own
 *    default (recommended: 20). When `limit` is provided it MUST be a positive
 *    finite number; a non-positive or non-finite limit is a caller bug and
 *    MUST throw `ToolArgsError` (`INVALID_ARGS`) — an engine MUST NOT return
 *    `[]` for an invalid limit, because empty results mean "searched, no
 *    matches". Ties SHOULD be broken deterministically (e.g. by `path`, then
 *    `start_line`) so repeated queries return stable order.
 *
 * Elaborate conformance fixtures F1–F12 (line coordinates under YAML
 * frontmatter, CRLF, missing trailing newline, fenced code blocks,
 * heading-less files, chunked-heading-boundary spans, same-file
 * multi-section matches, context-span dedupe, empty result, `read`
 * round-trip, stale index after corpus edits) are a future aspiration,
 * not a conformance gate: an engine does not need them to satisfy this
 * contract. The current conformance gate is the bundle's test suites
 * (root e2e/unit/lifecycle/client suites plus the lucivy contract suite).
 */

/**
 * Note: the bundle-internal `ToolSetting` DTO (settings toggles and
 * diagnostics) deliberately does not live in this seam package; it is
 * owned by the bundle package that hosts the manager and WebUI plugins.
 */

/**
 *  Abstracts away search engine implementation and adapts its API to the one used in this bundle. Owns indexing machinery.
 *  
 * Creates a {@link CorpusSearcher} instance bound to a Cordis context and to a specific texts corpus directory (uses index behind the scene).
 *
 * Consumers can discover and
 * instantiate search engines without depending on their concrete classes.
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

/**
 * Result of `SearchEngine.build_index`.
 */
export interface IndexBuildResult {
  /** Absolute path to the built index directory or artifact. */
  path_to_index: string
  /** Index creation timestamp (ISO-8601). */
  build_timestamp: string
  /** Human-readable diagnostic; contains "created ${creation_datetime}". Failures throw instead of returning a result. */
  diagnostic_msg: string
}

/** Stable code for {@link SearchEngineNotFoundError}; route on this, never on message text. */
export const SEARCH_ENGINE_NOT_FOUND_CODE = 'SEARCH_ENGINE_NOT_FOUND'

/**
 * Stable code for a fatal search failure with no more specific identity.
 * Providers may throw it directly for engine-internal failures; the
 * consumer (dsh-search-manager) uses it when wrapping uncoded failures.
 * Route on this, never on message text.
 */
export const SEARCH_FAILED_CODE = 'SEARCH_FAILED'

/**
 * Outcome codes for lifecycle operations (tool registration, index builds)
 * reported through {@link OperationOutcome} and persisted next to the
 * human-readable diagnostic. Route on `code`, never on message text.
 * Provider failures keep their own codes (e.g. `SEARCH_CORPUS_NOT_FOUND`)
 * when one is available; the `*_FAILED` fallbacks cover uncoded failures.
 */
export const REGISTERED_CODE = 'REGISTERED'
export const UNREGISTERED_CODE = 'UNREGISTERED'
export const ALREADY_REGISTERED_CODE = 'ALREADY_REGISTERED'
export const NOT_REGISTERED_CODE = 'NOT_REGISTERED'
export const INVALID_SEARCHER_CODE = 'INVALID_SEARCHER'
export const REGISTRATION_FAILED_CODE = 'REGISTRATION_FAILED'
export const UNREGISTRATION_FAILED_CODE = 'UNREGISTRATION_FAILED'
export const INDEX_BUILT_CODE = 'INDEX_BUILT'
export const INDEX_BUILD_FAILED_CODE = 'INDEX_BUILD_FAILED'

/**
 * Structured result of a lifecycle operation (registration, index build).
 * `message` is the human-readable diagnostic persisted for display and is
 * chain-rendered (`a: b: c`) so nested causes survive; `code` is the
 * machine-routable identity. `ok === false` means the desired end state
 * was not reached (callers flip user-facing toggles back accordingly).
 */
export interface OperationOutcome {
  readonly ok: boolean
  readonly code: string
  readonly message: string
}

/**
 * Thrown when a `search_engine_id` has no registered {@link SearchEngine}.
 * The message names the missing id and lists the registered ones so the
 * failure is actionable without a debugger.
 */
export class SearchEngineNotFoundError extends HarnessError {
  constructor(search_engine_id: string, knownIds: readonly string[]) {
    super(
      `No SearchEngine registered with search_engine_id "${search_engine_id}"`
      + (knownIds.length > 0 ? ` (registered: ${knownIds.join(', ')})` : ' (no engines registered)'),
      SEARCH_ENGINE_NOT_FOUND_CODE,
    )
    this.name = 'SearchEngineNotFoundError'
  }
}

/**
 * Cordis service that collects SearchEngine registrations from providers.
 *
 * Providers register their search engine during `apply(ctx)`; consumers inject this
 * service to discover available engines and instantiate them.
 */
export class SearchEngineRegistry extends Service {
  private readonly searchEngines = new Map<string, SearchEngine>()

  constructor(ctx: Context) {
    super(ctx, 'search-engine-registry')
  }

  /**
   * Register a search engine. Registration is owned by the calling
   * fiber's effect: disposing the returned disposer *or* unloading the
   * provider fiber (whichever comes first) unregisters the engine; both
   * paths emit `search-engine/registry-changed` after the mutation.
   * Re-registering the same id replaces the previous engine; the
   * previous registration's cleanup then no longer removes anything
   * (identity-guarded), though it still emits the change event.
   *
   * Subscribers learn about changes via the event and re-read state with
   * {@link listSearchEngines} — registration order therefore does not
   * matter: a subscriber that arrives late sees current engines on its
   * first list read.
   *
   * @returns the disposer that unregisters the engine.
   */
  register(searchEngine: SearchEngine): () => void {
    const store = this.searchEngines
    const emitChanged = (): void => { this.emitRegistryChanged() }
    const dispose = this.ctx.effect(function* () {
      store.set(searchEngine.search_engine_id, searchEngine)
      emitChanged()
      yield () => {
        if (store.get(searchEngine.search_engine_id) === searchEngine) {
          store.delete(searchEngine.search_engine_id)
        }
        emitChanged()
      }
    }, 'search-engine-registry.register()')
    // ctx.effect's disposer returns Promise<void>; our disposer API is
    // synchronous fire-and-forget — discard the (always-resolved) promise.
    return () => void dispose()
  }

  /** List every currently registered search engine, in registration order. */
  listSearchEngines(): readonly SearchEngine[] {
    return [...this.searchEngines.values()]
  }

  /** Emit `search-engine/registry-changed`, containing each listener's failure so none vetoes the mutation. */
  private emitRegistryChanged(): void {
    for (const listener of this.ctx.events.dispatch('emit', ['search-engine/registry-changed'])) {
      try {
        const returned: unknown = listener()
        void Promise.resolve(returned).catch((error: unknown) => { this.warnListenerFailure(error) })
      } catch (error: unknown) {
        this.warnListenerFailure(error)
      }
    }
  }

  private warnListenerFailure(error: unknown): void {
    try {
      this.ctx.logger.error(
        `dsh-search-corpus: "search-engine/registry-changed" listener failed: ${formatErrorChain(error)}`,
      )
    } catch {
      // Logging must not break the caller either.
    }
  }

  /** Look up a search engine by stable id. Returns the SearchEngine; instantiation
   * of the CorpusSearcher (via create(path_to_corpus)) is the caller's responsibility. */
  getSearchEngine(search_engine_id: string): SearchEngine {
    const searchEngine = this.searchEngines.get(search_engine_id)
    if (!searchEngine) {
      throw new SearchEngineNotFoundError(search_engine_id, [...this.searchEngines.keys()])
    }
    return searchEngine
  }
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

/**
 * A single search hit, in coordinates usable directly with the harness `read`
 * tool: `read(path, { offset: start_line, limit: end_line - start_line + 1 })`.
 */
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

export abstract class CorpusSearcher {
  /** Path to the corpus root this CorpusSearcher searches. */
  abstract readonly path_to_corpus: string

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
  abstract search(
    input: SearchRequest,
    opts: { limit?: number; signal: AbortSignal },
  ): Promise<SearchResult>;
}