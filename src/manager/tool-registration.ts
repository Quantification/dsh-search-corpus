import { type Context } from '@deepseek-ai/cordis'
import { HarnessError } from '@deepseek-ai/dsh-error'
import {
	SearchEngine,
	SearchEngineRegistry,
	ALREADY_REGISTERED_CODE,
	CONTEXT_ALREADY_BOUND_CODE,
	CONTEXT_NOT_BOUND_CODE,
	INVALID_SEARCHER_CODE,
	NOT_REGISTERED_CODE,
	REGISTRATION_FAILED_CODE,
	REGISTERED_CODE,
	UNREGISTRATION_FAILED_CODE,
	UNREGISTERED_CODE,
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

/** Cordis plugin context captured by `apply()` / `bindContext()`; cleared when the owning fiber disposes. */
let pluginCtx: SearchManagerContext | undefined = undefined;

/** Everything one registration owns, kept so `unregister_tool()` can revoke it completely. */
interface ToolRegistration {
	systemPrompt: () => void;
	tools: () => void;
	searcher: CorpusSearcher;
}

/** Disposers for tool registrations performed by `register_tool`, keyed by tool_name. */
const toolDisposers = new Map<string, ToolRegistration>();

/** Machine-routable code carried by a thrown value, when it has one.
 *  Only a HarnessError's taxonomy code qualifies; incidental `.code`
 *  properties of uncoded failures (e.g. Node's ENOENT/EACCES) are not
 *  routable identities and fall back to the caller's `*_FAILED` code. */
function errorCodeOf(err: unknown): string | undefined {
	return err instanceof HarnessError && err.code !== '' ? err.code : undefined;
}

/** Close a searcher handle when the concrete class offers `close()`; never throws. */
function closeSearcherQuietly(searcher: CorpusSearcher | undefined, context: string): void {
	try {
		(searcher as { close?: () => void } | undefined)?.close?.();
	} catch (err) {
		pluginCtx?.logger('dsh-search-corpus.manager').error(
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
function revokeRegistration(tool_name: string, entry: ToolRegistration): string[] {
	const failures: string[] = [];
	try {
		entry.systemPrompt();
	} catch (err) {
		failures.push(`system-prompt section: ${formatErrorChain(err)}`);
	}
	try {
		entry.tools();
	} catch (err) {
		failures.push(`tool registration: ${formatErrorChain(err)}`);
	}
	closeSearcherQuietly(entry.searcher, `unregister "${tool_name}"`);
	toolDisposers.delete(tool_name);
	return failures;
}

/** Bind the Cordis context, invoked by index.ts `apply()`.
 * All registration wiring lives here, not in `apply()`, so consumers call
 * `register_tool()` directly on demand instead of via a factory-registration callback.
 * The binding is owned by the context's fiber: disposal revokes every live
 * registration and clears the binding, so a plugin reload can bind again.
 *
 * @param ctx - the Cordis context injected into dsh-search-manager.
 * @throws {HarnessError} `CONTEXT_ALREADY_BOUND` if a context is currently bound.
 */
export function bindContext(ctx: SearchManagerContext): void {
	if (pluginCtx !== undefined) {
		throw new HarnessError(
			'dsh-search-manager: apply() already invoked; plugin context is already bound',
			CONTEXT_ALREADY_BOUND_CODE,
		);
	}
	pluginCtx = ctx;
	ctx.effect(() => () => {
		for (const [tool_name, entry] of [...toolDisposers]) {
			revokeRegistration(tool_name, entry);
		}
		if (pluginCtx === ctx) pluginCtx = undefined;
	});
}

/** Report whether a tool is currently registered (has disposers tracked). */
export function isRegistered(tool_name: string): boolean {
	return toolDisposers.has(tool_name);
}

/** Compose and perform the full tool registration: system-prompt section + tool definition.
 *
 * Public entry point for the settings-driven workflow: the WebUI edit card packs
 * a `ToolSetting` and passes it here; this function owns every composition step.
 * Registration is transactional: if tool registration fails after the
 * system-prompt section was added, the section (and the searcher handle)
 * is rolled back so no half-registration leaks.
 *
 * @param toolSetting - the single object argument implementing ToolSetting.
 * @returns a structured outcome: `ok`, machine-routable `code`, and the
 *          human-readable diagnostic message (chain-rendered on failure).
 */
export function register_tool(toolSetting: ToolSetting): OperationOutcome {
	const log = () => pluginCtx?.logger('dsh-search-corpus.manager');
	if (!pluginCtx) {
		return {
			ok: false,
			code: CONTEXT_NOT_BOUND_CODE,
			message: 'Registration failed: dsh-search-manager context is not bound.',
		};
	}

	if (isRegistered(toolSetting.tool_name)) {
		return {
			ok: true,
			code: ALREADY_REGISTERED_CODE,
			message: `Tool "${toolSetting.tool_name}" is already registered.`,
		};
	}

	let corpusSearcher: CorpusSearcher | undefined;
	let disposeSystemPrompt: (() => void) | undefined;
	try {
		const registry = pluginCtx['search-engine-registry']
		const searchEngine = registry.getSearchEngine(toolSetting.search_engine_id)
		corpusSearcher = searchEngine.create(toolSetting.path_to_corpus)
		if (!corpusSearcher || typeof corpusSearcher.search !== 'function') {
			throw new HarnessError(
				`SearchEngine "${toolSetting.search_engine_id}" did not return a valid CorpusSearcher`,
				INVALID_SEARCHER_CODE,
			)
		}
		disposeSystemPrompt = pluginCtx.systemPrompt.section({
			name: 'tool:' + toolSetting.tool_name,
			order: toolSetting.tool_system_prompt_section_order,
			text: () => toolSetting.tool_system_prompt_section,
		});

		const searchCorpusTool = createSearchCorpusTool(corpusSearcher, {
			name: toolSetting.tool_name,
			description: toolSetting.tool_description,
			logger: pluginCtx.logger('dsh-search-corpus.manager'),
		});
		let disposeTools: () => void;
		try {
			disposeTools = pluginCtx.tools.register(searchCorpusTool);
		} catch (err) {
			// Roll back the prompt section before reporting: leaving it
			// registered would leak a section for a tool that does not exist.
			try {
				disposeSystemPrompt();
			} catch (rollbackErr) {
				log()?.error(
					`dsh-search-corpus: rollback of system-prompt section for "${toolSetting.tool_name}" failed: ${formatErrorChain(rollbackErr)}`,
				);
			}
			disposeSystemPrompt = undefined;
			throw err;
		}

		toolDisposers.set(toolSetting.tool_name, {
			systemPrompt: disposeSystemPrompt,
			tools: disposeTools,
			searcher: corpusSearcher,
		});

		log()?.info(
			`dsh-search-corpus: tool "${toolSetting.tool_name}" registered (engine "${toolSetting.search_engine_id}", corpus "${toolSetting.path_to_corpus}")`,
		);
		return {
			ok: true,
			code: REGISTERED_CODE,
			message: `Tool "${toolSetting.tool_name}" registered (engine "${toolSetting.search_engine_id}").`,
		};
	} catch (err) {
		closeSearcherQuietly(corpusSearcher, `failed registration of "${toolSetting.tool_name}"`);
		const message = `Registration failed for "${toolSetting.tool_name}": ${formatErrorChain(err)}`;
		log()?.error(message);
		return { ok: false, code: errorCodeOf(err) ?? REGISTRATION_FAILED_CODE, message };
	}
}

/** Revoke a previously registered tool: remove its `tools.register()` contribution,
 * its `tool:<name>` system-prompt section, and its searcher handle.
 *
 * @param tool_name - stable name of the tool to unregister.
 * @returns a structured outcome; partial revocation failures are aggregated
 *          into `message` under `UNREGISTRATION_FAILED`, but the entry is
 *          always removed so the tool cannot get stuck half-registered.
 */
export function unregister_tool(tool_name: string): OperationOutcome {
	const entry = toolDisposers.get(tool_name);
	if (!entry) {
		return {
			ok: true,
			code: NOT_REGISTERED_CODE,
			message: `Tool "${tool_name}" is not registered.`,
		};
	}

	const failures = revokeRegistration(tool_name, entry);
	const log = pluginCtx?.logger('dsh-search-corpus.manager');
	if (failures.length > 0) {
		const message = `Unregistration failed for "${tool_name}": ${failures.join('; ')}`;
		log?.error(`dsh-search-corpus: ${message}`);
		return { ok: false, code: UNREGISTRATION_FAILED_CODE, message };
	}
	log?.info(`dsh-search-corpus: tool "${tool_name}" unregistered`);
	return {
		ok: true,
		code: UNREGISTERED_CODE,
		message: `Tool "${tool_name}" unregistered successfully.`,
	};
}
