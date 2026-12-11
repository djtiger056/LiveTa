import { useEffect, useRef, useState, type FormEvent } from 'react'
import { EditOutlined, FolderOutlined, HistoryOutlined } from '@ant-design/icons'
import { Link } from 'react-router-dom'
import { clientApi, errorText, type Conversation } from './api'
import { useResource } from './useResource'

const dateFormat = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'short', timeStyle: 'short' })

export function RoleConversationActions({ roleId, sessions, archiveId, onSaved }: {
  roleId: number
  sessions: ReturnType<typeof useResource<Conversation[]>>
  archiveId: string | null
  onSaved: () => void
}) {
  const [mode, setMode] = useState<'rename' | 'archive' | null>(archiveId ? 'archive' : null)
  const [selectedId, setSelectedId] = useState(archiveId ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const region = useRef<HTMLElement>(null)
  const archived = useResource<Conversation[]>(mode ? '/conversations?archived=true' : null)
  const recentList = sessions.data?.filter(item => item.character_id === roleId) ?? []
  const archivedList = archived.data?.filter(item => item.character_id === roleId) ?? []
  const conversations = [...recentList, ...archivedList]
  const selected = conversations.find(item => String(item.id) === selectedId) ?? conversations[0]
  const loadError = sessions.error || archived.error
  const ready = Boolean(sessions.data && archived.data)

  useEffect(() => {
    if (archiveId) region.current?.scrollIntoView({ block: 'nearest' })
  }, [archiveId])

  function toggle(next: 'rename' | 'archive') {
    setMode(mode === next ? null : next)
    setError('')
    setNotice('')
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!selected || !mode || busy) return
    const title = String(new FormData(event.currentTarget).get('title') ?? '').trim()
    if (mode === 'rename' && !title) {
      setError('请输入会话名称。')
      return
    }
    setBusy(true)
    setError('')
    try {
      await clientApi('/conversations/' + selected.id, 'PATCH',
        mode === 'rename' ? { title } : { archived: !selected.archived })
      onSaved()
      setMode(null)
      setNotice(mode === 'rename' ? '会话名称已更新。' : selected.archived ? '会话已恢复。' : '会话已归档。')
    } catch (failure) {
      setError(errorText(failure))
    } finally {
      setBusy(false)
    }
  }

  return <section className="lt-role-conversations" ref={region} aria-label="会话管理">
    <div className="lt-role-conversation-actions">
      <Link to="/app/conversations"><HistoryOutlined aria-hidden="true" /> 聊天记录</Link>
      <button type="button" onClick={() => toggle('rename')} aria-expanded={mode === 'rename'}
        aria-controls={mode === 'rename' ? 'lt-role-conversation-form' : undefined} disabled={busy}>
        <EditOutlined aria-hidden="true" /> 改名
      </button>
      <button type="button" onClick={() => toggle('archive')} aria-expanded={mode === 'archive'}
        aria-controls={mode === 'archive' ? 'lt-role-conversation-form' : undefined} disabled={busy}>
        <FolderOutlined aria-hidden="true" /> 归档
      </button>
    </div>
    {mode && <div className="lt-role-conversation-form" id="lt-role-conversation-form">
      {loadError ? <p className="lt-error" role="alert">{loadError} <button type="button"
        onClick={() => { sessions.reload(); archived.reload() }}>重试</button></p> :
        !ready ? <p role="status">正在加载会话…</p> :
        !selected ? <p>开始网页聊天后即可管理会话。</p> :
        <form className="lt-form" onSubmit={event => void save(event)}>
          <label>会话<select value={String(selected.id)} onChange={event => { setSelectedId(event.target.value); setError('') }} disabled={busy}>
            {([['最近会话', recentList], ['已归档', archivedList]] as const).map(([label, items]) =>
              items.length > 0 && <optgroup label={label} key={label}>
                {items.map(item => <option key={item.id} value={item.id}>
                  {item.title} · {dateFormat.format(new Date(item.updated_at))}
                </option>)}
              </optgroup>)}
          </select></label>
          {mode === 'rename' ? <label>会话名称<input key={selected.id} name="title" defaultValue={selected.title}
            maxLength={60} required disabled={busy} /></label> :
            <p>{selected.archived ? '恢复后可以继续发送消息。' : '归档后仍可查看聊天记录，恢复后可继续发送消息。'}</p>}
          {error && <p className="lt-error" role="alert">{error}</p>}
          <div><button type="submit" disabled={busy}>
            {busy ? '正在保存…' : mode === 'rename' ? '保存改名' : selected.archived ? '恢复会话' : '归档会话'}
          </button></div>
        </form>}
    </div>}
    {notice && <p role="status" className="lt-success">{notice}</p>}
  </section>
}
