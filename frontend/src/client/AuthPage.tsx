import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { clientApi, errorText, type Account } from './api'
import { fetchChallenge, type Challenge } from './authFlow'
import { Brand } from './Brand'
import { useSceneMode } from './scene/sceneStore'
import { DialogueAccess } from './DialogueAccess'
import { useDaypart } from './useDaypart'

export { Brand } from './Brand'

type RecoveryMode = 'resend' | 'forgot-password' | 'verify-email' | 'reset-password'
const modes = {
  resend: ['重新发送验证邮件', '发送验证邮件'],
  'forgot-password': ['找回密码', '发送重置邮件'],
  'verify-email': ['验证邮箱', '确认激活账号'],
  'reset-password': ['设置新密码', '保存新密码'],
} satisfies Record<RecoveryMode, [string, string]>

export function SignInLayout({ children }: { children: ReactNode }) {
  const daypart = useDaypart()
  useSceneMode('letter')
  return <main className="lt lt-night lt-client-frame lt-auth-frame lt-dialogue" data-daypart={daypart}>
    <div className="lt-signin">
      <section className="lt-signin-card lt-dlg-letter">{children}</section>
    </div>
  </main>
}

export function AccessPage({ onLogin }: { onLogin: (account: Account) => void }) {
  return <DialogueAccess onLogin={onLogin} />
}

export function AuthPage({ mode }: { mode: RecoveryMode }) {
  return <SignInLayout>
    <Brand />
    <AuthForm mode={mode} />
  </SignInLayout>
}

function AuthForm({ mode }: { mode: RecoveryMode }) {
  const navigate = useNavigate()
  const location = useLocation()
  const linkMode = mode === 'verify-email' || mode === 'reset-password'
  const [token] = useState(() => linkMode ? new URLSearchParams(location.hash.slice(1)).get('token') : null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [done, setDone] = useState(false)
  const [challenge, setChallenge] = useState<Challenge | null>(null)
  const [challengeVersion, setChallengeVersion] = useState(0)
  const [challengeError, setChallengeError] = useState('')
  const [verification, setVerification] = useState<'confirm' | 'password' | 'legacy' | null>(null)
  const request = useRef<AbortController | null>(null)
  const [title, action] = modes[mode]
  const needsChallenge = mode === 'resend'
  const confirmingPassword = mode === 'reset-password' || verification === 'legacy'
  const usesPassword = confirmingPassword || verification === 'password'
  const routeState = { from: location.state?.from }

  useEffect(() => () => request.current?.abort(), [])

  useEffect(() => {
    if (!needsChallenge || done) return
    const controller = new AbortController()
    void fetchChallenge(controller.signal)
      .then(data => { if (!controller.signal.aborted) setChallenge(data) })
      .catch(error => { if (!controller.signal.aborted) setChallengeError(errorText(error)) })
    return () => controller.abort()
  }, [needsChallenge, done, challengeVersion])

  useEffect(() => {
    if (mode !== 'verify-email' || !token) return
    const controller = new AbortController()
    void clientApi<{ mode: 'confirm' | 'password' | 'legacy' }>('/auth/verify-status', 'POST', { token }, controller.signal)
      .then(data => { if (!controller.signal.aborted) setVerification(data.mode) })
      .catch(error => { if (!controller.signal.aborted) setError(errorText(error)) })
    return () => controller.abort()
  }, [mode, token])

  function refreshChallenge() {
    setChallenge(null)
    setChallengeError('')
    setChallengeVersion(version => version + 1)
  }

  useEffect(() => {
    if (linkMode && location.hash) {
      navigate(location.pathname, { replace: true, state: location.state })
    }
  }, [linkMode, location.hash, location.pathname, location.state, navigate])

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (request.current || (needsChallenge && !challenge)) return
    const fields = new FormData(event.currentTarget)
    const email = String(fields.get('email') ?? '')
    const password = String(fields.get('password') ?? '')
    setError('')
    if (confirmingPassword && password !== fields.get('confirm')) {
      setError('两次输入的密码不一致。')
      return
    }
    const nickname = String(fields.get('nickname') ?? '').trim()
    if (verification === 'legacy' && !nickname) {
      setError('请输入昵称。')
      return
    }
    const controller = new AbortController()
    request.current = controller
    setBusy(true)
    try {
      if (linkMode) {
        const verify = mode === 'verify-email'
        await clientApi('/auth/' + (verify ? 'verify' : 'reset'), 'POST', {
          token, ...(usesPassword ? { password } : {}), ...(verification === 'legacy' ? { nickname } : {}),
        }, controller.signal)
        if (controller.signal.aborted) return
        setNotice(verify ? '邮箱验证成功，可以登录了。' : '已保存新密码，请重新登录。')
        setDone(true)
      } else {
        await clientApi('/auth/' + (mode === 'forgot-password' ? 'forgot' : mode), 'POST', {
          email,
          ...(challenge ? { challenge_id: challenge.id, challenge_answer: fields.get('challenge_answer') } : {}),
        }, controller.signal)
        if (controller.signal.aborted) return
        setNotice('若该邮箱符合条件，你将收到邮件。请检查收件箱和垃圾邮件。')
        setDone(true)
      }
    } catch (error) {
      if (!controller.signal.aborted) {
        setError(errorText(error))
        if (needsChallenge) refreshChallenge()
      }
    } finally {
      request.current = null
      if (!controller.signal.aborted) setBusy(false)
    }
  }

  return <>
      <h1>{title}</h1>
      {linkMode && !token && <p role="alert">链接缺失或已失效，请重新获取邮件。</p>}
      {mode === 'verify-email' && token && !verification && !error && <p role="status">正在检查验证链接…</p>}
      {verification === 'password' && !done && <p>请输入注册时设置的密码，确认激活账号。</p>}
      {error && <p className="lt-error" role="alert">{error}</p>}
      {notice && <p className="lt-success" role="status">{notice}</p>}
      {!done && (!linkMode || token) && (mode !== 'verify-email' || verification) && <form className="lt-form" onSubmit={submit}>
        {!linkMode && <label>邮箱<input name="email" type="email" autoComplete="email" required maxLength={254} /></label>}
        {verification === 'legacy' && <label>昵称<input name="nickname" autoComplete="nickname" required maxLength={32} /></label>}
        {usesPassword && <label>{confirmingPassword ? '新密码' : '密码'}
          <input name="password" type="password" autoComplete={confirmingPassword ? 'new-password' : 'current-password'}
            minLength={confirmingPassword ? 10 : 1} maxLength={128} required />
        </label>}
        {confirmingPassword && <label>确认新密码
          <input name="confirm" type="password" autoComplete="new-password" minLength={10} maxLength={128} required />
        </label>}
        {needsChallenge && <div className="lt-registration-challenge">
          <label>人机验证
            <input key={challengeVersion} name="challenge_answer" autoComplete="off" spellCheck={false}
              placeholder="输入验证码" maxLength={16} disabled={!challenge} required />
          </label>
          <div className="lt-registration-challenge-image">
            {challenge && <img src={challenge.image} alt="人机验证图片" width={218} height={58} />}
            {!challenge && !challengeError && <span role="status">正在加载验证码…</span>}
            <button type="button" onClick={refreshChallenge} disabled={busy || (!challenge && !challengeError)}>换一张</button>
          </div>
          {challengeError && <p className="lt-error" role="alert">{challengeError}</p>}
        </div>}
        <button className="lt-primary" disabled={busy || (needsChallenge && !challenge)}>{busy ? '请稍候…' : action}</button>
      </form>}
      <nav className="lt-auth-links" aria-label="账号操作">
        <Link to="/app/login" state={routeState}>返回登录</Link>
        {mode === 'verify-email' && <Link to="/app/resend" state={routeState}>重发验证邮件</Link>}
        {mode === 'reset-password' && <Link to="/app/forgot-password">重新获取链接</Link>}
      </nav>
  </>
}
