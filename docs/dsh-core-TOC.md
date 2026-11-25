- [Your first Harness plugin](https://deepseek-harness.github.io/deepseek-harness/en/develop/basic/index.md)
  > A plugin is a TypeScript module exporting an `apply(ctx)` function that registers capabilities. Register the plugin in `cordis.yml` via an overlay and start the Web UI with `pnpm dsh web --patch`. Registrations through `ctx` are auto-cleaned on unload; use `ctx.effect()` for explicit disposers. Declare required services in `inject`; function form suffices unless providing a service.

- [Build a tool](https://deepseek-harness.github.io/deepseek-harness/en/develop/basic/tool.md)
  > Use `defineTool` to declare name, parameters, output schema, and an `execute` function. `inject: ['tools']` ensures the tool registry is ready before `apply` runs. `defineTool` infers and validates `args`; `output.render` converts the canonical value to model-facing content. Restart the dev command and ask the model to call the tool.

- [Plugin configuration](https://deepseek-harness.github.io/deepseek-harness/en/develop/basic/config.md)
  > Export a `Config` type and a same-named Schemastery schema with defaults on schema fields. Cordis validates configuration during load and fills defaults; do not export a plain object as `Config`. Anything two deployments may set differently must be a config field, not hardcoded. Editing config hot-replaces the plugin without retaining old registrations.

- [Package and install](https://deepseek-harness.github.io/deepseek-harness/en/develop/basic/publish.md)
  > A bundle ships a configuration layer; a profile composes bundles into a runnable setup. Declare `dsh.bundle` with a patch file in `package.json`; install via `dsh plugin add`. Declare supported `dsh` releases with `engines.dsh`; installation refuses incompatible ranges. A package without `dsh.bundle` installs only as a plain dependency and activates no layer.

- [Plugin lifecycle](https://deepseek-harness.github.io/deepseek-harness/en/develop/framework/index.md) 
  > Every loaded plugin owns a Fiber with states PENDING, LOADING, ACTIVE, FAILED, UNLOADING, DISPOSED. Plugins with `inject` wait for all required services; if a service disappears, the plugin unloads automatically and reloads when it returns. All registrations through `ctx` are auto-cleaned on unload in reverse registration order. `dispose()` removes registrations, recursively unloads child plugins, and resolves after async cleanup finishes.

- [Services and dependencies](https://deepseek-harness.github.io/deepseek-harness/en/develop/framework/service.md) 
  > A service is a named capability mounted on `ctx`; built-ins include `tools`, `llm`, and `agents`. Declare `inject` to consume a service; the plugin waits until every injected service is ready. Provide a service by extending `Service` and calling `super(ctx, 'name')`; use declaration merging to type `ctx.name`. If a required service disappears, dependents dispose automatically and reload when it returns.

- [Event system](https://deepseek-harness.github.io/deepseek-harness/en/develop/framework/events.md) 
  > Events are the core communication mechanism between Cordis plugins. Modes include `emit` (broadcast), `bail` (short-circuit), `serial` (ordered async), and `waterfall` (pipeline requiring `next()`). Use TypeScript declaration merging for type-safe events. Listeners registered with `ctx.on()` are removed automatically on plugin unload.

- [Capability layering](https://deepseek-harness.github.io/deepseek-harness/en/develop/practice/index.md) 
  > A replaceable capability separates three roles: Service Definition, Service Provider, and Consumer. The complete capability is the seam, not any single role. Split roles into separate packages when they need independent evolution. Providers can be swapped via `cordis.yml` without changing consumers; the provider and consumer do not depend on each other.

- [LLM adapter](https://deepseek-harness.github.io/deepseek-harness/en/develop/practice/llm-adapter.md) 
  > Extend `LlmAdapter` and implement `stream()` to translate Harness requests into provider API calls and responses back into `StreamChunk` values. Every `block-start` must have a matching `block-end`; `index` increases from 0. Emit `usage` before `finish`; `finish` is the final chunk. Register the adapter via `ctx.llm.registerAdapter(providers, adapter)` with `inject: ['llm']`.

- [Persistent Harness plugins](https://deepseek-harness.github.io/deepseek-harness/en/develop/practice/dynamic-cordis.md) 
  > Plugin configuration belongs to the current profile and survives process restarts. In Creator mode, prompt the agent to install a configuration-only bundle via `plugin_manager install_bundle`. With HMR enabled, tools appear in the same running session. Verify `application: applied` and a successful tool call; `restart-required` means not yet activated.

- [Overview](https://deepseek-harness.github.io/deepseek-harness/en/develop/cordis-tutorial/index.md) 
  > Cordis is the plugin framework underneath Harness; every capability is a plugin mounted into a shared context. Each chapter is a runnable example built in a scratch directory inside the repository. No API key is needed; examples run keylessly via `node --import tsx ../../vendor/cordis/bin.js`. Start from your first Harness plugin if writing plugins for the Web UI.

- [1. Your first plugin](https://deepseek-harness.github.io/deepseek-harness/en/develop/cordis-tutorial/01-first-plugin.md) 
  > A Cordis plugin module exports an `apply(ctx)` function called by the loader. The `name` export is optional display metadata. `cordis.yml` is a list of plugin entries; entries start concurrently, so load order comes from service dependencies, not file position. Three plugin shapes exist: function, object with `apply`, and class extending `Service`.

- [2. Lifecycle and effects](https://deepseek-harness.github.io/deepseek-harness/en/develop/cordis-tutorial/02-lifecycle-and-effects.md) 
  > Registrations through Cordis APIs are effects undone on unload; wrap external resources in `ctx.effect()` with a disposer. `ctx.plugin(fn)` mounts a function as a plugin and returns a fiber handle. `fiber.dispose()` resolves after all cleanup, including async disposers, and recursively unloads children. Built-in registrations like `ctx.on` and `ctx.tools.register` are already effects that unwind automatically.

- [3. Services](https://deepseek-harness.github.io/deepseek-harness/en/develop/cordis-tutorial/03-services.md) 
  > A service is a named capability consumed via `ctx`, not imported from a specific provider. Provide a service by extending `Service` and calling `super(ctx, 'name')`; use declaration merging for type safety. `inject` holds the consumer in PENDING until every listed service exists; load order in `cordis.yml` does not matter. If a required service disappears, dependents unload and reload when it returns.
  
- [4. Events](https://deepseek-harness.github.io/deepseek-harness/en/develop/cordis-tutorial/04-events.md) 
  > Services support direct calls, while events let a plugin announce something without knowing which plugins listen. Declare the event via `interface Events` merging, emit with `ctx.emit`, and listen with `ctx.on`. `emit` is one of five dispatch modes (parallel, serial, bail, waterfall); waterfall enables interception and short-circuiting.

- [5. Configuration](https://deepseek-harness.github.io/deepseek-harness/en/develop/cordis-tutorial/05-config.md) 
  > Each `cordis.yml` entry can carry a `config` block validated by a schema before `apply` runs. Bad config fails the load with a precise error and the plugin never starts half-configured. Use `.volatile()` for fields that change per operation without remounting the plugin; read them with `.get()`.

- [6. Composition and HMR](https://deepseek-harness.github.io/deepseek-harness/en/develop/cordis-tutorial/06-composition-and-hmr.md) 
  > Config entries accept `id` for stable identity and `disabled: true` to unmount without deleting. HMR watches files and replaces a running plugin by unloading and reloading it on save. A plugin whose `inject` names a service nobody provides sits in PENDING forever, printing nothing.

- [7. Into the harness](https://deepseek-harness.github.io/deepseek-harness/en/develop/cordis-tutorial/07-into-the-harness.md) 
  > Register a model-callable tool with `ctx.tools.register` using `defineTool`; `inject: ['tools']` ensures the registry exists. Execute a call through the real pipeline via `ctx.tools.execute` with a branded `ToolCallId`. Observe every tool call in the app by listening to the `tools/result` event.  
  
- [Architecture](/deepseek-harness/en/reference/index.md): DeepSeek Harness is a Cordis plugin tree where every product part, including the model adapter, tools, sessions, and agent loop, is replaceable. A profile composes ordered bundles and patch layers at boot. Bundles distribute config rows and code, while patches target row IDs and replace or insert config. There is no privileged core; extensions mount beside plugins and unwind on unload.

- [Cordis primer](/deepseek-harness/en/reference/cordis-primer.md): Cordis is the vendored plugin framework underneath DeepSeek Harness. A plugin implements a Service, a context is a repository of services, and `inject` declares service dependencies. Typed events support emit, waterfall, parallel, serial, and bail dispatch modes. Registrations are reversible effects disposed on reload and teardown.

- [Capability services](/deepseek-harness/en/reference/capability-seams.md): This reference maps harness services and their dependency graph. Services are grouped as core spine, swappable capability seam, bundle/composition point, or standalone. A table lists each `ctx` key, owner package, implementations, direct consumers, companion plugins, and notes. It helps agents locate extension points and service consumers.

- [Agent lifecycle](/deepseek-harness/en/reference/agent-lifecycle.md): This page documents the turn and step sequence from followup through input claim, step start, LLM streaming, tool execution, step end, and turn end. Durable replay facts live on `session/event`, while live control and status live on `agent/*`. Pre-step and request waterfalls let hooks reject, enter messages, retry request errors, steer, or inject context. Compaction uses pre-step pressure and request-error overflow handling.

- [Tool execution](/deepseek-harness/en/reference/tool-execution-pipeline.md): Built-in executors own raw batch parsing, scheduling, cancellation, and session call/result logging. The shared pipeline applies pre-execute policy, monotonic guards, approval, execute wrappers, filesystem gates, content projection, post-execute rewriting, finalization, and result notification. Lossless snapshots and normalized errors preserve a single model-facing outcome. PTC sub-calls carry the parent token and omit additional contexts to preserve call/result adjacency.

- [API Gateway](/deepseek-harness/en/reference/api-gateway.md): The Typert API Gateway exposes decorated business-service methods as unary and stream Remote calls. `@Remote` targets a Cordis service on the root Host context, while `@RemoteScope` resolves an identity to a scoped context first. The build generates Host and Client contracts, and calls reuse the Connection RPC and `/api` route. Host objects cross the wire through `TypertLookupMap` identities and resource readers.

- [Plugin configuration](/deepseek-harness/en/reference/config-catalog.md): This generated catalog lists every `config:` block a `cordis.yml` entry can set for each loadable harness package. Entries include verbatim config declarations, `inject` keys, referenced types, source links, and schema cross-checks. It is the deployment-axis reference, not the generated Cordis API or model-facing tool schemas. Runtime-only seams excluded from the schema are not settable from `cordis.yml`.

- [Tool schemas](/deepseek-harness/en/reference/tool-catalog.md): This generated catalog lists every model-facing tool’s name, description, and JSON-Schema parameters. The generator boots each tool plugin on a real context because schemas can depend on runtime state. A package map connects tool names to service seams, write/affect targets, and shipped aliases. A completeness guard prevents any shipped tool package from being silently undocumented.

- [Persistence events](/deepseek-harness/en/reference/persistence-catalog.md): This generated catalog documents durable Session events, headers, envelopes, and SessionEventMap type merges. The envelope carries `type`, `seq`, `time`, `data`, optional `ignorable`, and conditional surface/source references. Surface events produce model history; log-only events do not. It also publishes SHA-256 type fingerprints and links to historical format records.

- [Experimental persistence](/deepseek-harness/en/reference/experimental-persistence-catalog.md): This catalog documents current-source `PluginRecordMap` declarations owned by experimental packages. The records are ignorable and log-only, and they stay outside the known-event set, persistence schema fingerprints, and compatibility history. Format migrations retain them on a best-effort basis. The table lists each record, owner, purpose, and payload source.

- [Context](/deepseek-harness/en/reference/cordis-api/context.md): Context is the core Cordis object, and every service, event, and lifecycle API is reached through the `ctx` proxy. `extend()` creates a child with extra metadata, `isolate()` creates an independent service scope, and `intercept()` merges service-specific config. The context exposes `root`, `baseUrl`, `events`, `logger`, `registry`, and service `get`/`set`. Child contexts do not mutate their parent, and isolation scopes can be joined by label.

- [Events](/deepseek-harness/en/reference/cordis-api/events.md): The event-dispatch API is mixed into every context. `emit` dispatches synchronously and ignores return values, `parallel` awaits concurrent listeners, and `serial`/`bail` stop at the first bail value. `waterfall` is around-middleware: listeners call `next()` to continue or omit it to veto. The dispatch mode is part of an event’s public contract.

- [Fiber](/deepseek-harness/en/reference/cordis-api/fiber.md): Fiber is the Cordis runtime unit for a mounted plugin and its owned effects. The page covers effect registration and disposal, current-fiber access, and teardown ordering. Related registrations should share one effect so disposal unwinds deterministically. Fiber status also indicates whether a service provider is active.

- [Plugin Registry](/deepseek-harness/en/reference/cordis-api/registry.md): The Plugin Registry loads plugins and resolves injected services. Its methods are mixed onto `ctx` as `ctx.plugin` and `ctx.inject`. It tracks plugin entries and active provider fibers. Scoped registries isolate plugin trees and their service providers.

- [Service](/deepseek-harness/en/reference/cordis-api/service.md)
  - Service is the base class for context services. Subclasses call `super(ctx, name)` and register themselves as `ctx.<name>`. Registration happens immediately and is removed automatically with the owning fiber. Static symbols cover initialization, availability checks, config, invocation, extension, tracking, and config resolution.

- [Inherited surface](/deepseek-harness/en/reference/cordis-api/inherited.md)
  - Inherited surface lists the core `ctx` members and events available to every plugin. It covers event registration and dispatch, plugin loading and injection, effects, service-store access, child contexts, ambient handles, timers, and loader access. It also documents internal lifecycle, service, config, and loader events. The page is generated from vendored Cordis source and complements the detailed API pages.

- [Adding a package](/deepseek-harness/en/reference/cookbook/adding-a-package.md)
  - Adding a package is a file-by-file checklist for a new `@deepseek-ai/dsh-` workspace package. It covers package layout, `package.json` invariants, TypeScript configuration, registration in root configs, and package topology and role naming. It also requires a README with Model Experience and Known Limitations sections. Optional plugin display metadata and verification commands complete the package.

- [Adding a tool](/deepseek-harness/en/reference/cookbook/adding-a-tool.md)
  - Adding a tool documents the contracts a model-facing tool must satisfy. It shows the minimal `defineTool` shape, including schema-derived typed args, canonical output values, and effect-based registration. It explains execute validation, immutable execution identity, cancellation, error handling, and background jobs. It also covers policy hooks, PTC exposure, UI cards, replay-safe presenters, and verification.

- [Adding an LLM adapter](/deepseek-harness/en/reference/cookbook/adding-an-llm-adapter.md)
  - Adding an LLM adapter explains how to connect a new model provider through `ctx.llm.registerAdapter`. It specifies protocol obligations: emit usage before finish, keep raw JSON tool arguments, allocate stable block indexes, and use sanctioned error paths. It requires respecting cancellation and surfacing unsupported options explicitly. The adapter should preserve provider replay metadata and separate wire parsing, serialization, transport, and adapter logic.

- [Adding a settings page](/deepseek-harness/en/reference/cookbook/adding-a-settings-card.md)
  - Adding a settings page explains how to expose live plugin configuration through a product-owned settings card. It shows declaring `Volatile` Config fields and reading them with `.get()`. It covers composing plugin instances, validating edits, and restoring values after restart. It also describes extending another plugin's page through `plugins.detail.*` slots and shipping the browser half as a `./client` module.

- [Extension patterns](/deepseek-harness/en/reference/cookbook/extension-cookbook.md)
  - Extension patterns collects reference plugin shapes for harness extensions. It covers tool plugins, hook and permission-gate plugins, UI plugins, and external protocol drivers. It maps product features to extension mechanisms, including hooks, goals, loops, compaction, subagents, MCP, skills, jobs, and model adapters. It emphasizes listeners on documented extension points rather than modifying the core loop.