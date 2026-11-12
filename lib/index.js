import { existsSync, readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import z from "@deepseek-ai/schemastery";
import { defineTool } from "@deepseek-ai/dsh-tools";
import { HarnessError } from "@deepseek-ai/dsh-llm";
import { createSearchDocsTool } from "./tools/search_docs.js";
import { createReadDocLinesTool } from "./tools/read_doc_lines.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const pluginRoot = resolve(__dirname, "..");
const pythonDir = join(pluginRoot, "python");

const name = "xapian-search";
const inject = ["tools", "subprocess", "systemPrompt", "workingDirectory"];

function defaultDbPath() {
	return join(homedir(), ".local", "share", "dsh", "xapian-search", "xapian_db");
}

const Config = z.object({
	docsDir: z.string().min(1).default("../dsh-docs").description("Path to the text corpus directory to index and search. Defaults to ../dsh-docs."),
	dbPath: z
		.string()
		.description(
			"Absolute path to the Xapian database directory. Defaults to a user data directory under ~/.local/share/dsh/xapian-search/xapian_db.",
		),
	python: z.string().default("python3").description("Python interpreter used to run the bundled indexer/searcher (must have the xapian module)."),
	stdoutMaxBytes: z
		.number()
		.int()
		.min(1)
		.default(2_000_000)
		.description("Maximum bytes of stdout collected from the Python subprocess."),
	stderrMaxBytes: z
		.number()
		.int()
		.min(1)
		.default(64 * 1024)
		.description("Maximum bytes of stderr collected from the Python subprocess."),
});

class XapianError extends HarnessError {
	constructor(message, code, options) {
		super(message, code, options);
		this.code = code;
	}
}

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

function apply(ctx, config) {
	const python = resolvePython(config.python);
	const docsDir = resolve(config.docsDir);
	const dbPath = resolve(config.dbPath && config.dbPath.trim() ? config.dbPath : defaultDbPath());
	const stdoutMaxBytes = config.stdoutMaxBytes;
	const stderrMaxBytes = config.stderrMaxBytes;

	ctx.systemPrompt.section({
		name: "tool:xapian-search",
		order: ctx.systemPrompt.getSectionOrder?.("TOOL_XAPIAN_SEARCH") ?? 500,
		text: () =>
			"Use search_docs to locate relevant sections in the configured text corpus, then read_doc_lines to fetch the exact content.",
	});

	async function searchDocs(query, exec, limit = 10) {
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

	async function readDocLines(args, exec) {
		const { path, start_line, end_line } = args;
		if (exec.signal.aborted) {
			throw new XapianError("read_doc_lines was aborted before completion", "XAPIAN_ABORTED");
		}
		const start = Math.max(1, Number(start_line) || 1);
		const end = Math.max(start, Number(end_line) || start);
		const maxLines = 500;
		const boundedEnd = Math.min(end, start + maxLines - 1);
		let text;
		try {
			text = readFileSync(path, "utf8");
		} catch (error) {
			throw new XapianError(`Could not read file: ${path}`, "XAPIAN_READ_FAILED", { cause: error });
		}
		const lines = text.split(/\r?\n/);
		const selected = lines.slice(start - 1, boundedEnd);
		const content = selected.map((line, i) => `L${start + i}: ${line}`).join("\n");
		return { path, content, truncated: boundedEnd < end };
	}

	const searchDocsTool = createSearchDocsTool({ runSearch: (query, exec) => searchDocs(query, exec, 10) });
	ctx.tools.register(searchDocsTool);

	const readDocLinesTool = createReadDocLinesTool({ readDocLines });
	ctx.tools.register(readDocLinesTool);
}

export { Config, apply, inject, name, XapianError };
