import { defineTool, type ToolRunContext } from '@deepseek-ai/dsh-tools'
import { HarnessError } from '@deepseek-ai/dsh-llm'
import { SearchEngine, type SearchHit } from '@quantification/dsh-search'

/** Error raised by the adapter when the search engine is unavailable or fails. */
class SearchCorpusError extends HarnessError {
	constructor(message: string, code: string, options?: ErrorOptions) {
		super(message, code, options)
	}
}

/**
 * Discover the search engine service and delegate search to it.
 *
 * The engine plugin owns retrieval: index, ranking, snippet, heading, and raw-line
 * coordinates (`start_line`/`end_line` match the harness `read` tool coordinate space).
 * The factory only owns tool registration, schema, agent I/O, and error mapping.
 *
 * @param engine  the Cordis-registered SearchEngine service instance
 * @param query   the agent-supplied search query
 * @param exec    the execution context carrying the abort signal
 * @returns array of hit objects, each with `path`, `heading`, `start_line`, `end_line`, `snippet`
 * @throws {SearchCorpusError} if the engine's `search` method rejects
 */
async function searchCorpus(engine: SearchEngine, query: string, exec: ToolRunContext): Promise<SearchHit[]> {
	let result: SearchHit[] = await engine.search(
		{ query },
		{ limit: 20, signal: exec.signal },
	)
	return result.map((r) => ({
		path: r.path,
		heading: r.heading,
		start_line: r.start_line,
		end_line: r.end_line,
		snippet: r.snippet,
	}))
}

/**
 * Build a ready-to-register `ToolDefinition` for corpus search.
 *
 * The caller (the manager plugin) supplies the `SearchEngine` instance plus the
 * tool name and description, then registers the returned definition via
 * `ctx.tools.register(...)`.
 *
 * @param engine  the SearchEngine instance to delegate retrieval to
 * @param options.name  stable tool name (e.g. `search_corpus`)
 * @param options.description  human-readable description sent to the model
 * @returns a registry-ready `ToolDefinition` (whatever `defineTool` returns)
 */
export function createSearchCorpusTool(
	engine: SearchEngine,
	{ name, description }: { name: string; description: string },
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
						heading: { type: 'string', required: true },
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
			return await searchCorpus(engine, args.query, exec)
		}
	})
}

export type { SearchCorpusError }
