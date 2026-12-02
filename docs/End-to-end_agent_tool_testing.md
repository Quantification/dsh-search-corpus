# End-to-end testing agent-facing tools without LLM

## Core principle

DSH tests agent-facing tools by **driving the tool invocation directly**, as if it were an agent's call, bypassing the LLM entirely. This follows the pattern in the Cordis tutorial "7. Into the harness":

1. Register the tool via `ctx.tools.register(defineTool({...}))`.
2. Drive a call through the real execution path using `tool.execute(args, exec)` directly, or through `ctx.tools.execute({ calls: [...], signal })` for the full pipeline.

No model provider, no agent loop, no session persistence is required. The test exercises the tool's schema validation, argument coercion, `execute()` body, error mapping, and output rendering exactly as the DSH executor would.

## Two testing levels

### Level 1 — Unit-level: `tool.execute()` directly

A `ToolDefinition` returned by `defineTool` exposes `execute(args, exec)`. The test constructs a minimal `ToolRunContext` — for `search_corpus`, the body only reads `exec.signal` — and invokes it directly. This tests the tool's business logic without Cordis at all.

```ts
import { createSearchCorpusTool } from '../dsh-search-manager/lib/toolDefinitionFactory.js'

class MockSearchEngine extends SearchEngine {
  get search_engine_id() { return 'mock-lucivy' }
  get name() { return 'Mock Lucivy' }
  get version() { return '0.1.0-test' }

  async search(input, _opts) {
    if (input.query.trim() === '') {
      throw new Error('query must be non-empty')
    }
    return [{
      path: '/abs/path/corpus-stub.md',
      heading: 'DSH Stub Corpus',
      start_line: 1,
      end_line: 1,
      snippet: '# DSH Stub Corpus',
    }]
  }
}

function mockExec(query) {
  return {
    callId: 'test-call-1',
    rootCallId: 'test-call-1',
    name: 'search_corpus',
    arguments: { query },
    signal: new AbortController().signal,
    agent: undefined,
    toolSet: undefined,
    parent: undefined,
    token: Symbol('test-token'),
    deferContext: () => {},
    concludeTurn: () => {},
  }
}

const engine = new MockSearchEngine()
const tool = createSearchCorpusTool(engine, {
  name: 'search_corpus',
  description: 'Search the documentation corpus',
})

const result = await tool.execute({ query: 'stub corpus' }, mockExec('stub corpus'))
```

### Level 2 — End-to-end: Cordis plugin chain

The `search_corpus` tool is registered by Cordis plugin `dsh-search-manager` (`inject: ['tools', 'systemPrompt', 'search-engine-registry']`). It delegates to a `SearchEngine` obtained from the `SearchEngineRegistry` Cordis service, which is populated by provider `dsh-lucivy` registering its `SearchEngineFactory`.

The end-to-end test mirrors the real plugin chain in dependency order:

1. Create a root Cordis `Context`.
2. Provide `SearchEngineRegistry` (what `dsh-search`'s `apply()` does via `new SearchEngineRegistry(ctx)`).
3. Register the `SearchEngineFactory` (what `dsh-lucivy`'s `apply()` does via `registry.register(factory)`).
4. Call `dsh-search-manager`'s `apply()` with minimal `tools`/`systemPrompt` stand-ins (what the plugin does via `ctx.tools.register()`).
5. Retrieve the registered `search_corpus` tool and call `tool.execute()` directly.

```ts
import { Context } from '@deepseek-ai/cordis'
import { SearchEngine, SearchEngineRegistry } from '../dsh-search/lib/index.js'

const ctx = new Context()

// Minimal stand-ins for services dsh-search-manager injects.
const systemPrompt = { section(_config) {} }
const registeredTools = new Map()
const tools = {
  register(definition) {
    registeredTools.set(definition.name, definition)
    return () => registeredTools.delete(definition.name)
  },
}

// Step 1: SearchEngineRegistry (dsh-search plugin role)
const registry = new SearchEngineRegistry(ctx)
ctx['search-engine-registry'] = registry

// Step 2: Register factory (dsh-lucivy plugin role)
const { LucivySearchService } = await import('../dsh-lucivy/lib/lucivy-search-service.js')
const lucivyFactory = {
  search_engine_id: 'lucivy',
  name: 'Lucivy',
  description: 'Stub Lucivy-backed search engine for @quantification/dsh-search',
  create: (_ctx) => new LucivySearchService(_ctx),
}
registry.register(lucivyFactory)

// Step 3: Register tool (dsh-search-manager plugin role)
const { apply: applySearchManager } = await import('../dsh-search-manager/lib/index.js')
const managerCtx = Object.create(ctx)
managerCtx.tools = tools
managerCtx.systemPrompt = systemPrompt
managerCtx['search-engine-registry'] = registry
applySearchManager(managerCtx)

// Step 4: Retrieve and invoke the tool as an agent would
const toolDef = registeredTools.get('search_corpus')
const result = await toolDef.execute(
  { query: 'corpus stub' },
  mockExec('corpus stub'),
)
```

## What to verify

| Assertion | How to check |
|---|---|
| Tool is registered under `search_corpus` | `registeredTools.get('search_corpus')` is defined |
| Tool has a model-facing description | `typeof toolDef.description === 'string'` |
| `execute` returns hits | Result is a non-empty array of hit objects |
| Hit shape | Each hit has `path`, `heading`, `start_line`, `end_line`, `snippet` |
| Line coordinates | `start_line`/`end_line` are 1-based, inclusive, `end_line >= start_line` |
| `path` resolves with `read` | `read(path, { offset: start_line, limit: end_line - start_line + 1 })` returns the snippet's lines |
| Snippet is verbatim | `snippet` is a contiguous substring of raw lines between `start_line` and `end_line` |
| Empty query rejection | `search({ query: '   ' })` throws |
| Dedupe by `(path, heading)` | No duplicate `(path, heading)` pairs in results |

## Running the test

From the bundle root directory:

```bash
npm run build --workspaces --if-present   # compile TS to lib/
npm test                                   # run node test/search-corpus-e2e.mjs
```

The root `package.json` defines:

```json
"scripts": {
  "build": "tsc -b tsconfig.json",
  "test": "node test/search-corpus-e2e.mjs"
}
```

The test file imports from the built `lib/` directories using relative paths, so it works after `npm run build` without needing the full DSH host, an LLM provider, or a session.

## Example output

```
=== Unit-level test: createSearchCorpusTool directly ===
Tool name: search_corpus
Result: [...]
Unit-level test: PASSED

=== End-to-end test: Cordis plugin chain ===
Tool registered: search_corpus
Tool description present: true
Tool result: [... 7 hits ...]
End-to-end test: PASSED

All tests passed.
```

## References

- Cordis tutorial "7. Into the harness": `ctx.tools.register()` + `ctx.tools.execute()` / `tool.execute()` without a model.
- `@quantification/dsh-search`: `SearchEngine`, `SearchEngineRegistry`, `SearchRequest`, `SearchHit` contract.
- `@quantification/dsh-search-manager`: `createSearchCorpusTool` factory, `apply()` plugin entry.
- `@quantification/dsh-lucivy`: `LucivySearchService` stub engine provider.
