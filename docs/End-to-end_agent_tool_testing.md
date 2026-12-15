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

class MockCorpusSearcher extends CorpusSearcher {
  path_to_corpus = '/mock/corpus'

  async search(input) {
    if (typeof input.query !== 'string' || input.query.trim() === '') {
      throw new Error('query must be non-empty')
    }
    return [{
      path: '/mock/corpus/stub.md',
      heading: 'Stub',
      start_line: 1,
      end_line: 1,
      snippet: '# Stub',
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

The runnable version of this unit test lives in `test/search-corpus-unit.mjs`.

### Level 2 — End-to-end: Cordis plugin chain

The `search_corpus` tool is registered by Cordis plugin `dsh-search-manager` (`inject: ['tools', 'systemPrompt', 'search-engine-registry']`). It delegates to a `CorpusSearcher` obtained from the `SearchEngineRegistry` Cordis service, which is populated by provider `dsh-lucivy` registering its `SearchEngine`.

**Important:** `dsh-search-manager`'s `apply()` binds the Cordis context (write-once) and signals `dsh-search-manager-ready`. Tool registration is driven on-demand by the WebUI "register tool" toggle via `register_tool()`, invoked from `dsh-search-webui`'s SearchEngine-registration handler.

The end-to-end test mirrors the real plugin chain in dependency order:

1. Create a root Cordis `Context`.
2. Provide `SearchEngineRegistry` (what `dsh-search`'s `apply()` does via `new SearchEngineRegistry(ctx)`).
3. Call `dsh-search-manager`'s `apply()` with minimal `tools`/`systemPrompt` stand-ins (binds context, signals ready).
4. Call `dsh-search-webui`'s `apply(ctx, config)` with a minimal config whose
   `tools.get()` returns the tool settings array (the "register tool" toggle for
   `search_corpus` is on, wired to `'lucivy'`). This subscribes to SearchEngine
   registrations and signals `dsh-search-webui-ready`; dsh-lucivy is gated on
   that service, so no SearchEngine can register before the handler is set.
5. Call `dsh-lucivy`'s `apply(ctx)` → registers the `lucivy` `SearchEngine`
   → the webui registration handler fires synchronously → `register_tool` is
   invoked → `search_corpus` gets registered end-to-end.
6. Retrieve the registered `search_corpus` tool and call `tool.execute()` directly.

```ts
import { Context } from '@deepseek-ai/cordis'
import { CorpusSearcher, SearchEngineRegistry } from '../dsh-search/lib/index.js'
import { apply as applySearchManager } from '../dsh-search-manager/lib/index.js'
import { apply as applyLucivy } from '../dsh-lucivy/lib/index.js'
import { apply as applyWebui } from '../dsh-search-webui/lib/index.js'

const ctx = new Context()

// Step 1: SearchEngineRegistry (dsh-search plugin role).
const registry = new SearchEngineRegistry(ctx)
ctx['search-engine-registry'] = registry

// Step 2: Bind manager context + signal ready (dsh-search-manager plugin role).
const registeredTools = new Map()
const systemPrompt = { section: () => () => {} }
const tools = {
  register(definition) {
    registeredTools.set(definition.name, definition)
    return () => registeredTools.delete(definition.name)
  },
}
const managerCtx = Object.create(ctx)
managerCtx.tools = tools
managerCtx.systemPrompt = systemPrompt
managerCtx['search-engine-registry'] = registry
applySearchManager(managerCtx)

// Step 3: Call dsh-search-webui's apply — subscribes to factory registrations
// and signals 'dsh-search-webui-ready' (dsh-lucivy is gated on that service).
const toolSettings = [{
  tool_name: 'search_corpus',
  tool_description: 'Search the documentation corpus',
  tool_system_prompt_section: 'Use search_corpus to locate relevant sections.',
  tool_system_prompt_section_order: 3000,
  search_engine_id: 'lucivy',
  path_to_corpus: 'dsh-lucivy/tmp/stub/corpus-stub.md',
  registrationToggle: true,
  registrationDiagnostic: '',
}]
const config = { tools: { get: () => toolSettings } }
applyWebui(ctx, config)

// Step 4: Register provider factory (dsh-lucivy plugin role) — triggers the
// webui registration handler synchronously, which calls register_tool and
// registers search_corpus.
applyLucivy(ctx)

// Step 5: Retrieve and invoke the tool as an agent would.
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
Webui handler registration diagnostic: Tool "search_corpus" registered (engine "lucivy").
Tool registered: search_corpus
Tool result: [...]
End-to-end test: PASSED

All tests passed.
```

## References

- Cordis tutorial "7. Into the harness": `ctx.tools.register()` + `ctx.tools.execute()` / `tool.execute()` without a model.
- `@quantification/dsh-search`: `CorpusSearcher`, `SearchEngineRegistry`, `SearchRequest`, `SearchHit` contract.
- `@quantification/dsh-search-manager`: `createSearchCorpusTool` factory, `apply()` plugin entry, `register_tool()` on-demand registration.
- `@quantification/dsh-lucivy`: `LucivyCorpusSearcher` CorpusSearcher provider.
