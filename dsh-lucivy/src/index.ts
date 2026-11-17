import { LucivySearchService } from './lucivy-search-service.js'

export const name = 'dsh-lucivy'
export const inject = []

/**
 * Register the `dsh-lucivy` Cordis search service.
 *
 * Creates a `LucivySearchService` instance and registers it as Cordis service
 * `dsh-lucivy`. The engine plugin knows no tool names; consumers discover the
 * service through the Cordis context and call its `search` method directly.
 *
 * @param ctx - the Cordis context to register the service in.
 */
export function apply(ctx: any): void {
  const service = new LucivySearchService(ctx)
  ctx.reflect.provide('dsh-lucivy', service)
}
