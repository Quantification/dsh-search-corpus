import { defineTool, type ToolRunContext } from '@deepseek-ai/dsh-tools'
import { HarnessError } from '@deepseek-ai/dsh-error'
import { SEARCH_FAILED_CODE, formatErrorChain, type CorpusSearcher, type SearchHit } from '@quantification/dsh-search'

/**
 * Error raised by the adapter when the search engine fails fatally.
 * Already-coded failures (provider `HarnessError`s such as `ToolArgsError`)
 * and abort reasons are never wrapped in this class — they pass through
 * unchanged so the tool pipeline records their original identity.
 */
class SearchCorpusError extends HarnessError {
	constructor(message: string, code: string, options?: ErrorOptions) {
		super(message, code, options)
	}
}

/** Minimal logger shape used here; satisfied by Cordis `Logger` instances. */
export interface SearchToolLogger {
	error: (...args: any[]) => void
}

/**
 * Whether a search failure must propagate unchanged: already-coded
 * `HarnessError`s (including `ToolArgsError`/`INVALID_ARGS` and provider
 * codes) keep their identity for pipeline recording, and the caller's
 * abort reason (or any `AbortError`-named throw) keeps the pipeline's
 * ABORTED classification. Everything else is wrapped by the caller.
 */
function isPassThroughFailure(error: unknown, signal: AbortSignal | undefined): boolean {
	if (error instanceof HarnessError) return true
	if (signal && error === signal.reason) return true
	return (
		error !== null
		&& typeof error === 'object'
		&& (error as { name?: unknown }).name === 'AbortError'
	)
}

/**
 * Discover the search engine service and delegate search to it.
 *
 * The engine plugin owns retrieval: index, ranking, snippet, context, and raw-line
 * coordinates (`start_line`/`end_line` match the harness `read` tool coordinate space).
 * The factory only owns tool registration, schema, agent I/O, and error mapping.
 *
 * @param searcher  the CorpusSearcher instance
 * @param query   the agent-supplied search query
 * @param exec    the execution context carrying the abort signal
 * @param logger  optional bundle logger; fatal uncoded failures are logged
 *                once here (with cause chain) before being wrapped.
 * @returns array of hit objects, each with `path`, `start_line`, `end_line`, `snippet`, and optional `context`
 * @throws {SearchCorpusError} if the engine's `search` method rejects with an
 *         uncoded failure; coded errors and abort reasons propagate unchanged.
 */
async function searchCorpus(
	searcher: CorpusSearcher,
	query: string,
	exec: ToolRunContext,
	logger?: SearchToolLogger,
): Promise<SearchHit[]> {
	let result: SearchHit[]
	try {
		result = await searcher.search(
			{ query },
			{ limit: 20, signal: exec.signal },
		)
	} catch (error) {
		if (isPassThroughFailure(error, exec.signal)) throw error
		const wrapped = new SearchCorpusError(
			`search failed for corpus "${searcher.path_to_corpus}": ${formatErrorChain(error)}`,
			SEARCH_FAILED_CODE,
			{ cause: error },
		)
		logger?.error(wrapped)
		throw wrapped
	}
	return result.map((r) => ({
		path: r.path,
		...(r.context ? { context: { ...r.context } } : {}),
		start_line: r.start_line,
		end_line: r.end_line,
		snippet: r.snippet,
	}))
}

/**
 * Build a ready-to-register `ToolDefinition` for corpus search.
 *
 * The caller (the manager plugin) supplies the `CorpusSearcher` instance plus the
 * tool name and description, then registers the returned definition via
 * `ctx.tools.register(...)`.
 *
 * @param searcher  the CorpusSearcher instance to delegate retrieval to
 * @param options.name  stable tool name (e.g. `search_corpus`)
 * @param options.description  human-readable description sent to the model
 * @param options.logger  optional bundle logger for fatal search failures
 * @returns a registry-ready `ToolDefinition` (whatever `defineTool` returns)
 */
export function createSearchCorpusTool(
	searcher: CorpusSearcher,
	{ name, description, logger }: { name: string; description: string; logger?: SearchToolLogger },
) {
	return defineTool({
		name,
		description,
		parameters: {
			query: {
				type: 'string',
				required: true,
				description: 'The search query. Use exact terms for errors/parameters, or natural language for concepts.'
			}
		},
		output: {
			schema: {
				type: 'array',
				items: {
					type: 'object',
					additionalProperties: false,
					properties: {
						path: { type: 'string', required: true },
						context: {
							type: 'object',
							additionalProperties: false,
							properties: {
								kind: { type: 'string', required: true },
								label: { type: 'string', required: true },
								start_line: { type: 'integer', required: true },
								end_line: { type: 'integer', required: true }
							}
						},
						start_line: { type: 'integer', required: true },
						end_line: { type: 'integer', required: true },
						snippet: { type: 'string', required: true }
					}
				}
			},
			render: (_args: any, value: any) => [{ type: 'text', text: JSON.stringify(value, null, 2) }]
		},
		async execute(args: { query: string }, exec: any) {
			// args is strictly typed from the schema: { query: string }
			// exec carries immutable identity + token; exec.signal is the operational field for cancellation
			return await searchCorpus(searcher, args.query, exec, logger)
		}
	})
}

export type { SearchCorpusError }
