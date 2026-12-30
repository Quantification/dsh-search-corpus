import type { ToolSetting } from '../shared/tool-setting.js'

/** Starter entry of tool settings. */
export const DEFAULT_TOOLS: ToolSetting[] = [
  {
    tool_name: 'search_corpus',
    tool_description:
      'Search the documentation corpus to locate relevant sections, concepts, API endpoints, error codes, or configuration details. This tool returns compact pointers, NOT full text.\n\nWHEN TO USE:\n- You are starting a new query and need to discover which file or section contains the answer.\n- You need to find exact error codes, parameter names, or conceptual explanations.\n\nWHEN NOT TO USE:\n- Do NOT use this to read the contents of a file you have already found. Use the standard read tool instead.\n\nHOW TO CALL:\n- Provide a precise `query`. Use exact strings for error codes/parameters, or natural language for concepts.\n\nWORKFLOW & OUTPUT:\n- The tool returns an array of up to 20 hits containing `path`, `start_line`, `end_line`, a short `snippet`, and optional `context` (the enclosing section or symbol: `kind`, `label`, `start_line`, `end_line`).\n- Progressive data retrieval uses the standard read tool with line offsets: `start_line` and `end_line` are 1-based, inclusive, and refer to lines of the raw file in exactly the coordinate space the harness `read` tool reports — and therefore also `grep`, `bash`, and any editor.\n- Prefer the snippet; it is often enough to answer. If a range is needed, always pass the range (`start_line`/`end_line`). If a pagination footer reports a cap, continue with a second bounded read rather than reading to the end of the file.\n- If the result is an empty array `[]`, do not guess or read random files. Rephrase your query and search again.',
    tool_system_prompt_section:
      'Use search_corpus to locate relevant sections in the configured text corpus. Hits carry `path`, `start_line`, `end_line`, a `snippet`, and optional `context` (enclosing section/symbol span); use the standard read tool with those line offsets to fetch the exact content when a range is needed.',
    tool_system_prompt_section_order: 3000,    
    search_engine_id: 'lucivy',
    // Relative starter path: the manager resolves relative corpus paths
    // against the bundle package root, and this stub corpus ships in the
    // package — the starter tool works out of the box; edit to taste.
    path_to_corpus: '/dsh-lucivy/test/fixtures/lucivy-stub',
    registrationToggle: false,
    registrationDiagnostic: '',
    registrationDiagnosticCode: '',
    indexToggle: false,
    indexDiagnostic: 'absent',
    indexDiagnosticCode: '',
  },
]
