import { bindContext, register_tool, unregister_tool, SearchManagerContext } from './tool-registration.js'

/** Stable Cordis plugin identity. Matches the bundle row id in cordis.patch.yml. */
export const name: string = 'dsh-search-manager';
/** DSH services this plugin requires before it can mount. */
export const inject = ['tools', 'systemPrompt', 'search-engine-registry'];

/** Public tool-registration entry point.
 *
 * Accepts a single `ToolSetting` object (options-object pattern), owns all
 * wiring/composition necessary for tool registration (system-prompt section +
 * `ctx.tools.register()`), and returns a structured {@link OperationOutcome}.
 *
 * Invoked on demand by dsh-search-webui's "register tool" switch, not by any
 * factory-registration callback.
 */
export { register_tool, unregister_tool };

/** Plugin entry point: binds the Cordis context once.
 *
 * No tool registration happens here anymore — registration is driven by the
 * WebUI "register tool" switch via `register_tool()`.
 *
 * @param ctx - the Cordis context injected into dsh-search-manager.
 */
export function apply(ctx: SearchManagerContext): void {
	// Write-once: capture the Cordis context as the first action.
	bindContext(ctx);

	// Signal readiness: manager context is bound and register_tool() can be
	// called safely. dsh-search-webui is gated on this service (it injects
	// 'dsh-search-manager-ready'), and dsh-lucivy is in turn gated on
	// 'dsh-search-webui-ready', which the webui provides only after its
	// factory-registration handler is set.
	ctx.reflect.provide('dsh-search-manager-ready', true);
}
