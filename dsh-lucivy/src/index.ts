import { LucivyCorpusSearcher } from './lucivy-corpus-searcher.js'
import {
  SearchEngine,
  CorpusSearcher,
  IndexBuildResult,
  SearchEngineRegistry,
} from '@quantification/dsh-search'
import { type Context, type Volatile } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import {
  assertCorpusDirectory,
  buildIndex,
  defaultIndexPath,
  indexExists,
  readIndexCreationTime,
  DEFAULT_INDEXES_DIR,
  type BundleLogger,
} from './indexing.js'
import { LucivyError } from './errors.js'

/** Stable Cordis plugin identity. Matches the bundle row id in dsh-lucivy/cordis.patch.yml. */
export const name = 'dsh-lucivy'
/** DSH services this plugin requires before it can mount. */
export const inject = ['search-engine-registry']

declare module '@deepseek-ai/cordis' {
  interface Context {
    'search-engine-registry': SearchEngineRegistry
  }
}

/**
 * The lucivy plugin's own config: a single editable `indexes_dir` field.
 *
 * It is volatile so DSH's settings service exposes it as a live form and
 * the client card can mutate `['indexes_dir']` paths. The engine reads
 * `config.indexes_dir.get()` at every index-path computation time, so edits
 * apply without reload.
 */
export interface Config {
  indexes_dir: Volatile<string>
}

export const Config = z.object({
  indexes_dir: z.string().default(DEFAULT_INDEXES_DIR).volatile(),
})

/**
 * Lucivy search engine. Owns the index lifecycle: `build_index`
 * validates/reuses/builds the on-disk index and returns its path, creation
 * timestamp, and diagnostic; `create` ensures the index exists before
 * constructing the CorpusSearcher instance.
 *
 * `indexes_dir` is read from live config at each index-path computation, so
 * a card edit takes effect on the next build/create without a reload.
 */
class LucivySearchEngine implements SearchEngine {
  readonly search_engine_id = 'lucivy'
  readonly name = 'Lucivy'
  readonly description = 'Lucivy search engine adapter for @quantification/dsh-lucivy'

  /** Known indexes: path_to_corpus → { path_to_index, build_timestamp } */
  private readonly indexes = new Map<string, { path_to_index: string; build_timestamp: string }>()

  constructor(private readonly logger: BundleLogger, private readonly config: Config) {}

  /** Build (or reuse) the search index for `path_to_corpus`. */
  build_index(path_to_corpus: string): IndexBuildResult {
    // Validate even on the reuse paths below: a stale cached index must
    // never mask a corpus path that is missing or not a directory.
    assertCorpusDirectory(path_to_corpus)
    const indexPath = defaultIndexPath(path_to_corpus, this.config.indexes_dir.get())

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
    const indexPath = defaultIndexPath(path_to_corpus, this.config.indexes_dir.get())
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
 * @param config - the live config; `config.indexes_dir` is the editable indexes base dir.
 */
export function apply(ctx: Context, config: Config): void {
  const registry = ctx['search-engine-registry']
  const logger = ctx.logger('dsh-search-corpus.lucivy')
  registry.register(new LucivySearchEngine(logger, config))
}
