import z from '@deepseek-ai/schemastery'
import type { Volatile } from '@deepseek-ai/cordis'
import type { ToolSetting } from '../shared/tool-setting.js'
import { DEFAULT_TOOLS } from './defaultTools.js'
import { SearchToolManager } from './search-tool-manager.js'
import type { SearchManagerContext } from './tool-registration.js'

/** Stable Cordis plugin identity. Matches the bundle row id in cordis.patch.yml. */
export const name: string = 'dsh-search-manager';
/** DSH services this plugin requires before it can mount. */
export const inject = ['tools', 'systemPrompt', 'search-engine-registry'];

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
 * The list is volatile so DSH's settings service exposes it as a live form
 * and the ConfigEditor persists edits into the user's profile settings
 * document; the bundle's own cordis.patch.yml stays row-only.
 *
 * `registrationToggle` and `registrationDiagnostic` live inside each tool
 * row (alongside `tool_name`, `search_engine_id`, ...) rather than in
 * separate top-level arrays, because schemastery disallows a `.volatile()`
 * field nested inside an already-volatile field (the `tools` array).
 * Because of that, `loader/volatile-update` only reports `['tools']` (the
 * whole array) rather than per-field paths; the manager reconciles the
 * whole desired list against live registrations by tool name.
 */
export const Config = z.object({
  tools: z.array(toolSettingSchema).default(DEFAULT_TOOLS).volatile(),
})

/**
 * Plugin entry point: construct the search-tool manager service (which
 * subscribes to settings changes and registry changes) and run the
 * initial reconcile so toggled-on tools whose engines already exist
 * register immediately; engines arriving later register theirs on the
 * registry-change event. No readiness signalling: ordering is expressed
 * purely by the declared `inject` services.
 */
export function apply(ctx: SearchManagerContext, config: Config): void {
	const manager = new SearchToolManager(ctx, config);
	manager.reconcile('initial');
}
