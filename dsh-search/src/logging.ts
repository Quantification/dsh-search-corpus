import { appendFileSync, mkdirSync, renameSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'

/**
 * Bundle-wide durable logging for `@quantification/dsh-search-corpus`.
 *
 * `registerBundleLogExporter` installs one Cordis logger exporter (owned by
 * the registering plugin's fiber, so it is removed on unload) that appends
 * records from loggers named `dsh-search-corpus.*` as JSON lines to
 * `$DSH_HOME/logs/dsh-search-corpus.log` — the same private-logs convention
 * the DSH CLI itself uses for startup diagnostics (dir `0700`, file `0600`).
 *
 * The exporter must never throw: it runs inside other plugins' log calls,
 * including inside their error handling. Write failures are counted and
 * reported once on stderr; the records are otherwise dropped.
 */

/** Logger-name prefix this bundle's log file captures. */
export const BUNDLE_LOG_PREFIX = 'dsh-search-corpus'

/** Rotate the log file after it grows past this size (one `.1` backup kept). */
const MAX_LOG_BYTES = 5 * 1024 * 1024

/** Upper bound for one rendered log message. */
const MAX_MESSAGE_CHARS = 8192

/**
 * Render a thrown value with its full `cause` chain (and `AggregateError`
 * members) as one line: outermost message first, causes appended with
 * `: `. Mirrors the semantics of `errorChain` in `@deepseek-ai/dsh-llm`
 * without taking that package as a dependency. Total: never throws.
 *
 * @param value - the caught value.
 * @returns a printable single-line rendering of the failure chain.
 */
export function formatErrorChain(value: unknown): string {
	const seen = new Set<unknown>()
	const render = (current: unknown): string => {
		if (seen.has(current)) return '<circular cause>'
		seen.add(current)
		try {
			if (!(current instanceof Error)) return String(current)
			const head = current.message === '' ? current.name : current.message
			const members = current instanceof AggregateError && current.errors.length > 0
				? ` [${current.errors.map((e) => render(e)).join('; ')}]`
				: ''
			const cause = (current as { cause?: unknown }).cause
			const causeText = cause === undefined || cause === null ? '' : render(cause)
			// Skip appending when the message already embeds the rendered
			// cause (errors constructed with formatErrorChain(err) in their
			// message plus {cause: err} would otherwise duplicate it).
			const suffix = causeText === '' || causeText === head || head.endsWith(causeText) ? '' : `: ${causeText}`
			return `${head}${members}${suffix}`
		} catch {
			return '<unrenderable value>'
		} finally {
			seen.delete(current)
		}
	}
	try {
		return render(value)
	} catch {
		return '<unrenderable value>'
	}
}

/** Resolve the `$DSH_HOME/logs` directory via the host-provided path function, with env/home fallbacks. */
function resolveLogDir(ctx: Context): string {
	try {
		const provider = (ctx as { get?: (name: string) => unknown }).get?.('dshHomePath')
		if (typeof provider === 'function') {
			return (provider as (...segments: string[]) => string)('logs')
		}
	} catch {
		// Fall through to the environment-based resolution below.
	}
	const dshHome = process.env.DSH_HOME?.trim()
	if (dshHome) return join(dshHome, 'logs')
	return join(homedir(), '.dsh', 'logs')
}

/** Render one Cordis log message into a JSON-serializable record, extracting any error `code`. */
function renderRecord(message: { ts: number; name: string; type: string; args: unknown[] }): Record<string, unknown> {
	let code: string | undefined
	const parts: string[] = []
	for (const arg of message.args) {
		if (arg instanceof Error) {
			const candidate = (arg as { code?: unknown }).code
			if (code === undefined && typeof candidate === 'string') code = candidate
			parts.push(formatErrorChain(arg))
		} else if (typeof arg === 'string') {
			parts.push(arg)
		} else {
			try {
				parts.push(JSON.stringify(arg) ?? String(arg))
			} catch {
				parts.push(String(arg))
			}
		}
	}
	let msg = parts.join(' ')
	if (msg.length > MAX_MESSAGE_CHARS) msg = `${msg.slice(0, MAX_MESSAGE_CHARS)}…`
	return {
		ts: new Date(message.ts).toISOString(),
		level: message.type,
		name: message.name,
		msg,
		...(code !== undefined ? { code } : {}),
	}
}

/**
 * Install the bundle's file log exporter on `ctx`. Called once from
 * `dsh-search-registry`'s `apply()` — the first plugin to mount — so every
 * package's `dsh-search-corpus.*` loggers land in the one file. The
 * exporter registers through the plugin's own effect and is disposed with
 * it. Never throws.
 *
 * @param ctx - the registering plugin's Cordis context.
 */
export function registerBundleLogExporter(ctx: Context): void {
	let logFile: string | undefined
	let bytes = 0
	let dropped = 0
	let fallbackWarned = false

	const ensureReady = (): string | undefined => {
		if (logFile !== undefined) return logFile
		const dir = resolveLogDir(ctx)
		mkdirSync(dir, { recursive: true, mode: 0o700 })
		logFile = join(dir, `${BUNDLE_LOG_PREFIX}.log`)
		try {
			bytes = statSync(logFile).size
		} catch {
			bytes = 0
		}
		return logFile
	}

	const writeLine = (line: string): void => {
		try {
			const file = ensureReady()
			if (file === undefined) return
			if (bytes > MAX_LOG_BYTES) {
				try {
					renameSync(file, `${file}.1`)
				} catch {
					// Rotation is best-effort; keep appending to the current file.
				}
				bytes = 0
			}
			appendFileSync(file, line, { encoding: 'utf8', mode: 0o600 })
			bytes += Buffer.byteLength(line, 'utf8')
		} catch {
			dropped++
			if (!fallbackWarned) {
				fallbackWarned = true
				try {
					process.stderr.write(
						`dsh-search-corpus: log file write failed (${dropped} record(s) dropped so far); further records may be dropped silently\n`,
					)
				} catch {
					// Nothing left to fall back to; dropping is the last resort.
				}
			}
		}
	}

	try {
		ctx.logger.exporter({
			levels: { default: 2 },
			export: (message) => {
				try {
					if (!message.name.startsWith(BUNDLE_LOG_PREFIX)) return
					writeLine(`${JSON.stringify(renderRecord(message))}\n`)
				} catch {
					// An exporter must never break the caller's log statement.
				}
			},
		})
	} catch {
		// Logger unavailable (e.g. bare test contexts): logging is best-effort.
	}
}
