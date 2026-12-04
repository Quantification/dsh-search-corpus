import z from '@deepseek-ai/schemastery'
import type { Context, Volatile } from '@deepseek-ai/cordis'
import type { ToolSetting } from '@quantification/dsh-search'
import { register_tool, unregister_tool } from '@quantification/dsh-search-manager'

/** Stable Cordis plugin identity. Matches the bundle row id in cordis.patch.yml. */
export const name = 'dsh-search-webui'

/** The plugin's own config: the editable list of tool settings plus per-tool
 * registration toggle state and diagnostic messages. */
export interface Config {
  tools: Volatile<ToolSetting[]>
  /** Parallel array to `tools`: index i is the "register tool" toggle state for tool i. */
  toolToggles: Volatile<boolean[]>
  /** Parallel array to `tools`: index i is the last registration diagnostic for tool i. */
  toolDiagnostics: Volatile<string[]>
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
  },
]

/** Schema for one tool setting row. Each field is required and non-empty. */
const toolSettingSchema = z.object({
  tool_name: z.string().min(1).required(),
  tool_description: z.string().required(),
  tool_system_prompt_section: z.string().required(),
  search_engine_id: z.string().min(1).required(),
  path_to_corpus: z.string().min(1).required(),
})

/**
 * The list is volatile so DSH's settings service exposes it as a live form and
 * ConfigEditor persists edits into the user's profile settings document; the
 * bundle's own cordis.patch.yml stays row-only.
 *
 * `toolToggles` and `toolDiagnostics` are parallel volatile arrays indexed by
 * tool position. They live as separate top-level volatile fields because
 * schemastery disallows a volatile field nested inside an already-volatile
 * field (the `tools` array).
 */
export const Config = z.object({
  tools: z.array(toolSettingSchema).default(DEFAULT_TOOLS).volatile(),
  toolToggles: z.array(z.boolean()).default([]).volatile(),
  toolDiagnostics: z.array(z.string()).default([]).volatile(),
})

declare module '@deepseek-ai/cordis' {
  interface Events {
    'loader/volatile-update'(paths: readonly (readonly string[])[]): void
  }
}

interface SettingsService {
  mutate(ns: string, ops: readonly { op: string; path: readonly string[]; value: unknown }[], expectedRevision?: number): Promise<void>
}

/** Host half: owns configuration and the per-tool "register tool" toggle.
 *
 * The toggle for each tool lives in a dedicated volatile field
 * (`toolToggles[i]`). When the client flips a toggle, it writes to that field
 * via `configForms.mutate`, which commits the volatile value and dispatches
 * `loader/volatile-update` to this host. This handler reads the new toggle
 * state and calls `dsh-search-manager/register_tool()` or `unregister_tool()`
 * accordingly, writing the diagnostic back to `toolDiagnostics[i]` for the
 * client to display in a close-button alert.
 */
export function apply(ctx: Context, config: Config): void {
  const settings = ctx.get('settings') as SettingsService | undefined

  ctx.on('loader/volatile-update', (paths) => {
    for (const path of paths) {
      if (path[0] !== 'toolToggles' || path[1] === undefined) continue
      const index = Number(path[1])
      if (!Number.isInteger(index) || index < 0) continue

      const toggles = config.toolToggles.get()
      const enabled = Boolean(toggles[index])
      const tools = config.tools.get()
      const tool = tools[index]
      if (!tool) continue

      let result: string
      if (enabled) {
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
          { op: 'set', path: ['toolDiagnostics', String(index)], value: result },
        ]).catch((error: unknown) => {
          ctx.logger.error('dsh-search-webui: failed to write diagnostic', error)
        })
      }
    }
  })
}
