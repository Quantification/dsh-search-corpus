import { z } from "@deepseek-ai/schemastery";

export const ConfigSchema: z.ZodType<SearchCorpusConfig>;

export interface SearchCorpusConfig {
	docsDir: string;
}

export declare const name: "search-corpus";
export declare const inject: readonly string[];
export declare const Config: z.ZodType<SearchCorpusConfig>;
export declare function apply(ctx: any, config: SearchCorpusConfig): void;
