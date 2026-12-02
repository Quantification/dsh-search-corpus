/**
 * End-to-end test for `dsh-search-corpus` without LLM.
 *
 * This demonstrates how to test the `search_corpus` agent tool by initiating
 * the registered tool invocation directly, as if it were an agent's call.
 *
 * Two approaches are shown:
 *
 * 1. Unit-level: call `createSearchCorpusTool` directly with a mock engine.
 *    Tests the tool's execute path (schema, args, error mapping) without
 *    Cordis at all.
 *
 * 2. End-to-end (Cordis): mirror the real plugin chain —
 *    dsh-search-registry → dsh-lucivy → dsh-search-manager — then invoke the
 *    registered tool through `tool.execute()` directly, bypassing the LLM.
 *    This is how DSH natively tests agent tools (see Cordis tutorial
 *    "7. Into the harness": register via `ctx.tools.register()`, drive a call
 *    through `ctx.tools.execute()` or `tool.execute()` without a model).
 */

import { Context } from '@deepseek-ai/cordis'
import { SearchEngine, SearchEngineRegistry } from '../dsh-search/lib/index.js'
import { createSearchCorpusTool } from '../dsh-search-manager/lib/toolDefinitionFactory.js'

// ===========================================================================
// 1. Mock SearchEngine (stand-in for dsh-lucivy's LucivySearchService)
// ===========================================================================

class MockSearchEngine extends SearchEngine {
  get search_engine_id() { return 'mock-lucivy' }
  get name() { return 'Mock Lucivy' }
  get version() { return '0.1.0-test' }

  async search(input, _opts) {
    if (input.query.trim() === '') {
      throw new Error('query must be non-empty')
    }
    return [{
      path: '/home/alex/Work/TestPython/dsh-search-corpus/dsh-lucivy/tmp/stub/corpus-stub.md',
      heading: 'DSH Stub Corpus',
      start_line: 1,
      end_line: 1,
      snippet: '# DSH Stub Corpus',
    }]
  }
}

// ===========================================================================
// 2. Minimal ToolRunContext for direct tool invocation
//
// The tool body only reads `exec.signal`. A standalone test can supply a
// minimal context; the real DSH executor fills in callId, token, agent, etc.
// ===========================================================================

function mockExec(query) {
  return {
    callId: 'test-call-1',
    rootCallId: 'test-call-1',
    name: 'search_corpus',
    arguments: { query },
    signal: new AbortController().signal,
    agent: undefined,
    toolSet: undefined,
    parent: undefined,
    token: Symbol('test-token'),
    deferContext: () => {},
    concludeTurn: () => {},
  }
}

// ===========================================================================
// 3. Unit-level: call createSearchCorpusTool directly
// ===========================================================================

async function unitLevelTest() {
  console.log('=== Unit-level test: createSearchCorpusTool directly ===')

  const engine = new MockSearchEngine()
  const tool = createSearchCorpusTool(engine, {
    name: 'search_corpus',
    description: 'Search the documentation corpus',
  })

  // Call execute() directly — this is what the DSH executor would do.
  const result = await tool.execute({ query: 'stub corpus' }, mockExec('stub corpus'))

  console.log('Tool name:', tool.name)
  console.log('Result:', JSON.stringify(result, null, 2))
  console.log('Unit-level test: PASSED\n')
}

// ===========================================================================
// 4. End-to-end: Cordis plugin chain
// ===========================================================================

async function endToEndTest() {
  console.log('=== End-to-end test: Cordis plugin chain ===')

  // Create a root Cordis context (the same mechanism DSH uses at runtime).
  const ctx = new Context()

  // --- Provide the `tools` and `systemPrompt` services that
  //     dsh-search-manager declares in `inject: ['tools', 'systemPrompt', ...]` ---
  //
  // In production these come from @deepseek-ai/dsh-tools and
  // @deepseek-ai/dsh-system-prompt. For a standalone test we install minimal
  // stand-ins so the plugin's apply() can be called directly.

  const systemPrompt = {
    section(_config) {
      // No-op for the test; production adds a system-prompt section.
    },
  }

  const registeredTools = new Map()
  const tools = {
    register(definition) {
      registeredTools.set(definition.name, definition)
      return () => registeredTools.delete(definition.name)
    },
  }

  // --- Step 1: Create and provide the SearchEngineRegistry service ---
  // This is what `dsh-search`'s `apply()` does (plugin id `dsh-search-registry`).
  // `new SearchEngineRegistry(ctx)` calls `super(ctx, 'search-engine-registry')`,
  // which registers via `ctx.reflect.provide(...)`. In a standalone test we
  // also expose it as a plain property so the manager can read it.
  const registry = new SearchEngineRegistry(ctx)
  ctx['search-engine-registry'] = registry

  // --- Step 2: Register the Lucivy factory ---
  // This is what `dsh-lucivy`'s `apply()` does (plugin id `dsh-lucivy`).
  // Use the real LucivySearchService so the test is truly end-to-end.
  const { LucivySearchService } = await import('../dsh-lucivy/lib/lucivy-search-service.js')
  const lucivyFactory = {
    search_engine_id: 'lucivy',
    name: 'Lucivy',
    description: 'Stub Lucivy-backed search engine for @quantification/dsh-search',
    create: (_ctx) => new LucivySearchService(_ctx),
  }
  registry.register(lucivyFactory)

  // --- Step 3: Call dsh-search-manager's apply() ---
  // This is what `dsh-search-manager`'s `apply()` does (plugin id
  // `dsh-search-manager`). It injects `tools`, `systemPrompt`,
  // `search-engine-registry` and registers `search_corpus` via
  // `ctx.tools.register()`.
  const { apply: applySearchManager } = await import('../dsh-search-manager/lib/index.js')

  const managerCtx = Object.create(ctx)
  managerCtx.tools = tools
  managerCtx.systemPrompt = systemPrompt
  managerCtx['search-engine-registry'] = registry

  applySearchManager(managerCtx)

  // --- Step 4: Retrieve the registered tool ---
  const toolDef = registeredTools.get('search_corpus')
  if (!toolDef) {
    throw new Error('search_corpus tool was not registered')
  }

  console.log('Tool registered:', toolDef.name)
  console.log('Tool description present:', typeof toolDef.description === 'string')

  // --- Step 5: Call tool.execute() directly, as an agent's call would ---
  const result = await toolDef.execute(
    { query: 'corpus stub' },
    mockExec('corpus stub'),
  )

  console.log('Tool result:', JSON.stringify(result, null, 2))
  console.log('End-to-end test: PASSED\n')
}

// ===========================================================================
// 5. Run both
// ===========================================================================

async function main() {
  await unitLevelTest()
  await endToEndTest()
  console.log('All tests passed.')
}

main().catch((err) => {
  console.error('Test failed:', err)
  process.exit(1)
})
