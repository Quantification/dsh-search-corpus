import { type Context } from '@deepseek-ai/cordis'
import { HarnessError } from '@deepseek-ai/dsh-error'
import {
	SearchEngine,
	SearchEngineRegistry,
	INVALID_SEARCHER_CODE,
	REGISTRATION_FAILED_CODE,
	REGISTERED_CODE,
	formatErrorChain,
	type CorpusSearcher,
	type OperationOutcome,
} from '@quantification/dsh-search'
import type { ToolSetting } from '../shared/tool-setting.js'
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
		}) => () => void;
	};
	/** Tools registry, injected by the plugin at mount time. */
	tools: {
		register: (tool: any) => () => void;
	};
	/** Cordis logger service ('dsh-search-corpus.manager' names the bundle logger). */
	logger: {
		(name?: string): { error: (...args: any[]) => void; warn: (...args: any[]) => void; info: (...args: any[]) => void };
		error: (...args: any[]) => void;
		warn: (...args: any[]) => void;
		info: (...args: any[]) => void;
	};
	/** Effect registration from the underlying Cordis context (owns lifecycle cleanup). */
	effect: (callback: () => void | (() => void)) => () => void;
};

/**
 * Everything one registration owns. Instances live in the
 * SearchToolManager service's map — never in module state — so there is
 * exactly one owner per live manager service instance.
 *
 * `engine` and `settingSignature` record what the registration was built
 * from, so reconcile can detect engine replacement and settings edits
 * and rebuild the registration instead of leaving it stale.
 */
export interface ToolRegistration {
	toolName: string;
	/** The exact SearchEngine object the searcher was created from. */
	engine: SearchEngine;
	/** Signature of the ToolSetting fields that shape the live tool. */
	settingSignature: string;
	disposeSystemPrompt: () => void;
	disposeTools: () => void;
	searcher: CorpusSearcher;
}

/**
 * Fingerprint of the ToolSetting fields that shape a live registration:
 * identity, model-facing text, engine and corpus. Toggle/diagnostic
 * fields are deliberately excluded — they describe desired/bookkeeping
 * state, not the built tool.
 */
export function settingSignature(setting: ToolSetting): string {
	return JSON.stringify([
		setting.tool_name,
		setting.tool_description,
		setting.tool_system_prompt_section,
		setting.tool_system_prompt_section_order,
		setting.search_engine_id,
		setting.path_to_corpus,
	]);
}

/** Machine-routable code carried by a thrown value, when it has one.
 *  Only a HarnessError's taxonomy code qualifies; incidental `.code`
 *  properties of uncoded failures (e.g. Node's ENOENT/EACCES) are not
 *  routable identities and fall back to the caller's `*_FAILED` code. */
function errorCodeOf(err: unknown): string | undefined {
	return err instanceof HarnessError && err.code !== '' ? err.code : undefined;
}

/** Close a searcher handle when the concrete class offers `close()`; never throws. */
function closeSearcherQuietly(ctx: SearchManagerContext, searcher: CorpusSearcher | undefined, context: string): void {
	try {
		(searcher as { close?: () => void } | undefined)?.close?.();
	} catch (err) {
		ctx.logger('dsh-search-corpus.manager').error(
			`dsh-search-corpus: failed to close searcher (${context}): ${formatErrorChain(err)}`,
		);
	}
}

/**
 * Revoke one registration completely: both disposers are always attempted
 * (each isolated), the searcher handle is closed, and the map entry is
 * always removed — a half-unregistered tool must never get stuck. Returns
 * the revocation failures, if any, for the caller to report.
 */
export function revokeRegistration(
	ctx: SearchManagerContext,
	registrations: Map<string, ToolRegistration>,
	toolName: string,
	entry: ToolRegistration,
): string[] {
	const failures: string[] = [];
	try {
		entry.disposeSystemPrompt();
	} catch (err) {
		failures.push(`system-prompt section: ${formatErrorChain(err)}`);
	}
	try {
		entry.disposeTools();
	} catch (err) {
		failures.push(`tool registration: ${formatErrorChain(err)}`);
	}
	closeSearcherQuietly(ctx, entry.searcher, `unregister "${toolName}"`);
	registrations.delete(toolName);
	return failures;
}

/** Result of one transactional registration attempt. */
export interface RegistrationAttempt {
	outcome: OperationOutcome;
	registration?: ToolRegistration;
}

/**
 * Compose and perform one tool registration: engine lookup + searcher
 * creation, system-prompt section, then `ctx.tools.register()`.
 * Transactional: if tool registration fails after the prompt section
 * was added, the section (and the searcher handle) is rolled back so
 * no half-registration leaks. The caller owns the registrations map
 * and the already-registered policy; this helper only builds.
 */
export function createRegistration(
	ctx: SearchManagerContext,
	registry: SearchEngineRegistry,
	toolSetting: ToolSetting,
): RegistrationAttempt {
	const log = ctx.logger('dsh-search-corpus.manager');

	let corpusSearcher: CorpusSearcher | undefined;
	let disposeSystemPrompt: (() => void) | undefined;
	let searchEngine: SearchEngine | undefined;
	try {
		searchEngine = registry.getSearchEngine(toolSetting.search_engine_id)
		corpusSearcher = searchEngine.create(toolSetting.path_to_corpus)
		if (!corpusSearcher || typeof corpusSearcher.search !== 'function') {
			throw new HarnessError(
				`SearchEngine "${toolSetting.search_engine_id}" did not return a valid CorpusSearcher`,
				INVALID_SEARCHER_CODE,
			)
		}
		disposeSystemPrompt = ctx.systemPrompt.section({
			name: 'tool:' + toolSetting.tool_name,
			order: toolSetting.tool_system_prompt_section_order,
			text: () => toolSetting.tool_system_prompt_section,
		});

		const searchCorpusTool = createSearchCorpusTool(corpusSearcher, {
			name: toolSetting.tool_name,
			description: toolSetting.tool_description,
			logger: ctx.logger('dsh-search-corpus.manager'),
		});
		let disposeTools: () => void;
		try {
			disposeTools = ctx.tools.register(searchCorpusTool);
		} catch (err) {
			// Roll back the prompt section before reporting: leaving it
			// registered would leak a section for a tool that does not exist.
			try {
				disposeSystemPrompt();
			} catch (rollbackErr) {
				log.error(
					`dsh-search-corpus: rollback of system-prompt section for "${toolSetting.tool_name}" failed: ${formatErrorChain(rollbackErr)}`,
				);
			}
			disposeSystemPrompt = undefined;
			throw err;
		}

		log.info(
			`dsh-search-corpus: tool "${toolSetting.tool_name}" registered (engine "${toolSetting.search_engine_id}", corpus "${toolSetting.path_to_corpus}")`,
		);
		return {
			outcome: {
				ok: true,
				code: REGISTERED_CODE,
				message: `Tool "${toolSetting.tool_name}" registered (engine "${toolSetting.search_engine_id}").`,
			},
			registration: {
				toolName: toolSetting.tool_name,
				engine: searchEngine,
				settingSignature: settingSignature(toolSetting),
				disposeSystemPrompt,
				disposeTools,
				searcher: corpusSearcher,
			},
		};
	} catch (err) {
		closeSearcherQuietly(ctx, corpusSearcher, `failed registration of "${toolSetting.tool_name}"`);
		const message = `Registration failed for "${toolSetting.tool_name}": ${formatErrorChain(err)}`;
		log.error(message);
		return { outcome: { ok: false, code: errorCodeOf(err) ?? REGISTRATION_FAILED_CODE, message } };
	}
}
