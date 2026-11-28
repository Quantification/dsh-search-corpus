import { type Context } from '@deepseek-ai/cordis'
import { SearchEngine } from '@quantification/dsh-search'
import { createSearchCorpusTool } from './toolDefinitionFactory.js'

/**
 * TypeScript declare wrapping: expose the registered search engine so consumers can
 * discover it as `ctx["corpus-search-engine"]` (typed as `SearchEngine`).
 */
declare module '@deepseek-ai/cordis' {
	interface Context {
		'corpus-search-engine': SearchEngine;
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
export const inject = ['tools', 'systemPrompt', 'corpus-search-engine'];

/** Cordis service id under which the search engine registers its SearchService. */
const SEARCH_SERVICE = 'corpus-search-engine';

/** Discover and validate the Cordis-registered search engine service. */
function get_engine(ctx: SearchManagerContext): SearchEngine {
	const engine: SearchEngine | undefined = ctx['corpus-search-engine'];
	if (!engine || typeof engine.search !== 'function') {
		throw new Error(`No search engine service registered as '${SEARCH_SERVICE}'`);
	}
	return engine;
}


/** Plugin entry point: registers the system-prompt section and the search tool. */
export function apply(ctx: SearchManagerContext): void {
	ctx.systemPrompt.section({
		name: 'tool:search-corpus',
		order: 500,
		text: () =>
			'Use search_corpus to locate relevant sections in the configured text corpus. Hits carry `path`, `start_line`, `end_line`, and a `snippet`; use the standard read tool with those line offsets to fetch the exact content when a range is needed.',
	});

	const engine = get_engine(ctx);

	const searchCorpusTool = createSearchCorpusTool(engine, {
		name: 'search_corpus',
		description: 'Search the documentation corpus to locate relevant sections, concepts, API endpoints, error codes, or configuration details. This tool returns compact pointers, NOT full text.\n\nWHEN TO USE:\n- You are starting a new query and need to discover which file or section contains the answer.\n- You need to find exact error codes, parameter names, or conceptual explanations.\n\nWHEN NOT TO USE:\n- Do NOT use this to read the contents of a file you have already found. Use the standard read tool instead.\n\nHOW TO CALL:\n- Provide a precise `query`. Use exact strings for error codes/parameters, or natural language for concepts.\n\nWORKFLOW & OUTPUT:\n- The tool returns an array of up to 20 hits containing `path`, `heading`, `start_line`, `end_line`, and a short `snippet`.\n- Progressive data retrieval uses the standard read tool with line offsets: `start_line` and `end_line` are 1-based, inclusive, and refer to lines of the raw file in exactly the coordinate space the harness `read` tool reports — and therefore also `grep`, `bash`, and any editor.\n- Prefer the snippet; it is often enough to answer. If a range is needed, always pass the range (`start_line`/`end_line`). If a pagination footer reports a cap, continue with a second bounded read rather than reading to the end of the file.\n- If the result is an empty array `[]`, do not guess or read random files. Rephrase your query and search again.',
	});
	ctx.tools.register(searchCorpusTool);
}
