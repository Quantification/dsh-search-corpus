import z from '@deepseek-ai/schemastery'
import type { Context, Volatile } from '@deepseek-ai/cordis'
import { SearchEngineFactory, SearchEngineRegistry, type ToolSetting } from '@quantification/dsh-search'
import { register_tool, unregister_tool } from '@quantification/dsh-search-manager'

/** Stable Cordis plugin identity. Matches the bundle row id in cordis.patch.yml. */
export const name = 'dsh-search-webui'

/** DSH services this plugin requires before it can mount. `dsh-search-webui-ready`
 * is provided only after the factory-registration handler is subscribed, so
 * dsh-lucivy cannot register its SearchEngineFactory before the handler is set. */
export const inject = ['search-engine-registry', 'dsh-search-manager-ready'];

/** The plugin's own config: the editable list of tool settings. Each tool row
 * carries its own "register tool" toggle state (`registrationToggle`) and the
 * last registration diagnostic (`registrationDiagnostic`) alongside the other
 * tool settings, all inside the single volatile `tools` array. */
export interface Config {
  tools: Volatile<ToolSetting[]>
}

/** Starter entry seeded from the values currently used by dsh-search-manager. */
const DEFAULT_TOOLS: ToolSetting[] = [
  {
    tool_name: 'search_corpus',
    tool_description:
      'Search the documentation corpus to locate relevant sections, concepts, API endpoints, error codes, or configuration details. This tool returns compact pointers, NOT full text.\n\nWHEN TO USE:\n- You are starting a new query and need to discover which file or section contains the answer.\n- You need to find exact error codes, parameter names, or conceptual explanations.\n\nWHEN NOT TO USE:\n- Do NOT use this to read the contents of a file you have already found. Use the standard read tool instead.\n\nHOW TO CALL:\n- Provide a precise `query`. Use exact strings for error codes/parameters, or natural language for concepts.\n\nWORKFLOW & OUTPUT:\n- The tool returns an array of up to 20 hits containing `path`, `heading`, `start_line`, `end_line`, and a short `snippet`.\n- Progressive data retrieval uses the standard read tool with line offsets: `start_line` and `end_line` are 1-based, inclusive, and refer to lines of the raw file in exactly the coordinate space the harness `read` tool reports — and therefore also `grep`, `bash`, and any editor.\n- Prefer the snippet; it is often enough to answer. If a range is needed, always pass the range (`start_line`/`end_line`). If a pagination footer reports a cap, continue with a second bounded read rather than reading to the end of the file.\n- If the result is an empty array `[]`, do not guess or read random files. Rephrase your query and search again.',
    tool_system_prompt_section:
      'Use search_corpus to locate relevant sections in the configured text corpus. Hits carry `path`, `start_line`, `end_line`, and a `snippet`; use the standard read tool with those line offsets to fetch the exact content when a range is needed.',
    search_engine_id: 'lucivy',
    path_to_corpus: 'dsh-lucivy/tmp/stub/corpus-stub.md',
    registrationToggle: false,
    registrationDiagnostic: '',
  },
]

/** Schema for one tool setting row. Each field is required and non-empty. */
const toolSettingSchema = z.object({
  tool_name: z.string().min(1).required(),
  tool_description: z.string().required(),
  tool_system_prompt_section: z.string().required(),
  search_engine_id: z.string().min(1).required(),
  path_to_corpus: z.string().min(1).required(),
  /** Whether the "register tool" toggle is on for this tool. */
  registrationToggle: z.boolean().default(false),
  /** Last registration diagnostic string for this tool. */
  registrationDiagnostic: z.string().default(''),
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

  // Subscribe to factory registrations before signalling readiness. Providers
  // (dsh-lucivy) are gated on dsh-search-webui-ready, which we provide after
  // this subscription, so no factory can register before the handler is set.
  registry.setOnSearchEngineRegistrationHandler((factory: SearchEngineFactory): void => {
    const tools = config.tools.get()
    for (let i = 0; i < tools.length; i++) {
      const tool = tools[i]
      if (!tool || !tool.registrationToggle) continue
      if (tool.search_engine_id !== factory.search_engine_id) continue

      const result = register_tool(tool)

      if (settings) {
        void settings.mutate('dsh-search-webui', [
          { op: 'set', path: ['tools', String(i), 'registrationDiagnostic'], value: result },
        ]).catch((error: unknown) => {
          ctx.logger.error('dsh-search-webui: failed to write diagnostic', error)
        })
      }
    }
  })

  // loader/volatile-update only reports ['tools'] (the whole array) — not per-field
  // paths — because schemastery disallows a .volatile() field nested inside the
  // already-volatile tools array. We keep a cached snapshot of the previous tools
  // array and diff it against the current one to detect which registrationToggle
  // changed.
  let previousTools: readonly ToolSetting[] = config.tools.get()

  ctx.on('loader/volatile-update', (paths) => {
    console.log('loader/volatile-update paths:', paths)

    // Only react when the tools array itself changed.
    if (!paths.some((p) => p[0] === 'tools' && p.length === 1)) return

    const current = config.tools.get()
    console.log('loader/volatile-update current tools:', current)
    const previous = previousTools
    console.log('loader/volatile-update previous tools:', previous)

    // Find which registrationToggle changed, then register/unregister that tool.
    const maxLen = Math.max(current.length, previous.length)
    for (let i = 0; i < maxLen; i++) {
      const prevToggle = previous[i]?.registrationToggle
      const currToggle = current[i]?.registrationToggle
      if (prevToggle === currToggle) continue

      const tool = current[i]
      if (!tool) continue

      let result: string
      if (currToggle) {
        result = register_tool(tool)
      } else {
        result = unregister_tool(tool.tool_name)
        // A successful unregister is a user choice; clear the diagnostic so the
        // client does not show an unnecessary alert. Only surface failures.
        if (result.startsWith(`Tool "${tool.tool_name}" unregistered successfully`)) {
          result = ''
        }
      }

      if (settings) {
        void settings.mutate('dsh-search-webui', [
          { op: 'set', path: ['tools', String(i), 'registrationDiagnostic'], value: result },
        ]).catch((error: unknown) => {
          ctx.logger.error('dsh-search-webui: failed to write diagnostic', error)
        })
      }
    }

    previousTools = current
  })

  // Signal readiness last: everything above is wired. dsh-lucivy is gated on this
  // service and cannot register its factory before the handler above is set.
  ctx.reflect.provide('dsh-search-webui-ready', true)
}
