import { HarnessError } from '@deepseek-ai/dsh-error'

/**
 * Coded failures raised by the lucivy provider. Each extends
 * {@link HarnessError} so the tool pipeline records a stable `name`/`code`
 * on the tool result and the consumer can pass them through unchanged.
 * Route on `code`, never on message text.
 */

/** Corpus path is missing, inaccessible, or not a directory. */
export const SEARCH_CORPUS_NOT_FOUND_CODE = 'SEARCH_CORPUS_NOT_FOUND'

/** The on-disk index exists but its metadata/sidecar cannot be read or parsed. */
export const SEARCH_INDEX_CORRUPT_CODE = 'SEARCH_INDEX_CORRUPT'

/** Index exists but its lock is held by another live handle/process; not corruption. */
export const SEARCH_INDEX_BUSY_CODE = 'SEARCH_INDEX_BUSY'

/** Building or writing the index failed (lucivy create/commit, disk writes). */
export const SEARCH_INDEX_BUILD_FAILED_CODE = 'SEARCH_INDEX_BUILD_FAILED'

/** Coded provider failure; `cause` chains the underlying error. */
export class LucivyError extends HarnessError {}
