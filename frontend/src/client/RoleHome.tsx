import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type CSSProperties, type ReactNode } from 'react'
import {
  ArrowRightOutlined, ArrowUpOutlined, AudioOutlined, BellOutlined, BookOutlined, CloseOutlined, DeleteOutlined,
  DownOutlined, EditOutlined, EllipsisOutlined, LoadingOutlined, MoonOutlined, QqOutlined, SmileOutlined, SunOutlined,
} from '@ant-design/icons'
import { motion, useReducedMotion } from 'framer-motion'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { Avatar } from './Avatar'
import { RoleConversationActions } from './RoleConversationActions'
import {
  browserTimeZone, clientApi, confirmDeleteRole, errorText, requestId, resumeConversation,
  type Capabilities, type Conversation, type Memory, type ProactiveSettings, type Role, type Schedule,
} from './api'
import { scene, setAnchor, useMotionEnabled, useSceneMode } from './scene/sceneStore'
import { greetingOf } from './useDaypart'
import { useMagnet, usePointerParallax } from './usePointerParallax'
import { useResource } from './useResource'

const clockFormat = new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
const fullDay = 24 * 60
const clockMarks = [0, 6, 12, 18]
const ease = [0.22, 1, 0.36, 1] as const

type Panel = 'schedule' | 'memory' | 'proactive' | 'more'

function clockMinutes(value: string) {
  const [hour, minute] = value.split(':').map(Number)
  return hour * 60 + minute
}

function sleepPeriods(slots: Schedule['slots']) {
  return slots.filter(slot => /^(?:(?:夜间|深夜|晚上|继续)?(?:睡眠|睡觉|睡梦|熟睡|补眠|补觉)|午睡)(?:$|中|时间|休息)/.test(slot.activity))
    .flatMap(slot => {
      const start = clockMinutes(slot.start)
      const end = clockMinutes(slot.end)
      if (end < start) return [[start, fullDay], [0, end]]
      return [[start, end]]
    })
    .filter(([start, end]) => start >= 0 && end <= fullDay && end > start)
    .sort(([first], [second]) => first - second)
    .reduce<number[][]>((periods, [start, end]) => {
      const previous = periods[periods.length - 1]
      if (previous && previous[1] >= start) previous[1] = Math.max(previous[1], end)
      else periods.push([start, end])
      return periods
    }, [])
}

function sleepSummary(slots: Schedule['slots'], now: Date) {
  const sleeping = sleepPeriods(slots)
  const minutes = now.getHours() * 60 + now.getMinutes()
  const marks = sleeping.flatMap(([start, end]) => {
    const from = start / fullDay * 360
    const to = end / fullDay * 360
    return [`var(--lt-clock-track) ${from}deg`, `var(--lt-accent) ${from}deg ${to}deg`, `var(--lt-clock-track) ${to}deg`]
  })
  return {
    sleeping,
    sleepingNow: sleeping.some(([start, end]) => start <= minutes && minutes < end),
    duration: sleeping.reduce((total, [start, end]) => total + end - start, 0),
    ring: { '--lt-sleep-ring': marks.length ? `conic-gradient(${marks.join(', ')})` : 'var(--lt-clock-track)' } as CSSProperties,
  }
}

const durationText = (minutes: number) => Math.floor(minutes / 60) + '小时 ' + minutes % 60 + '分'

function ScheduleCard({ schedule, now, hasCurrentActivity }: {
  schedule: ReturnType<typeof useResource<Schedule>>; now: Date; hasCurrentActivity: boolean
}) {
  const { sleeping, sleepingNow, duration, ring } = sleepSummary(schedule.data?.slots ?? [], now)
  const first = sleeping[0]
  const last = sleeping[sleeping.length - 1]
  const crossesMidnight = first?.[0] === 0 && last?.[1] === fullDay && sleeping.length > 1
  const continuous = crossesMidnight ? [...sleeping.slice(1, -1), [last[0], first[1] + fullDay]] : [...sleeping]
  const longest = continuous.sort(([startA, endA], [startB, endB]) => endB - startB - (endA - startA))[0]
  const formatTime = (value: number) => String(Math.floor(value % fullDay / 60)).padStart(2, '0') + ':' + String(value % 60).padStart(2, '0')

  return <>
    <p>查看角色今天的活动和睡眠时段。</p>
    <div className="lt-role-home-clock" style={ring}>
      {clockMarks.map(mark => <span key={mark} className={'lt-clock-mark lt-clock-mark-' + mark} aria-hidden="true">{mark}</span>)}
      <div>
        <strong>{duration ? durationText(duration) : '—'}</strong>
        <span>{duration ? '睡眠时长' : schedule.error ? '读取失败' :
          !schedule.data || schedule.data.job ? '读取作息中' : '暂无睡眠时段'}</span>
      </div>
      {longest?.map((time, index) => {
        const angle = time / fullDay * 2 * Math.PI
        return <span key={index} aria-hidden="true" className="lt-clock-endpoint"
          style={{ left: 50 + Math.sin(angle) * 44 + '%', top: 50 - Math.cos(angle) * 44 + '%' }}>
          {index === 0 ? <MoonOutlined /> : <SunOutlined />}
        </span>
      })}
    </div>
    <div className="lt-role-home-sleep-times">
      <div><span><MoonOutlined aria-hidden="true" /> 入睡</span><strong>{longest ? formatTime(longest[0]) : '—'}</strong></div>
      <div><span><SunOutlined aria-hidden="true" /> 起床</span><strong>{longest ? formatTime(longest[1]) : '—'}</strong></div>
    </div>
    {schedule.error ? <p role="alert" className="lt-error">{schedule.error} <button onClick={schedule.reload}>重试</button></p> :
      hasCurrentActivity && duration > 0 && <p className="lt-role-home-sleep-state">{sleepingNow ? '当前处于睡眠时段' : '当前处于清醒时段'}</p>}
  </>
}

/** Side sheet built on the native modal dialog: focus trap, Esc and inert background come for free. */
function Drawer({ panel, title, onClose, children }: { panel: Panel | null; title: string; onClose: () => void; children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null)

  useLayoutEffect(() => {
    const element = dialog.current
    if (!element) return
    if (panel && !element.open) element.showModal()
    if (!panel && element.open) element.close()
  }, [panel])

  // A `close` event is queued after Esc; if another panel reopened the dialog before it arrives, ignore it.
  return <dialog ref={dialog} className="lt-home-drawer" aria-labelledby="lt-home-drawer-title"
    onClose={event => { if (!event.currentTarget.open) onClose() }}
    onClick={event => { if (event.target === event.currentTarget) onClose() }}>
    {panel && <div className="lt-home-drawer-body" key={panel}>
      <header className="lt-home-drawer-head">
        <h2 id="lt-home-drawer-title">{title}</h2>
        <button type="button" className="lt-home-drawer-close" onClick={onClose} aria-label="关闭"><CloseOutlined aria-hidden="true" /></button>
      </header>
      {children}
    </div>}
  </dialog>
}

type OrbitItem = { panel: Panel; icon: ReactNode; label: string; value: ReactNode; priority: number }
type Slot = { x: number; y: number }

/** Most tags shown around the avatar, counting 「更多」; the rest are listed inside the 「更多」 drawer. */
const maxOrbit = 6

/** Spreads tags on an ellipse around the avatar (percent of the stage), left side first, top to bottom. */
function orbitSlots(count: number): Slot[] {
  const left = Math.ceil(count / 2)
  return Array.from({ length: count }, (_, index) => {
    const side = index < left ? -1 : 1
    const total = side < 0 ? left : count - left
    const position = side < 0 ? index : index - left
    const phi = total === 1 ? 0 : (-50 + 100 * position / (total - 1)) * Math.PI / 180
    return { x: 50 + side * (36 + 6 * Math.cos(phi)), y: 50 + 34 * Math.sin(phi) + (side > 0 ? 5 : -3) }
  })
}

/** Offset (px) that nudges a tag away from the hovered one. */
function makeWay(from: Slot, to: Slot) {
  const dx = (to.x - from.x) * 1.8
  const dy = to.y - from.y
  const length = Math.hypot(dx, dy) || 1
  return { x: dx / length * 14, y: dy / length * 14 }
}

const wideFineQuery = '(min-width: 72rem) and (pointer: fine)'
function subscribeWideFine(listener: () => void) {
  const query = window.matchMedia(wideFineQuery)
  query.addEventListener('change', listener)
  return () => query.removeEventListener('change', listener)
}
const useWideFinePointer = () => useSyncExternalStore(subscribeWideFine, () => window.matchMedia(wideFineQuery).matches)

function OrbitTag({ item, slot, index, shift, active, draggable, onOpen, onHover }: {
  item: OrbitItem; slot: Slot; index: number; shift: { x: number; y: number }; active: boolean; draggable: boolean
  onOpen: () => void; onHover: (hovering: boolean) => void
}) {
  const dragged = useRef(false)
  const style = { '--x': slot.x, '--y': slot.y, '--mx': shift.x + 'px', '--my': shift.y + 'px', '--i': index } as CSSProperties
  return <div className="lt-orbit-slot" style={style}>
    <motion.button type="button" className={'lt-orbit-tag lt-orbit-' + item.panel} aria-haspopup="dialog" aria-expanded={active}
      drag={draggable} dragSnapToOrigin dragElastic={0.45} dragTransition={{ bounceStiffness: 260, bounceDamping: 13 }}
      whileDrag={{ scale: 1.08 }} whileHover={draggable ? { scale: 1.05 } : undefined}
      onDragStart={() => { dragged.current = true }}
      // The click that ends a drag arrives before this timeout, so it is ignored; later clicks open the drawer.
      onDragEnd={() => { window.setTimeout(() => { dragged.current = false }) }}
      onPointerEnter={() => onHover(true)} onPointerLeave={() => onHover(false)}
      onClick={() => { if (!dragged.current) onOpen() }}>
      <span className="lt-orbit-icon" aria-hidden="true">{item.icon}</span>
      <span className="lt-orbit-text"><small>{item.label}</small><strong>{item.value}</strong></span>
    </motion.button>
  </div>
}

export function RoleHome({ role, userName }: { role: Role; userName: string }) {
  const navigate = useNavigate()
  const reduceMotion = useReducedMotion()
  const [search] = useSearchParams()
  const archiveId = search.get('archive')
  const memories = useResource<Memory[]>('/characters/' + role.id + '/memories')
  const emotion = useResource<{ label: string | null }>('/characters/' + role.id + '/emotion')
  const sessions = useResource<Conversation[]>('/conversations')
  const proactive = useResource<ProactiveSettings | null>('/proactive')
  const caps = useResource<Capabilities>('/capabilities')
  const schedule = useResource<Schedule>('/characters/' + role.id + '/schedule?tz=' + encodeURIComponent(browserTimeZone))
  const preferredSession = sessions.data?.find(item => item.character_id === role.id && item.id === proactive.data?.conversation_id) ??
    sessions.data?.find(item => item.character_id === role.id)
  const greetingEnabled = Boolean(preferredSession && preferredSession.id === proactive.data?.conversation_id && proactive.data.enabled)
  const [now, setNow] = useState(() => new Date())
  const [action, setAction] = useState<'chat' | 'delete' | null>(null)
  const [chatError, setChatError] = useState('')
  const [deleteError, setDeleteError] = useState('')
  const [panel, setPanel] = useState<Panel | null>(archiveId ? 'more' : null)
  const [draft, setDraft] = useState('')
  const sendAfterComposition = useRef(false)
  const { reload } = schedule
  const pending = Boolean(schedule.data?.job)
  const motionOn = useMotionEnabled()
  const draggable = useWideFinePointer() && motionOn
  const [arrived] = useState(() => scene.get().mode === 'arrive')
  const [hovered, setHovered] = useState<number | null>(null)
  const home = useRef<HTMLDivElement>(null)
  const figure = useRef<HTMLDivElement>(null)
  const sendMagnet = useMagnet<HTMLButtonElement>(motionOn, 0.22)
  useSceneMode('home')
  usePointerParallax(home, motionOn)

  // Tell the nebula where the avatar is, so its ring of particles stays centred on it.
  useEffect(() => {
    const element = figure.current
    const stage = home.current
    if (!element || !stage) return
    let frame = 0
    const measure = () => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        const box = element.getBoundingClientRect()
        setAnchor({ x: box.left + box.width / 2, y: box.top + box.height / 2, r: element.offsetWidth / 2 })
      })
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    observer.observe(stage)
    window.addEventListener('resize', measure)
    window.addEventListener('scroll', measure, true)
    return () => {
      cancelAnimationFrame(frame)
      observer.disconnect()
      window.removeEventListener('resize', measure)
      window.removeEventListener('scroll', measure, true)
      setAnchor(null)
    }
  }, [])

  useEffect(() => {
    if (archiveId) setPanel('more')
  }, [archiveId])

  useEffect(() => {
    let date = new Date().toDateString()
    const tick = () => {
      const time = new Date()
      if (pending || date !== time.toDateString()) reload()
      date = time.toDateString()
      setNow(time)
    }
    const onFocus = () => { setNow(new Date()); reload(); emotion.reload() }
    const timer = window.setInterval(tick, 15000)
    window.addEventListener('focus', onFocus)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener('focus', onFocus)
    }
  }, [pending, reload, emotion.reload])

  async function openChat(messageOverride?: string) {
    if (action !== null) return
    setAction('chat')
    setChatError('')
    try {
      const session = await resumeConversation(role.id)
      const message = (messageOverride ?? draft).trim()
      if (message) {
        await clientApi('/conversations/' + session.id + '/turns', 'POST', {
          request_id: requestId(),
          message,
        })
      }
      setDraft('')
      navigate('/app/chat/' + session.id)
    } catch (failure) {
      setChatError(errorText(failure))
    } finally {
      setAction(null)
    }
  }

  async function remove() {
    setAction('delete')
    setDeleteError('')
    try {
      if (await confirmDeleteRole(role)) navigate('/app/roles/new', { replace: true })
    } catch (failure) {
      setDeleteError(errorText(failure))
    } finally {
      setAction(null)
    }
  }

  const memoryPath = '/app/memories/' + role.id
  const clock = clockFormat.format(now)
  const current = schedule.data?.slots.find(slot => slot.start < slot.end
    ? slot.start <= clock && clock < slot.end
    : slot.start > slot.end && (slot.start <= clock || clock < slot.end))
  const emote = caps.data?.enabled.emote
  const voice = caps.data?.enabled.asr || caps.data?.enabled.call
  const sleep = sleepSummary(schedule.data?.slots ?? [], now)
  const asleep = Boolean(current) && sleep.sleepingNow
  const proactiveState = proactive.error || sessions.error ? '读取失败' : proactive.data === undefined || !sessions.data ? '读取中' :
    greetingEnabled ? '已开启' : '未开启'
  const opening = role.greeting.trim() || greetingOf(now) + '，' + userName + '。今天过得怎么样？'
  const lag = arrived ? 0.35 : 0
  const reveal = (delay: number) => reduceMotion ? {} : {
    initial: { opacity: 0, y: 16 }, animate: { opacity: 1, y: 0 }, transition: { duration: 0.6, delay: delay + lag, ease },
  }
  // After sign-in the avatar grows out of the nebula's collapsed core.
  const bloom = reduceMotion ? {} : arrived ? {
    initial: { opacity: 0, scale: 0.3, filter: 'blur(12px)' }, animate: { opacity: 1, scale: 1, filter: 'blur(0px)' },
    transition: { duration: 0.9, ease },
  } : reveal(0)
  const moreItem: OrbitItem = { panel: 'more', priority: Infinity, icon: <EllipsisOutlined />, label: '更多', value: '人设与会话' }
  const ranked = ([
    {
      panel: 'schedule', priority: 10, label: '作息与睡眠', icon: <span className="lt-orbit-ring" style={sleep.ring} />,
      value: sleep.duration ? durationText(sleep.duration) : '今日作息',
    },
    {
      panel: 'memory', priority: 20, label: '长期记忆', icon: <BookOutlined />,
      value: memories.data ? memories.data.length + ' 条' : memories.error ? '读取失败' : '…',
    },
    {
      panel: 'proactive', priority: 30, label: '主动找你', icon: <BellOutlined />,
      value: greetingEnabled ? '每天 ' + proactive.data?.local_time : proactiveState,
    },
  ] satisfies OrbitItem[]).sort((first, second) => first.priority - second.priority)
  const orbit = [...ranked.slice(0, maxOrbit - 1), moreItem]
  const overflow = ranked.slice(maxOrbit - 1)
  const slots = orbitSlots(orbit.length)
  const titles: Record<Panel, string> = { schedule: '作息与睡眠', memory: '长期记忆', proactive: '主动找你', more: role.name + ' · 更多' }

  return <div className={'lt-home' + (draggable ? ' lt-home-draggable' : '')} ref={home}>
    <div className="lt-home-stage">
      <section className="lt-stage" aria-labelledby="lt-stage-name">
        <motion.div ref={figure} className={'lt-stage-figure' + (asleep ? ' lt-stage-asleep' : '')} {...bloom}>
          <span className="lt-stage-halo" aria-hidden="true" />
          <span className="lt-stage-halo lt-stage-halo-outer" aria-hidden="true" />
          <Avatar shape={role.avatar} name={role.name} />
          {asleep && <span className="lt-stage-sleep-badge" aria-hidden="true"><MoonOutlined /></span>}
        </motion.div>
        <motion.p className="lt-stage-kicker" {...reveal(0.08)}>
          <span className="lt-stage-dot" aria-hidden="true" />
          此刻 · {current?.activity || (schedule.error ? '作息读取失败' : schedule.data && !schedule.data.job ? '暂无作息记录' : '读取作息中')}
        </motion.p>
        <motion.h1 id="lt-stage-name" {...reveal(0.14)}>{role.name}</motion.h1>
        {role.description && <motion.p className="lt-stage-desc" {...reveal(0.18)}>{role.description}</motion.p>}
        <motion.ul className="lt-stage-meta" aria-label="角色状态" {...reveal(0.22)}>
          <li className="lt-stage-emotion">心情 · {emotion.data?.label || (emotion.error ? '读取失败' : emotion.data ? '暂无记录' : '…')}</li>
          {emote && <li><SmileOutlined aria-hidden="true" /> 表情包</li>}
          {voice && <li><AudioOutlined aria-hidden="true" /> 语音</li>}
        </motion.ul>
        <motion.blockquote className="lt-stage-says" {...reveal(0.3)}>
          <p>{opening}</p>
          {role.greeting.trim() && <cite>开场白</cite>}
        </motion.blockquote>
      </section>

      <nav className="lt-orbit" aria-label="角色功能" onPointerLeave={() => setHovered(null)}>
        {orbit.map((item, index) => <OrbitTag key={item.panel} item={item} slot={slots[index]} index={index}
          shift={draggable && hovered !== null && hovered !== index ? makeWay(slots[hovered], slots[index]) : { x: 0, y: 0 }}
          active={panel === item.panel} draggable={draggable} onOpen={() => setPanel(item.panel)}
          onHover={hovering => setHovered(current => hovering ? index : current === index ? null : current)} />)}
      </nav>
    </div>

    <form className="lt-home-composer" onSubmit={event => { event.preventDefault(); void openChat() }}>
      {chatError && <p className="lt-error" role="alert">{chatError}</p>}
      <div className="lt-home-composer-box">
        <textarea aria-label={'对' + role.name + '说的话'} placeholder={'对' + role.name + '说点什么…'} rows={1} maxLength={6000}
          value={draft} onChange={event => setDraft(event.target.value)}
          onCompositionEnd={event => {
            if (!sendAfterComposition.current) return
            sendAfterComposition.current = false
            const message = event.currentTarget.value
            setDraft(message)
            void openChat(message)
          }}
          onKeyDown={event => {
            if (event.key === 'Enter' && !event.shiftKey && window.matchMedia('(pointer: fine)').matches) {
              if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) {
                sendAfterComposition.current = true
                return
              }
              event.preventDefault()
              void openChat()
            }
          }} />
        <motion.button ref={sendMagnet.ref} style={sendMagnet.style} whileTap={motionOn ? { scale: 0.9 } : undefined}
          className="lt-primary" type="submit" disabled={action !== null}
          aria-label={action === 'chat' ? (draft.trim() ? '正在发送消息' : '正在打开网页聊天') : (draft.trim() ? '发送消息' : '进入网页聊天')}>
          {action === 'chat' ? <LoadingOutlined aria-hidden="true" /> : <ArrowUpOutlined aria-hidden="true" />}
        </motion.button>
      </div>
      <p className="lt-home-composer-hint">Enter 直接发送，Shift + Enter 换行</p>
    </form>

    <Drawer panel={panel} title={panel ? titles[panel] : ''} onClose={() => setPanel(null)}>
      {panel === 'schedule' && <>
        <ScheduleCard schedule={schedule} now={now} hasCurrentActivity={Boolean(current)} />
        <Link className="lt-primary lt-home-drawer-link" to={'/app/roles/' + role.id + '/schedule'}>
          查看作息 <ArrowRightOutlined aria-hidden="true" />
        </Link>
      </>}
      {panel === 'memory' && <>
        <p className="lt-home-drawer-lead">{memories.data ? `${role.name}记住了 ${memories.data.length} 条和你有关的事。` :
          memories.error ? memories.error : '正在读取记忆…'}</p>
        {memories.data && memories.data.length > 0 && <ul className="lt-home-memories">
          {memories.data.slice(0, 3).map(memory => <li key={memory.id}>{memory.content}</li>)}
        </ul>}
        <Link className="lt-primary lt-home-drawer-link" to={memoryPath}>
          <BookOutlined aria-hidden="true" /> 记忆管理 <small>查看 / 编辑</small> <ArrowRightOutlined aria-hidden="true" />
        </Link>
      </>}
      {panel === 'proactive' && <>
        <p className="lt-home-drawer-state">{proactiveState}</p>
        <p className="lt-home-drawer-lead">{greetingEnabled ? `每天 ${proactive.data?.local_time} 主动发来问候` :
          preferredSession ? '可设置每天的问候时间。' : '开始聊天后可以设置主动问候。'}</p>
        {preferredSession && <Link className="lt-primary lt-home-drawer-link" to={'/app/profile/proactive/' + preferredSession.id}>
          问候设置 <ArrowRightOutlined aria-hidden="true" />
        </Link>}
      </>}
      {panel === 'more' && <>
        {overflow.map(item => <button key={item.panel} type="button" className="lt-home-drawer-row" onClick={() => setPanel(item.panel)}>
          <span aria-hidden="true">{item.icon}</span> {item.label} <small>{item.value}</small> <ArrowRightOutlined aria-hidden="true" />
        </button>)}
        <Link className="lt-home-drawer-row" to={'/app/roles/' + role.id + '/edit'}>
          <EditOutlined aria-hidden="true" /> 调整人设 <ArrowRightOutlined aria-hidden="true" />
        </Link>
        <details className="lt-home-drawer-qq">
          <summary><QqOutlined aria-hidden="true" /> QQ 接入 <DownOutlined className="lt-home-drawer-chevron" aria-hidden="true" /></summary>
          <p>在 QQ 中搜索并添加部署方提供的机器人账号，再向机器人发消息。</p>
        </details>
        <RoleConversationActions key={archiveId} roleId={role.id} sessions={sessions} archiveId={archiveId}
          onSaved={() => { sessions.reload(); proactive.reload() }} />
        {deleteError && <p className="lt-error" role="alert">{deleteError}</p>}
        <footer className="lt-home-drawer-danger">
          <button type="button" disabled={action !== null} onClick={() => void remove()}>
            <DeleteOutlined aria-hidden="true" /> {action === 'delete' ? '正在删除…' : '删除角色'}
          </button>
        </footer>
      </>}
    </Drawer>
  </div>
}
