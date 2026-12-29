import { Service } from '@deepseek-ai/cordis'
import { HarnessError } from '@deepseek-ai/dsh-error'
import { isAbsolute, join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { existsSync, readFileSync } from 'node:fs'
import {
	INDEX_BUILD_FAILED_CODE,
	INDEX_BUILT_CODE,
	UNREGISTRATION_FAILED_CODE,
	UNREGISTERED_CODE,
	NOT_REGISTERED_CODE,
	ALREADY_REGISTERED_CODE,
	SEARCH_ENGINE_NOT_FOUND_CODE,
	SearchEngineNotFoundError,
	formatErrorChain,
	type OperationOutcome,
	type SearchEngineRegistry,
} from '@quantification/dsh-search'
import type { ToolSetting } from '../shared/tool-setting.js'
import { DeferredDiagnosticsWriter, type SettingsService } from './diagnostics-writer.js'
import {
	createRegistration,
	revokeRegistration,
	settingSignature,
	type SearchManagerContext,
	type ToolRegistration,
} from './tool-registration.js'

declare module '@deepseek-ai/cordis' {
	interface Events {
		'loader/volatile-update'(paths: readonly (readonly string[])[]): void
	}
	interface Context {
		'search-tool-manager': SearchToolManager;
	}
}

/**
 * Bundle package root, derived from this module's own URL.
 * Walks up from the compiled module location until it finds this
 * bundle's package.json, so relative corpus paths resolve against the
 * bundle root regardless of directory depth — never against the host
 * process's working directory, which is unrelated to where the bundle
 * is installed.
 */
function findPackageRoot(start: string): string {
  let dir = dirname(fileURLToPath(start))
  for (;;) {
    const candidate = join(dir, 'package.json')
    if (existsSync(candidate)) {
      try {
        if (JSON.parse(readFileSync(candidate, 'utf-8')).name === '@quantification/dsh-search-corpus') {
          return dir
        }
      } catch {
        // Keep walking past malformed package.json files.
      }
    }
    const parent = dirname(dir)
    if (parent === dir) break // filesystem root
    dir = parent
  }
  throw new Error(`Could not locate package root for ${start}`)
}

const PACKAGE_ROOT = findPackageRoot(import.meta.url)

/** What triggered a reconcile pass. `initial` runs at apply time, typically before provider plugins have registered — a missing engine then is expected composition order, not a user-facing failure. */
export type ReconcileTrigger = 'initial' | 'settings' | 'engines'

/** The slice of plugin Config this service consumes: the volatile tool-settings list. */
export interface ToolSettingsConfig {
	tools: { get(): readonly ToolSetting[] }
}

/** The result of diffing a `ToolSetting` array for a change on a given toggle field. */
interface ToggleChange {
	index: number
	tool: ToolSetting
	toggle_name: string
}

/**
 * Diffs two `ToolSetting` arrays and reports every row where the named
 * toggle field changed value. Side-effect free. Used only for the
 * index-build edge (`indexToggle` false → true); registration state is
 * level-reconciled by tool name instead of diffed by array index.
 */
function onToggleChange(
	previous: readonly ToolSetting[],
	current: readonly ToolSetting[],
	toggle_name: string,
): ToggleChange[] {
	const changes: ToggleChange[] = []
	const maxLen = Math.max(current.length, previous.length)
	for (let i = 0; i < maxLen; i++) {
		const prevToggle = previous[i]?.[toggle_name as keyof ToolSetting]
		const currToggle = current[i]?.[toggle_name as keyof ToolSetting]
		if (prevToggle === currToggle) continue

		const tool = current[i]
		if (!tool) continue

		changes.push({ index: i, tool, toggle_name })
	}
	return changes
}

/**
 * The search-tool manager service: owns the editable tool-settings list
 * (as plugin Config), the live registration set built from it, and the
 * deferred diagnostic writes reporting outcomes back into those settings.
 *
 * Desired state (settings toggles) is reconciled against actual state
 * (live registrations × registered engines) on three triggers — settings
 * volatile-update, search-engine registry changes, and one initial pass
 * at apply time. Reconcile is level-triggered and idempotent: repeated
 * triggers with unchanged desired/actual state are no-ops, and arrival
 * order of settings vs. engines does not matter (the registry exposes
 * the current engine list; late engines are picked up on the next pass).
 *
 * Registration is transactional (see tool-registration.ts); revocation
 * always removes the entry. A failed turn-on flips the user's toggle back
 * off and persists the diagnostic — the flip-back commit then reconciles
 * to "desired off, not registered", a no-op that cannot overwrite the
 * failure diagnostic. A *missing* engine is pending intent for standing
 * intent (toggle already on; startup pass, engine-driven passes): no
 * attempt, no flip-back; the tool registers itself when the engine
 * arrives. A user turn-on edge against a missing engine is the one
 * exception — a genuine failed attempt with flip-back (see reconcileOnce).
 */
export class SearchToolManager extends Service {
	private readonly registrations = new Map<string, ToolRegistration>()
	private readonly failedAttempts = new Map<string, string>()
	private readonly diagnostics: DeferredDiagnosticsWriter
	private readonly log: ReturnType<SearchManagerContext['logger']>
	private previousTools: readonly ToolSetting[]
	private reconciling = false
	private reconcilePending = false
	private disposed = false

	constructor(
		private readonly hostCtx: SearchManagerContext,
		private readonly config: ToolSettingsConfig,
	) {
		super(hostCtx, 'search-tool-manager')
		this.log = hostCtx.logger('dsh-search-corpus.manager')

		let settings: SettingsService | undefined
		try {
			settings = hostCtx.get('settings') as SettingsService | undefined
		} catch {
			settings = undefined
		}
		this.diagnostics = new DeferredDiagnosticsWriter(settings, 'dsh-search-manager', this.log)

		this.previousTools = config.tools.get()

		hostCtx.on('loader/volatile-update', (paths) => {
			if (!paths.some((p) => p[0] === 'tools' && p.length === 1)) return
			this.reconcile('settings')
		})
		hostCtx.on('search-engine/registry-changed', () => {
			this.reconcile('engines')
		})
		hostCtx.effect(() => () => { this.dispose() })
	}

	/** Tear down: stop diagnostic flushes and revoke every live registration. Idempotent. */
	dispose(): void {
		if (this.disposed) return
		this.disposed = true
		this.diagnostics.dispose()
		for (const [toolName, entry] of [...this.registrations]) {
			this.revokeEntry(toolName, entry)
		}
	}

	/** Whether a tool is currently registered (has a live registration entry). */
	isRegistered(toolName: string): boolean {
		return this.registrations.has(toolName)
	}

	/**
	 * Register one tool directly (manager service API). Returns the
	 * structured outcome; diagnostic persistence into settings remains
	 * reconcile's job, so direct callers observe state via the outcome
	 * and `isRegistered`.
	 */
	registerTool(toolSetting: ToolSetting): OperationOutcome {
		if (this.isRegistered(toolSetting.tool_name)) {
			return {
				ok: true,
				code: ALREADY_REGISTERED_CODE,
				message: `Tool "${toolSetting.tool_name}" is already registered.`,
			}
		}
		const attempt = createRegistration(this.hostCtx, this.hostCtx['search-engine-registry'], this.resolveSetting(toolSetting))
		if (attempt.registration) {
			this.registrations.set(toolSetting.tool_name, attempt.registration)
		}
		return attempt.outcome
	}

	/** Revoke one tool's registration. The entry is always removed, even on partial failure. */
	unregisterTool(toolName: string): OperationOutcome {
		const entry = this.registrations.get(toolName)
		if (!entry) {
			return {
				ok: true,
				code: NOT_REGISTERED_CODE,
				message: `Tool "${toolName}" is not registered.`,
			}
		}
		return this.revokeEntry(toolName, entry)
	}

	/**
	 * Converge live registrations to the desired settings. Safe to call
	 * on every trigger; re-entrant calls are coalesced into one extra pass.
	 */
	reconcile(trigger: ReconcileTrigger = 'settings'): void {
		if (this.disposed) return
		if (this.reconciling) {
			this.reconcilePending = true
			return
		}
		this.reconciling = true
		try {
			do {
				this.reconcilePending = false
				this.reconcileOnce(trigger)
			} while (this.reconcilePending && !this.disposed)
		} finally {
			this.reconciling = false
		}
	}

	private reconcileOnce(trigger: ReconcileTrigger): void {
		const current = this.config.tools.get()
		const registry = this.hostCtx['search-engine-registry']
		const engines = new Map(registry.listSearchEngines().map((e) => [e.search_engine_id, e]))
		const desiredNames = new Set<string>()
		// Tools whose registration toggle flipped false→true since the
		// previous pass (compared by name, like registration itself).
		// Only these are user turn-on *attempts* against a missing engine;
		// a toggle already on at pass time is standing intent.
		const prevToggleByName = new Map(this.previousTools.map((t) => [t.tool_name, t.registrationToggle]))
		const turnOnEdges = new Set(
			current.filter((t) => t && t.registrationToggle && prevToggleByName.get(t.tool_name) !== true).map((t) => t.tool_name),
		)

		current.forEach((setting, index) => {
			if (!setting) return
			desiredNames.add(setting.tool_name)
			const existing = this.registrations.get(setting.tool_name)

			if (!setting.registrationToggle) {
				this.failedAttempts.delete(setting.tool_name)
				if (existing) {
					const outcome = this.unregisterTool(setting.tool_name)
					this.persistRegistrationOutcome(index, setting, outcome, false)
				}
				return
			}

			const resolved = this.resolveSetting(setting)
			const engine = engines.get(setting.search_engine_id)
			const signature = settingSignature(resolved)
			if (existing && engine && existing.engine === engine && existing.settingSignature === signature) {
				return // already exactly as desired
			}
			if (existing) {
				// Settings or engine changed under the live registration: rebuild.
				this.revokeEntry(setting.tool_name, existing)
			}

			if (!engine) {
				// A user turn-on against a missing engine is a genuine
				// failed attempt: attempt it (fails with
				// SEARCH_ENGINE_NOT_FOUND), persist the diagnostic, and flip
				// the toggle back off — the switch must not claim a
				// registration that does not exist.
				if (trigger === 'settings' && turnOnEdges.has(setting.tool_name)) {
					const attemptKey = `${signature}|engine:missing`
					if (this.failedAttempts.get(setting.tool_name) === attemptKey) return
					this.failedAttempts.set(setting.tool_name, attemptKey)
					const attempt = createRegistration(this.hostCtx, registry, resolved)
					this.persistRegistrationOutcome(index, setting, attempt.outcome, true)
					return
				}
				// Otherwise a missing engine is pending intent: standing
				// intent (already on at pass time) or engines that simply
				// haven't registered yet. The toggle stays on and the tool
				// registers itself when the engine arrives. (At startup the
				// manager applies before providers register their engines,
				// so an attempt here would fail spuriously — and its
				// deferred flip-back could then land *after* a successful
				// registration and unregister a healthy tool.) The
				// diagnostic is persisted once (guarded) except on the
				// initial pass, where a missing engine is expected
				// composition order, not a failure.
				const attemptKey = `${signature}|engine:missing`
				if (this.failedAttempts.get(setting.tool_name) === attemptKey) return
				this.failedAttempts.set(setting.tool_name, attemptKey)
				if (trigger !== 'initial') {
					const err = new SearchEngineNotFoundError(setting.search_engine_id, [...engines.keys()])
					const message = `Registration failed for "${setting.tool_name}": ${formatErrorChain(err)}`
					this.log.error(message)
					this.persistRegistrationOutcome(index, setting, { ok: false, code: SEARCH_ENGINE_NOT_FOUND_CODE, message }, false)
				}
				return
			}

			// Idempotence guard: don't re-attempt (and re-log / re-persist) a
			// failure whose flip-back write has not landed yet. The key
			// changes when the engine arrives, so engine-later still retries.
			const attemptKey = `${signature}|engine:${engine.search_engine_id}`
			if (this.failedAttempts.get(setting.tool_name) === attemptKey) return

			const attempt = createRegistration(this.hostCtx, registry, resolved)
			if (attempt.registration) {
				this.registrations.set(setting.tool_name, attempt.registration)
				this.failedAttempts.delete(setting.tool_name)
			} else {
				this.failedAttempts.set(setting.tool_name, attemptKey)
			}
			this.persistRegistrationOutcome(index, setting, attempt.outcome, true)
		})

		// Rows deleted from settings: their registrations have no desired
		// row left, so revoke without a persisted diagnostic (no row to
		// address). Logged by revokeEntry.
		for (const [toolName, entry] of [...this.registrations]) {
			if (!desiredNames.has(toolName)) {
				this.revokeEntry(toolName, entry)
			}
		}

		this.reconcileIndexBuilds(current)
		this.previousTools = current
	}

	/**
	 * Resolve a configured corpus path to the absolute path handed to
	 * engines: relative paths resolve against the bundle package root
	 * (see PACKAGE_ROOT), absolute paths pass through unchanged.
	 */
	private resolveCorpusPath(pathToCorpus: string): string {
		return isAbsolute(pathToCorpus) ? pathToCorpus : join(PACKAGE_ROOT, pathToCorpus)
	}

	/** A copy of the setting with its corpus path resolved (see resolveCorpusPath). */
	private resolveSetting(setting: ToolSetting): ToolSetting {
		const resolved = this.resolveCorpusPath(setting.path_to_corpus)
		return resolved === setting.path_to_corpus ? setting : { ...setting, path_to_corpus: resolved }
	}

	/** Edge-triggered index builds: only false → true transitions initiate a build. */
	private reconcileIndexBuilds(current: readonly ToolSetting[]): void {
		const registry = this.hostCtx['search-engine-registry']
		for (const { index, tool, toggle_name } of onToggleChange(
			this.previousTools,
			current,
			'indexToggle',
		)) {
			const toggleOn = Boolean(tool[toggle_name as keyof ToolSetting])
			if (!toggleOn) continue

			const corpusPath = this.resolveCorpusPath(tool.path_to_corpus)
			let outcome: OperationOutcome
			try {
				// No local stat pre-check: the provider asserts the corpus
				// directory and throws its coded failure (e.g.
				// SEARCH_CORPUS_NOT_FOUND). A raw statSync here used to leak
				// Node's ENOENT as the outcome code.
				const searchEngine = registry.getSearchEngine(tool.search_engine_id)
				const build = searchEngine.build_index(corpusPath)
				outcome = { ok: true, code: INDEX_BUILT_CODE, message: build.diagnostic_msg }
			} catch (err) {
				outcome = {
					ok: false,
					code: err instanceof HarnessError && err.code !== '' ? err.code : INDEX_BUILD_FAILED_CODE,
					message: formatErrorChain(err),
				}
				this.log.error(
					`dsh-search-corpus: index build failed for tool "${tool.tool_name}" `
					+ `(engine "${tool.search_engine_id}", corpus "${corpusPath}", code "${outcome.code}"): ${outcome.message}`,
				)
			}

			this.diagnostics.write([
				{ op: 'set', path: ['tools', String(index), 'indexDiagnostic'], value: outcome.message },
				{ op: 'set', path: ['tools', String(index), 'indexDiagnosticCode'], value: outcome.code },
				...(outcome.ok ? [] : [{ op: 'set', path: ['tools', String(index), 'indexToggle'], value: false }]),
			], 'index diagnostic')
		}
	}

	/** Revoke one entry and report the structured outcome (entry always removed). */
	private revokeEntry(toolName: string, entry: ToolRegistration): OperationOutcome {
		const failures = revokeRegistration(this.hostCtx, this.registrations, toolName, entry)
		if (failures.length > 0) {
			const message = `Unregistration failed for "${toolName}": ${failures.join('; ')}`
			this.log.error(`dsh-search-corpus: ${message}`)
			return { ok: false, code: UNREGISTRATION_FAILED_CODE, message }
		}
		this.log.info(`dsh-search-corpus: tool "${toolName}" unregistered`)
		return {
			ok: true,
			code: UNREGISTERED_CODE,
			message: `Tool "${toolName}" unregistered successfully.`,
		}
	}

	/**
	 * Persist one registration outcome (message + code) into settings.
	 * When `flipBackOnFailure` and the outcome failed, also flip the
	 * toggle off: a failed turn-on must not leave the switch claiming a
	 * registration that does not exist.
	 */
	private persistRegistrationOutcome(
		index: number,
		tool: ToolSetting,
		outcome: OperationOutcome,
		flipBackOnFailure: boolean,
	): void {
		const flipBack = flipBackOnFailure && !outcome.ok
		this.diagnostics.write([
			{ op: 'set', path: ['tools', String(index), 'registrationDiagnostic'], value: outcome.message },
			{ op: 'set', path: ['tools', String(index), 'registrationDiagnosticCode'], value: outcome.code },
			...(flipBack ? [{ op: 'set', path: ['tools', String(index), 'registrationToggle'], value: false }] : []),
		], 'registration diagnostic')
	}
}
