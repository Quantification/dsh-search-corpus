import { Service, type Context } from '@deepseek-ai/cordis'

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
  new SEFactoriesRegistry(ctx);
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
 *  - Invalid queries (empty or whitespace-only after trimming) MUST throw;
 *    the consumer maps the throw into a `ToolArgsError` (INVALID_ARGS).
 *    This is distinct from "no matches", which returns `[]`.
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
 * Settings for one agent-facing corpus-search tool, used by dsh-search-manager's
 * public `register_tool()` to compose and register a tool via `ctx.tools.register()`.
 *
 * Populated from dsh-search-webui-managed settings (`Config.tools` entries) and
 * passed as a single options-object argument to `register_tool()`.
 */
export interface ToolSetting {
  /** Stable tool name, e.g. `search_corpus`. */
  tool_name: string
  /** Human-readable description sent to the model. */
  tool_description: string
  /** Text of the `tool:<tool_name>` system-prompt section. */
  tool_system_prompt_section: string
  /** Sort position (ascending) of the `tool:<tool_name>` system-prompt section within the concatenated system prompt; ties are broken by code-unit name order. Defaults to 3000 (the tool-guidance band). DSH allocations place harness identity at -1000, deployment persona at 0, and tool guidance spanning 1000–2800 for local and higher-level tools, with final-output obligations occupying bands like 9000 and above. */
  tool_system_prompt_section_order: number
  /** SearchEngineFactory identifier this tool is wired to (e.g. `lucivy`). */
  search_engine_id: string
  /** Path to the corpus root this engine searches. */
  path_to_corpus: string
  /** Whether the "register tool" toggle is on for this tool. */
  registrationToggle: boolean
  /** Last registration diagnostic string for this tool. */
  registrationDiagnostic: string
  /** Whether the search index for this tool's corpus exists. */
  indexToggle: boolean
  /** Human-readable index status; when index exists, must contain "created ${creation_datetime}". */
  indexDiagnostic: string
}

/**
 *  Abstracts away search engine implementation and adapts its API to the one used in this bundle. Owns indexing machinery.
 *  
 * Creates a {@link SearchEngine} instance bound to a Cordis context and to a specific texts corpus directory (uses index behind the scene).
 *
 * Consumers can discover and
 * instantiate search engines without depending on their concrete classes.
 */
export interface SearchEngineFactory {
  /** Stable identifier of this SearchEngine provider in SearchEngineRegistry. */
  readonly search_engine_id: string

  /** Human-readable provider name displayed in the WebUI. */
  readonly name: string

  /** Optional human-readable description of the provider. */
  readonly description?: string

  /** Create a SearchEngine instance. */
  create(path_to_corpus: string): SearchEngine

  /**
   * Build (or rebuild) the search index for `path_to_corpus`.
   *
   * @param path_to_corpus - path to the corpus root this engine searches.
   * @returns `IndexBuildResult` describing the built index location, creation
   *          timestamp, and a human-readable diagnostic. The method returns a
   *          result in both success and failure cases and does not throw for
   *          index-build failures.
   */
  build_index(path_to_corpus: string): IndexBuildResult
}

/**
 * Result of `SearchEngineFactory.build_index`.
 */
export interface IndexBuildResult {
  /** Absolute path to the built index directory or artifact. */
  path_to_index: string
  /** Index creation timestamp (ISO-8601). */
  build_timestamp: string
  /** Human-readable diagnostic; on success contains "created ${creation_datetime}". On failure describes the error. */
  diagnostic_msg: string
}

/**
 * Cordis service that collects SearchEngineFactory registrations from providers.
 *
 * Providers register their factory during `apply(ctx)`; consumers inject this
 * service to discover available engines and instantiate them.
 */
export class SEFactoriesRegistry extends Service {
  private readonly factories = new Map<string, SearchEngineFactory>()
  private onRegistrationHandler?: (factory: SearchEngineFactory) => void

  constructor(ctx: Context) {
    super(ctx, 'search-engine-registry')
  }

  /** Register a factory; returns a disposer that unregisters it. */
  register(factory: SearchEngineFactory): () => void {
    this.factories.set(factory.search_engine_id, factory)
    this.onRegistrationHandler?.(factory)
    return () => this.factories.delete(factory.search_engine_id)
  }

  /** Sets a callback invoked when a factory is registered via {@link register}. */
  setOnSEFRegistrationHandler(
    handler: (factory: SearchEngineFactory) => void,
  ): void {
    this.onRegistrationHandler = handler
  }

  /** Look up a factory by stable id. Returns the SearchEngineFactory; instantiation
   * of the SearchEngine (via create(path_to_corpus)) is the caller's responsibility. */
  getSEFactory(search_engine_id: string): SearchEngineFactory {
    const factory = this.factories.get(search_engine_id)
    if (!factory) {
      throw new Error(`No SearchEngineFactory registered with search_engine_id "${search_engine_id}"`)
    }
    return factory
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
 * headings, raw-line coordinates and `path` validation under the corpus
 * root. The consumer owns tool registration,
 * schema, system prompt, error mapping.
 */

export abstract class SearchEngine {
  /** Path to the corpus root this engine searches. */
  abstract readonly path_to_corpus: string

  /**
   * Execute a search against the configured corpus.
   *
   * @param input   the agent-supplied query; non-empty after trim.
   * @param opts.limit  optional result cap; the engine MAY apply its own
   *                    default (recommended: 20).
   * @param opts.signal required, readonly, caller-owned AbortSignal. The engine
   *                    must observe cancellation (never synthesize a fallback)
   *                    and must let any AbortError propagate unchanged so the
   *                    registry can classify ABORTED vs ABORTED_BEFORE_DISPATCH.
   * @returns hits in descending relevance order, deduped by `(path, heading)`,
   *          or `[]` when there are no matches.
   */
  abstract search(
    input: SearchRequest,
    opts: { limit?: number; signal: AbortSignal },
  ): Promise<SearchResult>;
}