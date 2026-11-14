import z from "@deepseek-ai/schemastery";
import { HarnessError } from "@deepseek-ai/dsh-llm";
/** Stable Cordis plugin identity. Matches the bundle row id in cordis.patch.yml. */
export declare const name = "dsh-search-tool";
/** DSH services this plugin requires before it can mount. */
export declare const inject: string[];
/** Plugin configuration schema. `docsDir` is the only field the adapter owns. */
export declare const Config: z<Schemastery.ObjectS<NoInfer<{
    /** Path to the text corpus directory to index and search. */
    docsDir: z<string, string, "defined">;
}>>, Schemastery.ObjectT<NoInfer<{
    /** Path to the text corpus directory to index and search. */
    docsDir: z<string, string, "defined">;
}>>, "plain">;
/** Error raised by the adapter for delegation failures, carrying a stable error code. */
declare class SearchCorpusError extends HarnessError {
    constructor(message: string, code: string, options?: {
        cause?: unknown;
    });
}
/** Plugin entry point: registers the tool and system-prompt section. */
export declare function apply(ctx: any, config: {
    docsDir: string;
}): void;
export type { SearchCorpusError };
//# sourceMappingURL=index.d.ts.map