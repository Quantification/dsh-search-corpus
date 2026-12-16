import { formatErrorChain } from '@quantification/dsh-search'

/** Minimal settings-service shape needed for diagnostic writes. */
export interface SettingsService {
	mutate(ns: string, ops: readonly SettingsOp[], expectedRevision?: number): Promise<void>
}

/** One settings mutation operation (path-addressed set/unset). */
export interface SettingsOp {
	op: string
	path: readonly string[]
	value: unknown
}

/** Minimal logger shape used here; satisfied by Cordis `Logger` instances. */
export interface DiagnosticsLogger {
	error: (...args: any[]) => void
}

/**
 * Persist diagnostics (and accompanying toggle flip-backs) without ever
 * throwing into the caller.
 *
 * Writes are queued and flushed by an interval created when the writer
 * is constructed (manager apply time). That origin matters: the
 * `loader/volatile-update` handler runs inside the client's settings
 * transaction (`hmr.runExclusive`, guarded by an AsyncLocalStorage
 * nesting check), and *any* async continuation spawned from inside
 * that transaction — timers included — inherits the "inside
 * transaction" context, so a deferred `settings.mutate` there is
 * still rejected ("HMR transactions cannot be nested") no matter how
 * long it waits. The interval here was created outside any
 * transaction (boot mounting is not wrapped in `runExclusive`), so
 * its callback carries no transaction context and its mutate is
 * accepted and queued on the HMR operations chain like any external
 * write.
 *
 * A failed flush re-queues its batch for the next tick, up to a small
 * attempt budget, then logs with its full cause chain: a failed write
 * is the failure of the failure-reporting channel itself.
 *
 * Do not "simplify" this deferral away — see the root AGENTS.md
 * error-handling conventions.
 */
export class DeferredDiagnosticsWriter {
	private pendingOps: SettingsOp[] = []
	private pendingContexts: string[] = []
	private flushAttempts = 0
	private disposed = false
	private readonly flushInterval: ReturnType<typeof setInterval>

	constructor(
		private readonly settings: SettingsService | undefined,
		private readonly namespace: string,
		private readonly log: DiagnosticsLogger,
	) {
		this.flushInterval = setInterval(() => { this.flush() }, 200)
		// A pending diagnostic must never keep the process alive on its own
		// (host shutdown, short-lived test processes embedding this plugin).
		;(this.flushInterval as { unref?: () => void }).unref?.()
	}

	/** Queue one diagnostic write batch; silently dropped when no settings service exists. */
	write(ops: readonly SettingsOp[], failureContext: string): void {
		if (!this.settings || this.disposed) return
		this.pendingOps.push(...ops)
		this.pendingContexts.push(failureContext)
		this.flushAttempts = 0
	}

	/** Stop the flush interval; queued-but-unflushed writes are dropped. */
	dispose(): void {
		this.disposed = true
		clearInterval(this.flushInterval)
	}

	private flush(): void {
		if (this.disposed || !this.settings || this.pendingOps.length === 0) return
		const batchOps = this.pendingOps
		const batchContexts = this.pendingContexts
		this.pendingOps = []
		this.pendingContexts = []
		void this.settings.mutate(this.namespace, batchOps).catch((error: unknown) => {
			const chain = formatErrorChain(error)
			this.flushAttempts++
			if (this.flushAttempts <= 3 && !this.disposed) {
				// Re-queue at the front; the next interval tick retries.
				this.pendingOps = [...batchOps, ...this.pendingOps]
				this.pendingContexts = [...batchContexts, ...this.pendingContexts]
				return
			}
			this.flushAttempts = 0
			this.log.error(`dsh-search-manager: failed to write ${batchContexts.join(', ')}: ${chain}`)
		})
	}
}
