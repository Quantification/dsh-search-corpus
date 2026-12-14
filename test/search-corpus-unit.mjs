/**
 * Unit-level test for `dsh-search-corpus` without LLM and without Cordis.
 *
 * Calls `createSearchCorpusTool` directly with a mock SearchEngine, then drives
 * `tool.execute()` as the DSH executor would. Tests the tool's execute path
 * (schema, args, error mapping) standalone.
 *
 * Run from the bundle root after building:
 *   npm run build --workspaces --if-present   # compiles src/ -> lib/
 *   node test/search-corpus-unit.mjs
 */

import assert from 'node:assert/strict'
import { SearchEngine } from '../dsh-search/lib/index.js'
import { createSearchCorpusTool } from '../dsh-search-manager/lib/toolDefinitionFactory.js'

// ===========================================================================
// 1. Mock SearchEngine (stand-in for dsh-lucivy's LucivySearchEngine)
// ===========================================================================

class MockSearchEngine extends SearchEngine {
  path_to_corpus = '/mock/corpus'

  build_index() {
    return ""
  }

  async search(input) {
    if (typeof input.query !== 'string' || input.query.trim() === '') {
      throw new Error('query must be non-empty')
    }
    return [{
      path: '/mock/corpus/stub.md',
      heading: 'Stub',
      start_line: 1,
      end_line: 1,
      snippet: '# Stub',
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
// 3. Unit-level: createSearchCorpusTool directly
// ===========================================================================

async function unitLevelTest() {
  console.log('=== Unit-level test: createSearchCorpusTool directly ===')

  const engine = new MockSearchEngine()
  const tool = createSearchCorpusTool(engine, {
    name: 'search_corpus',
    description: 'Search the documentation corpus',
  })

  const result = await tool.execute({ query: 'stub corpus' }, mockExec('stub corpus'))

  assert.strictEqual(tool.name, 'search_corpus')
  assert.ok(Array.isArray(result) && result.length === 1)
  assert.strictEqual(result[0].heading, 'Stub')
  console.log('Result:', JSON.stringify(result, null, 2))
  console.log('Unit-level test: PASSED\n')
}

// ===========================================================================
// 4. Run
// ===========================================================================

async function main() {
  await unitLevelTest()
  console.log('All tests passed.')
}

main().catch((err) => {
  console.error('Test failed:', err)
  process.exit(1)
})
