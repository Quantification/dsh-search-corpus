import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { CorpusSearcher } from '@quantification/dsh-search'
import { LucivyCorpusSearcher } from '../lib/lucivy/lucivy-corpus-searcher.js'

/** Directory containing testing.md — passed to LucivyCorpusSearcher constructor. */
const STUB_DIR = new URL('./fixtures/lucivy-stub', import.meta.url).pathname
/** Absolute path of the stub corpus file. */
const TESTING_PATH = new URL('./fixtures/lucivy-stub/testing.md', import.meta.url).pathname

/** Read raw file lines (1-based: lines[0] is raw line 1). CRLF-safe; removes at most one trailing
 *  empty element produced by a final newline, so files ending in "\n\n" are not under-counted. */
function readRawLines(filePath) {
  const content = readFileSync(filePath, 'utf-8')
  const lines = content.split('\n')
  if (lines.length > 0 && lines[lines.length - 1] === '') {
    lines.pop()
  }
  return lines
}

/** Raw lines of the corpus under test. All expectations are derived from this at runtime. */
const rawLines = readRawLines(TESTING_PATH)
const totalLines = rawLines.length

/** Raw text of lines [start1..end1] inclusive (1-based, raw coordinates). */
function rawRange(start1, end1) {
  return rawLines.slice(start1 - 1, end1).join('\n')
}

/** All ATX headings in the raw file as { line, text, level }. */
function atxHeadings(lines) {
  const heads = []
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(/^(#{1,6})\s(.*)$/)
    if (m) heads.push({ line: i + 1, text: m[2], level: m[1].length })
  }
  return heads
}

/** Expected section context for a 1-based line: nearest ATX heading at/before
 *  it, spanning until the next heading of same-or-higher level (or EOF);
 *  undefined when no heading precedes the line. */
function expectedSectionAt(lines, line1based) {
  const heads = atxHeadings(lines)
  let idx = -1
  for (let j = 0; j < heads.length; j++) {
    if (heads[j].line <= line1based) idx = j
    else break
  }
  if (idx < 0) return undefined
  let end = lines.length
  for (let j = idx + 1; j < heads.length; j++) {
    if (heads[j].level <= heads[idx].level) { end = heads[j].line - 1; break }
  }
  return { kind: 'section', label: heads[idx].text, start_line: heads[idx].line, end_line: end }
}

/** First 1-based line whose text includes keyword, or 0 when absent. */
function findLineContaining(lines, keyword) {
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].includes(keyword)) return i + 1
  }
  return 0
}

/** A snippet is valid when it is a verbatim contiguous substring of rawRange, or a sequence of such
 *  substrings separated by an ellipsis (… or ...), each appearing in order. No synthesis/paraphrase. */
function snippetIsValid(snippet, rawRangeText) {
  const fragments = snippet.split(/…|\.\.\./)
  let lastIndex = -1
  for (const frag of fragments) {
    if (frag === '') continue
    const idx = rawRangeText.indexOf(frag)
    if (idx === -1) return false
    if (idx < lastIndex) return false
    lastIndex = idx
  }
  return true
}

function assertHitShape(hit) {
  assert.strictEqual(typeof hit.path, 'string', 'path must be a string')
  assert.ok(!('heading' in hit), 'hit must not expose legacy heading field')
  if (hit.context !== undefined) {
    assert.strictEqual(hit.context.kind, 'section', 'context kind must be section for this engine')
    assert.strictEqual(typeof hit.context.label, 'string', 'context label must be a string')
    assert.ok(
      hit.context.start_line >= 1 && hit.context.start_line <= hit.start_line,
      `context start ${hit.context.start_line} must be <= hit start ${hit.start_line}`,
    )
    assert.ok(
      hit.context.end_line >= hit.end_line && hit.context.end_line <= totalLines,
      `context end ${hit.context.end_line} must cover hit end ${hit.end_line} and fit the file`,
    )
  }
  assert.ok(
    Number.isInteger(hit.start_line) && hit.start_line >= 1,
    `start_line ${hit.start_line} must be an integer >= 1`
  )
  assert.ok(
    Number.isInteger(hit.end_line) && hit.end_line >= hit.start_line,
    `end_line ${hit.end_line} must be >= start_line ${hit.start_line}`
  )
  assert.ok(
    hit.end_line <= totalLines,
    `end_line ${hit.end_line} exceeds total raw lines ${totalLines}`
  )
  assert.strictEqual(typeof hit.snippet, 'string', 'snippet must be a string')
}

/** Single CorpusSearcher instance shared by all tests (avoids index lock contention). */
const corpusSearcher = new LucivyCorpusSearcher(STUB_DIR)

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

async function runSearch(searcher, query, opts = {}) {
  return searcher.search({ query }, { signal: new AbortController().signal, ...opts })
}

console.log(
  `\nSearch contract compliance tests for LucivyCorpusSearcher\nCorpus: ${TESTING_PATH} (${totalLines} raw lines)\n`
)

// ── Contract: CorpusSearcher is abstract (cannot be directly instantiated) ──
await test('CorpusSearcher abstract class cannot be directly instantiated', () => {
  // TypeScript `abstract` is compile-time; at runtime we verify the abstract
  // method is not implemented on the base prototype.
  assert.strictEqual(typeof CorpusSearcher.prototype.search, 'undefined')
})

// ── Contract: path_to_corpus is set to the corpus root ──
await test('path_to_corpus equals the constructor corpus-root argument', () => {
  
  assert.strictEqual(corpusSearcher.path_to_corpus, STUB_DIR)
})

// ── Contract: hits are returned in descending relevance order; no score exposed ──
await test('hits contain no score/rank/relevance property (array order is the signal)', async () => {
  
  const results = await runSearch(corpusSearcher, 'Testing policy')
  for (const hit of results) {
    assert.ok(!('score' in hit), `hit at ${hit.start_line} exposes 'score'`)
    assert.ok(!('rank' in hit), `hit at ${hit.start_line} exposes 'rank'`)
    assert.ok(!('relevance' in hit), `hit at ${hit.start_line} exposes 'relevance'`)
  }
})

await test('same query twice returns identical array order (deterministic)', async () => {
  const a = await runSearch(corpusSearcher, 'Tiers')
  const b = await runSearch(corpusSearcher, 'Tiers')
  assert.deepStrictEqual(a, b)
})

// ── Contract: no overlapping hits; top hit per section (lucivy policy) ──
await test('no duplicate section hits and no overlapping hits in results', async () => {

  const results = await runSearch(corpusSearcher, 'Snapshot')
  const keys = results.filter((h) => h.context).map((h) => `${h.path}|${h.context.start_line}`)
  assert.strictEqual(new Set(keys).size, keys.length, 'duplicate (path, section) hit')
  for (let i = 0; i < results.length; i++) {
    for (let j = i + 1; j < results.length; j++) {
      const a = results[i]; const b = results[j]
      if (a.path !== b.path) continue
      assert.ok(
        !(a.start_line <= b.end_line && b.start_line <= a.end_line),
        `overlapping hits at lines ${a.start_line} and ${b.start_line}`,
      )
    }
  }
})

// ── Contract: start_line/end_line are 1-based, inclusive, raw-file coordinates ──
await test('every hit has start_line >= 1, end_line >= start_line, end_line <= total raw lines', async () => {
  
  const results = await runSearch(corpusSearcher, 'verification')
  for (const hit of results) {
    assert.ok(hit.start_line >= 1, `start_line ${hit.start_line} < 1`)
    assert.ok(hit.end_line >= hit.start_line, `end_line ${hit.end_line} < start_line ${hit.start_line}`)
    assert.ok(
      hit.end_line <= totalLines,
      `end_line ${hit.end_line} exceeds total raw lines ${totalLines}`
    )
  }
})

// ── Contract: path is directly usable as file_path for the harness read tool and resolves under corpus root ──
await test('every hit path resolves under corpus root', async () => {
  
  const results = await runSearch(corpusSearcher, 'cordis')
  const sep = '/'
  for (const hit of results) {
    assert.ok(
      hit.path === TESTING_PATH || hit.path.startsWith(STUB_DIR + sep),
      `path ${hit.path} does not resolve under corpus root ${STUB_DIR}`
    )
  }
})

// ── Contract: snippet is a verbatim contiguous substring of raw[start_line..end_line] ──
await test('snippet is verbatim substring(s) of raw lines [start_line..end_line]', async () => {
  
  const results = await runSearch(corpusSearcher, 'real implementation')
  for (const hit of results) {
    assert.ok(
      snippetIsValid(hit.snippet, rawRange(hit.start_line, hit.end_line)),
      `snippet ${JSON.stringify(hit.snippet)} not derived from raw lines ${hit.start_line}..${hit.end_line}`
    )
  }
})

// ── Contract: context is the enclosing heading section of start_line ──
await test('context equals enclosing section (label and full extent) of start_line', async () => {

  const results = await runSearch(corpusSearcher, 'MockAdapter')
  for (const hit of results) {
    const expected = expectedSectionAt(rawLines, hit.start_line)
    assert.deepStrictEqual(
      hit.context,
      expected,
      `line ${hit.start_line}: context ${JSON.stringify(hit.context)} !== expected ${JSON.stringify(expected)}`
    )
  }
})

// ── Contract: empty/whitespace-only query is rejected (SearchRequest: query MUST be non-empty after trim) ──
await test('empty or whitespace-only query is rejected (throws)', async () => {
  
  for (const query of ['', '   ']) {
    let threw = false
    try {
      await runSearch(corpusSearcher, query)
    } catch {
      threw = true
    }
    assert.ok(threw, `query ${JSON.stringify(query)} should be rejected, not return []`)
  }
})

// ── Contract: no matches => return [], not an error ──
await test('valid query with no matches returns [] (not an error)', async () => {
  
  const results = await runSearch(corpusSearcher, 'zzzqwerty-nonexistent-placeholder')
  assert.deepStrictEqual(results, [], 'expected empty array for a query with no matches')
})

// ── Contract: default result cap limit = 20 ──
await test('default result cap is <= 20 when opts.limit omitted', async () => {
  
  const results = await runSearch(corpusSearcher, 'policy')
  assert.ok(results.length <= 20, `default cap exceeded: ${results.length} hits`)
})

// ── Contract: custom limit respected; invalid limit throws ──
await test('opts.limit caps hits; large limit returns all', async () => {

  const uncapped = await runSearch(corpusSearcher, 'keyless')

  const limited = await runSearch(corpusSearcher, 'keyless', { limit: 2 })
  assert.ok(limited.length <= 2, `limit=2 exceeded: ${limited.length} hits`)

  const large = await runSearch(corpusSearcher, 'keyless', { limit: 100000 })
  assert.deepStrictEqual(large, uncapped, 'large limit should return all hits')
})

await test('non-positive or non-finite limit throws INVALID_ARGS (never [])', async () => {
  for (const limit of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
    await assert.rejects(
      () => runSearch(corpusSearcher, 'keyless', { limit }),
      (err) => {
        assert.strictEqual(err.name, 'ToolArgsError')
        assert.strictEqual(err.code, 'INVALID_ARGS')
        return true
      },
      `limit=${String(limit)} should throw ToolArgsError/INVALID_ARGS`,
    )
  }
})

// ── Contract: keyword queries actually search corpus content (no vacuous passes) ──
await test('keyword queries return hits covering the lines where the keywords occur', async () => {
  
  const keywords = ['Testing policy', 'Tiers', 'vitest', 'Coverage gate', 'Real-API e2e']
  for (const keyword of keywords) {
    const results = await runSearch(corpusSearcher, keyword)
    assert.ok(results.length >= 1, `keyword ${JSON.stringify(keyword)} returned no hits`)
    const keywordLine = findLineContaining(rawLines, keyword)
    assert.ok(keywordLine > 0, `keyword ${JSON.stringify(keyword)} not found in corpus`)
    const coversKeywordLine = results.some(
      (h) => h.start_line <= keywordLine && keywordLine <= h.end_line
    )
    assert.ok(
      coversKeywordLine,
      `no hit for ${JSON.stringify(keyword)} covers its line ${keywordLine}`
    )
  }
})

await test('heading query returns a hit starting on that heading line with that section context', async () => {
  
  const keyword = 'Testing policy'
  const headingLine = findLineContaining(rawLines, keyword)
  assert.ok(headingLine > 0, `heading ${JSON.stringify(keyword)} not found in corpus`)
  const results = await runSearch(corpusSearcher, keyword)
  assert.ok(results.length >= 1)
  const hasExactHit = results.some(
    (h) => h.start_line === headingLine && h.context?.label === keyword && h.context?.start_line === headingLine
  )
  assert.ok(
    hasExactHit,
    `no hit starts at heading line ${headingLine} with section context ${JSON.stringify(keyword)}`
  )
})

// ── Contract: opts.signal (AbortSignal) is part of the search signature ──
await test('search accepts an AbortSignal without crashing', async () => {
  
  const controller = new AbortController()
  const results = await runSearch(corpusSearcher, 'Testing policy', { signal: controller.signal })
  assert.ok(Array.isArray(results), 'result is not an array')
})

await test('pre-aborted signal is rejected with an AbortError (name === "AbortError")', async () => {
  const controller = new AbortController()
  controller.abort()
  let threw = false
  let errName = ''
  try {
    await runSearch(corpusSearcher, 'Testing policy', { signal: controller.signal })
  } catch (err) {
    threw = true
    errName = err instanceof Error ? err.name : ''
  }
  assert.ok(threw, 'pre-aborted signal should be rejected')
  assert.strictEqual(errName, 'AbortError', `expected name "AbortError", got ${JSON.stringify(errName)}`)
})

console.log(`\nResults: ${passed} passed, ${failed} failed out of ${passed + failed}\n`)
process.exit(failed > 0 ? 1 : 0)
