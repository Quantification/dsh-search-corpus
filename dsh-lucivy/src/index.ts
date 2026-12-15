import { LucivySearchEngine } from './lucivy-search-engine.js'
import { SearchEngineFactory, SearchEngine, IndexBuildResult, SEFactoriesRegistry } from '@quantification/dsh-search'
import { type Context } from '@deepseek-ai/cordis'
import { buildIndex, defaultIndexPath, indexExists, readIndexCreationTime } from './indexing.js'

export const name = 'dsh-lucivy'
export const inject = ['search-engine-registry', 'dsh-search-webui-ready']

declare module '@deepseek-ai/cordis' {
  interface Context {
    'search-engine-registry': SEFactoriesRegistry
  }
}

/**
 * Lucivy search engine factory. Owns the index lifecycle: `build_index`
 * validates/reuses/builds the on-disk index and returns its path, creation
 * timestamp, and diagnostic; `create` ensures the index exists before
 * constructing the SearchEngine instance.
 */
class LucivySearchEngineFactory implements SearchEngineFactory {
  readonly search_engine_id = 'lucivy'
  readonly name = 'Lucivy'
  readonly description = 'Lucivy search engine adapter for @quantification/dsh-search-corpus package bundle'

  /** Known indexes: path_to_corpus → { path_to_index, build_timestamp } */
  private readonly indexes = new Map<string, { path_to_index: string; build_timestamp: string }>()

  /** Build (or reuse) the search index for `path_to_corpus`. */
  build_index(path_to_corpus: string): IndexBuildResult {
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
      this.indexes.set(path_to_corpus, { path_to_index: indexPath, build_timestamp })
      return {
        path_to_index: indexPath,
        build_timestamp,
        diagnostic_msg: `created ${build_timestamp} ${this.search_engine_id} index for ${path_to_corpus}`,
      }
    }

    // Build new (lucivy errors propagate as throws)
    buildIndex(path_to_corpus, indexPath)
    const build_timestamp = readIndexCreationTime(indexPath)
    this.indexes.set(path_to_corpus, { path_to_index: indexPath, build_timestamp })
    return {
      path_to_index: indexPath,
      build_timestamp,
      diagnostic_msg: `created ${build_timestamp} ${this.search_engine_id} index for ${path_to_corpus}`,
    }
  }

  /** Create a SearchEngine instance; the index is ensured to exist first. */
  create(path_to_corpus: string): SearchEngine {
    this.build_index(path_to_corpus)
    const indexPath = defaultIndexPath(path_to_corpus)
    return new LucivySearchEngine(path_to_corpus, { indexPath })
  }
}

/**
 * Register the `lucivy` search engine factory with the SearchEngineRegistry.
 *
 * dsh-search creates the `search-engine-registry` service at mount; this plugin
 * injects it and registers its factory so consumers can discover and instantiate
 * the Lucivy search engine.
 *
 * @param ctx - the Cordis context to register the factory in.
 */
export function apply(ctx: Context): void {
  const registry = ctx['search-engine-registry']
  registry.register(new LucivySearchEngineFactory())
}
