import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { ArrowUpOutlined, AudioOutlined, BellOutlined, HistoryOutlined, ReloadOutlined } from '@ant-design/icons'
import { motion, useReducedMotion } from 'framer-motion'
import { Link, useLocation, useMatch, useNavigate } from 'react-router-dom'
import { errorText, type Account } from './api'
import { fetchChallenge, login, register, type Challenge } from './authFlow'
import { Brand } from './Brand'
import { scene, useMotionEnabled, useSceneMode } from './scene/sceneStore'
import { useMagnet, usePointerParallax } from './usePointerParallax'
import { daypartLabel, daypartOf, greetingOf, posterCopy, useClock } from './useDaypart'
import brandMark from './assets/brand-mark.webp'

type AccessMode = 'login' | 'register'
type Field = 'email' | 'nickname' | 'password' | 'confirm' | 'challenge'
type Values = Record<Field, string>

const emptyValues: Values = { email: '', nickname: '', password: '', confirm: '', challenge: '' }
const flows: Record<AccessMode, Field[]> = {
  login: ['email', 'password'],
  register: ['email', 'nickname', 'password', 'confirm', 'challenge'],
}
const fieldNames: Record<Field, string> = { email: '邮箱', nickname: '昵称', password: '密码', confirm: '确认密码', challenge: '验证码' }
const clockFormat = new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
const dateFormat = new Intl.DateTimeFormat('zh-CN', { month: 'long', day: 'numeric', weekday: 'long' })
const ease = [0.22, 1, 0.36, 1] as const
const posterPoints = [
  { icon: <HistoryOutlined />, title: '记得你', text: '说过的话、在意的人，下次见面还在。' },
  { icon: <BellOutlined />, title: '会主动找你', text: '到点问候一声，也替你记着待办提醒。' },
  { icon: <AudioOutlined />, title: '可以通话', text: '想听声音的时候，随时开口。' },
]

function question(mode: AccessMode, field: Field, values: Values) {
  if (mode === 'login') return field === 'email' ? '告诉我你的邮箱吧。' : '嗯，想起来了。请输入密码。'
  switch (field) {
    case 'email': return '很高兴认识你。先留一个邮箱，我会把验证信寄过去。'
    case 'nickname': return '我该怎么称呼你？'
    case 'password': return values.nickname.trim() + '，设一个密码吧，至少 10 个字符。'
    case 'confirm': return '再输入一次，确认没有打错。'
    case 'challenge': return '最后一步，帮我认一下图里的字符。'
  }
}

function inputProps(mode: AccessMode, field: Field) {
  switch (field) {
    case 'email': return { type: 'email', name: 'email', autoComplete: mode === 'login' ? 'username' : 'email', maxLength: 254, placeholder: 'name@example.com', inputMode: 'email' as const }
    case 'nickname': return { name: 'nickname', autoComplete: 'nickname', maxLength: 32, placeholder: '你的昵称' }
    case 'password': return mode === 'login'
      ? { type: 'password', name: 'password', autoComplete: 'current-password', minLength: 1, maxLength: 128, placeholder: '密码' }
      : { type: 'password', name: 'password', autoComplete: 'new-password', minLength: 10, maxLength: 128, placeholder: '至少 10 个字符' }
    case 'confirm': return { type: 'password', name: 'confirm', autoComplete: 'new-password', minLength: 10, maxLength: 128, placeholder: '再输入一次密码' }
    case 'challenge': return { name: 'challenge_answer', autoComplete: 'off', spellCheck: false, maxLength: 16, placeholder: '输入验证码' }
  }
}

function shown(field: Field, value: string) {
  return field === 'password' || field === 'confirm' ? '•'.repeat(Math.min(Math.max(value.length, 6), 12)) : value
}

function Speaker() {
  return <span className="lt-dlg-speaker" aria-hidden="true"><img src={brandMark} alt="" /></span>
}

function Typing() {
  return <span className="lt-dlg-typing" aria-hidden="true"><i /><i /><i /></span>
}

/** A line spoken by the companion. New lines "type" briefly before the text appears. */
export function RoleLine({ children, instant = false, tone, live }: {
  children: ReactNode; instant?: boolean; tone?: 'alert' | 'success'; live?: 'alert' | 'status'
}) {
  const reduceMotion = useReducedMotion()
  const [typing, setTyping] = useState(!instant && !reduceMotion)

  useEffect(() => {
    if (!typing) return
    const timer = window.setTimeout(() => setTyping(false), 520)
    return () => window.clearTimeout(timer)
  }, [typing])

  return <motion.div className={'lt-dlg-line lt-dlg-role' + (tone ? ' lt-dlg-' + tone : '')} role={live}
    initial={instant || reduceMotion ? false : { opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }}
    transition={{ duration: 0.45, ease }}>
    <Speaker />
    <div className="lt-dlg-bubble">{typing ? <Typing /> : children}</div>
  </motion.div>
}

function UserLine({ children, onEdit, label, disabled }: {
  children: ReactNode; onEdit?: () => void; label?: string; disabled?: boolean
}) {
  const reduceMotion = useReducedMotion()
  return <motion.div className="lt-dlg-line lt-dlg-user"
    initial={reduceMotion ? false : { opacity: 0, y: 12, scale: 0.97 }} animate={{ opacity: 1, y: 0, scale: 1 }}
    transition={{ duration: 0.35, ease }}>
    {onEdit ? <button type="button" className="lt-dlg-bubble" onClick={onEdit} aria-label={label} title="点击修改" disabled={disabled}>
      {children}
    </button> : <div className="lt-dlg-bubble">{children}</div>}
  </motion.div>
}

export function DialogueAccess({ onLogin }: { onLogin: (account: Account) => void }) {
  const mode: AccessMode = useMatch('/app/register') ? 'register' : 'login'
  const location = useLocation()
  const navigate = useNavigate()
  const reduceMotion = useReducedMotion()
  const now = useClock()
  const daypart = daypartOf(now)
  const routeState = { from: location.state?.from }
  const notice = mode === 'login' && typeof location.state?.notice === 'string' ? location.state.notice : ''

  const [intro, setIntro] = useState<'pending' | 'login' | 'register' | 'skipped'>(() =>
    mode === 'register' || notice ? 'skipped' : 'pending')
  const [flowMode, setFlowMode] = useState(mode)
  const [index, setIndex] = useState(0)
  const [values, setValues] = useState(emptyValues)
  const [hint, setHint] = useState('')
  const [sent, setSent] = useState(false)
  const [busy, setBusy] = useState(false)
  const [challenge, setChallenge] = useState<Challenge | null>(null)
  const [challengeError, setChallengeError] = useState('')
  const [challengeVersion, setChallengeVersion] = useState(0)
  const request = useRef<AbortController | null>(null)
  const input = useRef<HTMLInputElement>(null)
  const feed = useRef<HTMLDivElement>(null)
  const log = useRef<HTMLDivElement>(null)
  const interacted = useRef(false)
  const root = useRef<HTMLElement>(null)
  const form = useRef<HTMLFormElement>(null)
  const motionOn = useMotionEnabled()
  const [leaving, setLeaving] = useState<{ x: number; y: number } | null>(null)
  const knownMagnet = useMagnet<HTMLButtonElement>(motionOn)
  const newMagnet = useMagnet<HTMLButtonElement>(motionOn)
  const sendMagnet = useMagnet<HTMLButtonElement>(motionOn, 0.22)
  useSceneMode('access')
  usePointerParallax(root, motionOn)

  // Switching between /app/login and /app/register restarts the flow but keeps the email.
  if (flowMode !== mode) {
    setFlowMode(mode)
    setIndex(0)
    setHint('')
    setSent(false)
    setBusy(false)
    setValues(current => ({ ...emptyValues, email: current.email }))
  }

  const flow = flows[mode]
  const started = intro !== 'pending'
  const field = started && !sent ? flow[index] : null
  const last = index === flow.length - 1

  useEffect(() => () => {
    request.current?.abort()
    request.current = null
  }, [mode])

  useEffect(() => {
    if (mode !== 'register' || sent) return
    const controller = new AbortController()
    fetchChallenge(controller.signal).then(
      data => { if (!controller.signal.aborted) setChallenge(data) },
      failure => { if (!controller.signal.aborted) setChallengeError(errorText(failure)) },
    )
    return () => controller.abort()
  }, [mode, sent, challengeVersion])

  useEffect(() => {
    if (interacted.current) input.current?.focus({ preventScroll: true })
  }, [field, mode, hint])

  useEffect(() => {
    const box = feed.current
    const list = log.current
    if (!box || !list) return
    const observer = new ResizeObserver(() => box.scrollTo({ top: box.scrollHeight, behavior: reduceMotion ? 'auto' : 'smooth' }))
    observer.observe(list)
    return () => observer.disconnect()
  }, [reduceMotion])

  /** Signed in: fold the conversation into the nebula's core, then let the home page bloom out of it. */
  function arrive(account: Account) {
    const box = form.current?.getBoundingClientRect()
    if (!motionOn || !box) {
      onLogin(account)
      return
    }
    scene.setMode('arrive')
    setLeaving({
      x: window.innerWidth / 2 - (box.left + box.width / 2),
      y: window.innerHeight * 0.38 - (box.top + box.height / 2),
    })
    window.setTimeout(() => onLogin(account), 700)
  }

  function refreshChallenge() {
    setChallenge(null)
    setChallengeError('')
    setChallengeVersion(version => version + 1)
    setValues(current => ({ ...current, challenge: '' }))
  }

  function edit(step: number) {
    setIndex(step)
    setHint('')
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!field || busy) return
    const element = input.current
    if (element && !element.checkValidity()) {
      setHint(element.validationMessage)
      element.focus()
      return
    }
    if (field === 'nickname' && !values.nickname.trim()) {
      setHint('请输入昵称。')
      return
    }
    if (field === 'confirm' && values.confirm !== values.password) {
      setValues(current => ({ ...current, confirm: '' }))
      setHint('两次输入的密码不一致，再输入一次吧。')
      return
    }
    if (field === 'challenge' && !challenge) {
      setHint('验证码还没加载好，请稍候。')
      return
    }
    setHint('')
    if (!last) {
      setIndex(index + 1)
      return
    }

    const controller = new AbortController()
    request.current = controller
    setBusy(true)
    try {
      if (mode === 'login') {
        const account = await login(values.email, values.password, controller.signal)
        if (controller.signal.aborted) return
        arrive(account)
      } else if (challenge) {
        await register({
          email: values.email, nickname: values.nickname.trim(), password: values.password,
          challenge_id: challenge.id, challenge_answer: values.challenge,
        }, controller.signal)
        if (controller.signal.aborted) return
        setSent(true)
      }
    } catch (failure) {
      if (controller.signal.aborted) return
      setHint(errorText(failure))
      if (mode === 'login') setValues(current => ({ ...current, password: '' }))
      else refreshChallenge()
    } finally {
      if (request.current === controller) request.current = null
      if (!controller.signal.aborted) setBusy(false)
    }
  }

  const greeting = greetingOf(now)
  const copy = posterCopy[daypart]
  const lines: ReactNode[] = []
  if (notice) lines.push(<RoleLine key="notice" tone="success" live="status">{notice}</RoleLine>)
  if (intro !== 'skipped') {
    lines.push(<RoleLine key="intro" instant={started}>{greeting}。我们见过吗？</RoleLine>)
    if (started) lines.push(<UserLine key="intro-answer">{intro === 'login' ? '见过，我回来了' : '第一次来'}</UserLine>)
  }
  if (started) {
    flow.slice(0, sent ? flow.length : index).forEach((step, position) => {
      lines.push(<RoleLine key={mode + '-q-' + step} instant>{question(mode, step, values)}</RoleLine>)
      lines.push(<UserLine key={mode + '-a-' + step} disabled={busy || sent} onEdit={sent ? undefined : () => edit(position)}
        label={fieldNames[step] + (step === 'password' || step === 'confirm' ? '已填写' : '：' + values[step]) + '，点击修改'}>
        {shown(step, values[step])}
      </UserLine>)
    })
  }
  if (field) {
    lines.push(<RoleLine key={mode + '-current-' + field}>
      <p>{question(mode, field, values)}</p>
      {field === 'challenge' && <div className="lt-dlg-challenge">
        {challenge && <img src={challenge.image} alt="人机验证图片" width={218} height={58} />}
        {!challenge && !challengeError && <span role="status">正在加载验证码…</span>}
        {challengeError && <span className="lt-error" role="alert">{challengeError}</span>}
      </div>}
    </RoleLine>)
  }
  if (hint) lines.push(<RoleLine key={'hint-' + hint} tone="alert" live="alert">{hint}</RoleLine>)
  if (busy) lines.push(<div key="busy" className="lt-dlg-line lt-dlg-role" role="status">
    <Speaker /><div className="lt-dlg-bubble"><Typing /><span className="lt-visually-hidden">{mode === 'login' ? '正在登录…' : '请稍候…'}</span></div>
  </div>)
  if (sent) lines.push(<RoleLine key="sent" tone="success" live="status">
    信已经寄出。若该邮箱符合条件，你会收到一封验证邮件，也记得看看垃圾邮件。打开邮件里的链接，我们就正式认识了。
  </RoleLine>)

  const replies: ReactNode[] = []
  if (!started) {
    replies.push(<motion.button key="known" ref={knownMagnet.ref} style={knownMagnet.style} type="button"
      className="lt-dlg-chip lt-dlg-chip-strong" onClick={() => setIntro('login')}>见过，登录</motion.button>)
    replies.push(<motion.button key="new" ref={newMagnet.ref} style={newMagnet.style} type="button" className="lt-dlg-chip" onClick={() => {
      setIntro('register')
      navigate('/app/register', { state: routeState })
    }}>第一次来</motion.button>)
  } else if (sent) {
    replies.push(<Link key="resend" className="lt-dlg-chip" to="/app/resend" state={routeState}>重发验证邮件</Link>)
    replies.push(<Link key="login" className="lt-dlg-chip lt-dlg-chip-strong" to="/app/login" state={routeState}>返回登录</Link>)
  } else if (mode === 'login') {
    replies.push(<Link key="forgot" className="lt-dlg-chip" to="/app/forgot-password" state={routeState}>忘记密码</Link>)
    replies.push(<Link key="register" className="lt-dlg-chip" to="/app/register" state={routeState}>第一次来？创建账号</Link>)
  } else {
    if (field === 'challenge') replies.push(<button key="refresh" type="button" className="lt-dlg-chip" onClick={refreshChallenge}
      disabled={busy || (!challenge && !challengeError)}><ReloadOutlined aria-hidden="true" /> 换一张</button>)
    replies.push(<Link key="login" className="lt-dlg-chip" to="/app/login" state={routeState}>已有账号，去登录</Link>)
  }

  const action = mode === 'login' ? '登录' : '发送验证邮件'

  const exit = leaving ? { opacity: 0, transition: { duration: 0.45, ease } } : { opacity: 1 }

  return <main ref={root} className={'lt lt-night lt-client-frame lt-dialogue lt-dlg-access' + (leaving ? ' lt-dlg-leaving' : '')}
    data-daypart={daypart} inert={leaving ? true : undefined}
    onPointerDownCapture={() => { interacted.current = true }} onKeyDownCapture={() => { interacted.current = true }}>
    <div className="lt-dlg-frame">
      <motion.header className="lt-dlg-head" animate={exit}>
        <Brand />
        <div className="lt-dlg-head-side">
          <p className="lt-dlg-time"><time>{clockFormat.format(now)}</time><span>{daypartLabel[daypart]}</span></p>
        </div>
      </motion.header>
      <motion.aside className="lt-dlg-poster"
        animate={leaving ? { opacity: 0, x: -60, filter: 'blur(8px)', transition: { duration: 0.5, ease } } : { opacity: 1, x: 0, filter: 'blur(0px)' }}>
        <p className="lt-dlg-kicker">{dateFormat.format(now)} · {daypartLabel[daypart]}</p>
        <p className="lt-dlg-poster-title" aria-hidden="true">{greeting}，<br /><em>{copy.em}</em>{copy.tail}</p>
        <p className="lt-dlg-poster-body">{copy.body}</p>
        <ul className="lt-dlg-poster-points">
          {posterPoints.map(({ icon, title, text }) => <li key={title}>
            <span className="lt-dlg-poster-icon" aria-hidden="true">{icon}</span>
            <span><strong>{title}</strong>{text}</span>
          </li>)}
        </ul>
        <blockquote className="lt-dlg-poster-whisper">{copy.whisper}</blockquote>
        <p className="lt-dlg-poster-note">LiveTa · 一个会记得你的角色</p>
      </motion.aside>
      <motion.form ref={form} className="lt-dlg-conversation" onSubmit={event => void submit(event)} noValidate
        animate={leaving ? { x: leaving.x, y: leaving.y, scale: 0.12, opacity: 0, filter: 'blur(14px)', transition: { duration: 0.65, ease: [0.7, 0, 0.84, 0] } } :
          { x: 0, y: 0, scale: 1, opacity: 1, filter: 'blur(0px)' }}>
        <h1 className="lt-visually-hidden">{mode === 'login' ? '登录 LiveTa' : '创建 LiveTa 账号'}</h1>
        <div className="lt-dlg-feed" ref={feed}>
          <div className="lt-dlg-log" role="log" ref={log}>{lines}</div>
        </div>
        <div className="lt-dlg-dock">
          <div className="lt-dlg-replies" aria-label="快捷回复">{replies}</div>
          {field && <div className="lt-dlg-composer">
            {(field === 'password' || field === 'confirm') && <input className="lt-visually-hidden" type="email" name="username"
              autoComplete="username" value={values.email} readOnly tabIndex={-1} aria-hidden="true" />}
            <input key={mode + field} ref={input} {...inputProps(mode, field)} aria-label={fieldNames[field]} required
              value={values[field]} disabled={busy}
              onChange={event => { const value = event.currentTarget.value; setValues(current => ({ ...current, [field]: value })) }} />
            <motion.button ref={sendMagnet.ref} style={sendMagnet.style} type="submit" className={'lt-dlg-send' + (last ? ' lt-dlg-send-final' : '')}
              disabled={busy} aria-label={last ? action : '下一步'} whileTap={motionOn ? { scale: 0.92 } : undefined}>
              {last ? <span>{busy ? (mode === 'login' ? '正在登录…' : '请稍候…') : action}</span> : <ArrowUpOutlined aria-hidden="true" />}
            </motion.button>
          </div>}
        </div>
      </motion.form>
    </div>
  </main>
}
