import { type Context } from '@deepseek-ai/cordis'
import { SearchEngine, SearchEngineFactory, SearchEngineRegistry } from '@quantification/dsh-search'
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

/** Stable Cordis plugin identity. Matches the bundle row id in cordis.patch.yml. */
export const name: string = 'dsh-search-manager';
/** DSH services this plugin requires before it can mount. */
export const inject = ['tools', 'systemPrompt', 'search-engine-registry'];

/** Stable text for the `tool:search-corpus` system-prompt section. */
const SEARCH_CORPUS_SYSTEM_PROMPT_TEXT: string =
	'Use search_corpus to locate relevant sections in the configured text corpus. Hits carry `path`, `start_line`, `end_line`, and a `snippet`; use the standard read tool with those line offsets to fetch the exact content when a range is needed.';

/** Stable description for the `search_corpus` tool. */
const SEARCH_CORPUS_TOOL_DESCRIPTION: string =
	'Search the documentation corpus to locate relevant sections, concepts, API endpoints, error codes, or configuration details. This tool returns compact pointers, NOT full text.\n\nWHEN TO USE:\n- You are starting a new query and need to discover which file or section contains the answer.\n- You need to find exact error codes, parameter names, or conceptual explanations.\n\nWHEN NOT TO USE:\n- Do NOT use this to read the contents of a file you have already found. Use the standard read tool instead.\n\nHOW TO CALL:\n- Provide a precise `query`. Use exact strings for error codes/parameters, or natural language for concepts.\n\nWORKFLOW & OUTPUT:\n- The tool returns an array of up to 20 hits containing `path`, `heading`, `start_line`, `end_line`, and a short `snippet`.\n- Progressive data retrieval uses the standard read tool with line offsets: `start_line` and `end_line` are 1-based, inclusive, and refer to lines of the raw file in exactly the coordinate space the harness `read` tool reports — and therefore also `grep`, `bash`, and any editor.\n- Prefer the snippet; it is often enough to answer. If a range is needed, always pass the range (`start_line`/`end_line`). If a pagination footer reports a cap, continue with a second bounded read rather than reading to the end of the file.\n- If the result is an empty array `[]`, do not guess or read random files. Rephrase your query and search again.';

/** Cordis plugin context captured on first entry to `apply()`; write-once. */
let pluginCtx: SearchManagerContext | undefined = undefined;

/** Discover (or use a supplied) SearchEngine factory and instantiate an engine. */
function get_engine(factory?: SearchEngineFactory): SearchEngine {
	const registry = pluginCtx!['search-engine-registry'];
	const factories = registry.getFactories();

	const targetFactory = factory ?? factories[0];
	if (!targetFactory) {
		throw new Error('No SearchEngineFactory registered; no search engine implementation available');
	}

	const engine = targetFactory.create(pluginCtx!);
	if (!engine || typeof engine.search !== 'function') {
		throw new Error(`SearchEngineFactory "${targetFactory.search_engine_id}" did not return a valid SearchEngine`);
	}
	return engine;
}

/** Compose and perform the full tool registration: system-prompt section + tool definition. */
function register_tool(
	tool_name: string,
	tool_description: string,
	tool_system_prompt_section: string,
	search_engine: SearchEngine,
): void {
	pluginCtx!.systemPrompt.section({
		name: 'tool:' + tool_name,
		order: 500,
		text: () => tool_system_prompt_section,
	});

	const searchCorpusTool = createSearchCorpusTool(search_engine, {
		name: tool_name,
		description: tool_description,
	});
	pluginCtx!.tools.register(searchCorpusTool);
}

/** Plugin entry point: registers the system-prompt section and the search tool. */
export function apply(ctx: SearchManagerContext): void {
	// Write-once: capture the Cordis context as the first action.
	if (pluginCtx !== undefined) {
		throw new Error('dsh-search-manager: apply() already invoked; plugin context is write-once');
	}
	pluginCtx = ctx;
	const registry = pluginCtx!['search-engine-registry'];
	let toolRegistered = false;

	/** Discover the first engine and register the search tool (runs at most once). */
	const registerSearchTool = (factory?: SearchEngineFactory): void => {
		if (toolRegistered) {
			return;
		}
		const engine = get_engine(factory);
		register_tool(
			'search_corpus',
			SEARCH_CORPUS_TOOL_DESCRIPTION,
			SEARCH_CORPUS_SYSTEM_PROMPT_TEXT,
			engine,
		);
		toolRegistered = true;
	}

	// Defer engine discovery to factory registration so providers that mount
	// after this plugin are still picked up via the callback.
	registry.setOnSearchEngineRegistrationHandler(registerSearchTool);

	// Handle a factory that registered before this handler was attached.
	if (registry.getFactories().length > 0) {
		registerSearchTool(registry.getFactories()[0]);
	} 
}
