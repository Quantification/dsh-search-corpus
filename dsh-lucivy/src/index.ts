import { LucivySearchService } from './lucivy-search-service.js'

export const name = 'dsh-lucivy'
export const inject = []

/**
 * Register the `corpus-search-engine` Cordis search service.
 *
 * Constructing `LucivySearchService` registers it as Cordis service
 * `corpus-search-engine` through the inherited `Service` constructor
 * (auto-removed with the owning fiber). The engine plugin knows no tool names;
 * consumers discover the service through the Cordis context and call its
 * `search` method directly.
 *
 * @param ctx - the Cordis context to register the service in.
 */
export function apply(ctx: any): void {
  new LucivySearchService(ctx)
}
