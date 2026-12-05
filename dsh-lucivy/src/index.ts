import { LucivySearchService } from './lucivy-search-service.js'
import { SearchEngineFactory, SearchEngine, SearchEngineRegistry } from '@quantification/dsh-search'
import { type Context } from '@deepseek-ai/cordis'

export const name = 'dsh-lucivy'
export const inject = ['search-engine-registry', 'dsh-search-manager-ready', 'dsh-search-webui-ready']

declare module '@deepseek-ai/cordis' {
  interface Context {
    'search-engine-registry': SearchEngineRegistry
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
    description: 'Stub Lucivy-backed search engine for @quantification/dsh-search',
    create: (ctx: Context): SearchEngine => new LucivySearchService(ctx),
  }
  registry.register(factory)
}
