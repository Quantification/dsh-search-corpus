import { type Context } from '@deepseek-ai/cordis'
import { SearchEngine, SearchEngineFactory, SearchEngineRegistry, type ToolSetting } from '@quantification/dsh-search'
import { createSearchCorpusTool } from './toolDefinitionFactory.js'

/**
 * TypeScript declare wrapping: expose the registered search engine registry so
 * consumers can discover it as `ctx["search-engine-registry"]` (typed as
 * `SearchEngineRegistry`).
 */
declare module '@deepseek-ai/cordis' {
	interface Context {
		'search-engine-registry': SearchEngineRegistry;
	}
}

/** Cordis's base Context declares neither tools nor systemPrompt.
 * SearchManagerContext is a local intersection that adds those types
 * to apply's parameter only, keeping the shared Cordis Context unmodified.
 * This gives TypeScript the injected-property shapes without global
 * declaration merging that would affect every Cordis consumer. */
type SearchManagerContext = Context & {
	/** System-prompt section registry, injected by the plugin at mount time. */
	systemPrompt: {
		section: (config: {
			name: string;
			order: number;
			text: () => string;
		}) => void;
	};
	/** Tools registry, injected by the plugin at mount time. */
	tools: {
		register: (tool: any) => void;
	};
}

/** Cordis plugin context captured on first entry to `apply()` / `bindContext()`; write-once. */
let pluginCtx: SearchManagerContext | undefined = undefined;

/** Disposers for tool registrations performed by `register_tool`, keyed by tool_name.
 * Kept so `unregister_tool()` can revoke both the `tools.register()` and the
 * `systemPrompt.section()` contributions of a previously registered tool. */
const toolDisposers = new Map<
	string,
	{ systemPrompt: () => void; tools: () => void }
>();

/** Bind the Cordis context once, invoked by index.ts `apply()`.
 * All registration wiring lives here, not in `apply()`, so consumers call
 * `register_tool()` directly on demand instead of via a factory-registration callback.
 *
 * @param ctx - the Cordis context injected into dsh-search-manager.
 * @throws if `apply()` was already invoked (write-once).
 */
export function bindContext(ctx: SearchManagerContext): void {
	if (pluginCtx !== undefined) {
		throw new Error('dsh-search-manager: apply() already invoked; plugin context is write-once');
	}
	pluginCtx = ctx;
}

/** Report whether a tool is currently registered (has disposers tracked). */
export function isRegistered(tool_name: string): boolean {
	return toolDisposers.has(tool_name);
}

/** Discover a SearchEngine factory by its stable id and instantiate an engine.
 *
 * Replaces the previous first-registered `get_engine(factory?)` lookup: the
 * consumer now specifies which engine to wire via `search_engine_id` (matched
 * against `SearchEngineFactory.search_engine_id`, e.g. dsh-lucivy's `lucivy`).
 *
 * @param search_engine_id - stable id of the registered SearchEngineFactory.
 * @returns a bound SearchEngine instance.
 * @throws if no factory with that id is registered, or it did not return a valid engine.
 */
export function get_engine(search_engine_id: string): SearchEngine {
	const registry = pluginCtx!['search-engine-registry'];
	const factories = registry.getFactories();

	const targetFactory = factories.find((factory) => factory.search_engine_id === search_engine_id);
	if (!targetFactory) {
		throw new Error(`No SearchEngineFactory registered with search_engine_id "${search_engine_id}"`);
	}

	const engine = targetFactory.create(pluginCtx!);
	if (!engine || typeof engine.search !== 'function') {
		throw new Error(`SearchEngineFactory "${targetFactory.search_engine_id}" did not return a valid SearchEngine`);
	}
	return engine;
}

/** Compose and perform the full tool registration: system-prompt section + tool definition.
 *
 * Public entry point for the settings-driven workflow: the WebUI edit card packs
 * a `ToolSetting` and passes it here; this function owns every composition step.
 *
 * @param toolSetting - the single object argument implementing ToolSetting.
 * @returns a diagnostic string: registration success, or failure diagnostics.
 */
export function register_tool(toolSetting: ToolSetting): string {
	if (!pluginCtx) {
		return 'Registration failed: dsh-search-manager context is not bound.';
	}

	if (isRegistered(toolSetting.tool_name)) {
		return `Tool "${toolSetting.tool_name}" is already registered.`;
	}

	try {
		const engine = get_engine(toolSetting.search_engine_id);

		const disposeSystemPrompt = pluginCtx.systemPrompt.section({
			name: 'tool:' + toolSetting.tool_name,
			order: 500,
			text: () => toolSetting.tool_system_prompt_section,
		});

		const searchCorpusTool = createSearchCorpusTool(engine, {
			name: toolSetting.tool_name,
			description: toolSetting.tool_description,
		});
		const disposeTools = pluginCtx.tools.register(searchCorpusTool);

		toolDisposers.set(toolSetting.tool_name, {
			systemPrompt: disposeSystemPrompt,
			tools: disposeTools,
		});

		return `Tool "${toolSetting.tool_name}" registered successfully (engine "${toolSetting.search_engine_id}").`;
	} catch (err) {
		return `Registration failed for "${toolSetting.tool_name}": ${err instanceof Error ? err.message : String(err)}`;
	}
}

/** Revoke a previously registered tool: remove its `tools.register()` contribution
 * and its `tool:<name>` system-prompt section. Returns a diagnostic string.
 *
 * @param tool_name - stable name of the tool to unregister.
 * @returns diagnostic string: success, or "not registered" / failure diagnostics.
 */
export function unregister_tool(tool_name: string): string {
	const disposers = toolDisposers.get(tool_name);
	if (!disposers) {
		return `Tool "${tool_name}" is not registered.`;
	}

	try {
		disposers.systemPrompt();
		disposers.tools();
		toolDisposers.delete(tool_name);
		return `Tool "${tool_name}" unregistered successfully.`;
	} catch (err) {
		return `Unregistration failed for "${tool_name}": ${err instanceof Error ? err.message : String(err)}`;
	}
}
