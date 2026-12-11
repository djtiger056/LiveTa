import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Link, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom'
import { ApiError, clientApi, errorText, type Account, type Quota } from './api'
import { AccessPage, AuthPage, Brand, SignInLayout } from './AuthPage'
import { SceneHost } from './scene/SceneHost'
import { useSceneMode } from './scene/sceneStore'
import { Chat, ConversationHistory, RoleHomePage } from './Chat'
import { RoleSetup } from './CreateRole'
import { Roles } from './Roles'
import { Memories, LegacyMemoryRoute } from './Memories'
import { Profile, Todos } from './Profile'
import { Inbox, Proactive, RoleSchedule, useInbox } from './Engagement'
import { useDaypart } from './useDaypart'
import { useResource } from './useResource'
import '../pages/client.css'
import './night.css'
import './role-setup.css'
import './role-home.css'
import './sage.css'
import './dialogue.css'
import './daypart.css'

const authModes = ['resend', 'forgot-password', 'verify-email', 'reset-password'] as const

function SignedIn({ account, setAccount }: { account: Account; setAccount: (value: Account | null) => void }) {
  const quota = useResource<Quota>('/quota')
  const inbox = useInbox(account.id)
  const [loggingOut, setLoggingOut] = useState(false)
  const [logoutError, setLogoutError] = useState('')
  const navigate = useNavigate()
  const { pathname } = useLocation()
  const main = useRef<HTMLElement>(null)
  const daypart = useDaypart()
  const home = pathname === '/app/chat'
  // The role home drives the scene itself; every other page gets the quiet backdrop.
  useSceneMode('calm', !home)

  useLayoutEffect(() => { main.current?.scrollTo({ top: 0 }) }, [pathname])

  async function logout() {
    setLoggingOut(true)
    setLogoutError('')
    try {
      await clientApi('/auth/logout', 'POST')
      setAccount(null)
      navigate('/app/login', { replace: true })
    } catch (failure) {
      setLogoutError(errorText(failure))
    } finally {
      setLoggingOut(false)
    }
  }

  useEffect(() => {
    if (!quota.data) return
    const nextReset = new Date(quota.data.resets_at).valueOf()
    const timer = window.setTimeout(quota.reload, Math.max(1000, nextReset - Date.now() + 1000))
    window.addEventListener('focus', quota.reload)
    return () => {
      window.clearTimeout(timer)
      window.removeEventListener('focus', quota.reload)
    }
  }, [quota.data, quota.reload])

  return <div className={'lt lt-night lt-client-frame lt-sage' + (home ? ' lt-dialogue' : '')} data-daypart={daypart}>
    <div className={'lt-shell lt-single-shell' + (home ? ' lt-single-home' : '')}>
      <header className="lt-top">
        <Link to="/app/chat" aria-label="LiveTa 首页"><Brand /></Link>
        <div className="lt-account-actions">
          <Link to="/app/profile" title={account.nickname}>{account.nickname}</Link>
          <button type="button" onClick={() => void logout()} disabled={loggingOut}>
            {loggingOut ? '正在登出…' : '登出'}
          </button>
        </div>
        {logoutError && <p className="lt-error lt-account-error" role="alert">{logoutError}</p>}
      </header>
      <main className="lt-main" ref={main}>
        <Routes>
          <Route path="chat" element={<RoleHomePage userName={account.nickname} />} />
          <Route path="chat/:id" element={<Chat refreshQuota={quota.reload} userName={account.nickname} userAvatar={account.avatar} />} />
          <Route path="conversations" element={<ConversationHistory />} />
          <Route path="roles" element={<Roles />} />
          <Route path="square" element={<Navigate to="/app/chat" replace />} />
          <Route path="memories/:id?" element={<Memories />} />
          <Route path="roles/:id/memories" element={<LegacyMemoryRoute />} />
          <Route path="roles/:id/schedule" element={<RoleSchedule />} />
          <Route path="inbox" element={<Inbox data={inbox.data} failure={inbox.error} refresh={inbox.reload} />} />
          <Route path="profile" element={<Profile account={account} setAccount={setAccount} quota={quota.data} unread={inbox.data?.unread} />} />
          <Route path="profile/todos" element={<Todos />} />
          <Route path="profile/proactive/:id?" element={<Proactive />} />
          <Route path="*" element={<Navigate to="/app/chat" replace />} />
        </Routes>
      </main>
    </div>
  </div>
}

export default function ClientApp() {
  useEffect(() => {
    const priorTitle = document.title
    document.title = 'LiveTa 聊天'
    return () => { document.title = priorTitle }
  }, [])

  useEffect(() => {
    const viewport = window.visualViewport
    if (!viewport) return
    const root = document.documentElement
    const resize = () => {
      if (viewport.scale === 1) {
        root.style.setProperty('--lt-viewport-height', viewport.height + 'px')
      } else {
        root.style.removeProperty('--lt-viewport-height')
      }
    }
    resize()
    viewport.addEventListener('resize', resize)
    return () => {
      viewport.removeEventListener('resize', resize)
      root.style.removeProperty('--lt-viewport-height')
    }
  }, [])

  const [account, setAccount] = useState<Account | null | undefined>(undefined)
  const [failure, setFailure] = useState('')
  const [attempt, setAttempt] = useState(0)
  const location = useLocation()

  useEffect(() => {
    const controller = new AbortController()
    clientApi<Account>('/auth/me', 'GET', undefined, controller.signal).then(
      data => { if (!controller.signal.aborted) setAccount(data) },
      error => {
        if (controller.signal.aborted) return
        if (error instanceof ApiError && error.status === 401) setAccount(null)
        else setFailure(errorText(error))
      },
    )
    return () => controller.abort()
  }, [attempt])

  useEffect(() => {
    const expire = () => setAccount(null)
    window.addEventListener('liveta:session-expired', expire)
    return () => window.removeEventListener('liveta:session-expired', expire)
  }, [])

  const updateAccount = useCallback((value: Account | null) => setAccount(value), [])

  const scenePaths = ['/app/login', '/app/register', ...authModes.map(mode => '/app/' + mode)]
  // Signed out, only the sign-in and recovery pages show the sky; the rest redirect to sign-in.
  const sceneActive = account !== null || scenePaths.includes(location.pathname)

  // Same element position in both branches, so the 3D background survives sign-in and route changes.
  if (account === undefined) {
    return <><SceneHost active={sceneActive} /><SignInLayout>
      <Brand />
      {failure ? <>
        <p role="alert">{failure}</p>
        <button onClick={() => { setFailure(''); setAttempt(value => value + 1) }}>重新连接</button>
      </> : <p role="status">正在连接…</p>}
    </SignInLayout></>
  }

  const access = <AccessPage onLogin={updateAccount} />
  const from = location.state?.from
  const destination = typeof from === 'string' && from.startsWith('/app/') ? from : '/app/chat'

  return <><SceneHost active={sceneActive} /><Routes>
    <Route path="login" element={account ? <Navigate to={destination} replace /> : access} />
    <Route path="register" element={access} />
    {authModes.map(mode => <Route key={mode} path={mode} element={<AuthPage key={mode} mode={mode} />} />)}
    {['roles/new', 'roles/:roleId/edit'].map(path => <Route key={path} path={path} element={account ?
      <RoleSetup key={account.id + ':' + location.pathname} account={account} onLogout={() => updateAccount(null)} /> :
      <Navigate to="/app/login" replace state={{ from: location.pathname }} />} />)}
    <Route path="*" element={account ? <SignedIn account={account} setAccount={updateAccount} /> :
      <Navigate to="/app/login" replace state={{ from: location.pathname === '/app' ? '/app/chat' : location.pathname + location.search }} />} />
  </Routes></>
}
