import { defineTool } from '@deepseek-ai/dsh-tools';
export function createSearchCorpusTool({ runSearch }) {
    return defineTool({
        name: 'search_corpus',
        description: 'Search the documentation corpus to locate relevant sections, concepts, API endpoints, error codes, or configuration details. This tool returns compact pointers, NOT full text.\n\nWHEN TO USE:\n- You are starting a new query and need to discover which file or section contains the answer.\n- You need to find exact error codes, parameter names, or conceptual explanations.\n\nWHEN NOT TO USE:\n- Do NOT use this to read the contents of a file you have already found. Use the standard read tool instead.\n\nHOW TO CALL:\n- Provide a precise `query`. Use exact strings for error codes/parameters, or natural language for concepts.\n\nWORKFLOW & OUTPUT:\n- The tool returns an array of up to 20 hits containing `path`, `heading`, `start_line`, `end_line`, and a short `snippet`.\n- Progressive data retrieval uses the standard read tool with line offsets: `start_line` and `end_line` are 1-based, inclusive, and refer to lines of the raw file in exactly the coordinate space the harness `read` tool reports — and therefore also `grep`, `bash`, and any editor.\n- Prefer the snippet; it is often enough to answer. If a range is needed, always pass the range (`start_line`/`end_line`). If a pagination footer reports a cap, continue with a second bounded read rather than reading to the end of the file.\n- If the result is an empty array `[]`, do not guess or read random files. Rephrase your query and search again.',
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
            render: (_args, value) => [{ type: 'text', text: JSON.stringify(value, null, 2) }]
        },
        async execute(args, exec) {
            // args is strictly typed from the schema: { query: string }
            // exec carries immutable identity + token; exec.signal is the operational field for cancellation
            return await runSearch(args.query, exec);
        }
    });
}
//# sourceMappingURL=search_corpus.js.map