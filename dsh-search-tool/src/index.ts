import z from "@deepseek-ai/schemastery";
import { defineTool } from "@deepseek-ai/dsh-tools";
import { HarnessError } from "@deepseek-ai/dsh-llm";
import { type Context } from "@deepseek-ai/cordis";
import { SearchEngine, type SearchHit } from "@quantification/dsh-search";
import { ToolRunContext } from "@deepseek-ai/dsh-tools";
import { createSearchCorpusTool } from "./tools/search_corpus.js";

/**
 * TypeScript declare wrapping: expose the registered search engine so consumers can
 * discover it as `ctx["corpus-search-engine"]` (typed as `SearchEngine`).
 */
declare module "@deepseek-ai/cordis" {
	interface Context {
		"corpus-search-engine": SearchEngine;
	}
}

/** Cordis context augmented with plugin-owned properties. */
type SearchToolContext = Context & {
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
export const name: string = "dsh-search-tool";
/** DSH services this plugin requires before it can mount. */
export const inject = ["tools", "systemPrompt", "corpus-search-engine"];

/** Cordis service id under which the search engine registers its SearchService. */
const SEARCH_SERVICE = "corpus-search-engine";

/** Error raised by the adapter when the search engine is unavailable or fails. */
class SearchCorpusError extends HarnessError {
	constructor(message: string, code: string, options?: ErrorOptions) {
		super(message, code, options);
	}
}

/** Plugin entry point: registers the tool and system-prompt section. */
export function apply(ctx: SearchToolContext): void {
	ctx.systemPrompt.section({
		name: "tool:search-corpus",
		order: 500,
		text: () =>
			"Use search_corpus to locate relevant sections in the configured text corpus. Hits carry `path`, `start_line`, `end_line`, and a `snippet`; use the standard read tool with those line offsets to fetch the exact content when a range is needed.",
	});

	const engine = ctx["corpus-search-engine"];
	if (!engine || typeof engine.search !== 'function') {
		throw new SearchCorpusError(
			`No search engine service registered as '${SEARCH_SERVICE}'`,
			"SEARCH_CORPUS_ENGINE_UNAVAILABLE",
		);
	}

	const searchCorpusTool = createSearchCorpusTool({
		runSearch: (query: string, exec: ToolRunContext) => searchCorpus(engine, query, exec),
	});
	ctx.tools.register(searchCorpusTool);
}

/**
 * Discover the search engine service and delegate search to it.
 *
 * The engine plugin owns retrieval: index, ranking, snippet, heading, and raw-line
 * coordinates (`start_line`/`end_line` match the harness `read` tool coordinate space).
 * The adapter only owns tool registration, schema, system-prompt, agent I/O, and error
 * mapping. It discovers the engine through Cordis injection (`inject` above) rather than
 * lazy `ctx.get` discovery.
 *
 * @param engine  the Cordis-registered SearchEngine service, injected via `inject: ["corpus-search-engine"]`
 * @param query   the agent-supplied search query
 * @param exec    the execution context carrying the abort signal
 * @returns array of hit objects, each with `path`, `heading`, `start_line`, `end_line`, `snippet`
 * @throws {SearchCorpusError} if the engine's `search` method rejects
 */
async function searchCorpus(engine: SearchEngine, query: string, exec: ToolRunContext): Promise<SearchHit[]> {
	let result: SearchHit[] = await engine.search(
		{ query },
		{ limit: 20, signal: exec.signal },
	);
	return result.map((r) => ({
		path: r.path,
		heading: r.heading,
		start_line: r.start_line,
		end_line: r.end_line,
		snippet: r.snippet,
	}));
}

export type { SearchCorpusError };
