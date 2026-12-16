# Logging and diagnostics — `@quantification/dsh-search-corpus`

How the bundle reports failures: to the model (tool results), to you in
the Web UI (settings-card alerts and app-wide toasts), and to the log
file described here. Operator companion to the code-level invariants in
the root `AGENTS.md`.

## Log file

- **Location:** `$DSH_HOME/logs/dsh-search-corpus.log`
  (default `~/.dsh/logs/dsh-search-corpus.log`), next to DSH's own
  startup-diagnostics logs. Directory mode `0700`, file mode `0600`.
- **Rotation:** at 5 MB the file is renamed to
  `dsh-search-corpus.log.1` (one backup kept) and a fresh file started.
- **Registration:** installed once by `dsh-search-registry`'s `apply()`
  as a Cordis logger exporter (`dsh-search/src/logging.ts`). It captures
  only loggers named `dsh-search-corpus.*` and never throws — logging
  must not be able to break the operation being logged.
- **Format:** one JSON object per line:

```json
{"ts":"2026-12-15T14:23:24.110Z","level":"error","name":"dsh-search-corpus.manager","msg":"Registration failed for \"test_search\": No SearchEngine registered with search_engine_id \"nonexistent-engine\" (registered: lucivy)"}
```

  Fields: `ts` (UTC ISO-8601), `level` (`info`/`warn`/`error`, plus
  host-default `debug` if ever enabled), `name` (package logger:
  `dsh-search-corpus.registry`, `.manager`, `.lucivy`),
  `msg` (message with the full cause chain rendered after `: `), and
  `code` when the logged error carries a machine-routable code.
- **Content policy:** errors with codes and cause chains, plus key
  lifecycle events — engine registration, tool register/unregister
  outcomes, index build/reuse with indexed/skipped counts,
  corrupt-index rebuilds, and search-result drops from index/sidecar
  skew. Corpus paths, tool names, engine ids, counts, and codes only.
  **Never** search query text, hit snippets, or document content, so
  log excerpts are safe to attach to a bug report.

## What gets logged

| Level | Source | Events |
|---|---|---|
| `error` | manager | registration/unregistration failures (code + chain) |
| `error` | manager (tool factory) | fatal search failures, logged once where wrapped |
| `error` | manager | index-build failures (tool, engine, corpus, code); failed diagnostic writes |
| `warn` | lucivy | builds that skipped unreadable/binary files or unlistable directories (aggregate counts) |
| `warn` | lucivy | corrupt index/sidecar detected → rebuild; incomplete index directory removed |
| `warn` | lucivy search | results dropped due to index/sidecar skew (suggests a rebuild) |
| `info` | manager/lucivy | tool registered/unregistered; index built (counts) or reused (creation time); engine registered |

Successful searches are **not** logged (no query text, no per-hit
noise). If a search fails fatally you get one `error` line with
`SEARCH_FAILED` (or the provider's more specific code) plus the chain.

## Error codes

Route on `code`, never on message text. Constants live in
`@quantification/dsh-search` (`OperationOutcome` codes, registry and
search codes); provider codes live in `src/lucivy/errors.ts`.

| Code | Meaning | Typical remedy |
|---|---|---|
| `INVALID_ARGS` | Search query empty/mistyped (model-facing) | Rephrase the query |
| `ABORTED` / `ABORTED_BEFORE_DISPATCH` | Caller cancelled the tool call | — (not a failure) |
| `SEARCH_FAILED` | Fatal search failure, no more specific code | Read the chained cause in the log line |
| `SEARCH_ENGINE_NOT_FOUND` | `search_engine_id` has no registered engine (message lists registered ids) | Fix the engine id in the tool settings, or load the provider plugin |
| `SEARCH_CORPUS_NOT_FOUND` | Corpus path missing, inaccessible, or not a directory | Point `path_to_corpus` at an existing directory |
| `SEARCH_INDEX_CORRUPT` | Index metadata/sidecar unreadable or unparseable | Usually self-heals via one rebuild; check permissions if it persists |
| `SEARCH_INDEX_BUILD_FAILED` | Index create/commit or disk write failed | Check the chained cause (disk space, permissions on the cache dir) |
| `INDEX_BUILT` / `INDEX_BUILD_FAILED` | WebUI index-toggle outcome (`INDEX_BUILD_FAILED` is the fallback for uncoded causes) | See the chained cause / provider code |
| `REGISTERED` / `UNREGISTERED` | Tool lifecycle success | — |
| `ALREADY_REGISTERED` / `NOT_REGISTERED` | Benign no-op outcomes | — |
| `INVALID_SEARCHER` | Engine `create()` returned no usable searcher | Provider bug — report with log excerpt |
| `REGISTRATION_FAILED` / `UNREGISTRATION_FAILED` | Fallback when the failure carries no code | Read the chained cause |

## How failures reach you in the Web UI

- **Settings card (Plugins → bundle):** each tool row shows its last
  registration and index diagnostics as dismissible inline alerts.
  Severity comes from the persisted code: success codes render as
  status (green), failures as alerts (red). Legacy diagnostics
  persisted before codes existed fall back to failure-prefix matching.
- **App-wide toast:** a fresh diagnostic also raises a transient banner
  (top-right, auto-dismisses, click to dismiss) so failures are
  visible even when you're on another panel. Identical repeats are
  deduped until dismissed.
- **Toggle honesty:** a failed turn-on flips the toggle back off (the
  switch never claims a registration or index that doesn't exist),
  including a user turn-on against a missing engine. One exception:
  standing intent (toggle already on when the engine is absent — e.g.
  at startup before providers register) is pending instead — no
  attempt, no flip-back; the tool registers itself when the engine
  arrives. A failed turn-off leaves your "off" intent in place and
  explains why via the diagnostic.
- **Dismissing** an inline alert clears its diagnostic (message +
  code); the same failure later will alert and toast again.

## Troubleshooting recipes

- **Tool toggle does nothing / no alert:** grep the log for
  `failed to write` under `dsh-search-corpus.manager` — the
  failure-reporting channel itself failed (e.g. settings write
  rejected); the chained cause says why.
- **Tool registered but search returns nothing:** check the lucivy
  `info` line for the corpus (built vs reused, creation time) and any
  `warn` lines about skipped files or dropped results. A reused index
  predating corpus edits serves stale results — rebuild from the
  index toggle. Corrupt indexes rebuild once automatically (look for
  the `rebuild` warn).
- **Search fails in chat:** the tool result carries the top-level
  message; the log's `error` line for `dsh-search-corpus.manager`
  carries the code and full chain. Compare `code` against the table
  above.
- **Startup looks wrong:** `info` lines should show engine reuse/build
  and tool registration (apply order between engines and the manager
  does not matter — registration reconciles whenever either side
  arrives; see the root `AGENTS.md`).

## Sending a bug report

Attach: DSH version, the relevant log excerpts (search by `code` or
tool name), and the tool settings row (engine id + corpus path). The
log contains no query text or document content by design.
