import { defineTool } from '@deepseek-ai/dsh-tools'

export function createReadDocLinesTool({ readLines }) {
  return defineTool({
    name: 'read_doc_lines',
    description: 'Retrieve exact, line-numbered content from a specific section of a documentation file. This tool fetches the actual text bounded by line numbers to prevent context-window bloat.\n\nWHEN TO USE:\n- Immediately after `search_docs` returns a relevant hit, using the exact `path`, `start_line`, and `end_line` provided in that hit.\n- When you already know the exact file path and the specific line range you need to read.\n\nWHEN NOT TO USE:\n- Do NOT use this tool to search for concepts or guess which file contains the answer. Use `search_docs` first.\n- Do NOT use this tool to read an entire file from line 1 to 10000. Always use bounded ranges.\n\nHOW TO CALL:\n- `path`: Must be the exact relative path returned by `search_docs`.\n- `start_line` & `end_line`: Must be the exact integers returned by `search_docs`, or a specific bounded range you have identified. Keep ranges under 500 lines.\n\nWORKFLOW & OUTPUT:\n- The tool returns the requested text formatted with line numbers (e.g., "L45: ## Generating Invoices").\n- Check the `truncated` boolean in the response. If `true`, the range exceeded the hard limit; you must make another call to `read_doc_lines` with the next sequential line range to get the rest of the text.\n- If the tool returns an error, the path is invalid. Return to `search_docs` to find the correct path.',
    parameters: {
      path: {
        type: 'string',
        required: true,
        description: 'The exact relative file path returned by search_docs.'
      },
      start_line: {
        type: 'integer',
        required: true,
        description: 'The first line to read (1-indexed).'
      },
      end_line: {
        type: 'integer',
        required: true,
        description: 'The last line to read (inclusive).'
      }
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          path: { type: 'string', required: true },
          content: { type: 'string', required: true },
          truncated: { type: 'boolean', required: true }
        }
      },
      render: (_args, value) => [{ type: 'text', text: JSON.stringify(value, null, 2) }]
    },
    async execute(args, exec) {
      // args is strictly typed from the schema: { path: string; start_line: number; end_line: number }
      // exec carries immutable identity + token; exec.signal is the operational field for cancellation
      return await readLines(args, exec)
    }
  })
}
