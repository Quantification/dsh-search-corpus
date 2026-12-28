/**
 * Browser half of the bundle's tool-settings UI.
 *
 * Registers the tool-settings list into the bundle's card on the Plugins page
 * (`plugins.bundle.config`, keyed by the bundle's package name) and edits the
 * manager plugin's volatile `tools` config through the shared configForms
 * service (settings namespace `dsh-search-manager`, the manager row id).
 */
window.__ModuleLoader__.load({
  id: '@quantification/dsh-search-corpus',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    const NS = 'dshSearchWebui'
    const SETTINGS_NS = 'dsh-search-manager'
    const BUNDLE_KEY = '@quantification/dsh-search-corpus'
    const FIELDS = [
      'tool_name',
      'tool_description',
      'tool_system_prompt_section',
      'tool_system_prompt_section_order',
      'search_engine_id',
      'path_to_corpus',
    ]

    const en = {
      title: 'Search tools, indexed by the agent-facing tool name:',
      add: 'Add tool',
      edit: 'Edit',
      delete: 'Delete',
      save: 'Save',
      cancel: 'Cancel',
      toolName: 'Tool name',
      description: 'Tool description',
      systemPrompt: 'System prompt section',
      promptOrder: 'Prompt section order',
      engineId: 'Engine ID',
      pathToCorpus: 'Corpus path',
      empty: 'No tool settings yet. Add one to display it here.',
      loading: 'Loading configuration…',
      unavailable: 'Configuration is not available for this profile.',
      nameRequired: 'Tool name is required.',
      writeRefused: 'The change was refused. Reload the page and try again.',
      saving: 'Saving…',
      registerTool: 'Register/Unregister',
      indexToggle: 'Build/Disable Index',
      expand: 'Expand',
      collapse: 'Collapse',
      unsavedChanges: 'You have unsaved changes. Save or cancel before toggling registration.',
      diagnosticClosed: 'Dismiss',
    }
    const zh = {
      title: '搜索工具',
      add: '添加工具',
      edit: '编辑',
      delete: '删除',
      save: '保存',
      cancel: '取消',
      toolName: '工具名称',
      description: '工具描述',
      systemPrompt: '系统提示词节',
      promptOrder: '提示词节顺序',
      engineId: '引擎 ID',
      pathToCorpus: '语料路径',
      empty: '尚无工具设置。添加一个即可在此显示。',
      loading: '正在加载配置…',
      unavailable: '此配置文件不提供该项配置。',
      nameRequired: '工具名称不能为空。',
      writeRefused: '更改被拒绝。请刷新页面后重试。',
      saving: '保存中…',
      registerTool: '注册/取消注册',
      indexToggle: '构建/禁用索引',
      expand: '展开',
      collapse: '折叠',
      unsavedChanges: '您有未保存的更改。请先保存或取消，再切换注册状态。',
      diagnosticClosed: '已关闭',
    }

    /** A blank tool row with every schema field present. */
    function emptyTool() {
      return {
        tool_name: '',
        tool_description: '',
        tool_system_prompt_section: '',
        tool_system_prompt_section_order: 3000,
        search_engine_id: '',
        path_to_corpus: '',
        registrationToggle: false,
        registrationDiagnostic: '',
        registrationDiagnosticCode: '',
        indexToggle: false,
        indexDiagnostic: '',
        indexDiagnosticCode: '',
      }
    }

    /**
     * Transient app-wide notice store (the schedule plugin's DeleteToast
     * pattern): one observable behind one `shell.overlay` entry, so an
     * outcome reported from the settings card still shows when the user
     * has navigated elsewhere. `seq` keys the banner so a repeated report
     * restarts the auto-dismiss timer.
     */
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

    /** Human-readable text for an unknown thrown value. */
    function errorText(err) {
      return err instanceof Error ? err.message : String(err)
    }

    /** Outcome codes that mean success (everything else with a code is a failure). */
    const SUCCESS_CODES = new Set([
      'REGISTERED', 'UNREGISTERED', 'ALREADY_REGISTERED', 'NOT_REGISTERED', 'INDEX_BUILT',
    ])

    /**
     * Severity for a persisted diagnostic. The host writes a machine code
     * next to every diagnostic; legacy strings persisted before codes
     * existed fall back to the failure prefixes the host used to emit.
     */
    function diagnosticSeverity(code, message) {
      if (code) return SUCCESS_CODES.has(code) ? 'success' : 'failure'
      return /failed/i.test(message) ? 'failure' : 'success'
    }

    /**
     * App-wide transient banner for the `shell.overlay` entry. Own markup
     * (plugin clients must not import the host UI primitives package):
     * auto-dismisses after a few seconds, click dismisses immediately.
     */
    function NoticeToast(props) {
      const { useNotice, dismiss } = props
      const notice = useNotice((s) => s)
      React.useEffect(() => {
        if (!notice) return
        const timer = setTimeout(dismiss, 6000)
        return () => clearTimeout(timer)
      }, [notice && notice.seq])
      if (!notice) return null
      const failed = notice.kind === 'failure'
      return h('div', {
        key: notice.seq,
        role: failed ? 'alert' : 'status',
        onClick: dismiss,
        style: {
          position: 'fixed', top: '16px', right: '16px', zIndex: 9999,
          maxWidth: '420px', padding: '10px 14px', borderRadius: '8px',
          cursor: 'pointer', color: '#fff', fontSize: '13px',
          backgroundColor: failed
            ? 'var(--dsw-alias-color-danger, #b91c1c)'
            : 'var(--dsw-alias-color-success, #15803d)',
          boxShadow: '0 4px 16px rgba(0,0,0,0.35)',
        },
      }, h('span', null, notice.text))
    }

    /** Read the current tools array straight from the form, for append indexing. */
    function currentTools(form) {
      const snapshot = form.getSnapshot()
      const tools = snapshot.value && snapshot.value.tools
      return Array.isArray(tools) ? tools : []
    }

    /** One read-only labelled value block. */
    function valueBlock(label, value, key) {
      return h('div', { key: key, style: { marginBottom: '8px' } },
        h('div', { style: { fontSize: '11px', opacity: 0.65, marginBottom: '2px' } }, label),
        h('div', { style: { whiteSpace: 'pre-wrap', wordBreak: 'break-word' } }, String(value == null ? '' : value)))
    }

    /** One labelled input in the add/edit form. */
    function editorField(label, field, draft, setDraft, multiline) {
      const value = draft[field] == null ? '' : String(draft[field])
      const common = {
        value: value,
        style: { width: '100%', boxSizing: 'border-box', font: 'inherit' },
        onChange: (event) => setDraft(prev => Object.assign({}, prev, { [field]: event.target.value })),
      }
      return h('label', { key: field, style: { display: 'block', marginBottom: '8px' } },
        h('div', { style: { fontSize: '11px', opacity: 0.65, marginBottom: '2px' } }, label),
        multiline
          ? h('textarea', Object.assign({ rows: 4 }, common))
          : h('input', Object.assign({ type: 'text' }, common)))
    }

    /**
     * The list card: collapsed rows show name, engine id and corpus path; an
     * expanded row also shows description and system-prompt section, with
     * add/edit/delete writing through the shared config form.
     */
    function ToolSettingsCard(props) {
      const { t, useConfig, addTool, saveTool, removeTool, form, reportNotice } = props
      const state = useConfig(s => s)
      const tools = state.status === 'ready' && state.value && Array.isArray(state.value.tools)
        ? state.value.tools
        : []
      const [expanded, setExpanded] = React.useState(-1)
      const [editing, setEditing] = React.useState(-1)
      const [draft, setDraft] = React.useState(null)
      const [busy, setBusy] = React.useState(false)
      const [notice, setNotice] = React.useState('')
      const alive = React.useRef(true)
      React.useEffect(() => () => { alive.current = false }, [])

      // Every persisted diagnostic (registration and index) becomes an
      // inline alert below; severity comes from the host-written code.
      const diagnostics = []
      tools.forEach((tool, index) => {
        if (!tool) return
        if (tool.registrationDiagnostic) {
          const code = tool.registrationDiagnosticCode || ''
          diagnostics.push({
            index, kind: 'registration', code, message: tool.registrationDiagnostic,
            severity: diagnosticSeverity(code, tool.registrationDiagnostic),
          })
        }
        if (tool.indexDiagnostic && tool.indexDiagnostic !== 'absent') {
          const code = tool.indexDiagnosticCode || ''
          diagnostics.push({
            index, kind: 'index', code, message: tool.indexDiagnostic,
            severity: diagnosticSeverity(code, tool.indexDiagnostic),
          })
        }
      })

      // Also announce each *fresh* diagnostic as an app-wide toast, so a
      // failure lands even if the user already left this card. Fingerprints
      // dedupe re-renders and tools-array churn; cleared diagnostics are
      // forgotten so an identical later failure toasts again. No dependency
      // array on purpose: the tools array may be mutated in place by a
      // volatile commit (same identity), so identity-based deps can miss
      // the render where a fresh diagnostic appears — fingerprint dedupe
      // makes running after every render safe.
      const seenDiagnostics = React.useRef(new Set())
      React.useEffect(() => {
        const seen = seenDiagnostics.current
        const current = new Set()
        for (const d of diagnostics) {
          const key = `${d.index}:${d.kind}:${d.code}:${d.message}`
          current.add(key)
          if (!seen.has(key)) {
            seen.add(key)
            reportNotice(d.severity === 'failure' ? 'failure' : 'success', d.message)
          }
        }
        for (const key of [...seen]) {
          if (!current.has(key)) seen.delete(key)
        }
      })

      const disabled = !state.writable || state.status !== 'ready' || busy

      function run(task, after) {
        setBusy(true)
        setNotice('')
        Promise.resolve().then(task).then((ok) => {
          if (!alive.current) return
          setBusy(false)
          if (ok === false) {
            setNotice(t('writeRefused'))
            reportNotice('failure', t('writeRefused'))
          } else if (after) after()
        }).catch((err) => {
          if (!alive.current) return
          setBusy(false)
          setNotice(t('writeRefused'))
          reportNotice('failure', `${t('writeRefused')} ${errorText(err)}`)
        })
      }

      /**
       * Fire-and-report a config mutate: a refusal or rejection surfaces as
       * an app-wide toast carrying the real cause, instead of the toggle
       * silently not moving. (The host persists the outcome diagnostic,
       * which the diagnostics effect above then also announces inline.)
       */
      function mutateAndReport(ops) {
        Promise.resolve()
          .then(() => form.mutate(ops))
          .then((ok) => {
            if (ok === false && alive.current) reportNotice('failure', t('writeRefused'))
          })
          .catch((err) => {
            if (alive.current) reportNotice('failure', `${t('writeRefused')} ${errorText(err)}`)
          })
      }

      /** Clear one diagnostic (message + code) with the reporting mutate above. */
      function dismissDiagnostic(d) {
        const field = d.kind === 'registration' ? 'registrationDiagnostic' : 'indexDiagnostic'
        const codeField = d.kind === 'registration' ? 'registrationDiagnosticCode' : 'indexDiagnosticCode'
        mutateAndReport([
          { op: 'set', path: ['tools', String(d.index), field], value: '' },
          { op: 'set', path: ['tools', String(d.index), codeField], value: '' },
        ])
      }

      function startAdd() {
        if (disabled) return
        setDraft(emptyTool())
        setEditing(-2)
        setExpanded(-1)
        setNotice('')
      }

      function startEdit(index) {
        if (disabled) return
        setDraft(Object.assign({}, tools[index]))
        setEditing(index)
        setNotice('')
      }

      function cancelEdit() {
        setDraft(null)
        setEditing(-1)
        setNotice('')
      }

      function commit() {
        if (!draft || typeof draft.tool_name !== 'string' || draft.tool_name.trim() === '') {
          setNotice(t('nameRequired'))
          return
        }
        const value = Object.assign({}, draft, { tool_name: draft.tool_name.trim() })
        if (editing === -2) {
          run(() => addTool(value), cancelEdit)
        } else {
          run(() => saveTool(editing, value), cancelEdit)
        }
      }

      function remove(index) {
        if (disabled) return
        if (typeof window.confirm === 'function' && !window.confirm(t('delete') + '?')) return
        run(() => removeTool(index), () => {
          if (expanded === index) setExpanded(-1)
          if (editing === index) cancelEdit()
        })
      }

      /** Whether the edit draft for the tool at `index` has unsaved changes. */
      function hasUnsavedChanges(index) {
        if (!draft) return false
        const current = tools[index]
        if (!current) return true
        return FIELDS.some(field => String(draft[field] ?? '') !== String(current[field] ?? ''))
      }

      function toggleTool(index) {
        const tool = tools[index]
        if (!tool) return
        const wanted = !tool.registrationToggle

        // If switching on, refuse while the edit card has unsaved changes.
        if (wanted && editing === index && draft && hasUnsavedChanges(index)) {
          setNotice(t('unsavedChanges'))
          return
        }

        mutateAndReport([{ op: 'set', path: ['tools', String(index), 'registrationToggle'], value: wanted }])
      }

      function toggleIndex(index) {
        const tool = tools[index]
        if (!tool) return
        const wanted = !tool.indexToggle

        // If switching on, refuse while the edit card has unsaved changes.
        if (wanted && editing === index && draft && hasUnsavedChanges(index)) {
          setNotice(t('unsavedChanges'))
          return
        }

        mutateAndReport([{ op: 'set', path: ['tools', String(index), 'indexToggle'], value: wanted }])
      }

      function toggle(index) {
        setExpanded(prev => prev === index ? -1 : index)
        if (editing === index) setEditing(-1)
      }

      const header = h('div', {
        key: 'header',
        style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '8px' },
      },
        h('strong', null, t('title')),
        h('button', { type: 'button', disabled: disabled, onClick: startAdd }, t('add')))

      const body = (() => {
        if (state.status === 'loading') return h('p', { key: 'body' }, t('loading'))
        if (state.status === 'unavailable') return h('p', { key: 'body' }, t('unavailable'))
        if (tools.length === 0 && editing !== -2) return h('p', { key: 'body' }, t('empty'))

        const rows = tools.map((tool, index) => {
          const isOpen = expanded === index
          const isEditing = editing === index
          const children = [
            h('div', {
              key: 'summary',
              style: { display: 'flex', flexWrap: 'wrap', gap: '10px', alignItems: 'baseline' },
            },
              h('strong', null, String(tool.tool_name || '')),
              h('span', null, t('engineId') + ': ' + String(tool.search_engine_id || '')),
              h('span', { style: { opacity: 0.75 } }, t('pathToCorpus') + ': ' + String(tool.path_to_corpus || '')),
              h('div', {
                key: 'registerToggle',
                style: { display: 'flex', alignItems: 'center', gap: '6px', border: '1px solid currentColor', borderRadius: '4px', padding: '2px 6px' },
              },
                h('div', { style: { fontSize: '16px', opacity: 1 } }, t('registerTool')),
                h('button', {
                  type: 'button',
                  role: 'switch',
                  'aria-checked': tool.registrationToggle ? 'true' : 'false',
                  disabled: disabled,
                  onClick: () => toggleTool(index),
                  style: {
                    width: '44px', height: '24px', borderRadius: '12px',
                    background: tool.registrationToggle ? 'var(--dsw-alias-color-success, #22c55e)' : 'currentColor',
                    border: 'none', cursor: 'pointer', padding: 0, position: 'relative', display: 'inline-block',
                    opacity: disabled ? 0.5 : 1,
                  },
                },
                  h('span', {
                    style: {
                      position: 'absolute', top: '2px', left: tool.registrationToggle ? '20px' : '2px',
                      width: '20px', height: '20px', borderRadius: '50%',
                      background: 'white', boxShadow: '0 1px 3px rgba(0,0,0,0.3)',
                    },
                  }))),
              h('div', {
                key: 'indexToggle',
                style: { display: 'flex', alignItems: 'center', gap: '6px', border: '1px solid currentColor', borderRadius: '4px', padding: '2px 6px' },
              },
                h('div', { style: { fontSize: '16px', opacity: 1 } }, t('indexToggle')),
                h('button', {
                  type: 'button',
                  role: 'switch',
                  'aria-checked': tool.indexToggle ? 'true' : 'false',
                  disabled: disabled,
                  onClick: () => toggleIndex(index),
                  style: {
                    width: '44px', height: '24px', borderRadius: '12px',
                    background: tool.indexToggle ? 'var(--dsw-alias-color-success, #22c55e)' : 'currentColor',
                    border: 'none', cursor: 'pointer', padding: 0, position: 'relative', display: 'inline-block',
                    opacity: disabled ? 0.5 : 1,
                  },
                },
                  h('span', {
                    style: {
                      position: 'absolute', top: '2px', left: tool.indexToggle ? '20px' : '2px',
                      width: '20px', height: '20px', borderRadius: '50%',
                      background: 'white', boxShadow: '0 1px 3px rgba(0,0,0,0.3)',
                    },
                  }))),
              h('button', {
                type: 'button',
                disabled: disabled,
                onClick: () => toggle(index),
                style: { marginLeft: 'auto' },
              }, isOpen ? t('collapse') : t('expand'))),
          ]
          if (isOpen && !isEditing) {
            children.push(h('div', { key: 'detail', style: { padding: '8px 4px 0 4px' } },
              valueBlock(t('description'), tool.tool_description, 'description'),
              valueBlock(t('systemPrompt'), tool.tool_system_prompt_section, 'systemPrompt'),
              valueBlock(t('promptOrder'), String(tool.tool_system_prompt_section_order ?? 3000), 'promptOrder'),
              h('div', { style: { display: 'flex', gap: '8px' } },
                h('button', { type: 'button', disabled: disabled, onClick: () => startEdit(index) }, t('edit')),
                h('button', { type: 'button', disabled: disabled, onClick: () => remove(index) }, t('delete')))))
          }
          if (isEditing && draft) {
            children.push(h('div', { key: 'edit', style: { padding: '8px 4px 0 4px' } },
              editorField(t('toolName'), 'tool_name', draft, setDraft, false),
              editorField(t('description'), 'tool_description', draft, setDraft, true),
              editorField(t('systemPrompt'), 'tool_system_prompt_section', draft, setDraft, true),
              editorField(t('promptOrder'), 'tool_system_prompt_section_order', draft, setDraft, false),
              editorField(t('engineId'), 'search_engine_id', draft, setDraft, false),
              editorField(t('pathToCorpus'), 'path_to_corpus', draft, setDraft, false),
              h('div', { style: { display: 'flex', gap: '8px' } },
                h('button', { type: 'button', disabled: disabled, onClick: commit }, busy ? t('saving') : t('save')),
                h('button', { type: 'button', disabled: busy, onClick: cancelEdit }, t('cancel')))))
          }
          return h('div', {
            key: index,
            style: { border: '1px solid currentColor', borderRadius: '6px', padding: '8px', marginBottom: '6px', opacity: isOpen || isEditing ? 1 : 0.92 },
          }, children)
        })

        if (editing === -2 && draft) {
          rows.unshift(h('div', { key: 'new', style: { border: '1px solid currentColor', borderRadius: '6px', padding: '8px', marginBottom: '6px' } },
            editorField(t('toolName'), 'tool_name', draft, setDraft, false),
            editorField(t('description'), 'tool_description', draft, setDraft, true),
            editorField(t('systemPrompt'), 'tool_system_prompt_section', draft, setDraft, true),
            editorField(t('promptOrder'), 'tool_system_prompt_section_order', draft, setDraft, false),
            editorField(t('engineId'), 'search_engine_id', draft, setDraft, false),
            editorField(t('pathToCorpus'), 'path_to_corpus', draft, setDraft, false),
            h('div', { style: { display: 'flex', gap: '8px' } },
              h('button', { type: 'button', disabled: disabled, onClick: commit }, busy ? t('saving') : t('save')),
              h('button', { type: 'button', disabled: busy, onClick: cancelEdit }, t('cancel')))))
        }
        return rows
      })()

      return h('div', { style: { display: 'block' } },
        header,
        notice ? h('p', { role: 'status', style: { color: 'inherit' } }, notice) : null,
        ...diagnostics.map((d) => h('div', {
          key: `${d.index}:${d.kind}`,
          role: d.severity === 'failure' ? 'alert' : 'status',
          style: {
            border: '1px solid currentColor', borderRadius: '6px', padding: '8px',
            marginBottom: '8px', backgroundColor: 'rgba(0,0,0,0.05)',
            color: d.severity === 'failure'
              ? 'var(--dsw-alias-color-danger, #b91c1c)'
              : 'inherit',
          },
        },
          h('p', { style: { margin: 0, marginBottom: '6px' } },
            `${tools[d.index] && tools[d.index].tool_name ? `${tools[d.index].tool_name}: ` : ''}${d.message}`),
          h('button', { type: 'button', onClick: () => dismissDiagnostic(d) }, t('diagnosticClosed')))),
        body)
    }

    return {
      inject: ['slots', 'locale', 'configForms'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, { en, zh }))
        // App-wide transient notices, independent of the settings card's
        // lifetime: outcomes reported anywhere in this plugin still show.
        ctx.effect(() => ctx.slots.inject('shell.overlay', () => ctx.slots.register({
          name: 'shell.overlay',
          id: 'dsh-search-corpus.notice',
          locale: NS,
          inject: () => ({ hooks: noticeStore.hooks, dismiss: noticeStore.dismiss }),
        }, NoticeToast)))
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
              addTool: (value) => {
                const index = currentTools(form).length
                form.mutate([
                  { op: 'set', path: ['tools', String(index)], value: Object.assign({}, value, {
                    registrationToggle: false,
                    registrationDiagnostic: '',
                    registrationDiagnosticCode: '',
                    indexToggle: false,
                    indexDiagnostic: '',
                    indexDiagnosticCode: '',
                  }) },
                ])
              },
              saveTool: (index, value) => form.mutate(FIELDS.map(field => ({
                op: 'set', path: ['tools', String(index), field], value: value[field],
              }))),
              removeTool: (index) => form.mutate([
                { op: 'unset', path: ['tools', String(index)] },
              ]),
            }),
          }, ToolSettingsCard))
          return () => unregister()
        }))
      },
    }
  },
})
