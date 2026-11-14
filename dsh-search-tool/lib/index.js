import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import z from "@deepseek-ai/schemastery";
import { HarnessError, ToolCallId } from "@deepseek-ai/dsh-llm";
import { createSearchCorpusTool } from "./tools/search_corpus.js";
const __dirname = dirname(fileURLToPath(import.meta.url));
const pluginRoot = resolve(__dirname, "..");
/** Tool name registered by the search-engine plugin that owns retrieval. */
const ENGINE_SEARCH_TOOL = "search-corpus:search";
/** Stable Cordis plugin identity. Matches the bundle row id in cordis.patch.yml. */
export const name = "dsh-search-tool";
/** DSH services this plugin requires before it can mount. */
export const inject = ["tools", "systemPrompt", "workingDirectory"];
/** Plugin configuration schema. `docsDir` is the only field the adapter owns. */
export const Config = z.object({
    /** Path to the text corpus directory to index and search. */
    docsDir: z.string().min(1).default("../dsh-docs").description("Path to the text corpus directory to index and search. Defaults to ../dsh-docs."),
});
/** Error raised by the adapter for delegation failures, carrying a stable error code. */
class SearchCorpusError extends HarnessError {
    constructor(message, code, options) {
        super(message, code, options);
    }
}
/** Plugin entry point: registers the tool and system-prompt section. */
export function apply(ctx, config) {
    const docsDir = resolve(config.docsDir);
    ctx.systemPrompt.section({
        name: "tool:search-corpus",
        order: ctx.systemPrompt.getSectionOrder?.("TOOL_XAPIAN_SEARCH") ?? 500,
        text: () => "Use search_corpus to locate relevant sections in the configured text corpus. Hits carry `path`, `start_line`, `end_line`, and a `snippet`; use the standard read tool with those line offsets to fetch the exact content when a range is needed.",
    });
    /**
     * Delegate search to the engine plugin's registered search tool.
     *
     * The engine plugin owns retrieval: index, ranking, snippet, heading, and raw-line
     * coordinates (`start_line`/`end_line` match the harness `read` tool coordinate space).
     * The adapter only owns tool registration, schema, system-prompt, agent I/O, error
     * mapping, and a cheap docsDir sanity check.
     */
    async function searchCorpus(query, exec) {
        if (!existsSync(docsDir)) {
            throw new SearchCorpusError(`Corpus directory does not exist: ${docsDir}`, "SEARCH_CORPUS_DIR_MISSING");
        }
        const workdir = exec.agent === void 0 ? process.cwd() : await ctx.workingDirectory.ensure(exec.agent, exec.signal);
        let result;
        try {
            result = await ctx.tools.execute({
                callId: ToolCallId(`${exec.callId}:search-corpus`),
                name: ENGINE_SEARCH_TOOL,
                arguments: { query, limit: 10, workdir },
                signal: exec.signal,
                parent: exec.token,
            });
        }
        catch (error) {
            if (error instanceof HarnessError)
                throw error;
            throw new SearchCorpusError(`Search engine delegation failed: ${error instanceof Error ? error.message : String(error)}`, "SEARCH_CORPUS_ENGINE_FAILED", { cause: error });
        }
        return Array.isArray(result) ? result.map((r) => ({
            path: String(r?.path ?? ""),
            heading: String(r?.heading ?? ""),
            start_line: Number(r?.start_line ?? 1),
            end_line: Number(r?.end_line ?? 1),
            snippet: String(r?.snippet ?? ""),
        })) : [];
    }
    const searchCorpusTool = createSearchCorpusTool({ runSearch: (query, exec) => searchCorpus(query, exec) });
    ctx.tools.register(searchCorpusTool);
}
//# sourceMappingURL=index.js.map