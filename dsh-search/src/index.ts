import { Service, type Context } from '@deepseek-ai/cordis'
import { HarnessError } from '@deepseek-ai/dsh-error'
import { formatErrorChain, registerBundleLogExporter } from './logging.js'
import type { SearchEngine } from './seam.js'

export { formatErrorChain, registerBundleLogExporter, BUNDLE_LOG_PREFIX } from './logging.js'

/** Contract types shared by search-engine providers and consumers. */
export * from './seam.js'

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

