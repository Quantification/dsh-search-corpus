import { existsSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import z from "@deepseek-ai/schemastery";
import { defineTool } from "@deepseek-ai/dsh-tools";
import { HarnessError } from "@deepseek-ai/dsh-llm";
import { createSearchCorpusTool } from "./tools/search_corpus.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const pluginRoot = resolve(__dirname, "..");
const pythonDir = join(pluginRoot, "python");

/** Stable Cordis plugin identity. Matches the bundle row id in cordis.patch.yml. */
const name = "search-corpus";
/** DSH services this plugin requires before it can mount. */
const inject = ["tools", "subprocess", "systemPrompt", "workingDirectory"];

/** Fallback Xapian database directory under the user data home. */
function defaultDbPath() {
	return join(homedir(), ".local", "share", "dsh", "search-corpus", "xapian_db");
}

/** Plugin configuration schema. All fields have defaults except `docsDir` and `dbPath`. */
const Config = z.object({
	/** Path to the text corpus directory to index and search. */
	docsDir: z.string().min(1).default("../dsh-docs").description("Path to the text corpus directory to index and search. Defaults to ../dsh-docs."),
	/** Absolute path to the Xapian database directory. Defaults to the user data directory. */
	dbPath: z
		.string()
		.description(
			"Absolute path to the Xapian database directory. Defaults to a user data directory under ~/.local/share/dsh/search-corpus/xapian_db.",
		),
	/** Python interpreter used to run the bundled indexer/searcher (must have the xapian module). */
	python: z.string().default("python3").description("Python interpreter used to run the bundled indexer/searcher (must have the xapian module)."),
	/** Maximum bytes of stdout collected from the Python subprocess. */
	stdoutMaxBytes: z
		.number()
		.int()
		.min(1)
		.default(128 * 1024)
		.description("Maximum bytes of stdout collected from the Python subprocess."),
	/** Maximum bytes of stderr collected from the Python subprocess. */
	stderrMaxBytes: z
		.number()
		.int()
		.min(1)
		.default(64 * 1024)
		.description("Maximum bytes of stderr collected from the Python subprocess."),
});

/** Error raised for Xapian/Python subprocess failures, carrying a stable error code. */
class XapianError extends HarnessError {
	constructor(message, code, options) {
		super(message, code, options);
		this.code = code;
	}
}

/** Probe that the configured Python interpreter is startable by running `--version`. */
function resolvePython(python) {
	const probe = spawnSync(python, ["--version"], { stdio: "ignore" });
	if (probe.error || probe.status !== 0) {
		throw new XapianError(
			`Python interpreter '${python}' could not be started. Ensure Python 3 is installed, the 'xapian' module is available, and the interpreter is on PATH.`,
			"XAPIAN_PYTHON_NOT_FOUND",
			{ cause: probe.error },
		);
	}
	return python;
}

/**
 * Run a Python script as a subprocess and return its stdout as a string.
 *
 * Python interop contract:
 *  - Input: CLI arguments only (`[python, script, ...args]`); stdin is ignored.
 *  - Output: newline-delimited JSON on stdout; diagnostics on stderr.
 *  - Lifecycle: the DSH execution abort signal is forwarded to the subprocess.
 *  - Safety: stdout/stderr are byte-capped via config values.
 *
 * @param ctx - DSH plugin context (provides `subprocess`).
 * @param exec - execution context carrying the abort signal.
 * @param python - resolved Python interpreter path.
 * @param script - absolute path to the `.py` script.
 * @param args - CLI arguments appended after the script path.
 * @param cwd - working directory for the subprocess.
 * @param stdoutMaxBytes - cap on collected stdout bytes.
 * @param stderrMaxBytes - cap on collected stderr bytes.
 * @returns raw stdout text (caller parses it).
 */
async function runPython(ctx, exec, python, script, args, cwd, stdoutMaxBytes, stderrMaxBytes) {
	if (exec.signal.aborted) {
		throw new XapianError("Xapian command was aborted before completion", "XAPIAN_ABORTED");
	}
	let handle;
	try {
		handle = ctx.subprocess.spawn({
			argv: [python, script, ...args],
			cwd,
			signal: exec.signal,
			stdio: {
				stdin: "ignore",
				stdout: { maxBytes: stdoutMaxBytes },
				stderr: { maxBytes: stderrMaxBytes },
			},
		});
	} catch (error) {
		throw new XapianError(`Could not start ${script}`, "XAPIAN_LAUNCH_FAILED", { cause: error });
	}
	let outcome;
	try {
		outcome = await handle.done;
	} catch (error) {
		throw new XapianError(`${script} subprocess failed`, "XAPIAN_FAILED", { cause: error });
	}
	const stdout = handle.collected.stdout?.readFrom(0);
	const stderr = handle.collected.stderr?.readFrom(0);
	if (stdout === void 0 || stderr === void 0) {
		throw new XapianError(`${script} produced no collected output`, "XAPIAN_FAILED");
	}
	if (exec.signal.aborted) {
		throw new XapianError("Xapian command was aborted before completion", "XAPIAN_ABORTED");
	}
	if (outcome.signal !== null || outcome.exitCode === null) {
		throw new XapianError(
			`${script} was killed by signal ${outcome.signal ?? "(unknown)"}`,
			"XAPIAN_FAILED",
		);
	}
	if (outcome.exitCode !== 0) {
		const tail = stderr.text ? ` — ${stderr.text.trim().slice(0, 500)}` : "";
		throw new XapianError(`${script} exited with code ${outcome.exitCode}${tail}`, "XAPIAN_EXIT_CODE");
	}
	return stdout.text;
}

/** Plugin entry point: resolves config, registers tools and system-prompt section. */
function apply(ctx, config) {
	const python = resolvePython(config.python);
	const docsDir = resolve(config.docsDir);
	const dbPath = resolve(config.dbPath && config.dbPath.trim() ? config.dbPath : defaultDbPath());
	const stdoutMaxBytes = config.stdoutMaxBytes;
	const stderrMaxBytes = config.stderrMaxBytes;

	ctx.systemPrompt.section({
		name: "tool:search-corpus",
		order: ctx.systemPrompt.getSectionOrder?.("TOOL_XAPIAN_SEARCH") ?? 500,
		text: () =>
			"Use search_corpus to locate relevant sections in the configured text corpus. Hits carry `path`, `start_line`, `end_line`, and a `snippet`; use the standard read tool with those line offsets to fetch the exact content when a range is needed.",
	});

	/**
	 * Search the Xapian full-text index via the bundled `python/search.py`.
	 *
	 * Python interop: spawns `search.py` with `--db-path`, `--query`, `--limit`.
	 * Parses newline-delimited JSON results; propagates any `error` field as XapianError.
	 */
	async function searchCorpus(query, exec, limit = 10) {
		if (!existsSync(docsDir)) {
			throw new XapianError(
				`Corpus directory does not exist: ${docsDir}`,
				"XAPIAN_CORPUS_DIR_MISSING",
			);
		}
		if (!existsSync(dbPath)) {
			throw new XapianError(
				`Xapian database is not ready at ${dbPath}.`,
				"XAPIAN_DB_NOT_READY",
			);
		}
		const workdir =
			exec.agent === void 0 ? process.cwd() : await ctx.workingDirectory.ensure(exec.agent, exec.signal);
		const stdout = await runPython(
			ctx,
			exec,
			python,
			join(pythonDir, "search.py"),
			["--db-path", dbPath, "--query", query, "--limit", String(limit)],
			workdir,
			stdoutMaxBytes,
			stderrMaxBytes,
		);
		const results = [];
		for (const line of stdout.split("\n")) {
			if (!line.trim()) continue;
			results.push(JSON.parse(line));
		}
		const errorResult = results.find((r) => r && r.error);
		if (errorResult) {
			throw new XapianError(String(errorResult.error), "XAPIAN_SEARCH_ERROR");
		}
		return results.slice(0, 10).map((r) => {
			const snippet = String(r.preview ?? "").replace(/\s+/g, " ").trim().slice(0, 400);
			return {
				path: String(r.filepath ?? ""),
				heading: "",
				start_line: 1,
				end_line: 1,
				snippet,
			};
		});
	}

	const searchCorpusTool = createSearchCorpusTool({ runSearch: (query, exec) => searchCorpus(query, exec, 10) });
	ctx.tools.register(searchCorpusTool);
}

export { Config, apply, inject, name, XapianError };
