import z from '@deepseek-ai/schemastery'

/** Stable Cordis plugin identity. Matches the bundle row id in cordis.patch.yml. */
export const name = 'dsh-search-webui'

/** One configurable search tool as shown and edited on the Plugins page. */
export interface ToolSetting {
  tool_name: string
  tool_description: string
  tool_system_prompt_section: string
  search_engine_id: string
  path_to_corpus: string
}

/** The plugin's own config: the editable list of tool settings. */
export interface Config {
  tools: ToolSetting[]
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
 */
export const Config = z.object({
  tools: z.array(toolSettingSchema).default(DEFAULT_TOOLS).volatile(),
})

/**
 * Host half owns only configuration. The browser half renders the Plugins-page
 * card, so no Cordis service, tool registration, or other wiring happens here.
 */
export function apply(): void {}
