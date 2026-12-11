import { useEffect, useRef, useState, type FormEvent } from 'react'
import { ArrowLeftOutlined } from '@ant-design/icons'
import { Link, useParams } from 'react-router-dom'
import {
  browserTimeZone, clientApi, errorText, requestId,
  type Capabilities, type Conversation, type InboxData, type Job, type ProactiveSettings, type Role, type Schedule,
} from './api'
import { useResource } from './useResource'

const dateFormat = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'short' })

export function useInbox(accountId: string) {
  const inbox = useResource<InboxData>('/inbox')
  const lastSeen = useRef<{ account: string; id: number } | null>(null)
  useEffect(() => {
    const timer = window.setInterval(inbox.reload, 15000)
    window.addEventListener('focus', inbox.reload)
    return () => { window.clearInterval(timer); window.removeEventListener('focus', inbox.reload) }
  }, [inbox.reload])
  useEffect(() => {
    if (!inbox.data) return
    const previous = lastSeen.current
    lastSeen.current = { account: accountId, id: inbox.data.items[0]?.id ?? 0 }
    if (previous?.account !== accountId || !('Notification' in window) || Notification.permission !== 'granted') return
    for (const item of inbox.data.items.filter(item => item.id > previous.id && !item.read_at).reverse().slice(-5)) {
      try {
        const notification = new Notification(item.kind === 'greeting' ? '角色问候' : '待办提醒', {
          body: item.text, tag: 'liveta-' + item.id,
        })
        notification.onclick = () => { window.focus(); notification.close() }
      } catch { break }
    }
  }, [accountId, inbox.data])
  return inbox
}

export function Inbox({ data, failure, refresh }: { data?: InboxData; failure?: string; refresh: () => void }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [permission, setPermission] = useState(() => 'Notification' in window ? Notification.permission : null)

  async function mark(id?: number) {
    setBusy(true)
    setError('')
    try {
      await clientApi('/inbox' + (id === undefined ? '' : '/' + id) + '/read', 'POST')
      refresh()
    } catch (error) {
      setError(errorText(error))
    } finally {
      setBusy(false)
    }
  }

  return <section className="lt-content lt-narrow">
    <div className="lt-section-title"><h1>收件箱</h1>
      <button disabled={busy || !data?.unread} onClick={() => void mark()}>全部标为已读</button>
    </div>
    {permission === 'default' && <button onClick={() => {
      void Notification.requestPermission().then(setPermission).catch(() => setError('浏览器通知暂不可用。'))
    }}>开启浏览器通知</button>}
    {permission === 'granted' && <p className="lt-muted">页面保持打开时会显示浏览器通知。</p>}
    {(failure || error) && <p role="alert" className="lt-error">{failure ?? error} <button onClick={refresh}>重试</button></p>}
    {!data && !failure && <p role="status">正在加载收件箱…</p>}
    {data?.items.length === 0 && <p className="lt-muted">暂时没有消息。</p>}
    <div className="lt-stack">{data?.items.map(item => <article className="lt-panel lt-record" key={item.id}>
      <div><h2>{item.kind === 'greeting' ? '角色问候' : '待办提醒'}{!item.read_at && <span className="lt-unread-dot" aria-label="未读" />}</h2>
        <p>{item.text}</p><small>{dateFormat.format(new Date(item.created_at))}</small></div>
      <div className="lt-row lt-wrap">
        {item.conversation_id !== null && <Link to={'/app/chat/' + item.conversation_id}>查看会话</Link>}
        {item.kind === 'reminder' && <Link to="/app/profile/todos">查看待办</Link>}
        {!item.read_at && <button type="button" disabled={busy} onClick={() => void mark(item.id)}>标为已读</button>}
      </div>
    </article>)}</div>
  </section>
}

export function Proactive() {
  const { id } = useParams()
  const settings = useResource<ProactiveSettings | null>('/proactive')
  const chats = useResource<Conversation[]>('/conversations')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)
  const selectedId = Number(id ?? settings.data?.conversation_id ?? chats.data?.[0]?.id)
  const localTime = settings.data?.local_time ?? '09:00'
  const timeZone = settings.data?.tz ?? browserTimeZone

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const fields = new FormData(event.currentTarget)
    setBusy(true)
    setError('')
    setNotice('')
    try {
      await clientApi('/proactive', 'PUT', {
        conversation_id: Number(fields.get('conversation')),
        enabled: fields.has('enabled'), local_time: fields.get('local_time'), tz: timeZone,
      })
      settings.reload()
      setNotice('主动问候设置已保存。')
    } catch (error) {
      setError(errorText(error))
    } finally {
      setBusy(false)
    }
  }

  return <section className="lt-content lt-narrow">
    <Link to={id ? '/app/chat/' + id : '/app/profile'}><ArrowLeftOutlined aria-hidden="true" /> {id ? '返回会话' : '返回我的'}</Link>
    <h1>主动问候</h1>
    <p className="lt-muted">每个账号每天最多收到一条问候，消息会出现在所选会话和收件箱。</p>
    {(error || settings.error || chats.error) && <p role="alert" className="lt-error">{error || settings.error || chats.error}</p>}
    {notice && <p role="status" className="lt-success">{notice}</p>}
    {chats.data?.length === 0 && <p>请先创建一个会话。</p>}
    {settings.data !== undefined && Boolean(chats.data?.length) && <form className="lt-panel lt-form" onSubmit={event => void save(event)}>
      <label className="lt-checked"><input name="enabled" type="checkbox" defaultChecked={Boolean(settings.data?.enabled)} />启用主动问候</label>
      <label>会话<select name="conversation" defaultValue={selectedId} required>
        {chats.data?.map(chat => <option key={chat.id} value={chat.id}>{chat.title} · {chat.character_name}</option>)}
      </select></label>
      <label>每天问候时间<input name="local_time" type="time" step={60} defaultValue={localTime} required /></label>
      <p className="lt-muted">时区 {timeZone}</p>
      <div><button className="lt-primary" disabled={busy}>保存设置</button></div>
    </form>}
  </section>
}

export function RoleSchedule() {
  const { id } = useParams()
  const roles = useResource<Role[]>('/characters')
  const base = '/characters/' + id + '/schedule'
  const today = useResource<Schedule>(base + '?tz=' + encodeURIComponent(browserTimeZone))
  const caps = useResource<Capabilities>('/capabilities')
  const [working, setWorking] = useState(false)
  const [error, setError] = useState('')
  const [pendingId, setPendingId] = useState<string | null>(null)
  const jobId = pendingId ?? today.data?.job?.id
  const job = useResource<Job>(jobId ? '/jobs/' + jobId : null)
  const finishedJob = job.data
  const role = roles.data?.find(role => String(role.id) === id)

  useEffect(() => {
    if (!jobId || job.data?.status === 'complete' || job.data?.status === 'failed') return
    const timer = window.setInterval(job.reload, 1500)
    return () => window.clearInterval(timer)
  }, [jobId, job.data?.status, job.reload])
  useEffect(() => {
    if (finishedJob?.status === 'complete' || finishedJob?.status === 'failed') {
      setPendingId(null)
      today.reload()
      if (finishedJob.status === 'failed') setError(finishedJob.result_text || '生成作息失败，请重试。')
    }
  }, [finishedJob, today.reload])

  async function create() {
    setError('')
    setWorking(true)
    try {
      const pending = await clientApi<Job>(base, 'POST', { tz: browserTimeZone, request_id: requestId() })
      setPendingId(pending.id)
    } catch (error) {
      setError(errorText(error))
    } finally {
      setWorking(false)
    }
  }

  return <section className="lt-content lt-narrow">
    <Link to="/app/roles"><ArrowLeftOutlined aria-hidden="true" /> 返回角色</Link>
    <div className="lt-section-title"><h1>{role ? role.name + '的今日作息' : '今日作息'}</h1>
      {today.data && <button className="lt-primary"
        disabled={working || Boolean(jobId) || !caps.data?.enabled.schedule}
        onClick={() => void create()}>{working || jobId ? '正在生成…' : today.data.slots.length ? '重新生成' : '生成今日作息'}</button>}
    </div>
    {today.data && <p className="lt-muted">{today.data.date} · {browserTimeZone}</p>}
    {error && <p className="lt-error" role="alert">{error} <button disabled={working || Boolean(jobId)} onClick={() => void create()}>重试</button></p>}
    {today.error && <p className="lt-error" role="alert">{today.error} <button onClick={today.reload}>刷新</button></p>}
    {today.data && caps.data?.enabled.schedule === false && <p>作息生成服务暂未配置。</p>}
    {!today.data && !today.error && <p role="status">正在加载作息…</p>}
    <div className="lt-stack">{today.data?.slots.map(slot => <article className="lt-panel" key={slot.start + slot.end + slot.activity}>
      <small>{slot.start}–{slot.end}</small><h2>{slot.activity}</h2><p>{slot.desc}</p>
    </article>)}</div>
  </section>
}
