import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import {
  AudioOutlined, CloseOutlined, PictureOutlined, PlusOutlined, ScanOutlined, SmileFilled, SmileOutlined, VideoCameraOutlined, PhoneOutlined,
} from '@ant-design/icons'
import {
  ApiError, assetUrl, clientApi, errorText, featureLabels, requestId, waitForJob,
  type Capabilities, type Job,
} from './api'
import { openMicrophone, wavFile, type Microphone } from './audio'
import { useResource } from './useResource'
import { CallPanel } from './CallPanel'

type Emote = { id: string; name: string; category: string }
const chatTools = ['vision', 'asr', 'image', 'video', 'emote', 'call'] as const
type ChatTool = (typeof chatTools)[number]
const toolIcons = {
  vision: ScanOutlined, asr: AudioOutlined, image: PictureOutlined,
  video: VideoCameraOutlined, emote: SmileOutlined, call: PhoneOutlined,
}

export function ChatTools({ base, caps, busy, refresh, onAttachment, onSpeech, onActive, children }: {
  base: string
  caps?: Capabilities
  busy: boolean
  refresh: () => void
  onAttachment: (job: Job) => void
  onSpeech: (text: string) => void
  onActive: (active: boolean) => void
  children: (trigger: ReactNode, panel: ReactNode, voice: ReactNode, emote: ReactNode, voiceStatus: ReactNode, voiceMode: boolean, holdToTalk: ReactNode) => ReactNode
}) {
  const [tool, setTool] = useState<ChatTool | null>(null)
  const [menuOpen, setMenuOpen] = useState(false)
  const [working, setWorking] = useState(false)
  const [recording, setRecording] = useState(false)
  const [voiceMode, setVoiceMode] = useState(false)
  const [calling, setCalling] = useState(false)
  const [error, setError] = useState('')
  const menuId = useId()
  const panelTitleId = useId()
  const trigger = useRef<HTMLButtonElement>(null)
  const menu = useRef<HTMLDivElement>(null)
  const panel = useRef<HTMLElement>(null)
  const emotes = useResource<Emote[]>(tool === 'emote' && caps?.enabled.emote ? '/emotes' : null)
  const operation = useRef<AbortController | null>(null)
  const microphone = useRef<Microphone | null>(null)
  const recordingTimer = useRef<number | undefined>(undefined)
  const chunks = useRef<ArrayBuffer[]>([])
  const heldInput = useRef<number | string | null>(null)
  const finishOnReady = useRef(false)
  const updateCalling = useCallback((active: boolean) => {
    setCalling(active)
    onActive(active)
  }, [onActive])
  useEffect(() => () => {
    operation.current?.abort()
    window.clearTimeout(recordingTimer.current)
  }, [])

  useLayoutEffect(() => {
    if (menuOpen) menu.current?.querySelector('button')?.focus()
  }, [menuOpen])

  useEffect(() => {
    if (!menuOpen) return
    function dismissOutside(event: Event) {
      if (event.target instanceof Node &&
          !menu.current?.contains(event.target) && !trigger.current?.contains(event.target)) {
        setMenuOpen(false)
      }
    }
    function escape(event: KeyboardEvent) {
      if (event.key !== 'Escape') return
      event.preventDefault()
      setMenuOpen(false)
      trigger.current?.focus()
    }
    document.addEventListener('pointerdown', dismissOutside)
    document.addEventListener('focusin', dismissOutside)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('pointerdown', dismissOutside)
      document.removeEventListener('focusin', dismissOutside)
      document.removeEventListener('keydown', escape)
    }
  }, [menuOpen])

  useLayoutEffect(() => {
    if (tool) panel.current?.focus()
  }, [tool])

  const locked = working || recording || calling

  function show(kind: ChatTool) {
    setMenuOpen(false)
    setTool(kind)
    setError('')
    if (tool === kind) panel.current?.focus()
  }

  function closeTool() {
    if (locked) return
    setTool(null)
    trigger.current?.focus()
  }

  async function execute(action: (signal: AbortSignal) => Promise<void>, existing?: AbortController) {
    if (operation.current && operation.current !== existing) return
    const controller = existing ?? new AbortController()
    operation.current = controller
    setWorking(true)
    setError('')
    try {
      await action(controller.signal)
    } catch (error) {
      if (!controller.signal.aborted) setError(errorText(error))
    } finally {
      if (operation.current === controller) operation.current = null
      if (!controller.signal.aborted) { setWorking(false); refresh() }
    }
  }

  async function upload(kind: 'vision' | 'asr', file: File, signal: AbortSignal) {
    if (kind === 'vision' && file.size > 5 * 1024 * 1024) throw new ApiError(413, '图片最多 5 MB。')
    const data = new FormData()
    data.append('file', file)
    data.append('request_id', requestId())
    const job = await waitForJob(await clientApi<Job>(base + '/' + kind, 'POST', data, signal), signal)
    if (signal.aborted) return
    if (kind === 'vision') onAttachment(job)
    else {
      onSpeech(job.result_text)
      setVoiceMode(false)
    }
    setTool(null)
  }

  async function finishRecording(controller: AbortController) {
    const mic = microphone.current
    if (!mic) return
    heldInput.current = null
    microphone.current = null
    setRecording(false)
    window.clearTimeout(recordingTimer.current)
    await execute(async signal => {
      await mic.finish()
      signal.throwIfAborted()
      const file = wavFile(chunks.current)
      chunks.current = []
      if (file.size < 3244) throw new ApiError(422, '录音太短，请再说一次。')
      await upload('asr', file, signal)
    }, controller)
  }

  async function startRecording(forHold = false) {
    if (operation.current) return
    const controller = new AbortController()
    operation.current = controller
    setWorking(true)
    setError('')
    chunks.current = []
    try {
      microphone.current = await openMicrophone(pcm => chunks.current.push(pcm), controller.signal)
      setRecording(true)
      recordingTimer.current = window.setTimeout(() => void finishRecording(controller), 59000)
    } catch (error) {
      if (!controller.signal.aborted) setError(errorText(error))
      operation.current = null
    } finally {
      if (!controller.signal.aborted) setWorking(false)
    }
    if (forHold && finishOnReady.current && microphone.current) void finishRecording(controller)
  }

  function releaseHold() {
    if (heldInput.current === null) return
    heldInput.current = null
    finishOnReady.current = true
    if (microphone.current && operation.current) void finishRecording(operation.current)
  }

  function generate(event: FormEvent<HTMLFormElement>, kind: 'image' | 'video') {
    event.preventDefault()
    const prompt = String(new FormData(event.currentTarget).get('prompt')).trim()
    if (!prompt) return
    void execute(async signal => {
      await clientApi<Job>(base + '/media', 'POST', { prompt, kind, request_id: requestId() }, signal)
      if (!signal.aborted) setTool(null)
    })
  }

  const available = tool && caps?.enabled[tool]
  const quota = tool && tool !== 'emote' ? caps?.quotas[tool] : undefined
  const ready = available && (quota === undefined || quota.remaining > 0)

  const picker = <button ref={trigger} type="button" className="lt-icon lt-tool-toggle"
    aria-label="聊天工具" aria-expanded={menuOpen} aria-controls={menuId}
    disabled={locked} onClick={() => setMenuOpen(open => !open)}>
    <PlusOutlined aria-hidden="true" />
  </button>
  const voice = <button type="button" className="lt-icon lt-composer-extra lt-voice-mode-toggle"
    aria-label={voiceMode ? '切换文字输入' : '切换语音输入'} aria-pressed={voiceMode} title={voiceMode ? '文字输入' : '语音输入'}
    disabled={locked || (!voiceMode && busy)} onClick={() => {
      setTool(null)
      setMenuOpen(false)
      setError('')
      setVoiceMode(mode => !mode)
    }}>
    {voiceMode ? <span className="lt-keyboard-icon" aria-hidden="true" /> : <AudioOutlined aria-hidden="true" />}
  </button>
  const holdToTalk = <button type="button" className={'lt-voice-hold' + (recording ? ' is-recording' : '')}
    aria-live="polite"
    disabled={heldInput.current === null && (!caps?.enabled.asr || locked || busy)}
    onContextMenu={event => event.preventDefault()}
    onPointerDown={event => {
      if (event.button !== 0 || heldInput.current !== null || operation.current) return
      event.preventDefault()
      event.currentTarget.setPointerCapture(event.pointerId)
      heldInput.current = event.pointerId
      finishOnReady.current = false
      setTool(null)
      void startRecording(true)
    }}
    onLostPointerCapture={event => {
      if (heldInput.current === event.pointerId) releaseHold()
    }}
    onPointerUp={event => {
      if (heldInput.current === event.pointerId) releaseHold()
    }}
    onKeyDown={event => {
      if (![' ', 'Enter'].includes(event.key)) return
      event.preventDefault()
      if (event.repeat || heldInput.current !== null || operation.current) return
      heldInput.current = event.key
      finishOnReady.current = false
      setTool(null)
      void startRecording(true)
    }}
    onKeyUp={event => {
      if (heldInput.current === event.key) releaseHold()
    }}
    onBlur={() => {
      if (typeof heldInput.current === 'string') releaseHold()
    }}
  >
    <AudioOutlined aria-hidden="true" />
    {recording ? '松开转写' : working && !tool ? '正在处理语音…' : '按住说话'}
  </button>
  const emote = <button type="button" className="lt-icon lt-composer-extra" aria-label="表情包"
    disabled={locked || !caps?.enabled.emote} onClick={() => show('emote')}>
    {voiceMode ? <SmileFilled aria-hidden="true" /> : <SmileOutlined aria-hidden="true" />}
  </button>
  const voiceStatus = error && tool === null ? <span className="lt-voice-status lt-error" role="alert">{error}</span> :
    voiceMode && caps && !caps.enabled.asr ? <span className="lt-voice-status" role="status">语音识别服务暂不可用。</span> : null
  const toolPanel = tool && <section className="lt-chat-tools" ref={panel} tabIndex={-1} aria-labelledby={panelTitleId}>
      <div className="lt-tool-heading">
        <h3 id={panelTitleId}>{featureLabels[tool]}</h3>
        <button type="button" className="lt-icon lt-tool-close" aria-label="关闭工具"
          disabled={locked} onClick={closeTool}><CloseOutlined aria-hidden="true" /></button>
      </div>
      {!available && !recording && !calling && <div className="lt-tool-panel"><p>{caps ? featureLabels[tool] + '服务暂未配置或已停用。' : '暂时无法获取服务状态。'}</p></div>}
      {available && quota && <p className="lt-tool-quota">今日剩余 {quota.remaining} / {quota.limit}</p>}
      {available && tool === 'vision' && <div className="lt-tool-panel">
        <label>选择图片（最多 5 MB）<input type="file" accept="image/png,image/jpeg,image/webp"
          disabled={!ready || working} onChange={event => {
            const file = event.target.files?.[0]
            if (file) void execute(signal => upload('vision', file, signal))
            event.target.value = ''
          }} /></label>
      </div>}
      {(available || recording) && tool === 'asr' && <div className="lt-tool-panel">
        <button type="button" disabled={working || (!recording && !ready)} onClick={() => {
          if (recording && operation.current) void finishRecording(operation.current)
          else void startRecording()
        }}>{recording ? '结束录音并转写' : '开始录音'}</button>
        {recording && <span role="status"> 正在录音，最长 60 秒</span>}
      </div>}
      {available && (tool === 'image' || tool === 'video') && <form className="lt-tool-panel lt-form" key={tool}
        onSubmit={event => generate(event, tool)}>
        <label>{featureLabels[tool]}描述<textarea name="prompt" maxLength={1500} rows={2} required /></label>
        <button className="lt-primary" disabled={!ready || working}>提交生成</button>
      </form>}
      {available && tool === 'emote' && <div className="lt-tool-panel">
        {emotes.error && <p role="alert">{emotes.error} <button onClick={emotes.reload}>重试</button></p>}
        {emotes.data?.length === 0 && <p>当前没有表情素材。</p>}
        <div className="lt-emote-grid">{emotes.data?.map(emote => <button key={emote.id} disabled={working}
          aria-label={'发送表情 ' + emote.name} onClick={() => void execute(async signal => {
            await clientApi(base + '/emotes', 'POST', { request_id: requestId(), emote_id: emote.id }, signal)
            if (!signal.aborted) setTool(null)
          })}><img src={'/api/client/emotes/' + emote.id} alt={emote.name} loading="lazy" /></button>)}</div>
      </div>}
      {(available || calling) && tool === 'call' && <CallPanel base={base} disabled={!ready || busy} refresh={refresh}
        onActive={updateCalling} />}
      {working && <p className="lt-tool-quota" role="status">正在处理…</p>}
      {error && <p className="lt-tool-quota lt-error" role="alert">{error}</p>}
    </section>

  return <div className="lt-compose-dock">
    {menuOpen && <div id={menuId} ref={menu} className="lt-tool-menu" role="group" aria-label="聊天工具">
      {chatTools.map(kind => {
        const Icon = toolIcons[kind]
        return <button type="button" key={kind} onClick={() => show(kind)} disabled={locked}>
          <Icon aria-hidden="true" />{featureLabels[kind]}
        </button>
      })}
    </div>}
    {children(picker, toolPanel, voice, emote, voiceStatus, voiceMode, holdToTalk)}
  </div>
}

export function MediaTile({ job }: { job: Job }) {
  return <div className="lt-message lt-user lt-media-message">
    <figure>
      {job.kind !== 'emote' && <figcaption>{job.prompt}</figcaption>}
      {job.status === 'running' && <p role="status">{featureLabels[job.kind]}中…</p>}
      {job.status === 'failed' && <p className="lt-error">生成失败，额度已退回。</p>}
      {job.asset_id && (job.kind === 'video' ?
        <video controls playsInline preload="metadata" src={assetUrl(job.asset_id)} aria-label={job.prompt} /> :
        <a href={assetUrl(job.asset_id)} target="_blank" rel="noreferrer">
          <img className={job.kind === 'emote' ? 'lt-sticker' : undefined} src={assetUrl(job.asset_id)}
            alt={job.prompt} loading="lazy" /></a>)}
    </figure>
  </div>
}
