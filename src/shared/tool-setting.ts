/**
 * Settings for one agent-facing corpus-search tool, used by the bundle
 * manager's public `register_tool()` to compose and register a tool via
 * `ctx.tools.register()`.
 *
 * Populated from the bundle WebUI-managed settings (`Config.tools` entries)
 * and passed as a single options-object argument to `register_tool()`.
 * This is bundle-internal DTO state (toggles and diagnostics included);
 * it is deliberately not part of the `@quantification/dsh-search` seam
 * contract that search-engine providers implement.
 */
export interface ToolSetting {
  /** Stable tool name, e.g. `search_corpus`. */
  tool_name: string
  /** Human-readable description sent to the model. */
  tool_description: string
  /** Text of the `tool:<tool_name>` system-prompt section. */
  tool_system_prompt_section: string
  /** Sort position (ascending) of the `tool:<tool_name>` system-prompt section within the concatenated system prompt; ties are broken by code-unit name order. Defaults to 3000 (the tool-guidance band). DSH allocations place harness identity at -1000, deployment persona at 0, and tool guidance spanning 1000–2800 for local and higher-level tools, with final-output obligations occupying bands like 9000 and above. */
  tool_system_prompt_section_order: number
  /** SearchEngine identifier this tool is wired to (e.g. `lucivy`). */
  search_engine_id: string
  /** Path to the corpus root this engine searches. */
  path_to_corpus: string
  /** Whether the "register tool" toggle is on for this tool. */
  registrationToggle: boolean
  /** Last registration diagnostic string for this tool. */
  registrationDiagnostic: string
  /** Machine-routable code of the last registration outcome; `''` when none or legacy-persisted. */
  registrationDiagnosticCode?: string
  /** Whether the search index for this tool's corpus exists. */
  indexToggle: boolean
  /** Human-readable index status; when index exists, must contain "created ${creation_datetime}". */
  indexDiagnostic: string
  /** Machine-routable code of the last index-build outcome; `''` when none or legacy-persisted. */
  indexDiagnosticCode?: string
}
