import { z } from "@deepseek-ai/schemastery";

export const ConfigSchema: z.ZodType<XapianSearchConfig>;

export interface XapianSearchConfig {
	docsDir: string;
	dbPath?: string;
	python?: string;
}

export declare const name: "search-corpus";
export declare const inject: readonly string[];
export declare const Config: z.ZodType<XapianSearchConfig>;
export declare function apply(ctx: any, config: XapianSearchConfig): void;
