import z from '@deepseek-ai/schemastery'
import type { Context, Volatile } from '@deepseek-ai/cordis'
import { HarnessError } from '@deepseek-ai/dsh-error'
import {
  INDEX_BUILD_FAILED_CODE,
  INDEX_BUILT_CODE,
  SearchEngine,
  SearchEngineRegistry,
  formatErrorChain,
  type OperationOutcome,
} from '@quantification/dsh-search'
import type { ToolSetting } from '../shared/tool-setting.js'
import { register_tool, unregister_tool } from '../manager/index.js'
import { DEFAULT_TOOLS } from './defaultTools.js'

/** Stable Cordis plugin identity. Matches the bundle row id in cordis.patch.yml. */
export const name = 'dsh-search-webui'

/** DSH services this plugin requires before it can mount. */
export const inject = ['search-engine-registry', 'dsh-search-manager-ready'];

/** The plugin's own config: the editable list of tool settings. Each tool row
 * carries its own "register tool" toggle state (`registrationToggle`) and the
 * last registration diagnostic (`registrationDiagnostic`) alongside the other
 * tool settings, all inside the single volatile `tools` array. */
export interface Config {
  tools: Volatile<ToolSetting[]>
}

/** Schema for one tool setting row. Each field is required and non-empty. */
const toolSettingSchema = z.object({
  tool_name: z.string().min(1).required(),
  tool_description: z.string().required(),
  tool_system_prompt_section: z.string().required(),
  /** Sort position (ascending) of the tool's system-prompt section; defaults to 3000 (the tool-guidance band). */
  tool_system_prompt_section_order: z.number().default(3000),
  search_engine_id: z.string().min(1).required(),
  path_to_corpus: z.string().min(1).required(),
  /** Whether the "register tool" toggle is on for this tool. */
  registrationToggle: z.boolean().default(false),
  /** Last registration diagnostic string for this tool. */
  registrationDiagnostic: z.string().default(''),
  /** Machine-routable code of the last registration outcome (drives client alert severity). */
  registrationDiagnosticCode: z.string().default(''),
  /** Whether the search index for this tool's corpus exists. */
  indexToggle: z.boolean().default(false),
  /** Human-readable index status; when index exists, must contain "created ${creation_datetime}". */
  indexDiagnostic: z.string().default('absent'),
  /** Machine-routable code of the last index-build outcome (drives client alert severity). */
  indexDiagnosticCode: z.string().default(''),
})

/**
 * The list is volatile so DSH's settings service exposes it as a live form and
 * ConfigEditor persists edits into the user's profile settings document; the
 * bundle's own cordis.patch.yml stays row-only.
 *
 * `registrationToggle` and `registrationDiagnostic` live inside each tool row
 * (alongside `tool_name`, `search_engine_id`, ...) rather than in separate
 * top-level arrays, because schemastery disallows a `.volatile()` field nested
 * inside an already-volatile field (the `tools` array). Because of that,
 * `loader/volatile-update` only reports `['tools']` (the whole array) rather
 * than per-field paths; the host handler below keeps a cached snapshot and
 * diffs it against the current tools array to detect which
 * `registrationToggle` changed.
 */
export const Config = z.object({
  tools: z.array(toolSettingSchema).default(DEFAULT_TOOLS).volatile(),
})

declare module '@deepseek-ai/cordis' {
  interface Events {
    'loader/volatile-update'(paths: readonly (readonly string[])[]): void
  }
  interface Context {
    'search-engine-registry': SearchEngineRegistry
  }
}

interface SettingsService {
  mutate(ns: string, ops: readonly { op: string; path: readonly string[]; value: unknown }[], expectedRevision?: number): Promise<void>
}

/** The result of diffing a `ToolSetting` array for a change on a given toggle field. */
interface ToggleChange {
  /** Index of the changed row in the `tools` array. */
  index: number
  /** The current tool row after the change. */
  tool: ToolSetting
  /** Name of the toggle field that changed (e.g. `'registrationToggle'`). */
  toggle_name: string
}

/**
 * Diffs two `ToolSetting` arrays and reports every row where the named toggle
 * field changed value. Side-effect free: callers own registration and any
 * settings writes.
 *
 * `previous[i]?.[toggle_name]` is compared with `current[i]?.[toggle_name]`;
 * rows that appear or disappear (`current[i]` missing) are not reported,
 * since there is no current tool row to act on.
 */
function onToggleChange(
  previous: readonly ToolSetting[],
  current: readonly ToolSetting[],
  toggle_name: string,
): ToggleChange[] {
  const changes: ToggleChange[] = []
  const maxLen = Math.max(current.length, previous.length)
  for (let i = 0; i < maxLen; i++) {
    const prevToggle = previous[i]?.[toggle_name as keyof ToolSetting]
    const currToggle = current[i]?.[toggle_name as keyof ToolSetting]
    if (prevToggle === currToggle) continue

    const tool = current[i]
    if (!tool) continue

    changes.push({ index: i, tool, toggle_name })
  }
  return changes
}

/** Host half: owns configuration and the per-tool "register tool" toggle.
 *
 * The toggle lives on each tool row (`tools[i].registrationToggle`) inside
 * the single volatile `tools` array. When the client flips a toggle it
 * writes that field via `configForms.mutate`, which commits the volatile
 * value and dispatches `loader/volatile-update` to this host.
 *
 * `paths: readonly (readonly string[])[]` — each entry is a key array
 * addressing one changed volatile reference. Because only `tools` is
 * `.volatile()` (not its nested fields), every change inside `tools`
 * collapses to a single `['tools']` entry; there is no per-field granularity.
 * The handler keeps a cached snapshot of the previous tools array and diffs
 * it against the current one to detect which `registrationToggle` changed.
 */
export function apply(ctx: Context, config: Config): void {
  const settings = ctx.get('settings') as SettingsService | undefined
  const registry = ctx['search-engine-registry'] as SearchEngineRegistry
  const log = ctx.logger('dsh-search-corpus.webui')

  type SettingsOp = { op: string; path: readonly string[]; value: unknown }

  /**
   * Persist diagnostics (and any accompanying toggle flip-backs) without
   * ever throwing into the caller.
   *
   * Writes are queued and flushed by an interval created here, at apply
   * time. That origin matters: the `loader/volatile-update` handler runs
   * inside the client's settings transaction (`hmr.runExclusive`, guarded
   * by an AsyncLocalStorage nesting check), and *any* async continuation
   * spawned from inside that transaction — timers included — inherits the
   * "inside transaction" context, so a deferred `settings.mutate` there
   * is still rejected ("HMR transactions cannot be nested") no matter how
   * long it waits. The interval below was created outside any transaction
   * (boot mounting is not wrapped in `runExclusive`), so its callback
   * carries no transaction context and its mutate is accepted and queued
   * on the HMR operations chain like any external write.
   *
   * A failed flush re-queues its batch for the next tick, up to a small
   * attempt budget, then logs with its full cause chain: a failed write
   * is the failure of the failure-reporting channel itself.
   */
  let pendingOps: SettingsOp[] = []
  let pendingContexts: string[] = []
  let flushAttempts = 0
  let writeDisposed = false

  const flushPendingDiagnostics = (): void => {
    if (writeDisposed || !settings || pendingOps.length === 0) return
    const batchOps = pendingOps
    const batchContexts = pendingContexts
    pendingOps = []
    pendingContexts = []
    void settings.mutate('dsh-search-webui', batchOps).catch((error: unknown) => {
      const chain = formatErrorChain(error)
      flushAttempts++
      if (flushAttempts <= 3 && !writeDisposed) {
        // Re-queue at the front; the next interval tick retries.
        pendingOps = [...batchOps, ...pendingOps]
        pendingContexts = [...batchContexts, ...pendingContexts]
        return
      }
      flushAttempts = 0
      log.error(`dsh-search-webui: failed to write ${batchContexts.join(', ')}: ${chain}`)
    })
  }

  const flushInterval = setInterval(flushPendingDiagnostics, 200)
  // A pending diagnostic must never keep the process alive on its own
  // (host shutdown, short-lived test processes embedding this plugin).
  ;(flushInterval as { unref?: () => void }).unref?.()
  ctx.effect(() => () => {
    writeDisposed = true
    clearInterval(flushInterval)
  })

  const writeDiagnostic = (ops: readonly SettingsOp[], failureContext: string): void => {
    if (!settings || writeDisposed) return
    pendingOps.push(...ops)
    pendingContexts.push(failureContext)
    flushAttempts = 0
  }

  /**
   * Tools whose registration toggle the host itself flips back off after a
   * failed turn-on. That flip-back commit re-enters the volatile handler
   * as an apparent user toggle-off; without this marker it would run
   * `unregister_tool`, get a benign `NOT_REGISTERED` success, and
   * overwrite the failure diagnostic that explains the flip-back.
   */
  const expectedFlipBacks = new Set<string>()

  /**
   * Persist one registration outcome (message + code). When `flipBackOnFailure`
   * and the outcome failed, also flip the toggle off and mark the expected
   * flip-back so the resulting volatile dispatch is recognized as host-caused.
   */
  const persistRegistrationOutcome = (
    index: number,
    tool: ToolSetting,
    outcome: OperationOutcome,
    flipBackOnFailure: boolean,
  ): void => {
    const flipBack = flipBackOnFailure && !outcome.ok
    if (flipBack) expectedFlipBacks.add(tool.tool_name)
    writeDiagnostic([
      { op: 'set', path: ['tools', String(index), 'registrationDiagnostic'], value: outcome.message },
      { op: 'set', path: ['tools', String(index), 'registrationDiagnosticCode'], value: outcome.code },
      ...(flipBack ? [{ op: 'set', path: ['tools', String(index), 'registrationToggle'], value: false }] : []),
    ], 'registration diagnostic')
  }

  // Subscribe to factory registrations before signalling readiness. Providers
  // (dsh-lucivy) are gated on dsh-search-webui-ready, which we provide after
  // this subscription, so no factory can register before the handler is set.
  registry.setOnSearchEngineRegistrationHandler((searchEngine: SearchEngine): void => {
    const tools = config.tools.get()
    for (let i = 0; i < tools.length; i++) {
      const tool = tools[i]
      if (!tool || !tool.registrationToggle) continue
      if (tool.search_engine_id !== searchEngine.search_engine_id) continue

      const outcome = register_tool(tool)

      // Persist code + message (the client routes alert severity on the
      // code); the manager already logs the outcome, so no duplicate log
      // line here. On failure the toggle flips back off (marked, so the
      // flip-back dispatch is not mistaken for a user toggle-off).
      persistRegistrationOutcome(i, tool, outcome, true)
    }
  })

  // loader/volatile-update only reports ['tools'] (the whole array) — not per-field
  // paths — because schemastery disallows a .volatile() field nested inside the
  // already-volatile tools array. We keep a cached snapshot of the previous tools
  // array and diff it against the current one to detect which registrationToggle
  // changed.
  let previousTools: readonly ToolSetting[] = config.tools.get()

  ctx.on('loader/volatile-update', (paths) => {
    // Only react when the tools array itself changed.
    if (!paths.some((p) => p[0] === 'tools' && p.length === 1)) return

    const current = config.tools.get()
    const previous = previousTools
    
    // Handle registrationToggle changes: 
    for (const { index, tool, toggle_name } of onToggleChange(
      previous,
      current,
      'registrationToggle',
    )) {
      const toggleOn = Boolean(tool[toggle_name as keyof ToolSetting])

      // Host-caused flip-back of a failed turn-on: the failure diagnostic
      // is already persisted/queued; do not overwrite it with the benign
      // NOT_REGISTERED outcome an unregister call would produce here.
      if (!toggleOn && expectedFlipBacks.delete(tool.tool_name)) continue

      const outcome: OperationOutcome = toggleOn
        ? register_tool(tool)
        : unregister_tool(tool.tool_name)

      // Flip back only a failed turn-on: a failed turn-off leaves the
      // user's "off" intent in place and reports via the diagnostic.
      persistRegistrationOutcome(index, tool, outcome, toggleOn)
    }

    // Handle indexToggle changes: only false → true transitions initiate a build.
    for (const { index, tool, toggle_name } of onToggleChange(
      previous,
      current,
      'indexToggle',
    )) {
      const toggleOn = Boolean(tool[toggle_name as keyof ToolSetting])
      if (!toggleOn) continue

      // No path pre-validation here: the provider's build_index asserts
      // the corpus directory itself and fails coded
      // (SEARCH_CORPUS_NOT_FOUND), which is the identity this diagnostic
      // must carry — an uncoded local stat would only lose it.
      let outcome: OperationOutcome
      try {
        const registry = ctx['search-engine-registry'] as SearchEngineRegistry
        const searchEngine = registry.getSearchEngine(tool.search_engine_id)
        const build = searchEngine.build_index(tool.path_to_corpus)
        outcome = { ok: true, code: INDEX_BUILT_CODE, message: build.diagnostic_msg }
      } catch (err) {
        // Route only on taxonomy codes: a HarnessError's stable code is
        // preserved; incidental `.code` properties of uncoded failures
        // (e.g. Node's ENOENT) are not routable identities and fall back.
        const code = err instanceof HarnessError ? err.code : undefined
        outcome = {
          ok: false,
          code: typeof code === 'string' && code !== '' ? code : INDEX_BUILD_FAILED_CODE,
          message: formatErrorChain(err),
        }
        log.error(
          `dsh-search-corpus: index build failed for tool "${tool.tool_name}" `
          + `(engine "${tool.search_engine_id}", corpus "${tool.path_to_corpus}", code "${outcome.code}"): ${outcome.message}`,
        )
      }

      writeDiagnostic([
        { op: 'set', path: ['tools', String(index), 'indexDiagnostic'], value: outcome.message },
        { op: 'set', path: ['tools', String(index), 'indexDiagnosticCode'], value: outcome.code },
        ...(outcome.ok ? [] : [{ op: 'set', path: ['tools', String(index), 'indexToggle'], value: false }]),
      ], 'index diagnostic')
    }

    previousTools = current
  })

  // Signal readiness last: everything above is wired. dsh-lucivy is gated on this
  // service and cannot register its factory before the handler above is set.
  ctx.reflect.provide('dsh-search-webui-ready', true)
}
