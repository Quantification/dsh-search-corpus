import { LucivyCorpusSearcher } from './lucivy-corpus-searcher.js'
import { SearchEngine, CorpusSearcher, IndexBuildResult, SearchEngineRegistry } from '@quantification/dsh-search'
import { type Context } from '@deepseek-ai/cordis'
import { assertCorpusDirectory, buildIndex, defaultIndexPath, indexExists, readIndexCreationTime, type BundleLogger } from './indexing.js'

export const name = 'dsh-lucivy'
export const inject = ['search-engine-registry', 'dsh-search-webui-ready']

declare module '@deepseek-ai/cordis' {
  interface Context {
    'search-engine-registry': SearchEngineRegistry
  }
}

/**
 * Lucivy search engine. Owns the index lifecycle: `build_index`
 * validates/reuses/builds the on-disk index and returns its path, creation
 * timestamp, and diagnostic; `create` ensures the index exists before
 * constructing the CorpusSearcher instance.
 */
class LucivySearchEngine implements SearchEngine {
  readonly search_engine_id = 'lucivy'
  readonly name = 'Lucivy'
  readonly description = 'Lucivy search engine adapter for @quantification/dsh-search-corpus package bundle'

  /** Known indexes: path_to_corpus → { path_to_index, build_timestamp } */
  private readonly indexes = new Map<string, { path_to_index: string; build_timestamp: string }>()

  constructor(private readonly logger: BundleLogger) {}

  /** Build (or reuse) the search index for `path_to_corpus`. */
  build_index(path_to_corpus: string): IndexBuildResult {
    // Validate even on the reuse paths below: a stale cached index must
    // never mask a corpus path that is missing or not a directory.
    assertCorpusDirectory(path_to_corpus)
    const indexPath = defaultIndexPath(path_to_corpus)

    // Reuse from in-memory map (preserves original build_timestamp)
    const cached = this.indexes.get(path_to_corpus)
    if (cached) {
      return {
        path_to_index: cached.path_to_index,
        build_timestamp: cached.build_timestamp,
        diagnostic_msg: `created ${cached.build_timestamp} ${this.search_engine_id} index for ${path_to_corpus}`,
      }
    }

    // Reuse from disk if index already exists (read creation time from meta file)
    if (indexExists(indexPath)) {
      const build_timestamp = readIndexCreationTime(indexPath)
      this.logger.info(
        `dsh-search-corpus: reusing existing lucivy index at "${indexPath}" for "${path_to_corpus}" (created ${build_timestamp})`,
      )
      this.indexes.set(path_to_corpus, { path_to_index: indexPath, build_timestamp })
      return {
        path_to_index: indexPath,
        build_timestamp,
        diagnostic_msg: `created ${build_timestamp} ${this.search_engine_id} index for ${path_to_corpus}`,
      }
    }

    // Build new. Failures throw coded LucivyErrors (SEARCH_CORPUS_NOT_FOUND /
    // SEARCH_INDEX_BUILD_FAILED) — build_index has no failure-result form;
    // see the SearchEngine contract in @quantification/dsh-search.
    // Close the just-built handle: this method discards it (create()
    // reopens via the searcher), and leaving it open leaks the lucivy
    // writer lock — the next open then fails LockBusy and used to be
    // misread as a corrupt index, triggering a delete-and-rebuild.
    buildIndex(path_to_corpus, indexPath, this.logger).index.close()
    const build_timestamp = readIndexCreationTime(indexPath)
    this.indexes.set(path_to_corpus, { path_to_index: indexPath, build_timestamp })
    return {
      path_to_index: indexPath,
      build_timestamp,
      diagnostic_msg: `created ${build_timestamp} ${this.search_engine_id} index for ${path_to_corpus}`,
    }
  }

  /** Create a CorpusSearcher instance; the index is ensured to exist first. */
  create(path_to_corpus: string): CorpusSearcher {
    this.build_index(path_to_corpus)
    const indexPath = defaultIndexPath(path_to_corpus)
    return new LucivyCorpusSearcher(path_to_corpus, { indexPath, logger: this.logger })
  }
}

/**
 * Register the `lucivy` search engine with the SearchEngineRegistry.
 *
 * dsh-search creates the `search-engine-registry` service at mount; this plugin
 * injects it and registers its search engine so consumers can discover and
 * instantiate the Lucivy search engine.
 *
 * @param ctx - the Cordis context to register the search engine in.
 */
export function apply(ctx: Context): void {
  const registry = ctx['search-engine-registry']
  const logger = ctx.logger('dsh-search-corpus.lucivy')
  registry.register(new LucivySearchEngine(logger))
}
