

- [Subsystems](/deepseek-harness/en/reference/subsystems/index.md)
  - Subsystems is the entry page for one reference page per DeepSeek Harness subsystem. Each page describes the subsystem's vocabulary, data structures, and generated Cordis API section. The index lists ownership for core, sessions, tools, LLM streaming, persistence, settings, credentials, UI, storage, and many other subsystems. It complements the architecture page, which explains cross-subsystem behavior.

- [Core](/deepseek-harness/en/reference/subsystems/core.md)
  - Core documents `packages/core`, the packages every composition boots. It traces a turn through session log, system-prompt assembly, LLM streaming, tool dispatch, and event append. It explains agent creation and ownership through `AgentHandle`, the `Agent` handle's delivery and cancellation contracts, and the inbox and model-selection surfaces. It also defines core session event vocabulary, `ToolDefinition`, and repo-wide patterns such as `…Map → derived-union` and branded IDs.

- [Scopes](/deepseek-harness/en/reference/subsystems/scope.md)
  - Scopes documents the library primitive behind scoped registration. `ScopeKey` is an opaque identity, and `Scoped` is the compile-time carrier for scope-filtered event dispatch. `Scope` pairs a registration context with exact and public disposal boundaries. `ScopeLayer` and `ScopedLayers` manage global and per-scope registry contributions, merging scoped shadows without discarding global entries.

- [Sessions](/deepseek-harness/en/reference/subsystems/session.md)
  - Sessions documents the append-only, event-sourced model of `dsh-session`. A session log of typed `SessionEvent`s is the single source of truth, and LLM message history is derived from it. `SessionEventMap` is merge-extensible, with core turn, step, message, tool, request-header, and seed-marker events. Surface events carry `SurfaceOp` metadata, plugin-owned message projections can transform content, and `Session` exposes validated creation, restore, append, and surface APIs.

- [Session query](/deepseek-harness/en/reference/subsystems/session-query.md)
  - Session query provides query vocabulary over the live-preferred logical session corpus. It defines logical records, session and event filters, semantic search documents, and cursor-paginated full-text results. It supports session lineage traces, bounded raw-event reads, and event relationship traces. The abstract `ctx.sessionQuery` seam leaves full-text indexing, ranking, and cursor generations to a backend provider.
  
- [Session references](/deepseek-harness/en/reference/subsystems/session-reference)
  - Discover files and directories using path-only candidates scoped to the target agent's working directory.
  - Resolve cross-session references using authoritative session IDs and metadata-based candidate filtering.
  - Prepare immutable, aggregated context from referenced session logs while preserving source sequence coordinates.
  - Enforce byte budgets, truncation metadata, cancellation, and stable reference error codes.

- [Session titles](/deepseek-harness/en/reference/subsystems/session-title)
  - Maintain durable, latest-wins session titles through append-only title events.
  - Support fallback titles, asynchronous provider-generated titles, and explicit user renaming.
  - Associate generated titles with exact source-message sequence numbers and provider/model identity.
  - Handle cancellation, superseded generation, normalization, and title refresh through the title service.

- [Session projections](/deepseek-harness/en/reference/subsystems/session-projection)
  - Register pure, synchronous projection units that fold committed session events into derived state.
  - Expose validated, complete client-facing values through consistent snapshots and change feeds.
  - Persist versioned projection checkpoints and restore state by replaying events after the stored watermark.
  - Use registration handles, lifecycle-aware disposal, and summary-key filtering to manage projection ownership.

- [Session persistence](/deepseek-harness/en/reference/subsystems/persistence)
  - Persist append-only session event logs through the abstract SessionPersistence service and per-session handles.
  - Enforce contiguous event sequences, single-writer ownership, and explicit flush-based durability guarantees.
  - Recover interrupted turns by appending missing tool errors, step closures, and synthetic turn-end events.
  - Preserve session metadata, fork lineage, format compatibility, and crash-safe JSONL storage.

- [Spill storage](/deepseek-harness/en/reference/subsystems/spill)
  - Persist large text payloads verbatim outside the model's inline context.
  - Return opaque artifact locators, exact byte counts, and model-facing retrieval instructions.
  - Scope artifacts to their owning session and use private, collision-resistant storage paths.
  - Keep storage separate from retention, retrieval, and preview policies; let consumers decide how to degrade on failure.

- [SessionTelemetryBackend](/deepseek-harness/en/reference/subsystems/session-telemetry)
  - Capture canonical session events and operational signals as structured telemetry records.
  - Separate session-ledger records from operational events and preserve source event identity.
  - Apply deployment-defined redaction before asynchronous, best-effort backend delivery.
  - Handle deduplication, capture modes, sharing disclosure, independent feedback queues, and shutdown.

- [LLM streaming](/deepseek-harness/en/reference/subsystems/llm-streaming)
  - Represent conversations using immutable messages and typed content blocks, including text, reasoning, images, files, and tool calls.
  - Implement provider adapters that emit indexed stream chunks, usage information, finish reasons, and optional replay metadata.
  - Use BlockAssembler to reconstruct complete assistant messages while preserving streaming order and replay consistency.
  - Manage model routing, exact-model capabilities, retry policies, token accounting, cancellation, and request preparation.

- [Token metering](/deepseek-harness/en/reference/subsystems/token-meter)
  - Measure request-token pressure and positional session-surface costs using durable event replay.
  - Combine provider-reported usage with heuristic estimates and route-specific image pricing.
  - Track surface changes through signed token deltas and per-node token measurements.
  - Expose context-pressure projections for monitoring while keeping request pricing separate from display estimates.

- [System prompts](/deepseek-harness/en/reference/subsystems/system-prompt)
  - Assemble system prompts from ordered global and scope-specific sections, tools, variables, and dynamic context.
  - Register prompt contributors with deterministic ordering, scoped overrides, and lifecycle-aware disposal.
  - Support complete prompt sections, runtime-context suppression, and variable interpolation.
  - Commit rendered prompts and changed dynamic context into session history for reproducible model requests.

- [Compaction](/deepseek-harness/en/reference/subsystems/compaction)
  - Reduce model context by replacing selected session-surface ranges with durable summary messages.
  - Record compaction lifecycle events, locks, source sequences, token estimates, and summary metadata.
  - Support automatic pressure-based compaction, manual compaction, image offloading, and tool-result pruning.
  - Preserve tool-call/result pairing, validate replacement ranges, and recover safely from failures and interruptions.

- [Tools](/deepseek-harness/en/reference/subsystems/tools)
  - Define tools using validated JSON schemas, canonical output contracts, execution functions, and optional presentation callbacks.
  - Register and restrict tools by scope, with conditional activation and step-specific admission.
  - Execute calls through guarded policy waterfalls supporting approval, cancellation, concurrency, and structured errors.
  - Preserve execution identity, validate durable results, and support native and programmatic tool dispatch.

- [Bash execution](/deepseek-harness/en/reference/subsystems/shell)
  - Execute shell commands through a provider-independent ShellExecutor interface with resolved execution specifications.
  - Support foreground commands, background process handles, incremental output collection, and bounded output spill.
  - Enforce timeouts, cancellation, environment-variable isolation, and configurable filesystem sandbox policies.
  - Expose process status, exit codes, signals, sandbox facts, and trusted per-execution environment contributions.