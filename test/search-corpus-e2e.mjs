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
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { SearchEngineRegistry } from '../dsh-search/lib/index.js'
import { apply as applySearchManager } from '../lib/manager/index.js'
import { apply as applyLucivy } from '../lib/lucivy/index.js'
import { apply as applyWebui } from '../lib/webui/index.js'
import { LucivyCorpusSearcher } from '../lib/lucivy/lucivy-corpus-searcher.js'
import { buildIndex } from '../lib/lucivy/indexing.js'

// Stub corpus fixture (directory + the file the first hit must point at).
const STUB_DIR = new URL('../test/fixtures/stub-corpus/', import.meta.url).pathname
const STUB_PATH = `${STUB_DIR}corpus-stub.md`

// The lucivy index cache lives under `$HOME/.cache`. Sandboxed test runs
// may not write the real home directory, so point HOME at a temporary
// workspace-local directory for this process (removed in main()).
const TEST_HOME = mkdtempSync(join(new URL('../test/', import.meta.url).pathname, '.tmp-home-'))
process.env.HOME = TEST_HOME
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
//   -> dsh-search-webui (subscribes to SearchEngine registrations, provides ready)
//   -> dsh-lucivy (registers its SearchEngine; webui handler calls register_tool)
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
    path_to_corpus: STUB_DIR,
    registrationToggle: true,
    registrationDiagnostic: '',
    indexToggle: false,
    indexDiagnostic: 'absent',
  }]

  // dsh-search-webui role: per-tool settings; the "register tool" toggle for
  // search_corpus is on, wired to the 'lucivy' engine. Subscribes to factory
  // registrations and signals 'dsh-search-webui-ready' so dsh-lucivy (gated on
  // that service) cannot register its factory before the handler is set.
  const config = {
    tools: {
      get: () => toolSettings,
    },
  }
  applyWebui(ctx, config)

  // dsh-lucivy plugin role: register the 'lucivy' SearchEngine.
  // The webui registration handler above fires synchronously and registers
  // search_corpus via register_tool().
  applyLucivy(ctx)

  const toolDef = registeredTools.get('search_corpus')
  assert.ok(toolDef, 'search_corpus tool was not registered')
  assert.strictEqual(toolDef.name, 'search_corpus')
  console.log('Tool registered:', toolDef.name)

  // --- Invoke the registered tool exactly as the DSH executor would ---
  const result = await toolDef.execute({ query: 'corpus' }, mockExec('corpus'))

  assert.ok(Array.isArray(result) && result.length > 0, 'expected at least one hit')

  const seenSections = new Set()
  const keptSpans = []
  for (const hit of result) {
    assert.strictEqual(typeof hit.path, 'string')
    assert.ok(!('heading' in hit), 'hit must not expose legacy heading field')
    if (hit.context) {
      assert.strictEqual(hit.context.kind, 'section')
      assert.strictEqual(typeof hit.context.label, 'string')
      assert.ok(hit.context.start_line >= 1 && hit.context.start_line <= hit.start_line)
      assert.ok(hit.context.end_line >= hit.end_line && hit.context.end_line <= rawLines.length)
    }
    assert.ok(Number.isInteger(hit.start_line) && hit.start_line >= 1)
    assert.ok(Number.isInteger(hit.end_line) && hit.end_line >= hit.start_line)
    assert.strictEqual(typeof hit.snippet, 'string')
    // Snippet MUST be a verbatim substring of raw[start_line..end_line].
    assert.strictEqual(hit.snippet, rawSnippet(hit.start_line, hit.end_line))
    // Lucivy policy: no overlapping hits in a file, top hit per section.
    assert.ok(
      !keptSpans.some((s) => s.path === hit.path && hit.start_line <= s.end_line && s.start_line <= hit.end_line),
      `overlapping hit at line ${hit.start_line}`,
    )
    keptSpans.push({ path: hit.path, start_line: hit.start_line, end_line: hit.end_line })
    if (hit.context) {
      const key = `${hit.path}|${hit.context.start_line}`
      assert.ok(!seenSections.has(key), `duplicate section hit: ${key}`)
      seenSections.add(key)
    }
  }

  // First hit is the H1 of the stub corpus (single-line hit at line 1),
  // inside the H1 section, which spans the whole file (no heading of
  // same-or-higher level follows; subsections are included).
  assert.strictEqual(result[0].path, STUB_PATH)
  assert.deepStrictEqual(result[0].context, { kind: 'section', label: 'DSH Stub Corpus', start_line: 1, end_line: 13 })
  assert.strictEqual(result[0].start_line, 1)
  assert.strictEqual(result[0].end_line, 1)

  // Empty query must be rejected by the engine, propagated through execute()
  // with its machine-routable identity intact (assert code, never message).
  await assert.rejects(
    () => toolDef.execute({ query: '   ' }, mockExec('   ')),
    (err) => {
      assert.strictEqual(err.name, 'ToolArgsError')
      assert.strictEqual(err.code, 'INVALID_ARGS')
      return true
    },
  )

  // Unknown engine id is a coded registry failure.
  assert.throws(
    () => registry.getSearchEngine('no-such-engine'),
    (err) => {
      assert.strictEqual(err.name, 'SearchEngineNotFoundError')
      assert.strictEqual(err.code, 'SEARCH_ENGINE_NOT_FOUND')
      return true
    },
  )

  // Missing corpus directory and file-as-corpus are coded provider failures,
  // never a silently "successful" empty index.
  const lucivy = registry.getSearchEngine('lucivy')
  for (const badPath of ['/definitely/missing-corpus-xyz', STUB_PATH]) {
    assert.throws(
      () => lucivy.build_index(badPath),
      (err) => err.code === 'SEARCH_CORPUS_NOT_FOUND',
      `expected SEARCH_CORPUS_NOT_FOUND for ${badPath}`,
    )
  }

  // Corrupt sidecar: constructing a searcher rebuilds the index and
  // search works again instead of failing on every query.
  const tmpDir = mkdtempSync(join(TEST_HOME, 'corpus-test-'))
  try {
    const tmpIndex = join(tmpDir, 'index')
    buildIndex(STUB_DIR, tmpIndex).index.close()
    writeFileSync(join(tmpIndex, 'adapter-sidecar-v2.json'), '{corrupt')
    const searcher = new LucivyCorpusSearcher(STUB_DIR, { indexPath: tmpIndex })
    try {
      const hits = await searcher.search(
        { query: 'corpus' },
        { signal: new AbortController().signal },
      )
      assert.ok(hits.length > 0, 'expected hits after corrupt-sidecar rebuild')
    } finally {
      searcher.close()
    }
  } finally {
    rmSync(tmpDir, { recursive: true, force: true })
  }

  console.log('Tool result:', JSON.stringify(result, null, 2))
  console.log('End-to-end test: PASSED\n')
}

// ===========================================================================
// 5. Run
// ===========================================================================

async function main() {
  try {
    await endToEndTest()
    console.log('All tests passed.')
  } finally {
    rmSync(TEST_HOME, { recursive: true, force: true })
  }
}

main().catch((err) => {
  console.error('Test failed:', err)
  process.exit(1)
})
