import { createHash } from 'node:crypto'
import { homedir } from 'node:os'
import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { Index, type FieldDef } from 'lucivy'

export interface FileRecord {
  path: string                 // absolute path, read-tool usable
  rawLines: string[]           // line N === rawLines[N-1]
  lineStartBytes: number[]     // byte start of each line (1-based line i → [i-1])
  headingForLine: string[]     // nearest heading at/before each line, or ""
}

export interface Sidecar {
  docs: Array<{ path: string }>  // docId → path
  files: Record<string, FileRecord>  // abs path → record
}

/** Default cache dir outside the corpus, keyed by SHA-256 of the absolute corpus path. */
export function defaultIndexPath(corpusRoot: string): string {
  const absPath = resolve(corpusRoot)
  const hash = createHash('sha256').update(absPath).digest('hex').slice(0, 16)
  return join(homedir(), '.cache', 'lucivy-adapter', hash)
}

/** True when both a lucivy root-level file (_shard_config.json) and the adapter
 *  sidecar exist and are readable. meta.json lives inside shard directories, so
 *  we check _shard_config.json at the index root instead. */
export function indexExists(indexPath: string): boolean {
  try {
    readFileSync(join(indexPath, '_shard_config.json'), 'utf-8')
    readFileSync(join(indexPath, 'adapter-sidecar.json'), 'utf-8')
    readFileSync(join(indexPath, 'dsh-lucivy.meta.json'), 'utf-8')
    return true
  } catch {
    return false
  }
}

/** Recursively walk corpusRoot for regular files, sorted by absolute path (deterministic). */
export function walkCorpus(corpusRoot: string): string[] {
  const results: string[] = []

  function walk(dir: string): void {
    let entries
    try {
      entries = readdirSync(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      const fullPath = join(dir, entry.name)
      if (entry.isDirectory()) {
        walk(fullPath)
      } else if (entry.isFile()) {
        results.push(fullPath)
      }
    }
  }

  walk(corpusRoot)
  return results.sort()
}

/** Scan raw lines once and build the nearest-heading-at/before table (contract §7). */
function computeHeadingTable(rawLines: string[]): string[] {
  const headings: Array<{ line: number; text: string }> = []
  let inCodeBlock = false
  let inFrontmatter = false

  for (let i = 0; i < rawLines.length; i++) {
    const line = rawLines[i]

    // YAML frontmatter: line 0 exactly "---" opens; next "---" closes.
    if (i === 0 && line === '---') {
      inFrontmatter = true
      continue
    }
    if (inFrontmatter) {
      if (line === '---') inFrontmatter = false
      continue
    }

    // Fenced code blocks: ``` toggles in/out.
    if (line.startsWith('```')) {
      inCodeBlock = !inCodeBlock
      continue
    }
    if (inCodeBlock) continue

    // ATX heading: ^#{1,6}\s(.*)$
    const atxMatch = line.match(/^#{1,6}\s(.*)$/)
    if (atxMatch) {
      headings.push({ line: i, text: atxMatch[1] })
      continue
    }

    // Setext underline: a line of only "===" or "---" whose previous line is
    // non-empty text and not already an ATX heading → previous line is the heading.
    if (line === '===' || line === '---') {
      if (i > 0) {
        const prevLine = rawLines[i - 1]
        const prevIsATX = headings.some((h) => h.line === i - 1)
        if (!prevIsATX && prevLine.trim() !== '') {
          headings.push({ line: i - 1, text: prevLine })
        }
      }
      continue
    }
  }

  // Fill headingForLine: nearest heading at a line <= each line index, else "".
  const headingForLine: string[] = new Array(rawLines.length).fill('')
  let currentHeading = ''
  let headingIdx = 0
  for (let i = 0; i < rawLines.length; i++) {
    while (headingIdx < headings.length && headings[headingIdx].line <= i) {
      currentHeading = headings[headingIdx].text
      headingIdx++
    }
    headingForLine[i] = currentHeading
  }

  return headingForLine
}

/** Build a fresh lucivy index + sidecar: one document per raw file. */
export function buildIndex(corpusRoot: string, indexPath: string): { index: Index; sidecar: Sidecar } {
  const files = walkCorpus(corpusRoot)

  const fields: FieldDef[] = [
    { name: 'body', type: 'text', stored: true },
    { name: 'path', type: 'string', stored: true },
  ]

  const index = Index.create(indexPath, fields)

  const sidecar: Sidecar = { docs: [], files: {} }

  let docId = 0
  for (const absPath of files) {
    let content: string
    try {
      content = readFileSync(absPath, 'utf-8')
    } catch {
      continue // skip files that throw on read
    }

    // Binary heuristic: skip files containing NUL bytes.
    if (content.includes('\0')) continue

    const rawLines = content.split('\n')
    if (rawLines.length > 0 && rawLines[rawLines.length - 1] === '') {
      rawLines.pop() // drop at most one trailing empty element from a final newline
    }

    // lineStartBytes[i] = byte start of line i+1 (1-based).
    const lineStartBytes: number[] = new Array(rawLines.length)
    if (rawLines.length > 0) {
      lineStartBytes[0] = 0
      for (let i = 1; i < rawLines.length; i++) {
        lineStartBytes[i] =
          lineStartBytes[i - 1] + Buffer.byteLength(rawLines[i - 1], 'utf8') + 1 // +1 for the \n
      }
    }

    const headingForLine = computeHeadingTable(rawLines)

    index.add(docId, { body: content, path: absPath })
    sidecar.docs.push({ path: absPath })
    sidecar.files[absPath] = {
      path: absPath,
      rawLines,
      lineStartBytes,
      headingForLine,
    }
    docId++
  }

  index.commit()

  writeFileSync(
    join(indexPath, 'adapter-sidecar.json'),
    JSON.stringify(sidecar, null, 2),
    'utf-8',
  )

  writeFileSync(
    join(indexPath, 'dsh-lucivy.meta.json'),
    JSON.stringify({ datetime: new Date().toISOString(), path_to_corpus: corpusRoot }, null, 2),
    'utf-8',
  )

  return { index, sidecar }
}

/** Read index creation timestamp from the meta file written by buildIndex. */
export function readIndexCreationTime(indexPath: string): string {
  const meta = JSON.parse(
    readFileSync(join(indexPath, 'dsh-lucivy.meta.json'), 'utf-8'),
  ) as { datetime: string }
  return meta.datetime
}

/** Open an existing index + sidecar, or build a new one if missing. */
export function openOrBuildIndex(corpusRoot: string, indexPath?: string): {
  index: Index
  sidecar: Sidecar
} {
  const resolvedIndexPath = indexPath ?? defaultIndexPath(corpusRoot)

  if (indexExists(resolvedIndexPath)) {
    const index = Index.open(resolvedIndexPath)
    const sidecar = JSON.parse(
      readFileSync(join(resolvedIndexPath, 'adapter-sidecar.json'), 'utf-8'),
    ) as Sidecar
    return { index, sidecar }
  }

  return buildIndex(corpusRoot, resolvedIndexPath)
}

/** Map a byte offset into file content to a 1-based line number via binary search on lineStartBytes. */
export function byteOffsetToLine(lineStartBytes: number[], byteOffset: number): number {
  let lo = 0
  let hi = lineStartBytes.length - 1
  let result = 0
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    if (lineStartBytes[mid] <= byteOffset) {
      result = mid
      lo = mid + 1
    } else {
      hi = mid - 1
    }
  }
  return result + 1
}
