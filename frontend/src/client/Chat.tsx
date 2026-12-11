import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { ArrowLeftOutlined, ArrowRightOutlined, ArrowUpOutlined, EllipsisOutlined, PlusOutlined, SearchOutlined, SmileOutlined, AudioOutlined } from '@ant-design/icons'
import { Link, Navigate, NavLink, useLocation, useNavigate, useParams } from 'react-router-dom'
import { ApiError, assetUrl, clientApi, errorText, requestId, startConversation, type Capabilities, type Conversation, type History, type Job, type Role, type Turn } from './api'
import { Avatar } from './Avatar'
import { ChatTools, MediaTile } from './ChatTools'
import { RoleHome } from './RoleHome'
import { useResource } from './useResource'

const conversationDate = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'short', timeStyle: 'short' })
const messageDate = new Intl.DateTimeFormat('zh-CN', { year: 'numeric', month: 'long', day: 'numeric' })

function ConversationLink({ item }: { item: Conversation }) {
  return <NavLink to={'/app/chat/' + item.id}>
    <Avatar shape={item.avatar} name={item.character_name} />
    <span>
      <strong>{item.title}</strong>
      <small>{conversationDate.format(new Date(item.updated_at))}</small>
    </span>
    <ArrowRightOutlined className="lt-inbox-arrow" aria-hidden="true" />
  </NavLink>
}

export function Chat({ refreshQuota, userName, userAvatar }: {
  refreshQuota: () => void; userName: string; userAvatar: string
}) {
  const { id } = useParams()
  if (!id) return <Navigate to="/app/chat" replace />
  return <div className="lt-has-chat">
    <Thread key={id} id={id} refreshQuota={refreshQuota} userName={userName} userAvatar={userAvatar} />
  </div>
}

export function RoleHomePage({ userName }: { userName: string }) {
  const characters = useResource<Role[]>('/characters')
  if (characters.data?.length === 0) return <Navigate to="/app/roles/new" replace />
  if (characters.data && characters.data.length > 1) return <Navigate to="/app/roles" replace />
  const role = characters.data?.[0]
  if (role) return <RoleHome key={role.id} role={role} userName={userName} />
  return <section className="lt-content">
    <h1>我的角色</h1>
    {characters.error ? <p role="alert">{characters.error} <button onClick={characters.reload}>重试</button></p> :
      <p role="status">正在加载角色…</p>}
  </section>
}

export function ConversationHistory() {
  const navigate = useNavigate()
  const characters = useResource<Role[]>('/characters')
  const role = characters.data?.[0]
  const [query, setQuery] = useState('')
  const [archived, setArchived] = useState(false)
  const [starting, setStarting] = useState(false)
  const [startError, setStartError] = useState('')
  const list = useResource<Conversation[]>('/conversations?' + new URLSearchParams({ q: query, archived: String(archived) }))

  async function start() {
    if (!role || starting) return
    setStarting(true)
    setStartError('')
    try {
      const session = await startConversation(role.id)
      navigate('/app/chat/' + session.id)
    } catch (failure) {
      setStartError(errorText(failure))
    } finally {
      setStarting(false)
    }
  }

  if (characters.data?.length === 0) return <Navigate to="/app/roles/new" replace />
  const conversationGroups = new Map<string, Conversation[]>()
  for (const item of list.data ?? []) {
    const key = item.character_id + ':' + item.title
    const group = conversationGroups.get(key)
    if (group) group.push(item)
    else conversationGroups.set(key, [item])
  }

  return <section className="lt-content lt-narrow">
    <Link to="/app/chat"><ArrowLeftOutlined aria-hidden="true" /> 返回角色首页</Link>
    <section className="lt-inbox" aria-labelledby="lt-history-title">
      <div className="lt-section-title">
        <h2 id="lt-history-title">聊天记录</h2>
        <button className="lt-icon" type="button" disabled={starting || !role || characters.data?.length !== 1}
          onClick={() => void start()} aria-label="新建会话"><PlusOutlined aria-hidden="true" /></button>
      </div>
      <div className="lt-search-field">
        <SearchOutlined aria-hidden="true" />
        <input aria-label="搜索会话" placeholder="搜索会话" type="search" maxLength={60} value={query} onChange={event => setQuery(event.target.value)} />
      </div>
      <div className="lt-switch" aria-label="会话筛选">
        <button type="button" aria-pressed={!archived} onClick={() => setArchived(false)}>最近会话</button>
        <button type="button" aria-pressed={archived} onClick={() => setArchived(true)}>已归档</button>
      </div>
      {list.error && <div role="alert">{list.error} <button onClick={list.reload}>重试</button></div>}
      {startError && <p className="lt-error" role="alert">{startError}</p>}
      <div className="lt-inbox-list">
        {Array.from(conversationGroups, ([key, [latest, ...older]]) => (
          <div className="lt-conversation-group" key={key}>
            <ConversationLink item={latest} />
            {older.length > 0 && <details>
              <summary>同名会话（{older.length}）</summary>
              {older.map(item => <ConversationLink key={item.id} item={item} />)}
            </details>}
          </div>
        ))}
        {list.data?.length === 0 && <p>{query ? '没有匹配的会话。' : archived ? '暂无归档会话。' : '还没有会话。'}</p>}
        {!list.data && !list.error && <p role="status">正在加载会话…</p>}
      </div>
    </section>
  </section>
}

type Submission = { request_id: string; message?: string; retry?: number; attachment_id?: string }

function Thread({ id, refreshQuota, userName, userAvatar }: {
  id: string; refreshQuota: () => void; userName: string; userAvatar: string
}) {
  const base = '/conversations/' + id
  const detail = useResource<Conversation>(base)
  const history = useResource<History>(base + '/turns')
  const media = useResource<Job[]>(base + '/media')
  const capabilities = useResource<Capabilities>('/capabilities')
  const refreshMedia = useCallback(() => {
    media.reload()
    capabilities.reload()
  }, [media.reload, capabilities.reload])
  const refreshCall = useCallback(() => {
    history.reload()
    refreshMedia()
  }, [history.reload, refreshMedia])
  const [turns, setTurns] = useState<Turn[]>([])
  const [before, setBefore] = useState<number | null>(null)
  const location = useLocation()
  const navigate = useNavigate()
  const handoff: string = typeof location.state?.draft === 'string' ? location.state.draft : ''
  const [draft, setDraft] = useState(handoff)
  const sendAfterComposition = useRef(false)
  const focusDraft = useRef(Boolean(handoff))
  // The home page hands over its draft once; drop it from history so a reload does not refill it.
  useEffect(() => {
    if (handoff) navigate(location.pathname, { replace: true, state: null })
  }, [handoff, location.pathname, navigate])
  const [attachment, setAttachment] = useState<Job | null>(null)
  const [calling, setCalling] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [paging, setPaging] = useState(false)
  const [connection, setConnection] = useState(false)
  const [pending, setPending] = useState<Submission | null>(null)
  const feed = useRef<HTMLDivElement>(null)
  const anchor = useRef<number | null>(null)
  const stickToBottom = useRef(true)
  const textTurns = turns.filter(turn => turn.source === 'text')
  const latest = textTurns[textTurns.length - 1]
  const running = turns.find(turn => turn.status === 'running')?.id
  const ready = Boolean(history.data)
  const hasHistory = useRef(false)
  const generating = media.data?.some(job => job.status === 'running') ?? false

  useEffect(() => {
    if (!history.data) return
    const { turns, before } = history.data
    setTurns(current => {
      const merged = new Map(current.map(turn => [turn.id, turn]))
      for (const turn of turns) {
        const previous = merged.get(turn.id)
        if (turn.status === 'running' && previous &&
          (previous.status === 'complete' || (previous.status === 'running' && previous.reply.length > turn.reply.length))) continue
        merged.set(turn.id, turn)
      }
      return Array.from(merged.values()).sort((first, second) => first.id - second.id)
    })
    if (!hasHistory.current) { setBefore(before); hasHistory.current = true }
  }, [history.data])

  useEffect(() => {
    const timer = window.setInterval(history.reload, 15000)
    window.addEventListener('focus', history.reload)
    return () => { window.clearInterval(timer); window.removeEventListener('focus', history.reload) }
  }, [history.reload])

  useEffect(() => {
    if (!generating) return
    const timer = window.setInterval(() => { media.reload(); capabilities.reload() }, 1800)
    return () => window.clearInterval(timer)
  }, [generating, media.reload, capabilities.reload])

  useLayoutEffect(() => {
    if (!feed.current) return
    if (anchor.current !== null) {
      feed.current.scrollTop += feed.current.scrollHeight - anchor.current
      anchor.current = null
    } else if (stickToBottom.current) {
      feed.current.scrollTop = feed.current.scrollHeight
    }
  }, [turns, ready, media.data])

  useEffect(() => {
    if (!running) return
    const url = '/conversations/' + id + '/turns/' + running
    const stream = new EventSource('/api/client' + url + '/stream')
    let active = true
    function apply(turn: Turn) {
      if (!active) return
      setConnection(false)
      setTurns(current => current.map(item => item.id === turn.id ? turn : item))
      if (turn.status !== 'running') {
        stream.close()
        refreshQuota()
      }
    }
    stream.onmessage = event => {
      try { apply(JSON.parse(event.data) as Turn) } catch { setConnection(true) }
    }
    stream.onerror = () => {
      if (!active) return
      setConnection(true)
      void clientApi<History>('/conversations/' + id + '/turns?limit=30').then(data => {
        const turn = data.turns.find(item => item.id === running)
        if (turn && turn.status !== 'running') apply(turn)
      }).catch(error => {
        if (error instanceof ApiError && [401, 404].includes(error.status)) stream.close()
      })
    }
    return () => { active = false; stream.close() }
  }, [id, running, refreshQuota])

  async function loadOlder() {
    if (!before || paging) return
    setPaging(true)
    setError('')
    try {
      const older = await clientApi<History>('/conversations/' + id + '/turns?before=' + before)
      anchor.current = feed.current?.scrollHeight ?? null
      setTurns(current => [...older.turns.filter(turn => !current.some(item => item.id === turn.id)), ...current])
      setBefore(older.before)
    } catch (error) {
      setError(errorText(error))
    } finally {
      setPaging(false)
    }
  }

  async function saveMessage(retry?: number, messageOverride?: string) {
    const message = (messageOverride ?? draft).trim()
    if (busy || running || calling || !ready || (!message && !attachment && retry === undefined)) return
    const draftRequest = retry === undefined ? { message, attachment_id: attachment?.id } : { retry }
    const submission = pending && pending.message === draftRequest.message && pending.retry === draftRequest.retry &&
      pending.attachment_id === draftRequest.attachment_id
      ? pending : { request_id: requestId(), ...draftRequest }
    setPending(submission)
    setBusy(true)
    setError('')
    try {
      const endpoint = base + '/turns'
      const turn = await clientApi<Turn>(retry === undefined ? endpoint : endpoint + '/' + retry + '/retry', 'POST', {
        request_id: submission.request_id, ...(retry === undefined ? draftRequest : {}),
      })
      stickToBottom.current = true
      setTurns(current => current.some(item => item.id === turn.id)
        ? current.map(item => item.id === turn.id ? turn : item) : [...current, turn])
      if (retry === undefined) { setDraft(''); setAttachment(null) }
      setPending(null)
      refreshQuota()
    } catch (error) {
      setError(errorText(error))
      if (error instanceof ApiError && error.status === 409) history.reload()
    } finally {
      setBusy(false)
    }
  }

  const conversation = detail.data
  if (!conversation) return <section className="lt-thread lt-thread-state">
    <Link to="/app/chat"><ArrowLeftOutlined aria-hidden="true" /> 返回角色首页</Link>
    <p role={detail.error ? 'alert' : 'status'}>{detail.error ?? '正在加载会话…'}</p>
  </section>

  const entries = [
    ...turns.map(turn => ({ time: turn.created_at, turn })),
    ...(media.data ?? []).map(job => ({ time: job.created_at, job })),
  ].sort((first, second) => first.time.localeCompare(second.time))
  let shownDate = ready && !before && conversation.greeting
    ? messageDate.format(new Date(conversation.updated_at)) : ''

  return <section className="lt-thread" aria-label={conversation.title}>
    <header className="lt-thread-head">
      <Link className="lt-icon" to="/app/chat" aria-label="返回角色首页"><ArrowLeftOutlined aria-hidden="true" /></Link>
      <Avatar shape={conversation.avatar} name={conversation.character_name} />
      <div className="lt-thread-label"><h2>{conversation.character_name}</h2><small>{conversation.title}</small></div>
      <details className="lt-thread-more">
        <summary aria-label="更多聊天选项"><EllipsisOutlined aria-hidden="true" /></summary>
        <div>
          <Link to="/app/conversations">聊天记录</Link>
          <Link to="/app/chat">角色首页</Link>
        </div>
      </details>
    </header>
    <div className="lt-feed" ref={feed} onScroll={event => {
      const element = event.currentTarget
      stickToBottom.current = element.scrollHeight - element.scrollTop - element.clientHeight < 130
    }}>
      <div className="lt-feed-inner">
        {history.error && <p role="alert">{history.error} <button onClick={history.reload}>重试</button></p>}
        {media.error && <p role="alert">{media.error} <button onClick={media.reload}>重试媒体</button></p>}
        {!ready && !history.error && <p role="status">正在加载消息…</p>}
        {before && <button className="lt-earlier" onClick={() => void loadOlder()} disabled={paging}>{paging ? '加载中…' : '加载更早的消息'}</button>}
        {ready && !before && conversation.greeting && <>
          <div className="lt-date-divider"><span>{messageDate.format(new Date(conversation.updated_at))}</span></div>
          <div className="lt-message lt-companion">
            <Avatar shape={conversation.avatar} name={conversation.character_name} /><p>{conversation.greeting}</p>
          </div>
        </>}
        {ready && !entries.length && !conversation.greeting && <p className="lt-muted">发送第一条消息，开始聊天。</p>}
        {entries.map(entry => {
          const entryDate = messageDate.format(new Date(entry.time))
          const dateDivider = entryDate !== shownDate && (shownDate = entryDate)
          if ('job' in entry) return <div className="lt-timed-media" key={entry.job.id}>
            {dateDivider && <div className="lt-date-divider"><span>{entryDate}</span></div>}
            <MediaTile job={entry.job} />
          </div>
          const { turn } = entry
          return <article key={turn.id}>
          {dateDivider && <div className="lt-date-divider"><span>{entryDate}</span></div>}
          {turn.attachment_id && <div className="lt-message lt-user lt-media-message">
            <img src={'/api/client/attachments/' + turn.attachment_id} alt="发送的图片" loading="lazy" />
            <Avatar shape={userAvatar} name={userName} />
          </div>}
          {turn.message && <div className="lt-message lt-user"><p>{turn.message}</p><Avatar shape={userAvatar} name={userName} /></div>}
          <div className="lt-message lt-companion">
            <Avatar shape={conversation.avatar} name={conversation.character_name} />
            {turn.status === 'failed' ? <div className="lt-turn-error">
              <span>回复失败，本次额度已退回。</span>
              {turn.id === latest?.id && !conversation.archived &&
                <button disabled={busy || calling || Boolean(running)} onClick={() => void saveMessage(turn.id)}>重试回复</button>}
            </div> : <p>{turn.reply || '正在回复…'}</p>}
          </div>
        </article>})}
      </div>
    </div>
    {(error || (running && connection)) && <p className="lt-thread-status" role={error ? 'alert' : 'status'}>{error || '正在重新连接回复…'}</p>}
    {conversation.archived ? <div className="lt-thread-status">会话已归档。<Link to={'/app/chat?archive=' + id}>前往恢复</Link>后可以继续发送消息。</div> :
      <ChatTools base={base} caps={capabilities.data} busy={busy || Boolean(running)} refresh={refreshCall}
        onActive={setCalling} onAttachment={setAttachment} onSpeech={text => setDraft(value => (value ? value + '\n' : '') + text)}>
        {(picker, panel, voice, emote, voiceStatus, voiceMode, holdToTalk) => <>
          <div className="lt-compose-area">
            {panel}
            {attachment?.asset_id && <div className="lt-attached">
              <img src={assetUrl(attachment.asset_id)} alt="待发送图片" />
              <span>图片已识别</span><button type="button" disabled={busy} onClick={() => setAttachment(null)}>移除</button>
            </div>}
          </div>
          {voiceStatus}
          <form className={voiceMode ? 'lt-composer lt-composer-voice' : 'lt-composer'}
            onSubmit={event => { event.preventDefault(); if (!voiceMode) void saveMessage() }}>
            {voice}
            {voiceMode ? holdToTalk : <textarea aria-label="消息" placeholder="说点什么…" rows={1} maxLength={6000}
              ref={node => {
                if (!node || !focusDraft.current) return
                focusDraft.current = false
                node.focus()
                node.setSelectionRange(node.value.length, node.value.length)
              }}
              value={draft} onChange={event => setDraft(event.target.value)}
              onCompositionEnd={event => {
                if (!sendAfterComposition.current) return
                sendAfterComposition.current = false
                const message = event.currentTarget.value
                setDraft(message)
                void saveMessage(undefined, message)
              }}
              onKeyDown={event => {
                if (event.key === 'Enter' && !event.shiftKey && window.matchMedia('(pointer: fine)').matches) {
                  if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) {
                    sendAfterComposition.current = true
                    return
                  }
                  event.preventDefault()
                  void saveMessage()
                }
              }} />}
            {emote}
            {picker}
            {!voiceMode && (draft.trim() || attachment) && <button className="lt-primary" aria-label="发送消息"
              disabled={busy || Boolean(running) || calling || !ready}><ArrowUpOutlined aria-hidden="true" /></button>}
          </form>
        </>}
      </ChatTools>}
  </section>
}
