import { useEffect, useState, type FormEvent } from 'react'
import { ArrowLeftOutlined, ArrowRightOutlined, BellOutlined, MailOutlined, ThunderboltOutlined, UnorderedListOutlined, UserOutlined } from '@ant-design/icons'
import { Link, useNavigate } from 'react-router-dom'
import { clientApi, errorText, saveProfile, type Account, type Quota, type Todo } from './api'
import { Avatar } from './Avatar'
import { RoleAvatarPicker } from './RoleAvatarPicker'
import { useResource } from './useResource'

const localDate = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'short' })
const beijingDate = new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', dateStyle: 'short', timeStyle: 'short' })

function useDueRefresh(reload: () => void) {
  useEffect(() => {
    const timer = window.setInterval(reload, 30000)
    window.addEventListener('focus', reload)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener('focus', reload)
    }
  }, [reload])
}

export function Profile({ account, setAccount, quota, unread }: {
  account: Account; setAccount: (account: Account | null) => void; quota?: Quota; unread?: number
}) {
  const navigate = useNavigate()
  const todos = useResource<Todo[]>('/todos')
  useDueRefresh(todos.reload)
  const overdue = todos.data?.filter(todo => todo.due).length
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [passwordError, setPasswordError] = useState('')
  const [profileFeedback, setProfileFeedback] = useState<{ success: boolean; message: string }>()
  const [avatarFile, setAvatarFile] = useState<File | null>(null)
  const [removeAvatar, setRemoveAvatar] = useState(false)

  async function saveDetails(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    const fields = new FormData(event.currentTarget)
    const nickname = String(fields.get('nickname') ?? '').trim()
    if (!nickname) {
      setProfileFeedback({ success: false, message: '昵称不能为空。' })
      return
    }
    setProfileFeedback(undefined)
    setBusy(true)
    try {
      setAccount(await saveProfile({
        nickname,
        gender: fields.get('gender') as Account['gender'],
        birthday: String(fields.get('birthday') ?? '') || null,
        signature: String(fields.get('signature') ?? '').trim(),
        ...(removeAvatar && !avatarFile ? { remove_avatar: true } : {}),
      }, avatarFile))
      setAvatarFile(null)
      setRemoveAvatar(false)
      setProfileFeedback({ success: true, message: '个人资料已保存。' })
    } catch (failure) {
      setProfileFeedback({ success: false, message: errorText(failure) })
    } finally {
      setBusy(false)
    }
  }

  async function action(kind: 'password' | 'logout', fields?: FormData) {
    if (busy) return
    const setFailure = kind === 'password' ? setPasswordError : setError
    setFailure('')
    if (kind === 'password' && fields?.get('password') !== fields?.get('confirm')) {
      setFailure('两次输入的密码不一致。')
      return
    }
    setBusy(true)
    try {
      if (kind === 'password') {
        await clientApi('/auth/password', 'POST', { current_password: fields?.get('current'), password: fields?.get('password') })
      } else {
        await clientApi('/auth/logout', 'POST')
      }
      setAccount(null)
      navigate('/app/login', { replace: true, state: { notice: kind === 'password' ? '密码已更新，请重新登录。' : '' } })
    } catch (failure) {
      setFailure(errorText(failure))
    } finally {
      setBusy(false)
    }
  }

  return <section className="lt-content lt-profile">
    <header className="lt-page-head"><h1>我的</h1></header>
    <div className="lt-panel lt-profile-lead">
      <div className="lt-profile-identity">
        {account.avatar ? <Avatar shape={account.avatar} name={account.nickname} /> :
          <span className="lt-avatar" aria-hidden="true"><UserOutlined /></span>}
        <div><h2>{account.nickname}</h2><p>{account.email}</p>{account.signature && <p>{account.signature}</p>}</div>
      </div>
      <div className="lt-row">
        <a href="#lt-account-settings-title">账号设置</a>
        <button onClick={() => void action('logout')} disabled={busy}>退出登录</button>
      </div>
    </div>
    {error && <p role="alert" className="lt-error">{error}</p>}
    <div className="lt-profile-links">
      <section className="lt-panel">
        <h2><ThunderboltOutlined aria-hidden="true" /> 今日聊天额度</h2>
        {quota ? <>
          <strong className="lt-count">{quota.remaining} <small>/ {quota.limit}</small></strong>
          <p>北京时间 {beijingDate.format(new Date(quota.resets_at))} 重置</p>
        </> : <p>暂时无法获取额度。</p>}
      </section>
      <section className="lt-panel">
        <h2><UnorderedListOutlined aria-hidden="true" /> 待办事项</h2>
        {overdue ? <p className="lt-error">{overdue} 项已到期</p> : <p>{todos.error ?? '管理你的待办和截止时间。'}</p>}
        <Link to="/app/profile/todos">查看待办 →</Link>
      </section>
    </div>
    <div className="lt-panel lt-profile-shortcuts">
      <Link to="/app/inbox"><MailOutlined aria-hidden="true" /> 收件箱
        {!!unread && <span className="lt-unread-count" aria-label={unread + ' 条未读'}>{unread > 99 ? '99+' : unread}</span>}
        <ArrowRightOutlined aria-hidden="true" />
      </Link>
      <Link to="/app/profile/proactive"><BellOutlined aria-hidden="true" /> 主动问候 <ArrowRightOutlined aria-hidden="true" /></Link>
    </div>
    <section className="lt-account-settings" aria-labelledby="lt-account-settings-title">
      <h2 id="lt-account-settings-title">账号设置</h2>
      <div className="lt-profile-links">
        <section className="lt-panel">
          <h3>个人资料</h3>
          <form className="lt-form" onSubmit={saveDetails} onChange={() => setProfileFeedback(undefined)}>
            <RoleAvatarPicker label="个人头像" file={avatarFile} disabled={busy}
              shape={removeAvatar ? 'initial' : account.avatar} name={account.nickname}
              onChange={file => { setAvatarFile(file); if (file) setRemoveAvatar(false) }}
              onRemove={account.avatar && !removeAvatar ? () => { setRemoveAvatar(true); setProfileFeedback(undefined) } : undefined}
              onRestore={removeAvatar ? () => { setRemoveAvatar(false); setProfileFeedback(undefined) } : undefined} />
            <label>昵称<input name="nickname" autoComplete="nickname" defaultValue={account.nickname} required maxLength={32} disabled={busy} /></label>
            <div className="lt-profile-field-pair">
              <label>性别<select name="gender" defaultValue={account.gender ?? ''} disabled={busy}>
                <option value="">未设置</option>
                <option value="male">男</option>
                <option value="female">女</option>
                <option value="other">其他</option>
                <option value="private">不公开</option>
              </select></label>
              <label>生日<input name="birthday" type="date" autoComplete="bday" max={localInputValue(new Date().toISOString()).slice(0, 10)}
                defaultValue={account.birthday ?? ''} disabled={busy} /></label>
            </div>
            <label>个性签名<textarea name="signature" rows={3} maxLength={160} defaultValue={account.signature}
              placeholder="选填，最多 160 字" disabled={busy} /></label>
            {profileFeedback && <p role={profileFeedback.success ? 'status' : 'alert'}
              className={profileFeedback.success ? 'lt-success' : 'lt-error'}>{profileFeedback.message}</p>}
            <div><button className="lt-primary" disabled={busy}>保存资料</button></div>
          </form>
        </section>
        <section className="lt-panel">
          <h3>修改密码</h3>
          <form className="lt-form" onSubmit={event => { event.preventDefault(); void action('password', new FormData(event.currentTarget)) }}>
            <label>当前密码<input name="current" type="password" autoComplete="current-password" required maxLength={128} disabled={busy} /></label>
            <label>新密码<input name="password" type="password" autoComplete="new-password" required minLength={10} maxLength={128} disabled={busy} /></label>
            <label>确认新密码<input name="confirm" type="password" autoComplete="new-password" required minLength={10} maxLength={128} disabled={busy} /></label>
            <p className="lt-muted">新密码至少 10 位，保存后需重新登录。</p>
            {passwordError && <p role="alert" className="lt-error">{passwordError}</p>}
            <div><button className="lt-primary" disabled={busy}>保存密码</button></div>
          </form>
        </section>
      </div>
    </section>
  </section>
}

function localInputValue(value?: string | null) {
  if (!value) return ''
  const date = new Date(value)
  return new Date(date.valueOf() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16)
}

export function Todos() {
  const todos = useResource<Todo[]>('/todos')
  useDueRefresh(todos.reload)
  const [editing, setEditing] = useState<Todo | 'new' | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function write(method: string, id?: number, data?: {
    title: string; due_at: string | null; completed: boolean; reminder_at?: string | null
  }, closeEditor = false) {
    setError('')
    setBusy(true)
    try {
      await clientApi('/todos' + (id === undefined ? '' : '/' + id), method, data)
      if (closeEditor) setEditing(null)
      todos.reload()
    } catch (error) {
      setError(errorText(error))
    } finally {
      setBusy(false)
    }
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const fields = new FormData(event.currentTarget)
    const date = String(fields.get('due_at') ?? '')
    const item = editing && editing !== 'new' ? editing : undefined
    const reminder = String(fields.get('reminder_at') ?? '')
    void write(item ? 'PUT' : 'POST', item?.id, {
      title: String(fields.get('title')), due_at: date ? new Date(date).toISOString() : null, completed: Boolean(item?.completed),
      ...(item?.completed || reminder === localInputValue(item?.reminder_at)
        ? {} : { reminder_at: reminder ? new Date(reminder).toISOString() : null }),
    }, true)
  }

  return <section className="lt-content lt-narrow">
    <Link to="/app/profile"><ArrowLeftOutlined aria-hidden="true" /> 返回我的</Link>
    <div className="lt-section-title"><h1>待办事项</h1><button className="lt-primary" disabled={busy} onClick={() => setEditing('new')}>添加待办</button></div>
    {error && <p role="alert" className="lt-error">{error}</p>}
    {todos.error && <p role="alert">{todos.error} <button onClick={todos.reload}>重试</button></p>}
    {editing && <form className="lt-panel lt-form" key={editing === 'new' ? 'new' : editing.id} onSubmit={save}>
      <label>待办内容<input name="title" required maxLength={120} defaultValue={editing === 'new' ? '' : editing.title} /></label>
      <label>截止时间（可选，本地时间）<input name="due_at" type="datetime-local" defaultValue={localInputValue(editing === 'new' ? null : editing.due_at)} /></label>
      <label>提醒时间（可选，本地时间）<input name="reminder_at" type="datetime-local"
        disabled={editing !== 'new' && Boolean(editing.completed)} defaultValue={localInputValue(editing === 'new' ? null : editing.reminder_at)} /></label>
      <div className="lt-row"><button className="lt-primary" disabled={busy}>保存待办</button>
        <button type="button" disabled={busy} onClick={() => setEditing(null)}>取消</button></div>
    </form>}
    {todos.data?.length === 0 && <p className="lt-muted">还没有待办事项。</p>}
    {!todos.data && !todos.error && <p role="status">正在加载待办…</p>}
    <div className="lt-stack">{todos.data?.map(todo => <article className="lt-panel lt-record" key={todo.id}>
      <div>
        <h3 className={todo.completed ? 'lt-completed' : ''}>{todo.title}</h3>
        <p className={todo.due ? 'lt-error' : 'lt-muted'}>
          {todo.completed ? '已完成 · ' : todo.due ? '已到期 · ' : ''}
          {todo.due_at ? localDate.format(new Date(todo.due_at)) : '无截止时间'}
        </p>
        {todo.reminder_at && <p className="lt-muted">{todo.reminder_sent_at ? '已提醒 · ' : '提醒 · '}
          {localDate.format(new Date(todo.reminder_at))}</p>}
      </div>
      <div className="lt-row">
        <button disabled={busy || Boolean(editing)} onClick={() => void write('PUT', todo.id, { title: todo.title, due_at: todo.due_at, completed: !todo.completed })}>
          {todo.completed ? '恢复待办' : '标为完成'}
        </button>
        <button disabled={busy} onClick={() => {
          setEditing(todo)
          document.querySelector('.lt-main')?.scrollTo({ top: 0 })
        }}>编辑</button>
        <button disabled={busy} onClick={() => { if (window.confirm('删除这条待办？')) void write('DELETE', todo.id, undefined, editing !== 'new' && editing?.id === todo.id) }}>删除</button>
      </div>
    </article>)}</div>
  </section>
}
