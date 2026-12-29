/**
 * Browser half of the @quantification/dsh-lucivy settings card.
 *
 * Registers a single editable `indexes_dir` field into a Plugins-page card
 * (`plugins.bundle.config`, keyed by the package name) and edits the lucivy
 * plugin's volatile `indexes_dir` config through the shared configForms
 * service (settings namespace `dsh-lucivy`, the lucivy row id).
 */
window.__ModuleLoader__.load({
  id: '@quantification/dsh-lucivy',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    const NS = 'dshLucivy'
    const SETTINGS_NS = 'dsh-lucivy'
    const BUNDLE_KEY = '@quantification/dsh-lucivy'

    const en = {
      title: 'Lucivy index settings',
      indexesDir: 'Indexes directory',
      indexesDirHint:
        'Base directory where Lucivy corpus indexes are stored; each corpus index lives in a hash-named subdirectory.',
      current: 'Current value',
      saving: 'Saving…',
      writeRefused: 'The change was refused. Reload the page and try again.',
      saved: 'Indexes directory updated.',
    }
    const zh = {
      title: 'Lucivy 索引设置',
      indexesDir: '索引目录',
      indexesDirHint: '存放 Lucivy 语料索引的基目录；每个语料索引位于哈希命名的子目录中。',
      current: '当前值',
      saving: '保存中…',
      writeRefused: '更改被拒绝。请刷新页面后重试。',
      saved: '索引目录已更新。',
    }
    const strings = en
    const t = (key) => strings[key] || key

    /** Transient app-wide notice store (shell.overlay pattern). */
    function createNoticeStore() {
      let state = null
      let seq = 0
      const listeners = new Set()
      const publish = (next) => {
        state = next
        for (const listener of [...listeners]) listener()
      }
      return {
        hooks: {
          notice: {
            getSnapshot: () => state,
            subscribe(listener) {
              listeners.add(listener)
              return () => listeners.delete(listener)
            },
          },
        },
        report(kind, text) {
          publish({ kind, text: String(text), seq: ++seq })
        },
        dismiss() {
          publish(null)
        },
      }
    }

    const noticeStore = createNoticeStore()

    function IndexSettingsCard(props) {
      const { form, reportNotice } = props
      const snapshot = form.getSnapshot()
      const value = snapshot && snapshot.value ? snapshot.value : {}
      const current = value.indexes_dir == null ? '' : String(value.indexes_dir)
      const [draft, setDraft] = React.useState(current)
      const [busy, setBusy] = React.useState(false)

      function commit() {
        const next = draft.trim()
        if (next === current) {
          setDraft(current)
          return
        }
        setBusy(true)
        Promise.resolve()
          .then(() => form.mutate([{ op: 'set', path: ['indexes_dir'], value: next }]))
          .then((ok) => {
            setBusy(false)
            if (ok === false) {
              reportNotice('failure', t('writeRefused'))
            } else {
              setDraft(next)
              reportNotice('success', t('saved'))
            }
          })
          .catch((err) => {
            setBusy(false)
            reportNotice('failure', t('writeRefused') + ' ' + String(err))
          })
      }

      return h('div', { style: { display: 'block' } },
        h('div', { style: { marginBottom: '8px' } },
          h('strong', null, t('title')),
          h('p', { style: { fontSize: '11px', opacity: 0.65, marginTop: '4px' } }, t('indexesDirHint'))),
        h('div', { style: { marginBottom: '8px' } },
          h('div', { style: { fontSize: '11px', opacity: 0.65, marginBottom: '2px' } },
            t('indexesDir') + ' — ' + t('current')),
          h('input', {
            type: 'text',
            value: draft,
            disabled: busy,
            style: { width: '100%', boxSizing: 'border-box', font: 'inherit' },
            onChange: (event) => setDraft(event.target.value),
          })),
        h('div', { style: { display: 'flex', gap: '8px' } },
          h('button', { type: 'button', disabled: busy, onClick: commit }, busy ? t('saving') : 'Save'),
          h('button', { type: 'button', disabled: busy, onClick: () => setDraft(current) }, 'Cancel')))
    }

    return {
      inject: ['slots', 'locale', 'configForms'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, { en, zh }))
        // App-wide transient notices, independent of the settings card's lifetime.
        ctx.effect(() => ctx.slots.inject('shell.overlay', () => ctx.slots.register({
          name: 'shell.overlay',
          id: 'dsh-lucivy.notice',
          locale: NS,
          inject: () => ({ hooks: noticeStore.hooks, dismiss: noticeStore.dismiss }),
        }, () => null)))
        ctx.effect(() => ctx.configForms.whileServed([SETTINGS_NS], () => {
          const form = ctx.configForms.get(SETTINGS_NS)
          const unregister = ctx.slots.inject('plugins.bundle.config', () => ctx.slots.register({
            name: 'plugins.bundle.config',
            key: BUNDLE_KEY,
            locale: NS,
            inject: () => ({
              hooks: { config: form },
              form,
              reportNotice: (kind, text) => noticeStore.report(kind, text),
            }),
          }, IndexSettingsCard))
          return () => unregister()
        }))
      },
    }
  },
})
