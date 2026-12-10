window.__ModuleLoader__.load({
  id: '@local/artifact-uploader',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    function UploadPanel(props) {
      const locale = props.locale || 'en'
      const zh = String(locale).toLowerCase().startsWith('zh')
      const t = (en, cn) => (zh ? cn : en)
      const [over, setOver] = React.useState(false)
      const [busy, setBusy] = React.useState(false)
      const [items, setItems] = React.useState([])
      const [error, setError] = React.useState('')
      const inputRef = React.useRef(null)

      async function upload(files) {
        const list = Array.from(files || [])
        if (!list.length || busy) return
        setBusy(true)
        setError('')
        const done = []
        try {
          for (const file of list) {
            const response = await fetch('/artifact-uploader/upload', {
              method: 'POST',
              headers: {
                'x-artifact-uploader': '1',
                'x-file-name': encodeURIComponent(file.name),
                'x-upload-label': 'web-drop',
              },
              body: file,
            })
            const value = await response.json().catch(() => ({}))
            if (!response.ok) throw new Error(value.error || `HTTP ${response.status}`)
            done.push(value.file)
          }
          setItems(previous => [...done, ...previous].slice(0, 8))
        } catch (e) {
          setError(String(e.message || e))
        } finally {
          setBusy(false)
        }
      }

      const buttonStyle = {
        border: '1px solid var(--dsh-border, rgba(127,127,127,.35))',
        background: 'var(--dsh-surface, transparent)',
        color: 'var(--dsh-text, inherit)',
        borderRadius: 6,
        padding: '4px 10px',
        cursor: busy ? 'wait' : 'pointer',
        fontSize: 12,
      }

      return h('div', {
        onDragEnter: event => { event.preventDefault(); setOver(true) },
        onDragOver: event => { event.preventDefault(); setOver(true) },
        onDragLeave: event => { if (!event.currentTarget.contains(event.relatedTarget)) setOver(false) },
        onDrop: event => {
          event.preventDefault()
          setOver(false)
          upload(event.dataTransfer.files)
        },
        style: {
          margin: '6px 0 2px',
          padding: '10px 12px',
          border: `1px dashed ${over ? 'var(--dsh-accent, #0f766e)' : 'var(--dsh-border, rgba(127,127,127,.4))'}`,
          borderRadius: 10,
          background: over ? 'var(--dsh-accent-soft, rgba(15,118,110,.10))' : 'transparent',
          color: 'var(--dsh-text, inherit)',
          fontSize: 12,
          display: 'flex',
          flexDirection: 'column',
          gap: 6,
        },
      },
        h('div', { style: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' } },
          h('strong', { style: { fontSize: 12 } }, t('Artifact uploader', '文件上传器')),
          h('span', { style: { opacity: .7 } }, t('Drop files here or', '拖入文件或')),
          h('button', {
            type: 'button',
            style: buttonStyle,
            disabled: busy,
            onClick: () => inputRef.current?.click(),
          }, busy ? t('Uploading...', '上传中...') : t('Choose files', '选择文件')),
          h('input', {
            ref: inputRef,
            type: 'file',
            multiple: true,
            style: { display: 'none' },
            onChange: event => { upload(event.target.files); event.target.value = '' },
          }),
        ),
        h('div', { style: { opacity: .65 } }, t('Files are copied to the profile shared folder.', '文件会复制到 profile 共享目录。')),
        error ? h('div', { style: { color: '#b91c1c' } }, error) : null,
        items.length ? h('div', { style: { display: 'grid', gap: 2 } },
          ...items.map(item => h('div', {
            key: item.path,
            title: item.path,
            style: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', opacity: .8 },
          }, `${item.path.split(/[\\/]/).pop()}  ${item.sha256.slice(0, 12)}…`))
        ) : null,
      )
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        ctx.slots.inject('conversation.composer.dock', () => ctx.slots.register({
          name: 'conversation.composer.dock',
          id: 'artifact-uploader-drop',
          order: 20,
        }, props => h(UploadPanel, { ...props, locale: ctx.locale.getLocale().active })))
      },
    }
  },
})
