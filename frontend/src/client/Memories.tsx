import { useRef, useState } from 'react'
import { Link, Navigate, useNavigate, useParams } from 'react-router-dom'
import { clientApi, errorText, type Memory, type Role } from './api'
import { useResource } from './useResource'

export function Memories() {
  const { id } = useParams()
  const navigate = useNavigate()
  const roles = useResource<Role[]>('/characters')
  const role = id ? roles.data?.find(item => String(item.id) === id) : roles.data?.[0]

  return <section className="lt-content">
    <header className="lt-page-head lt-section-title">
      <h1>记忆</h1>
      {Boolean(roles.data?.length) && <label className="lt-search lt-role-select">选择角色
        <select value={role?.id ?? ''} onChange={event => navigate('/app/memories/' + event.target.value)}>
          {!role && <option value="" disabled>请选择</option>}
          {roles.data?.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select>
      </label>}
    </header>
    {roles.error && <p role="alert">{roles.error} <button onClick={roles.reload}>重试</button></p>}
    {!roles.data && !roles.error && <p role="status">正在加载角色…</p>}
    {roles.data?.length === 0 && <p className="lt-panel lt-muted">创建角色后可以为它添加记忆。<Link to="/app/roles">前往角色页</Link></p>}
    {roles.data && id && !role && <p role="alert" className="lt-error">找不到此角色，请重新选择。</p>}
    {role && <RoleMemories key={role.id} role={role} />}
  </section>
}

export function LegacyMemoryRoute() {
  const { id } = useParams()
  return <Navigate to={'/app/memories/' + id} replace />
}

function RoleMemories({ role }: { role: Role }) {
  const [query, setQuery] = useState('')
  const [editing, setEditing] = useState<Memory | null>(null)
  const [content, setContent] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const editor = useRef<HTMLTextAreaElement>(null)
  const base = '/characters/' + role.id + '/memories'
  const memories = useResource<Memory[]>(base + '?' + new URLSearchParams({ q: query }))

  async function update(method: string, memoryId?: number) {
    setError('')
    setBusy(true)
    try {
      await clientApi(base + (memoryId === undefined ? '' : '/' + memoryId), method,
        method === 'DELETE' ? undefined : { content })
      if (method !== 'DELETE' || editing?.id === memoryId) {
        setContent('')
        setEditing(null)
      }
      memories.reload()
    } catch (error) {
      setError(errorText(error))
    } finally {
      setBusy(false)
    }
  }

  return <div className="lt-memory-layout">
    <section className="lt-panel lt-memory-list" aria-labelledby="lt-memory-list-title">
      <h2 id="lt-memory-list-title">记忆列表</h2>
      <label className="lt-search">搜索记忆<input type="search" value={query} onChange={event => setQuery(event.target.value)} maxLength={100} /></label>
      {memories.error && <p role="alert">{memories.error} <button onClick={memories.reload}>重试</button></p>}
      {!memories.data && !memories.error && <p role="status">正在加载记忆…</p>}
      {memories.data?.length === 0 && <p className="lt-muted">{query ? '没有匹配的记忆。' : '这个角色还没有记忆。'}</p>}
      <div className="lt-stack">{memories.data?.map(memory => <article className="lt-record" key={memory.id}>
        <p>{memory.content}</p>
        <div className="lt-row">
          <button disabled={busy} onClick={() => { setEditing(memory); setContent(memory.content); editor.current?.focus() }}>编辑</button>
          <button disabled={busy} onClick={() => { if (window.confirm('删除这条记忆？')) void update('DELETE', memory.id) }}>删除</button>
        </div>
      </article>)}</div>
    </section>
    <form className="lt-form lt-panel" onSubmit={event => {
      event.preventDefault()
      void update(editing ? 'PUT' : 'POST', editing?.id)
    }}>
      <label><span className="lt-field-title">{editing ? '编辑记忆' : '添加一条记忆'}</span>
        <textarea ref={editor} value={content} onChange={event => setContent(event.target.value)} maxLength={1000} required rows={4} />
      </label>
      {error && <p role="alert" className="lt-error">{error}</p>}
      <div className="lt-row">
        <button className="lt-primary" disabled={busy || !content.trim()}>保存记忆</button>
        {editing && <button type="button" onClick={() => { setEditing(null); setContent('') }}>取消编辑</button>}
      </div>
    </form>
  </div>
}
