import { type Context } from '@deepseek-ai/cordis'
import { SearchEngine, SearchEngineRegistry, formatErrorChain, type ToolSetting } from '@quantification/dsh-search'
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
export type SearchManagerContext = Context & {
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
	/** Cordis logger service ('dsh-search-corpus.manager' names the bundle logger). */
	logger: {
		(name?: string): { error: (...args: any[]) => void; warn: (...args: any[]) => void; info: (...args: any[]) => void };
		error: (...args: any[]) => void;
		warn: (...args: any[]) => void;
		info: (...args: any[]) => void;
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
		const registry = pluginCtx['search-engine-registry']
		const searchEngine = registry.getSearchEngine(toolSetting.search_engine_id)
		const corpusSearcher = searchEngine.create(toolSetting.path_to_corpus)
		if (!corpusSearcher || typeof corpusSearcher.search !== 'function') {
			throw new Error(`SearchEngine "${toolSetting.search_engine_id}" did not return a valid CorpusSearcher`)
		}
		const disposeSystemPrompt = pluginCtx.systemPrompt.section({
			name: 'tool:' + toolSetting.tool_name,
			order: toolSetting.tool_system_prompt_section_order,
			text: () => toolSetting.tool_system_prompt_section,
		});

		const searchCorpusTool = createSearchCorpusTool(corpusSearcher, {
			name: toolSetting.tool_name,
			description: toolSetting.tool_description,
			logger: pluginCtx.logger('dsh-search-corpus.manager'),
		});
		const disposeTools = pluginCtx.tools.register(searchCorpusTool);

		toolDisposers.set(toolSetting.tool_name, {
			systemPrompt: disposeSystemPrompt,
			tools: disposeTools,
		});

		pluginCtx.logger('dsh-search-corpus.manager').info(
			`dsh-search-corpus: tool "${toolSetting.tool_name}" registered (engine "${toolSetting.search_engine_id}", corpus "${toolSetting.path_to_corpus}")`,
		);
		return `Tool "${toolSetting.tool_name}" registered (engine "${toolSetting.search_engine_id}").`;
	} catch (err) {
		const message = `Registration failed for "${toolSetting.tool_name}": ${formatErrorChain(err)}`;
		pluginCtx.logger('dsh-search-corpus.manager').error(message);
		return message;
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
		pluginCtx?.logger('dsh-search-corpus.manager').info(`dsh-search-corpus: tool "${tool_name}" unregistered`);
		return `Tool "${tool_name}" unregistered successfully.`;
	} catch (err) {
		const message = `Unregistration failed for "${tool_name}": ${formatErrorChain(err)}`;
		pluginCtx?.logger('dsh-search-corpus.manager').error(message);
		return message;
	}
}
