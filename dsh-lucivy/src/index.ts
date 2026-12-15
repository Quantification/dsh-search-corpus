import { LucivySearchEngine } from './lucivy-search-engine.js'
import { SearchEngineFactory, SearchEngine, IndexBuildResult, SEFactoriesRegistry } from '@quantification/dsh-search'
import { type Context } from '@deepseek-ai/cordis'

export const name = 'dsh-lucivy'
export const inject = ['search-engine-registry', 'dsh-search-webui-ready']

declare module '@deepseek-ai/cordis' {
  interface Context {
    'search-engine-registry': SEFactoriesRegistry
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
  const factory: SearchEngineFactory = {
    search_engine_id: 'lucivy',
    name: 'Lucivy',
    description: 'Lucivy search engine adapter for @quantification/dsh-search-corpus package bundle',
    create: (path_to_corpus: string): SearchEngine => new LucivySearchEngine(path_to_corpus),
    build_index: (path_to_corpus: string): IndexBuildResult => ({
      path_to_index: `${path_to_corpus}/.index/lucivy`,
      build_timestamp: new Date().toISOString(),
      diagnostic_msg: 'Index build stub: no index artifacts produced.',
    }),
  }
  registry.register(factory)
}
