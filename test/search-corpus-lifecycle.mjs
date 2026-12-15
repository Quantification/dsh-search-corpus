/**
 * Lifecycle test for dsh-search-manager registration transactions, without
 * LLM. Verifies structured OperationOutcomes (ok/code/message), prompt
 * section rollback on registration failure, isolated disposers + searcher
 * close on unregister, and effect-owned bindContext reload behavior.
 *
 * Run from the bundle root after building:
 *   npm run build --workspaces --if-present
 *   node test/search-corpus-lifecycle.mjs
 */

import assert from 'node:assert/strict'
import { Context } from '@deepseek-ai/cordis'
import { SearchEngineRegistry } from '../dsh-search/lib/index.js'
import {
  bindContext,
  isRegistered,
  register_tool,
  unregister_tool,
} from '../dsh-search-manager/lib/tool-registration.js'
import { apply as applyWebui } from '../dsh-search-webui/lib/index.js'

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

async function main() {
  const baseCtx = new Context()
  const registry = new SearchEngineRegistry(baseCtx)

  // --- Before bind: structured CONTEXT_NOT_BOUND outcome, no throw. ---
  const unbound = register_tool(toolSetting())
  assert.strictEqual(unbound.ok, false)
  assert.strictEqual(unbound.code, 'CONTEXT_NOT_BOUND')
  console.log('Unbound register outcome: PASSED')

  // --- Fake manager context with spy services. ---
  const spies = {
    promptDisposals: [],
    toolDisposals: [],
    throwOnPromptDisposeFor: new Set(),
    throwOnRegisterFor: new Set(),
    searchers: [],
  }
  registry.register({
    search_engine_id: 'fake',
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
    build_index() { return { path_to_index: '', build_timestamp: '', diagnostic_msg: '' } },
  })

  let effectCleanup
  const managerCtx = {
    'search-engine-registry': registry,
    logger: baseCtx.logger,
    effect(callback) {
      effectCleanup = callback()
      return () => effectCleanup?.()
    },
    systemPrompt: {
      section(config) {
        return () => {
          spies.promptDisposals.push(config.name)
          if (spies.throwOnPromptDisposeFor.has(config.name)) {
            throw new Error(`prompt dispose boom for ${config.name}`)
          }
        }
      },
    },
    tools: {
      register(definition) {
        if (spies.throwOnRegisterFor.has(definition.name)) {
          throw new Error(`register boom for ${definition.name}`)
        }
        return () => { spies.toolDisposals.push(definition.name) }
      },
    },
  }
  bindContext(managerCtx)

  // --- Unknown engine: coded failure outcome. ---
  const unknown = register_tool(toolSetting({ tool_name: 't-unknown', search_engine_id: 'nope' }))
  assert.strictEqual(unknown.ok, false)
  assert.strictEqual(unknown.code, 'SEARCH_ENGINE_NOT_FOUND')
  console.log('Unknown engine outcome: PASSED')

  // --- Happy registration. ---
  const ok = register_tool(toolSetting())
  assert.deepStrictEqual({ ok: ok.ok, code: ok.code }, { ok: true, code: 'REGISTERED' })
  assert.strictEqual(isRegistered('search_corpus'), true)
  const firstSearcher = spies.searchers.at(-1)
  console.log('Happy registration outcome: PASSED')

  // --- Rollback: tools.register throws after section added. ---
  spies.throwOnRegisterFor.add('t-rollback')
  const rolled = register_tool(toolSetting({ tool_name: 't-rollback' }))
  assert.strictEqual(rolled.ok, false)
  assert.strictEqual(rolled.code, 'REGISTRATION_FAILED')
  assert.ok(spies.promptDisposals.includes('tool:t-rollback'), 'prompt section must be rolled back')
  assert.strictEqual(isRegistered('t-rollback'), false)
  assert.strictEqual(spies.searchers.at(-1).closed, 1, 'searcher must be closed on rollback')
  console.log('Registration rollback: PASSED')

  // --- Unregister isolation: prompt disposer throws, tools + close still run. ---
  const isoReg = register_tool(toolSetting({ tool_name: 't-iso' }))
  assert.strictEqual(isoReg.ok, true)
  const isoSearcher = spies.searchers.at(-1)
  spies.throwOnPromptDisposeFor.add('tool:t-iso')
  const iso = unregister_tool('t-iso')
  assert.strictEqual(iso.ok, false)
  assert.strictEqual(iso.code, 'UNREGISTRATION_FAILED')
  assert.ok(spies.toolDisposals.includes('t-iso'), 'tools disposer must still run')
  assert.strictEqual(isoSearcher.closed, 1, 'searcher must still be closed')
  assert.strictEqual(isRegistered('t-iso'), false, 'entry must be removed despite failure')
  console.log('Unregister isolation: PASSED')

  // --- Happy unregister closes the searcher. ---
  const un = unregister_tool('search_corpus')
  assert.deepStrictEqual({ ok: un.ok, code: un.code }, { ok: true, code: 'UNREGISTERED' })
  assert.strictEqual(firstSearcher.closed, 1)
  const again = unregister_tool('search_corpus')
  assert.deepStrictEqual({ ok: again.ok, code: again.code }, { ok: true, code: 'NOT_REGISTERED' })
  console.log('Happy unregister + not-registered: PASSED')

  // --- Effect-owned binding: disposal clears state, re-bind succeeds. ---
  effectCleanup?.()
  const afterDispose = register_tool(toolSetting({ tool_name: 't-after' }))
  assert.strictEqual(afterDispose.ok, false)
  assert.strictEqual(afterDispose.code, 'CONTEXT_NOT_BOUND')
  bindContext({ ...managerCtx, effect: () => () => {} })
  const rebound = register_tool(toolSetting({ tool_name: 't-after' }))
  assert.strictEqual(rebound.ok, true)
  console.log('Effect-owned reload (dispose -> re-bind): PASSED')

  // --- WebUI host: diagnostic writes are deferred out of the volatile
  // transaction. Regression test for "HMR transactions cannot be nested":
  // the fake settings service rejects writes made during dispatch, exactly
  // like the real one; the host must flush after dispatch completes. ---
  {
    let dispatching = false
    const settingsCalls = []
    const fakeSettings = {
      async mutate(_ns, ops) {
        if (dispatching) throw new Error('HMR transactions cannot be nested')
        settingsCalls.push(ops)
      },
    }
    let volatileHandler
    let webuiCleanup
    const row = {
      ...toolSetting({ tool_name: 't-webui', search_engine_id: 'nope' }),
      registrationToggle: false,
    }
    let toolsNow = [row]
    const fakeCtx = {
      get: (name) => (name === 'settings' ? fakeSettings : undefined),
      logger: () => ({ error: () => {}, warn: () => {}, info: () => {} }),
      on: (_name, cb) => { volatileHandler = cb },
      reflect: { provide: () => {} },
      effect: (cb) => { webuiCleanup = cb(); return webuiCleanup },
      'search-engine-registry': {
        setOnSearchEngineRegistrationHandler() {},
        getSearchEngine() { throw new Error('unused in this path') },
      },
    }
    applyWebui(fakeCtx, { tools: { get: () => toolsNow } })

    // Simulate the volatile commit flipping the toggle on (new array identity).
    toolsNow = [{ ...row, registrationToggle: true }]
    dispatching = true
    volatileHandler([['tools']])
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
    assert.strictEqual(byPath.get('tools/0/registrationToggle'), false, 'failed turn-on must flip back')

    // The flip-back commit re-enters the handler as toggle true->false.
    // It must be recognized as host-caused: no unregister call, hence no
    // second diagnostic write overwriting the failure (regression: the
    // overwrite surfaced as a green NOT_REGISTERED toast).
    toolsNow = [{ ...row, registrationToggle: false }]
    dispatching = true
    volatileHandler([['tools']])
    dispatching = false
    await new Promise((resolve) => setTimeout(resolve, 450))
    assert.strictEqual(settingsCalls.length, 1, 'flip-back dispatch must not write another diagnostic')
    webuiCleanup?.()
    console.log('WebUI deferred diagnostic write (nested-transaction regression): PASSED')
  }

  console.log('All lifecycle tests passed.')
}

main().catch((err) => {
  console.error('Test failed:', err)
  process.exit(1)
})
