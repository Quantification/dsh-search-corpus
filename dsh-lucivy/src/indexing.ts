import { createHash } from 'node:crypto'
import { homedir } from 'node:os'
import { existsSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { Index, type FieldDef } from 'lucivy'
import { formatErrorChain } from '@quantification/dsh-search'
import {
  LucivyError,
  SEARCH_CORPUS_NOT_FOUND_CODE,
  SEARCH_INDEX_BUSY_CODE,
  SEARCH_INDEX_BUILD_FAILED_CODE,
  SEARCH_INDEX_CORRUPT_CODE,
} from './errors.js'

export interface BundleLogger {
  info: (message: string) => void
  warn: (message: string) => void
  error: (message: string) => void
}

export interface IndexBuildStats {
  filesFound: number
  indexed: number
  skippedUnreadable: number
  skippedBinary: number
  skippedDirs: number
}

export interface SectionRecord {
  label: string
  level: number
  start_line: number
  end_line: number
}

export interface FileRecord {
  path: string
  rawLines: string[]
  lineStartBytes: number[]
  sections: SectionRecord[]
  sectionIndexForLine: number[]
}

export interface Sidecar {
  docs: Array<{ path: string }>
  files: Record<string, FileRecord>
}

export const DEFAULT_INDEXES_DIR = join(homedir(), '.cache', 'lucivy-adapter')

export function defaultIndexPath(corpusRoot: string, indexesDir: string = DEFAULT_INDEXES_DIR): string {
  const absPath = resolve(corpusRoot)
  const hash = createHash('sha256').update(absPath).digest('hex').slice(0, 16)
  return join(indexesDir, hash)
}

export type IndexProbe =
  | { status: 'present' }
  | { status: 'missing' }
  | { status: 'unreadable'; error: unknown }

export function probeIndex(indexPath: string): IndexProbe {
  try {
    readFileSync(join(indexPath, '_shard_config.json'), 'utf-8')
    readFileSync(join(indexPath, 'adapter-sidecar-v2.json'), 'utf-8')
    readFileSync(join(indexPath, 'dsh-lucivy.meta.json'), 'utf-8')
    return { status: 'present' }
  } catch (error) {
    const code = (error as { code?: unknown } | null)?.code
    return code === 'ENOENT' ? { status: 'missing' } : { status: 'unreadable', error }
  }
}

export function indexExists(indexPath: string): boolean {
  return probeIndex(indexPath).status === 'present'
}

export function assertCorpusDirectory(corpusRoot: string): void {
  let stat
  try {
    stat = statSync(corpusRoot)
  } catch (error) {
    throw new LucivyError(
      `corpus path \"${corpusRoot}\" is not accessible: ${formatErrorChain(error)}`,
      SEARCH_CORPUS_NOT_FOUND_CODE,
      { cause: error },
    )
  }
  if (!stat.isDirectory()) {
    throw new LucivyError(
      `corpus path \"${corpusRoot}\" is not a directory`,
      SEARCH_CORPUS_NOT_FOUND_CODE,
    )
  }
}

export function walkCorpus(corpusRoot: string): { files: string[]; skippedDirs: number } {
  const results: string[] = []
  let skippedDirs = 0

  function walk(dir: string, isRoot: boolean): void {
    let entries
    try {
      entries = readdirSync(dir, { withFileTypes: true })
    } catch (error) {
      if (isRoot) {
        throw new LucivyError(
          `corpus path \"${corpusRoot}\" cannot be listed: ${formatErrorChain(error)}`,
          SEARCH_CORPUS_NOT_FOUND_CODE,
          { cause: error },
        )
      }
      skippedDirs++
      return
    }
    for (const entry of entries) {
      const fullPath = join(dir, entry.name)
      if (entry.isDirectory()) {
        walk(fullPath, false)
      } else if (entry.isFile()) {
        results.push(fullPath)
      }
    }
  }

  walk(corpusRoot, true)
  return { files: results.sort(), skippedDirs }
}


function computeSections(rawLines: string[]): { sections: SectionRecord[]; sectionIndexForLine: number[] } {
  const headings: Array<{ line: number; text: string; level: number }> = []
  let inCodeBlock = false
  let inFrontmatter = false

  for (let i = 0; i < rawLines.length; i++) {
    const line = rawLines[i]

    if (i === 0 && line === '---') {
      inFrontmatter = true
      continue
    }
    if (inFrontmatter) {
      if (line === '---') inFrontmatter = false
      continue
    }

    if (line.startsWith('```')) {
      inCodeBlock = !inCodeBlock
      continue
    }
    if (inCodeBlock) continue

    const atxMatch = line.match(/^(#{1,6})\s(.*)$/)
    if (atxMatch) {
      headings.push({ line: i, text: atxMatch[2], level: atxMatch[1].length })
      continue
    }

    if (line === '===' || line === '---') {
      if (i > 0) {
        const prevLine = rawLines[i - 1]
        const prevIsATX = headings.some((h) => h.line === i - 1)
        if (!prevIsATX && prevLine.trim() !== '') {
          headings.push({ line: i - 1, text: prevLine, level: line === '===' ? 1 : 2 })
        }
      }
      continue
    }
  }

  const sections: SectionRecord[] = headings.map((h, j) => {
    let endIdx = rawLines.length
    for (let k = j + 1; k < headings.length; k++) {
      if (headings[k].level <= h.level) { endIdx = headings[k].line; break }
    }
    return { label: h.text, level: h.level, start_line: h.line + 1, end_line: endIdx }
  })

  const sectionIndexForLine: number[] = new Array(rawLines.length).fill(-1)
  let currentSection = -1
  let headingIdx = 0
  for (let i = 0; i < rawLines.length; i++) {
    while (headingIdx < headings.length && headings[headingIdx].line <= i) {
      currentSection = headingIdx
      headingIdx++
    }
    sectionIndexForLine[i] = currentSection
  }

  return { sections, sectionIndexForLine }
}

function writeJsonAtomic(filePath: string, value: unknown): void {
  const tmpPath = `${filePath}.tmp-${process.pid}`
  writeFileSync(tmpPath, JSON.stringify(value, null, 2), 'utf-8')
  renameSync(tmpPath, filePath)
}

/**
 * Build a fresh lucivy index + sidecar: one document per raw file.
 * Unreadable files, binary files, and unlistable subdirectories are
 * skipped but counted in `stats` and reported in one aggregated warning.
 * @throws {LucivyError} `SEARCH_CORPUS_NOT_FOUND` for a bad corpus path,
 *         `SEARCH_INDEX_BUILD_FAILED` for lucivy/disk failures (cause chained).
 */
export function buildIndex(
  corpusRoot: string,
  indexPath: string,
  logger?: BundleLogger,
): { index: Index; sidecar: Sidecar; stats: IndexBuildStats } {
  assertCorpusDirectory(corpusRoot)
  const { files, skippedDirs } = walkCorpus(corpusRoot)
  const stats: IndexBuildStats = {
    filesFound: files.length,
    indexed: 0,
    skippedUnreadable: 0,
    skippedBinary: 0,
    skippedDirs,
  }

  // A leftover partial index directory (crash mid-build) cannot be reused
  // or created over; remove it so the build starts clean.
  if (probeIndex(indexPath).status !== 'present' && existsSync(indexPath)) {
    logger?.warn(`dsh-search-corpus: removing incomplete index directory at "${indexPath}" before rebuild`)
    rmSync(indexPath, { recursive: true, force: true })
  }

  const fields: FieldDef[] = [
    { name: 'body', type: 'text', stored: true },
    { name: 'path', type: 'string', stored: true },
  ]

  let index: Index
  try {
    index = Index.create(indexPath, fields)
  } catch (error) {
    throw new LucivyError(
      `failed to create search index for corpus "${corpusRoot}" at "${indexPath}": ${formatErrorChain(error)}`,
      SEARCH_INDEX_BUILD_FAILED_CODE,
      { cause: error },
    )
  }

  const sidecar: Sidecar = { docs: [], files: {} }

  let docId = 0
  for (const absPath of files) {
    let content: string
    try {
      content = readFileSync(absPath, 'utf-8')
    } catch {
      stats.skippedUnreadable++
      continue
    }

    // Binary heuristic: skip files containing NUL bytes.
    if (content.includes('\0')) {
      stats.skippedBinary++
      continue
    }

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

    const { sections, sectionIndexForLine } = computeSections(rawLines)

    index.add(docId, { body: content, path: absPath })
    sidecar.docs.push({ path: absPath })
    sidecar.files[absPath] = {
      path: absPath,
      rawLines,
      lineStartBytes,
      sections,
      sectionIndexForLine,
    }
    docId++
  }
  stats.indexed = docId

  try {
    index.commit()
    writeJsonAtomic(join(indexPath, 'adapter-sidecar-v2.json'), sidecar)
    writeJsonAtomic(join(indexPath, 'dsh-lucivy.meta.json'), {
      datetime: new Date().toISOString(),
      path_to_corpus: corpusRoot,
    })
  } catch (error) {
    throw new LucivyError(
      `failed to finish search index for corpus "${corpusRoot}" at "${indexPath}": ${formatErrorChain(error)}`,
      SEARCH_INDEX_BUILD_FAILED_CODE,
      { cause: error },
    )
  }

  const skippedTotal = stats.skippedUnreadable + stats.skippedBinary + stats.skippedDirs
  if (skippedTotal > 0) {
    logger?.warn(
      `dsh-search-corpus: indexed ${stats.indexed} file(s) from "${corpusRoot}"; skipped `
      + `${stats.skippedUnreadable} unreadable, ${stats.skippedBinary} binary, `
      + `${stats.skippedDirs} unlistable directorie(s)`,
    )
  }
  logger?.info(
    `dsh-search-corpus: built index for "${corpusRoot}" at "${indexPath}" `
    + `(${stats.indexed}/${stats.filesFound} files indexed)`,
  )

  return { index, sidecar, stats }
}

/**
 * Read index creation timestamp from the meta file written by buildIndex.
 * @throws {LucivyError} `SEARCH_INDEX_CORRUPT` when the meta file cannot be
 *         read or parsed (cause chained).
 */
export function readIndexCreationTime(indexPath: string): string {
  try {
    const meta = JSON.parse(
      readFileSync(join(indexPath, 'dsh-lucivy.meta.json'), 'utf-8'),
    ) as { datetime: string }
    return meta.datetime
  } catch (error) {
    throw new LucivyError(
      `index metadata at "${indexPath}" is unreadable: ${formatErrorChain(error)}`,
      SEARCH_INDEX_CORRUPT_CODE,
      { cause: error },
    )
  }
}

/**
 * Open an existing index + sidecar, build a new one if missing, or rebuild
 * once if the on-disk index is corrupt. The corpus directory is asserted
 * first, so a deleted corpus fails explicitly instead of silently serving
 * a stale index. An index that exists but is unreadable (non-ENOENT probe
 * failure) throws rather than being rebuilt over.
 */
export function openOrBuildIndex(corpusRoot: string, indexPath?: string, logger?: BundleLogger): {
  index: Index
  sidecar: Sidecar
} {
  assertCorpusDirectory(corpusRoot)
  const resolvedIndexPath = indexPath ?? defaultIndexPath(corpusRoot)
  const probe = probeIndex(resolvedIndexPath)

  if (probe.status === 'unreadable') {
    throw new LucivyError(
      `search index at "${resolvedIndexPath}" exists but is unreadable: ${formatErrorChain(probe.error)}`,
      SEARCH_INDEX_CORRUPT_CODE,
      { cause: probe.error },
    )
  }

  if (probe.status === 'present') {
    const rebuildCorrupt = (error: unknown) => {
      logger?.warn(
        `dsh-search-corpus: search index at "${resolvedIndexPath}" is corrupt `
        + `(${formatErrorChain(error)}); rebuilding from "${corpusRoot}"`,
      )
      rmSync(resolvedIndexPath, { recursive: true, force: true })
      return buildIndex(corpusRoot, resolvedIndexPath, logger)
    }

    // Parse the sidecar first: a corrupt sidecar rebuilds without ever
    // opening (and leaking) a lucivy handle into the deleted directory.
    let sidecar: Sidecar
    try {
      sidecar = JSON.parse(
        readFileSync(join(resolvedIndexPath, 'adapter-sidecar-v2.json'), 'utf-8'),
      ) as Sidecar
    } catch (error) {
      const built = rebuildCorrupt(error)
      return { index: built.index, sidecar: built.sidecar }
    }

    try {
      const index = Index.open(resolvedIndexPath)
      return { index, sidecar }
    } catch (error) {
      // A busy lock is not corruption: another live handle/process owns
      // this index (e.g. an already-registered searcher for the same
      // corpus). Deleting its directory from under it would corrupt the
      // running owner — fail coded instead of rebuilding.
      if (/lockfile|lockbusy|locked/i.test(formatErrorChain(error))) {
        throw new LucivyError(
          `search index at "${resolvedIndexPath}" is busy (locked by another live handle or process): ${formatErrorChain(error)}`,
          SEARCH_INDEX_BUSY_CODE,
          { cause: error },
        )
      }
      const built = rebuildCorrupt(error)
      return { index: built.index, sidecar: built.sidecar }
    }
  }

  const built = buildIndex(corpusRoot, resolvedIndexPath, logger)
  return { index: built.index, sidecar: built.sidecar }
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
