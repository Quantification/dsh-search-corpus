/**
 * Unit-level test for `dsh-search-corpus` without LLM and without Cordis.
 *
 * Calls `createSearchCorpusTool` directly with mock CorpusSearchers, then
 * drives `tool.execute()` as the DSH executor would. Error cases assert
 * machine-routable identity (`name`/`code`/`cause`) — never message text,
 * per DSH's "route on code, never parse message" rule.
 *
 * Run from the bundle root after building:
 *   npm run build --workspaces --if-present   # compiles src/ -> lib/
 *   node test/search-corpus-unit.mjs
 */

import assert from 'node:assert/strict'
import { createSearchCorpusTool } from '../lib/manager/toolDefinitionFactory.js'
import { ToolArgsError } from '@deepseek-ai/dsh-tools'

// ===========================================================================
// Mock CorpusSearcher with a pluggable search implementation
// ===========================================================================
// Structural match to the CorpusSearcher interface (the seam exports a type,
// not a runtime class), so no `extends` here.

class MockCorpusSearcher {
  path_to_corpus = '/mock/corpus'

  constructor(searchImpl) {
    this.searchImpl = searchImpl
  }

  async search(input, opts) {
    return this.searchImpl(input, opts)
  }
}

const HIT = [{
  path: '/mock/corpus/stub.md',
  context: { kind: 'section', label: 'Stub', start_line: 1, end_line: 1 },
  start_line: 1,
  end_line: 1,
  snippet: '# Stub',
}]

function makeTool(searchImpl) {
  return createSearchCorpusTool(new MockCorpusSearcher(searchImpl), {
    name: 'search_corpus',
    description: 'Search the documentation corpus',
  })
}

// ===========================================================================
// Minimal ToolRunContext for direct tool invocation
// ===========================================================================

function mockExec(query, signal = new AbortController().signal) {
  return {
    callId: 'test-call-1',
    rootCallId: 'test-call-1',
    name: 'search_corpus',
    arguments: { query },
    signal,
    agent: undefined,
    toolSet: undefined,
    parent: undefined,
    token: Symbol('test-token'),
    deferContext: () => {},
    concludeTurn: () => {},
  }
}

// ===========================================================================
// Tests
// ===========================================================================

async function happyPath() {
  const tool = makeTool(async (input) => {
    if (typeof input.query !== 'string' || input.query.trim() === '') {
      throw new ToolArgsError(['Search query must be non-empty after trimming'])
    }
    return HIT
  })

  const result = await tool.execute({ query: 'stub corpus' }, mockExec('stub corpus'))

  assert.strictEqual(tool.name, 'search_corpus')
  assert.ok(Array.isArray(result) && result.length === 1)
  assert.deepStrictEqual(result[0].context, { kind: 'section', label: 'Stub', start_line: 1, end_line: 1 })
  console.log('Happy path: PASSED')
}

async function uncodedFailureIsWrapped() {
  const boom = new Error('boom-plain')
  const tool = makeTool(async () => { throw boom })

  await assert.rejects(
    () => tool.execute({ query: 'x' }, mockExec('x')),
    (err) => {
      assert.strictEqual(err.name, 'SearchCorpusError')
      assert.strictEqual(err.code, 'SEARCH_FAILED')
      assert.strictEqual(err.cause, boom, 'original error must be preserved as cause')
      return true
    },
  )
  console.log('Uncoded failure wrapping (code + cause): PASSED')
}

async function codedFailurePassesThrough() {
  const argsError = new ToolArgsError(['Search query must be non-empty after trimming'])
  const tool = makeTool(async () => { throw argsError })

  await assert.rejects(
    () => tool.execute({ query: '   ' }, mockExec('   ')),
    (err) => {
      assert.strictEqual(err, argsError, 'ToolArgsError must propagate unchanged')
      assert.strictEqual(err.code, 'INVALID_ARGS')
      return true
    },
  )
  console.log('ToolArgsError passthrough: PASSED')
}

async function abortPassesThrough() {
  const controller = new AbortController()
  const reason = new Error('stop-now')
  controller.abort(reason)
  const tool = makeTool(async (_input, opts) => {
    opts.signal.throwIfAborted()
    return HIT
  })

  await assert.rejects(
    () => tool.execute({ query: 'x' }, mockExec('x', controller.signal)),
    (err) => {
      assert.strictEqual(err, reason, 'abort reason must propagate unchanged (never wrapped)')
      return true
    },
  )
  console.log('Abort passthrough: PASSED')
}

// ===========================================================================
// Run
// ===========================================================================

async function main() {
  await happyPath()
  await uncodedFailureIsWrapped()
  await codedFailurePassesThrough()
  await abortPassesThrough()
  console.log('All tests passed.')
}

main().catch((err) => {
  console.error('Test failed:', err)
  process.exit(1)
})
