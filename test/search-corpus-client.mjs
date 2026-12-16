/**
 * Headless test for the dsh-search-webui client half: loads client.js with
 * a stubbed ModuleLoader + React, runs its apply() against a fake ctx, and
 * verifies the shell.overlay notice store wiring (report/dismiss/seq) that
 * the settings card and the app-wide toast share. Rendering itself is
 * verified manually in the Web GUI (Phase C), not here.
 *
 * Run from the bundle root:
 *   node test/search-corpus-client.mjs
 */

import assert from 'node:assert/strict'

let loadSpec
globalThis.window = {
  __ModuleLoader__: {
    load(spec) { loadSpec = spec },
  },
}
await import('../client.js')
assert.ok(loadSpec, 'client.js must call __ModuleLoader__.load')
assert.strictEqual(loadSpec.id, '@quantification/dsh-search-corpus', 'client module id must be the bundle package name (client-scan graph row id)')

const ReactStub = {
  createElement: (...args) => ({ args }),
  useState: (initial) => [initial, () => {}],
  useEffect: () => {},
  useRef: (initial) => ({ current: initial }),
}
const plugin = loadSpec.factory((name) => {
  if (name === 'react') return ReactStub
  throw new Error(`unexpected require: ${name}`)
})

const registrations = []
let servedNamespaces
const fakeCtx = {
  effect(callback) {
    const cleanup = callback()
    return cleanup
  },
  locale: { register: () => () => {} },
  slots: {
    inject(slotName, callback) {
      callback()
      return () => {}
    },
    register(opts, component) {
      registrations.push({ opts, component })
      return () => {}
    },
  },
  configForms: {
    whileServed(namespaces, callback) {
      servedNamespaces = namespaces
      callback()
      return () => {}
    },
    get() {
      return { getSnapshot: () => ({ value: { tools: [] } }), mutate: async () => true }
    },
  },
}
plugin.apply(fakeCtx)

// The card edits the manager plugin's settings namespace (config ownership
// moved from the deleted webui host plugin to the manager service).
assert.deepStrictEqual(servedNamespaces, ['dsh-search-manager'])

const overlay = registrations.find((r) => r.opts.name === 'shell.overlay')
assert.ok(overlay, 'a shell.overlay entry must be registered')
assert.strictEqual(overlay.opts.id, 'dsh-search-corpus.notice')

const overlayInjected = overlay.opts.inject()
const noticeHook = overlayInjected.hooks.notice
assert.strictEqual(noticeHook.getSnapshot(), null)

const card = registrations.find((r) => r.opts.name === 'plugins.bundle.config')
assert.ok(card, 'the settings card entry must still be registered')
const cardInjected = card.opts.inject()
assert.strictEqual(typeof cardInjected.reportNotice, 'function')

let notifications = 0
const unsubscribe = noticeHook.subscribe(() => { notifications++ })

cardInjected.reportNotice('failure', 'boom-diagnostic')
assert.deepStrictEqual(noticeHook.getSnapshot(), { kind: 'failure', text: 'boom-diagnostic', seq: 1 })
assert.strictEqual(notifications, 1)

cardInjected.reportNotice('success', 'registered ok')
assert.deepStrictEqual(noticeHook.getSnapshot(), { kind: 'success', text: 'registered ok', seq: 2 })

overlayInjected.dismiss()
assert.strictEqual(noticeHook.getSnapshot(), null)
assert.strictEqual(notifications, 3)

unsubscribe()
cardInjected.reportNotice('failure', 'after-unsub')
assert.strictEqual(notifications, 3, 'unsubscribed listener must not fire')

console.log('Client notice store (headless): PASSED')
