import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { SearchEngine } from '@quantification/dsh-search'
import { LucivySearchEngine } from '../src/lucivy-search-engine.ts'

/** Directory containing corpus-stub.md — passed to LucivySearchEngine constructor. */
const STUB_DIR = new URL('../tmp/stub', import.meta.url).pathname
/** Absolute path of the stub corpus file. */
const STUB_PATH = new URL('../tmp/stub/corpus-stub.md', import.meta.url).pathname

/** Read raw file lines (1-based: lines[0] is raw line 1). */
function readRawLines(filePath) {
  const content = readFileSync(filePath, 'utf-8')
  const lines = content.split('\n')
  if (lines.length > 0 && lines[lines.length - 1] === '') {
    lines.pop()
  }
  return lines
}

/** Independently compute the nearest enclosing ATX heading at/before a 1-based line. */
function nearestHeadingAtOrBefore(lines, line1based) {
  const zeroBased = line1based - 1
  if (zeroBased < 0 || zeroBased >= lines.length) return ''
  for (let i = zeroBased; i >= 0; i--) {
    const m = lines[i].match(/^#{1,6}\s(.*)$/)
    if (m) return m[1]
  }
  return ''
}

const rawLines = readRawLines(STUB_PATH)
const totalLines = rawLines.length
const engine = new LucivySearchEngine(STUB_DIR)

let passed = 0
let failed = 0

function test(name, fn) {
  return Promise.resolve()
    .then(fn)
    .then(() => {
      console.log(`  PASS: ${name}`)
      passed++
    })
    .catch((err) => {
      console.log(`  FAIL: ${name} — ${err.message}`)
      failed++
    })
}

async function runSearch(query, opts) {
  return engine.search({ query }, opts)
}

console.log(`\nSearch contract compliance tests for LucivySearchEngine\nCorpus: ${STUB_PATH} (${totalLines} raw lines)\n`)

// ── Contract: SearchEngine is abstract (cannot be directly instantiated) ──
await test('SearchEngine abstract class cannot be directly instantiated', () => {
  // TypeScript `abstract` is compile-time; at runtime we verify the abstract
  // method is not implemented on the base prototype.
  assert.strictEqual(typeof (SearchEngine.prototype).search, 'undefined')
})

// ── Contract: path_to_corpus is set to the corpus root ──
await test('path_to_corpus equals the constructor corpus-root argument', () => {
  assert.strictEqual(engine.path_to_corpus, STUB_DIR)
})

// ── Contract: hits are returned in descending relevance order; no score exposed ──
await test('hits contain no score/rank/relevance property (array order is the signal)', async () => {
  const results = await runSearch('anything')
  for (const hit of results) {
    assert.ok(!('score' in hit), `hit at ${hit.start_line} exposes 'score'`)
    assert.ok(!('rank' in hit), `hit at ${hit.start_line} exposes 'rank'`)
    assert.ok(!('relevance' in hit), `hit at ${hit.start_line} exposes 'relevance'`)
  }
})

await test('same query twice returns identical array order (deterministic)', async () => {
  const a = await runSearch('stub')
  const b = await runSearch('stub')
  assert.deepStrictEqual(a, b)
})

// ── Contract: hits deduped by (path, heading) ──
await test('no duplicate (path, heading) pairs in results', async () => {
  const results = await runSearch('stub')
  const keys = results.map((h) => `${h.path}|${h.heading}`)
  assert.strictEqual(new Set(keys).size, keys.length)
})

// ── Contract: start_line/end_line are 1-based, inclusive, raw-file coordinates ──
await test('every hit has start_line >= 1, end_line >= start_line, end_line <= total raw lines', async () => {
  const results = await runSearch('stub')
  for (const hit of results) {
    assert.ok(hit.start_line >= 1, `start_line ${hit.start_line} < 1`)
    assert.ok(hit.end_line >= hit.start_line, `end_line ${hit.end_line} < start_line ${hit.start_line}`)
    assert.ok(
      hit.end_line <= totalLines,
      `end_line ${hit.end_line} exceeds total raw lines ${totalLines}`,
    )
  }
})

// ── Contract: path is directly usable as file_path for the harness read tool and resolves under corpus root ──
await test('every hit path starts with the corpus root directory', async () => {
  const results = await runSearch('stub')
  for (const hit of results) {
    assert.ok(
      hit.path.startsWith(STUB_DIR),
      `path ${hit.path} does not start with corpus root ${STUB_DIR}`,
    )
  }
})

// ── Contract: snippet is a verbatim contiguous substring of raw[start_line..end_line] ──
await test('snippet is a contiguous substring of raw lines [start_line..end_line]', async () => {
  const results = await runSearch('stub')
  for (const hit of results) {
    const rawRange = rawLines.slice(hit.start_line - 1, hit.end_line).join('\n')
    assert.ok(
      rawRange.includes(hit.snippet),
      `snippet ${JSON.stringify(hit.snippet)} not found in raw range lines ${hit.start_line}..${hit.end_line}`,
    )
  }
})

// ── Contract: heading is nearest enclosing heading of start_line; "" when none ──
await test('heading equals nearest enclosing ATX heading at/before start_line', async () => {
  const results = await runSearch('stub')
  for (const hit of results) {
    const expected = nearestHeadingAtOrBefore(rawLines, hit.start_line)
    assert.strictEqual(
      hit.heading,
      expected,
      `line ${hit.start_line}: heading ${JSON.stringify(hit.heading)} !== expected ${JSON.stringify(expected)}`,
    )
  }
})

// ── Contract: empty query => [] (not an error) ──
await test('empty query returns [] (contract), not an error', async () => {
  try {
    const results = await runSearch('')
    assert.ok(Array.isArray(results), 'result is not an array')
    assert.strictEqual(results.length, 0, 'expected empty array for empty query')
  } catch (err) {
    // Implementation currently throws; contract says return []. This failure is expected/normal.
    throw err
  }
})

// ── Contract: default result cap limit = 20 ──
await test('default result cap is <= 20 when opts.limit omitted', async () => {
  const results = await runSearch('stub')
  assert.ok(results.length <= 20, `default cap exceeded: ${results.length} hits`)
})

// ── Contract: custom limit respected ──
await test('opts.limit caps the number of hits returned', async () => {
  const results = await runSearch('stub', { limit: 2 })
  assert.ok(results.length <= 2, `limit=2 exceeded: ${results.length} hits`)
})

console.log(`\nResults: ${passed} passed, ${failed} failed out of ${passed + failed}\n`)
process.exit(failed > 0 ? 1 : 0)
