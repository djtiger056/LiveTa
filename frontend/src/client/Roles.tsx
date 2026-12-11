import { useState } from 'react'
import { DeleteOutlined } from '@ant-design/icons'
import { Link, Navigate, useSearchParams } from 'react-router-dom'
import { confirmDeleteRole, errorText, type Role } from './api'
import { Avatar } from './Avatar'
import { useResource } from './useResource'

export function Roles() {
  const [params] = useSearchParams()
  const characters = useResource<Role[]>('/characters')
  const editingId = params.get('edit')
  const [deleting, setDeleting] = useState<number | null>(null)
  const [error, setError] = useState('')

  async function remove(role: Role) {
    if (deleting !== null) return
    setDeleting(role.id)
    setError('')
    try {
      if (await confirmDeleteRole(role)) characters.reload()
    } catch (failure) {
      setError(errorText(failure))
    } finally {
      setDeleting(null)
    }
  }

  if (editingId && /^\d+$/.test(editingId)) return <Navigate to={'/app/roles/' + editingId + '/edit'} replace />
  if (characters.data?.length === 0) return <Navigate to="/app/roles/new" replace />
  if (characters.data?.length === 1) return <Navigate to="/app/chat" replace />

  return <section className="lt-content">
    <h1>整理旧角色</h1>
    {(error || characters.error) && <p className="lt-error" role="alert">
      {error || characters.error} {characters.error && <button type="button" onClick={characters.reload}>重试</button>}
    </p>}
    {!characters.data && !characters.error && <p role="status">正在加载角色…</p>}
    {characters.data && characters.data.length > 1 && <section className="lt-role-group">
      <p>此账号原有多个角色。请确认要留下哪个角色，再删除其他角色。</p>
      <div className="lt-role-grid">
        {characters.data.map(role => <article className="lt-role-card" key={role.id}>
          <div className="lt-role-heading"><Avatar shape={role.avatar} name={role.name} /><h2>{role.name}</h2></div>
          {role.description && <p>{role.description}</p>}
          <div className="lt-role-actions lt-row">
            <Link to={'/app/roles/' + role.id + '/edit'}>查看人设</Link>
            <Link to={'/app/memories/' + role.id}>记忆</Link>
            <Link to="/app/conversations">聊天记录</Link>
          </div>
          <footer className="lt-role-footer">
            <button type="button" disabled={deleting !== null} onClick={() => void remove(role)}>
              <DeleteOutlined aria-hidden="true" /> {deleting === role.id ? '正在删除…' : '删除角色'}
            </button>
          </footer>
        </article>)}
      </div>
    </section>}
  </section>
}
