import { type Context } from '@deepseek-ai/cordis'
import { bindContext, register_tool, unregister_tool } from './search-engines-setup.js'

/** Stable Cordis plugin identity. Matches the bundle row id in cordis.patch.yml. */
export const name: string = 'dsh-search-manager';
/** DSH services this plugin requires before it can mount. */
export const inject = ['tools', 'systemPrompt', 'search-engine-registry'];

/** Public tool-registration entry point.
 *
 * Accepts a single `ToolSetting` object (options-object pattern), owns all
 * wiring/composition necessary for tool registration (system-prompt section +
 * `ctx.tools.register()`), and returns a diagnostic string.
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
export function apply(ctx: Context & {
	/** System-prompt section registry, injected by the plugin at mount time. */
	systemPrompt: {
		section: (config: {
			name: string;
			order: number;
			text: () => string;
		}) => void;
	};
	/** Tools registry, injected by the plugin at mount time. */
	tools: {
		register: (tool: any) => void;
	};
	'search-engine-registry': import('@quantification/dsh-search').SearchEngineRegistry;
}): void {
	// Write-once: capture the Cordis context as the first action.
	bindContext(ctx);

	// Signal readiness: manager context is bound and register_tool() can be
	// called safely. dsh-lucivy is gated on this service and cannot register
	// its factory before bindContext() has run.
	ctx.reflect.provide('dsh-search-manager-ready', true);
}
