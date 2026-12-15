import z from '@deepseek-ai/schemastery'
import type { Context, Volatile } from '@deepseek-ai/cordis'
import { statSync } from 'node:fs'
import { SearchEngine, SearchEngineRegistry, formatErrorChain, type ToolSetting } from '@quantification/dsh-search'
import { register_tool, unregister_tool } from '@quantification/dsh-search-manager'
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
  /** Whether the search index for this tool's corpus exists. */
  indexToggle: z.boolean().default(false),
  /** Human-readable index status; when index exists, must contain "created ${creation_datetime}". */
  indexDiagnostic: z.string().default('absent'),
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

  /**
   * Persist a diagnostic (and any accompanying toggle flip-back) without
   * ever throwing into the caller. A failed write is the failure of the
   * failure-reporting channel itself, so it is logged with its full cause
   * chain — this is the one place the bundle used to log `{}`
   * (two-arg `logger.error(msg, error)` formatting drops the error).
   */
  const writeDiagnostic = (
    ops: readonly { op: string; path: readonly string[]; value: unknown }[],
    failureContext: string,
  ): void => {
    if (!settings) return
    void settings.mutate('dsh-search-webui', ops).catch((error: unknown) => {
      log.error(`dsh-search-webui: failed to write ${failureContext}: ${formatErrorChain(error)}`)
    })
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

      const result = register_tool(tool)
      // Phase B replaces this string contract with structured outcomes;
      // until then the failure prefix is the machine-readable signal here.
      const failed = result.startsWith('Registration failed')
      if (failed) log.error(`dsh-search-corpus: ${result}`)

      // On failure flip the toggle back off: the switch must not claim a
      // registration that does not exist.
      writeDiagnostic([
        { op: 'set', path: ['tools', String(i), 'registrationDiagnostic'], value: result },
        ...(failed ? [{ op: 'set', path: ['tools', String(i), 'registrationToggle'], value: false }] : []),
      ], 'registration diagnostic')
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

      let result: string
      if (toggleOn) {
        result = register_tool(tool)
      } else {
        result = unregister_tool(tool.tool_name)
      }
      const failed = result.startsWith('Registration failed') || result.startsWith('Unregistration failed')
      if (failed) log.error(`dsh-search-corpus: ${result}`)

      writeDiagnostic([
        { op: 'set', path: ['tools', String(index), 'registrationDiagnostic'], value: result },
        ...(failed && toggleOn ? [{ op: 'set', path: ['tools', String(index), 'registrationToggle'], value: false }] : []),
      ], 'registration diagnostic')
    }

    // Handle indexToggle changes: only false → true transitions initiate a build.
    for (const { index, tool, toggle_name } of onToggleChange(
      previous,
      current,
      'indexToggle',
    )) {
      const toggleOn = Boolean(tool[toggle_name as keyof ToolSetting])
      if (!toggleOn) continue

      // Validate path_to_corpus exists and is a directory (webui responsibility).
      // A file path must fail here — the provider would otherwise index an
      // empty corpus and report success.
      let result: string
      let failed = false
      try {
        if (!statSync(tool.path_to_corpus).isDirectory()) {
          throw new Error(`corpus path "${tool.path_to_corpus}" is not a directory`)
        }
        const registry = ctx['search-engine-registry'] as SearchEngineRegistry
        const searchEngine = registry.getSearchEngine(tool.search_engine_id)
        const build = searchEngine.build_index(tool.path_to_corpus)
        result = build.diagnostic_msg
      } catch (err) {
        failed = true
        result = formatErrorChain(err)
        log.error(
          `dsh-search-corpus: index build failed for tool "${tool.tool_name}" `
          + `(engine "${tool.search_engine_id}", corpus "${tool.path_to_corpus}"): ${result}`,
        )
      }

      writeDiagnostic([
        { op: 'set', path: ['tools', String(index), 'indexDiagnostic'], value: result },
        ...(failed ? [{ op: 'set', path: ['tools', String(index), 'indexToggle'], value: false }] : []),
      ], 'index diagnostic')
    }

    previousTools = current
  })

  // Signal readiness last: everything above is wired. dsh-lucivy is gated on this
  // service and cannot register its factory before the handler above is set.
  ctx.reflect.provide('dsh-search-webui-ready', true)
}
