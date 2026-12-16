/**
 * Lifecycle test for the search-tool manager service, without LLM.
 * Verifies structured OperationOutcomes (ok/code/message), prompt
 * section rollback on registration failure, isolated disposers +
 * searcher close on unregister, level-triggered reconcile against
 * settings and the engine registry (late engine arrival, engine
 * replacement, row deletion), service dispose/recreate, and the
 * deferred diagnostic writes out of the volatile transaction.
 *
 * Run from the bundle root after building:
 *   npm run build
 *   node test/search-corpus-lifecycle.mjs
 */

import assert from 'node:assert/strict'
import { Context } from '@deepseek-ai/cordis'
import { SearchEngineRegistry } from '../dsh-search/lib/index.js'
import { SearchToolManager } from '../lib/manager/search-tool-manager.js'

function toolSetting(overrides = {}) {
  return {
    tool_name: 'search_corpus',
    tool_description: 'Search',
    tool_system_prompt_section: 'Use search_corpus.',
    tool_system_prompt_section_order: 3000,
    search_engine_id: 'fake',
    path_to_corpus: '/mock/corpus',
    registrationToggle: true,
    registrationDiagnostic: '',
    indexToggle: false,
    indexDiagnostic: 'absent',
    ...overrides,
  }
}

function fakeEngine(spies, id = 'fake') {
  return {
    search_engine_id: id,
    name: 'Fake',
    create() {
      const searcher = {
        path_to_corpus: '/mock/corpus',
        closed: 0,
        async search() { return [] },
        close() { this.closed++ },
      }
      spies.searchers.push(searcher)
      return searcher
    },
    build_index(path) {
      spies.buildPaths.push(path)
      return { path_to_index: '', build_timestamp: '', diagnostic_msg: '' }
    },
  }
}

async function main() {
  const baseCtx = new Context()
  const registry = new SearchEngineRegistry(baseCtx)

  // --- Spy host services on the manager's context. ---
  const spies = {
    promptDisposals: [],
    toolDisposals: [],
    throwOnPromptDisposeFor: new Set(),
    throwOnRegisterFor: new Set(),
    searchers: [],
    buildPaths: [],
  }
  registry.register(fakeEngine(spies))

  baseCtx.systemPrompt = {
    section(config) {
      return () => {
        spies.promptDisposals.push(config.name)
        if (spies.throwOnPromptDisposeFor.has(config.name)) {
          throw new Error(`prompt dispose boom for ${config.name}`)
        }
      }
    },
  }
  baseCtx.tools = {
    register(definition) {
      if (spies.throwOnRegisterFor.has(definition.name)) {
        throw new Error(`register boom for ${definition.name}`)
      }
      return () => { spies.toolDisposals.push(definition.name) }
    },
  }

  let currentTools = []
  const manager = new SearchToolManager(baseCtx, { tools: { get: () => currentTools } })

  // --- Unknown engine: coded failure outcome. ---
  const unknown = manager.registerTool(toolSetting({ tool_name: 't-unknown', search_engine_id: 'nope' }))
  assert.strictEqual(unknown.ok, false)
  assert.strictEqual(unknown.code, 'SEARCH_ENGINE_NOT_FOUND')
  console.log('Unknown engine outcome: PASSED')

  // --- Happy registration. ---
  const ok = manager.registerTool(toolSetting())
  assert.deepStrictEqual({ ok: ok.ok, code: ok.code }, { ok: true, code: 'REGISTERED' })
  assert.strictEqual(manager.isRegistered('search_corpus'), true)
  const firstSearcher = spies.searchers.at(-1)
  console.log('Happy registration outcome: PASSED')

  // --- Rollback: tools.register throws after section added. ---
  spies.throwOnRegisterFor.add('t-rollback')
  const rolled = manager.registerTool(toolSetting({ tool_name: 't-rollback' }))
  assert.strictEqual(rolled.ok, false)
  assert.strictEqual(rolled.code, 'REGISTRATION_FAILED')
  assert.ok(spies.promptDisposals.includes('tool:t-rollback'), 'prompt section must be rolled back')
  assert.strictEqual(manager.isRegistered('t-rollback'), false)
  assert.strictEqual(spies.searchers.at(-1).closed, 1, 'searcher must be closed on rollback')
  console.log('Registration rollback: PASSED')

  // --- Unregister isolation: prompt disposer throws, tools + close still run. ---
  const isoReg = manager.registerTool(toolSetting({ tool_name: 't-iso' }))
  assert.strictEqual(isoReg.ok, true)
  const isoSearcher = spies.searchers.at(-1)
  spies.throwOnPromptDisposeFor.add('tool:t-iso')
  const iso = manager.unregisterTool('t-iso')
  assert.strictEqual(iso.ok, false)
  assert.strictEqual(iso.code, 'UNREGISTRATION_FAILED')
  assert.ok(spies.toolDisposals.includes('t-iso'), 'tools disposer must still run')
  assert.strictEqual(isoSearcher.closed, 1, 'searcher must still be closed')
  assert.strictEqual(manager.isRegistered('t-iso'), false, 'entry must be removed despite failure')
  console.log('Unregister isolation: PASSED')

  // --- Happy unregister closes the searcher. ---
  const un = manager.unregisterTool('search_corpus')
  assert.deepStrictEqual({ ok: un.ok, code: un.code }, { ok: true, code: 'UNREGISTERED' })
  assert.strictEqual(firstSearcher.closed, 1)
  const again = manager.unregisterTool('search_corpus')
  assert.deepStrictEqual({ ok: again.ok, code: again.code }, { ok: true, code: 'NOT_REGISTERED' })
  console.log('Happy unregister + not-registered: PASSED')

  // --- Reconcile: settings toggles drive registration level-wise. ---
  currentTools = [toolSetting({ tool_name: 't-reconcile' })]
  manager.reconcile()
  assert.strictEqual(manager.isRegistered('t-reconcile'), true)
  const reconcileSearcher = spies.searchers.at(-1)
  currentTools = [{ ...currentTools[0], registrationToggle: false }]
  manager.reconcile()
  assert.strictEqual(manager.isRegistered('t-reconcile'), false)
  assert.strictEqual(reconcileSearcher.closed, 1)
  console.log('Reconcile settings toggle: PASSED')

  // --- Reconcile: deleting the settings row revokes its registration. ---
  currentTools = [toolSetting({ tool_name: 't-reconcile' })]
  manager.reconcile()
  assert.strictEqual(manager.isRegistered('t-reconcile'), true)
  currentTools = []
  manager.reconcile()
  assert.strictEqual(manager.isRegistered('t-reconcile'), false)
  console.log('Reconcile row deletion: PASSED')

  // --- Reconcile: engine arriving late registers the toggled tool via
  // the registry-change event; replacing the engine object rebuilds. ---
  currentTools = [toolSetting({ tool_name: 't-late', search_engine_id: 'late' })]
  manager.reconcile('initial')
  assert.strictEqual(manager.isRegistered('t-late'), false)
  registry.register(fakeEngine(spies, 'late'))
  assert.strictEqual(manager.isRegistered('t-late'), true, 'registry-change must reconcile late engine')
  const lateSearcherV1 = spies.searchers.at(-1)
  registry.register(fakeEngine(spies, 'late'))
  assert.strictEqual(manager.isRegistered('t-late'), true)
  assert.strictEqual(lateSearcherV1.closed, 1, 'replaced engine searcher must be closed')
  assert.notStrictEqual(spies.searchers.at(-1), lateSearcherV1, 'replacement must create a fresh searcher')
  console.log('Reconcile late engine + replacement: PASSED')

  // --- Index build: relative corpus paths resolve against the bundle
  // package root (absolute), never the host process cwd. ---
  currentTools = [toolSetting({ tool_name: 't-idx', registrationToggle: false, indexToggle: false })]
  manager.reconcile()
  currentTools = [{ ...currentTools[0], indexToggle: true, path_to_corpus: 'relative/corpus' }]
  manager.reconcile()
  const builtPath = spies.buildPaths.at(-1)
  assert.ok(builtPath.startsWith('/'), `expected absolute resolved corpus path, got ${builtPath}`)
  assert.ok(builtPath.endsWith('/relative/corpus'), `expected package-relative resolution, got ${builtPath}`)
  console.log('Index build relative path resolution: PASSED')

  // --- Dispose: revokes everything; a fresh service can register again. ---
  const kept = manager.registerTool(toolSetting({ tool_name: 't-after' }))
  assert.strictEqual(kept.ok, true)
  const keptSearcher = spies.searchers.at(-1)
  manager.dispose()
  assert.strictEqual(manager.isRegistered('t-after'), false)
  assert.strictEqual(keptSearcher.closed, 1)
  // A plugin reload gets a fresh fiber context (a second service on the
  // same ctx would be a duplicate registration), so recreate there with
  // the same registry and spy services wired in.
  const ctxReload = new Context()
  ctxReload.tools = baseCtx.tools
  ctxReload.systemPrompt = baseCtx.systemPrompt
  ctxReload['search-engine-registry'] = registry
  const manager2 = new SearchToolManager(ctxReload, { tools: { get: () => currentTools } })
  const rebuilt = manager2.registerTool(toolSetting({ tool_name: 't-after' }))
  assert.strictEqual(rebuilt.ok, true)
  console.log('Dispose -> recreate service: PASSED')

  // --- Manager: diagnostic writes are deferred out of the volatile
  // transaction. Regression test for "HMR transactions cannot be nested":
  // the fake settings service rejects writes made during dispatch, exactly
  // like the real one; the writer must flush after dispatch completes. ---
  {
    let dispatching = false
    const settingsCalls = []
    const fakeSettings = {
      async mutate(_ns, ops) {
        if (dispatching) throw new Error('HMR transactions cannot be nested')
        settingsCalls.push(ops)
      },
    }
    const row = {
      ...toolSetting({ tool_name: 't-webui', search_engine_id: 'nope' }),
      registrationToggle: false,
    }
    let toolsNow = [row]
    const ctx2 = new Context()
    new SearchEngineRegistry(ctx2)
    ctx2.systemPrompt = { section: () => () => {} }
    ctx2.tools = { register: () => () => {} }
    ctx2.provide('settings', fakeSettings)
    const mgr = new SearchToolManager(ctx2, { tools: { get: () => toolsNow } })
    mgr.reconcile()

    // Simulate the volatile commit flipping the toggle on (new array identity).
    toolsNow = [{ ...row, registrationToggle: true }]
    dispatching = true
    mgr.reconcile()
    assert.strictEqual(settingsCalls.length, 0, 'no settings write may happen inside the transaction')
    dispatching = false
    // The flush originates from an apply-time interval (200 ms period), so
    // poll briefly instead of advancing a fake clock.
    for (let i = 0; i < 100 && settingsCalls.length === 0; i++) {
      await new Promise((resolve) => setTimeout(resolve, 20))
    }

    assert.strictEqual(settingsCalls.length, 1, 'deferred diagnostic write must flush once')
    const ops = settingsCalls[0]
    const byPath = new Map(ops.map((op) => [op.path.join('/'), op.value]))
    assert.strictEqual(byPath.get('tools/0/registrationDiagnosticCode'), 'SEARCH_ENGINE_NOT_FOUND')
    // A user turn-on against a missing engine is a genuine failed
    // attempt: the toggle flips back off.
    assert.strictEqual(byPath.get('tools/0/registrationToggle'), false, 'failed user turn-on must flip back')

    // A subsequent toggle-off commit re-enters as true->false. Level
    // reconcile sees "desired off, not registered" and must not write
    // another diagnostic overwriting the failure (regression: the
    // overwrite surfaced as a green NOT_REGISTERED toast).
    toolsNow = [{ ...row, registrationToggle: false }]
    dispatching = true
    mgr.reconcile()
    dispatching = false
    await new Promise((resolve) => setTimeout(resolve, 450))
    assert.strictEqual(settingsCalls.length, 1, 'toggle-off dispatch must not write another diagnostic')

    // Index-build failure for a missing engine carries the provider's
    // coded identity, never a leaked Node errno string like ENOENT.
    toolsNow = [{ ...row, registrationToggle: false, indexToggle: true }]
    dispatching = true
    mgr.reconcile()
    dispatching = false
    for (let i = 0; i < 100 && settingsCalls.length === 1; i++) {
      await new Promise((resolve) => setTimeout(resolve, 20))
    }
    assert.strictEqual(settingsCalls.length, 2, 'index diagnostic write must flush once')
    const indexOps = new Map(settingsCalls[1].map((op) => [op.path.join('/'), op.value]))
    assert.strictEqual(indexOps.get('tools/0/indexDiagnosticCode'), 'SEARCH_ENGINE_NOT_FOUND')
    assert.strictEqual(indexOps.get('tools/0/indexToggle'), false, 'failed build must flip the toggle back')
    mgr.dispose()
    console.log('Manager deferred diagnostic write (nested-transaction regression): PASSED')
  }

  // --- Startup race regression: toggle already on, engine not yet
  // registered. The initial pass must be silent-pending (no diagnostic,
  // no flip-back); when the engine registers, the tool registers; a
  // queued flip-back landing afterwards must NOT unregister it. ---
  {
    const settingsCalls = []
    const fakeSettings = {
      async mutate(_ns, ops) { settingsCalls.push(ops) },
    }
    const ctx3 = new Context()
    const registry3 = new SearchEngineRegistry(ctx3)
    ctx3.systemPrompt = { section: () => () => {} }
    ctx3.tools = { register: () => () => {} }
    ctx3.provide('settings', fakeSettings)
    const toolsNow = [toolSetting({ tool_name: 't-race', search_engine_id: 'late-race', registrationToggle: true })]
    const mgr3 = new SearchToolManager(ctx3, { tools: { get: () => toolsNow } })
    mgr3.reconcile('initial')
    // Engine arrives; registry-changed fires reconcile('engines').
    registry3.register(fakeEngine({ searchers: [] }, 'late-race'))
    assert.strictEqual(mgr3.isRegistered('t-race'), true, 'late engine must register the toggled tool')
    await new Promise((resolve) => setTimeout(resolve, 450))
    assert.strictEqual(mgr3.isRegistered('t-race'), true, 'no queued flip-back may unregister the healthy tool')
    // Only the success diagnostic is persisted — never a flip-back or a
    // failure diagnostic from the startup-pending phase.
    assert.strictEqual(settingsCalls.length, 1, 'only the success diagnostic must be persisted')
    const raceOps = new Map(settingsCalls[0].map((op) => [op.path.join('/'), op.value]))
    assert.strictEqual(raceOps.get('tools/0/registrationDiagnosticCode'), 'REGISTERED')
    assert.strictEqual(raceOps.has('tools/0/registrationToggle'), false, 'no flip-back op may be queued')
    mgr3.dispose()
    console.log('Startup race (initial pending, late engine, no flip-back): PASSED')
  }

  console.log('All lifecycle tests passed.')
}

main().catch((err) => {
  console.error('Test failed:', err)
  process.exit(1)
})
