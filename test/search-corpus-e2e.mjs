/**
 * End-to-end test for `dsh-search-corpus` without LLM.
 *
 * Mirrors the real Cordis plugin chain (registry -> provider -> manager -> webui
 * toggle) and drives `search_corpus` through `tool.execute()` directly, as an
 * agent's call would be driven, bypassing the LLM.
 *
 * For the Cordis-free unit test of `createSearchCorpusTool`, see
 * `test/search-corpus-unit.mjs`.
 *
 * Run from the bundle root after building:
 *   npm run build --workspaces --if-present   # compiles src/ -> lib/
 *   npm test                                   # node test/search-corpus-e2e.mjs
 */

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { Context } from '@deepseek-ai/cordis'
import { SearchEngineRegistry } from '../dsh-search/lib/index.js'
import { apply as applySearchManager, register_tool } from '../dsh-search-manager/lib/index.js'
import { apply as applyLucivy } from '../dsh-lucivy/lib/index.js'

// Stub corpus path, resolved the same way LucivySearchEngine resolves it
// (relative to dsh-lucivy/lib/lucivy-search-engine.js).
const STUB_PATH = new URL('../dsh-lucivy/tmp/stub/corpus-stub.md', import.meta.url).pathname
const rawLines = readFileSync(STUB_PATH, 'utf-8').split('\n')
if (rawLines.length > 0 && rawLines[rawLines.length - 1] === '') rawLines.pop()

function rawSnippet(start_line, end_line) {
  return rawLines.slice(start_line - 1, end_line).join('\n')
}

// ===========================================================================
// 2. Minimal ToolRunContext for direct tool invocation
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

// ===========================================================================
// 4. End-to-end: real Cordis plugin chain
//
// Mirrors production mounting order:
//   dsh-search (registry service) -> dsh-search-manager (binds ctx)
//   -> dsh-search-webui (subscribes to factory registrations, provides ready)
//   -> dsh-lucivy (registers its factory; webui handler calls register_tool)
// ===========================================================================

async function endToEndTest() {
  console.log('=== End-to-end test: Cordis plugin chain ===')

  const ctx = new Context()

  // dsh-search plugin role: provide SearchEngineRegistry as 'search-engine-registry'.
  // new SearchEngineRegistry(ctx) calls ctx.reflect.provide('search-engine-registry', ...);
  // we also expose it as a plain property because dsh-lucivy.apply() reads
  // ctx['search-engine-registry'] directly.
  const registry = new SearchEngineRegistry(ctx)
  ctx['search-engine-registry'] = registry

  // dsh-search-manager plugin role: injects ['tools', 'systemPrompt', 'search-engine-registry'].
  // Its apply() only binds the context and signals 'dsh-search-manager-ready';
  // tool registration is delegated to register_tool() (webui-driven).
  const registeredTools = new Map()
  const systemPrompt = {
    section: () => () => {}, // no-op disposer; the test never unregisters
  }
  const tools = {
    register(definition) {
      registeredTools.set(definition.name, definition)
      return () => registeredTools.delete(definition.name)
    },
  }

  const managerCtx = Object.create(ctx)
  managerCtx.tools = tools
  managerCtx.systemPrompt = systemPrompt
  managerCtx['search-engine-registry'] = registry

  applySearchManager(managerCtx) // binds pluginCtx (write-once)

  // dsh-search-webui role: per-tool settings; the "register tool" toggle for
  // search_corpus is on, wired to the 'lucivy' engine.
  const toolSettings = [{
    tool_name: 'search_corpus',
    tool_description: 'Search the documentation corpus',
    tool_system_prompt_section: 'Use search_corpus to locate relevant sections.',
    tool_system_prompt_section_order: 3000,
    search_engine_id: 'lucivy',
    path_to_corpus: 'dsh-lucivy/tmp/stub/corpus-stub.md',
    registrationToggle: true,
    registrationDiagnostic: '',
  }]

  // Mirror dsh-search-webui: subscribe to factory registrations, then signal
  // 'dsh-search-webui-ready'. Providers (dsh-lucivy) are gated on this service,
  // so no factory can register before this handler is set.
  registry.setOnSearchEngineRegistrationHandler((factory) => {
    for (const tool of toolSettings) {
      if (!tool.registrationToggle) continue
      if (tool.search_engine_id !== factory.search_engine_id) continue
      const diagnostic = register_tool(tool) // pluginCtx bound by applySearchManager above
      console.log('Webui handler registration diagnostic:', diagnostic)
    }
  })

  // Readiness gate dsh-lucivy is injected on.
  ctx.reflect.provide('dsh-search-webui-ready', true)

  // dsh-lucivy plugin role: register the 'lucivy' SearchEngineFactory.
  // The registration handler above fires synchronously and registers search_corpus.
  applyLucivy(ctx)

  const toolDef = registeredTools.get('search_corpus')
  assert.ok(toolDef, 'search_corpus tool was not registered')
  assert.strictEqual(toolDef.name, 'search_corpus')
  console.log('Tool registered:', toolDef.name)

  // --- Invoke the registered tool exactly as the DSH executor would ---
  const result = await toolDef.execute({ query: 'corpus' }, mockExec('corpus'))

  assert.ok(Array.isArray(result) && result.length > 0, 'expected at least one hit')

  const seen = new Set()
  for (const hit of result) {
    assert.strictEqual(typeof hit.path, 'string')
    assert.strictEqual(typeof hit.heading, 'string')
    assert.ok(Number.isInteger(hit.start_line) && hit.start_line >= 1)
    assert.ok(Number.isInteger(hit.end_line) && hit.end_line >= hit.start_line)
    assert.strictEqual(typeof hit.snippet, 'string')
    // Snippet MUST be a verbatim substring of raw[start_line..end_line].
    assert.strictEqual(hit.snippet, rawSnippet(hit.start_line, hit.end_line))
    const key = `${hit.path}|${hit.heading}`
    assert.ok(!seen.has(key), `duplicate (path, heading): ${key}`)
    seen.add(key)
  }

  // First hit is the H1 of the stub corpus (single-line hit at line 1).
  assert.strictEqual(result[0].path, STUB_PATH)
  assert.strictEqual(result[0].heading, 'DSH Stub Corpus')
  assert.strictEqual(result[0].start_line, 1)
  assert.strictEqual(result[0].end_line, 1)

  // Empty query must be rejected by the engine, propagated through execute().
  await assert.rejects(
    () => toolDef.execute({ query: '   ' }, mockExec('   ')),
    /non-empty/
  )

  console.log('Tool result:', JSON.stringify(result, null, 2))
  console.log('End-to-end test: PASSED\n')
}

// ===========================================================================
// 5. Run
// ===========================================================================

async function main() {
  await endToEndTest()
  console.log('All tests passed.')
}

main().catch((err) => {
  console.error('Test failed:', err)
  process.exit(1)
})
