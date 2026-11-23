import z from "@deepseek-ai/schemastery";
import { defineTool } from "@deepseek-ai/dsh-tools";
import { HarnessError } from "@deepseek-ai/dsh-llm";
import { type Context } from "@deepseek-ai/cordis";
import { SearchEngine } from "@quantification/dsh-search";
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

/** Stable Cordis plugin identity. Matches the bundle row id in cordis.patch.yml. */
export const name = "dsh-search-tool";
/** DSH services this plugin requires before it can mount. */
export const inject = ["tools", "systemPrompt", "corpus-search-engine"];

/** Cordis service id under which the search engine registers its SearchService. */
const SEARCH_SERVICE = "corpus-search-engine";

/** Error raised by the adapter when the search engine is unavailable or fails. */
class SearchCorpusError extends HarnessError {
	constructor(message: string, code: string, options?: { cause?: unknown }) {
		super(message, code, options);
	}
}

/** Plugin entry point: registers the tool and system-prompt section. */
export function apply(ctx: any): void {
	ctx.systemPrompt.section({
		name: "tool:search-corpus",
		order: ctx.systemPrompt.getSectionOrder?.("TOOL_XAPIAN_SEARCH") ?? 500,
		text: () =>
			"Use search_corpus to locate relevant sections in the configured text corpus. Hits carry `path`, `start_line`, `end_line`, and a `snippet`; use the standard read tool with those line offsets to fetch the exact content when a range is needed.",
	});

	/**
	 * Discover the search engine service and delegate search to it.
	 *
	 * The engine plugin owns retrieval: index, ranking, snippet, heading, and raw-line
	 * coordinates (`start_line`/`end_line` match the harness `read` tool coordinate space).
	 * The adapter only owns tool registration, schema, system-prompt, agent I/O, and error
	 * mapping. It discovers the engine through Cordis injection (`inject` above) rather than
	 * lazy `ctx.get` discovery.
	 */
	async function searchCorpus(query: string, exec: any): Promise<any[]> {
		const engine = ctx[SEARCH_SERVICE];
		if (!engine || typeof engine.search !== 'function') {
			throw new SearchCorpusError(
				`No search engine service registered as '${SEARCH_SERVICE}'`,
				"SEARCH_CORPUS_ENGINE_UNAVAILABLE",
			);
		}

		let result: any;
		try {
			result = await engine.search(
				{ query },
				{ limit: 20, signal: exec.signal },
			);
		} catch (error) {
			if (error instanceof HarnessError) throw error;
			throw new SearchCorpusError(
				`Search engine delegation failed: ${error instanceof Error ? error.message : String(error)}`,
				"SEARCH_CORPUS_ENGINE_FAILED",
				{ cause: error },
			);
		}

		return Array.isArray(result) ? result.map((r) => ({
			path: String(r?.path ?? ""),
			heading: String(r?.heading ?? ""),
			start_line: Number(r?.start_line ?? 1),
			end_line: Number(r?.end_line ?? 1),
			snippet: String(r?.snippet ?? ""),
		})) : [];
	}

	const searchCorpusTool = createSearchCorpusTool({ runSearch: (query: string, exec: any) => searchCorpus(query, exec) });
	ctx.tools.register(searchCorpusTool);
}

export type { SearchCorpusError };
