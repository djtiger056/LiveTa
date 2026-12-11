import { useEffect, useRef, useState } from 'react'
import { clientApi, errorText } from './api'
import { openMicrophone, type Microphone } from './audio'

type Ticket = { id: string; token: string; seconds: number }
type CallEvent = { event: string; text?: string; user?: string; rate?: number; seconds?: number }
type Session = {
  controller: AbortController
  playback: AudioContext
  socket?: WebSocket
  microphone?: Microphone
  recording: boolean
  timer?: number
  ticket?: Ticket
  sources: Set<AudioBufferSourceNode>
  nextAudio: number
  audioEpoch: number
  rate?: number
}
type Status = 'connecting' | 'ready' | 'recording' | 'replying'

function clearAudio(call: Session) {
  for (const source of call.sources) source.stop()
  call.sources.clear()
  call.nextAudio = 0
  call.audioEpoch += 1
}

function stopSession(call: Session) {
  call.controller.abort()
  call.microphone?.stop()
  window.clearTimeout(call.timer)
  if (call.socket?.readyState === WebSocket.OPEN) call.socket.send('hangup')
  call.socket?.close()
  if (call.ticket) void clientApi('/calls/' + call.ticket.id, 'DELETE').catch(() => undefined)
  clearAudio(call)
  void call.playback.close().catch(() => undefined)
}

async function playAudio(call: Session, data: ArrayBuffer) {
  if (call.rate === undefined || call.controller.signal.aborted) return
  const epoch = call.audioEpoch
  let buffer: AudioBuffer
  if (call.rate) {
    const pcm = new DataView(data)
    buffer = call.playback.createBuffer(1, Math.floor(pcm.byteLength / 2), call.rate)
    const samples = buffer.getChannelData(0)
    for (let index = 0; index < samples.length; index += 1) samples[index] = pcm.getInt16(index * 2, true) / 32768
  } else {
    buffer = await call.playback.decodeAudioData(data)
  }
  if (call.controller.signal.aborted || epoch !== call.audioEpoch) return
  const source = call.playback.createBufferSource()
  source.buffer = buffer
  source.connect(call.playback.destination)
  call.nextAudio = Math.max(call.nextAudio, call.playback.currentTime + 0.05)
  source.start(call.nextAudio)
  call.nextAudio += buffer.duration
  call.sources.add(source)
  source.onended = () => { call.sources.delete(source); source.disconnect() }
}

export function CallPanel({ base, disabled, refresh, onActive }: {
  base: string; disabled: boolean; refresh: () => void; onActive: (active: boolean) => void
}) {
  const [status, setStatus] = useState<Status | null>(null)
  const [muted, setMuted] = useState(false)
  const [reply, setReply] = useState('')
  const [transcript, setTranscript] = useState('')
  const [error, setError] = useState('')
  const [seconds, setSeconds] = useState(0)
  const [opening, setOpening] = useState(false)
  const session = useRef<Session | null>(null)
  const countdown = seconds > 0

  useEffect(() => () => {
    if (session.current) stopSession(session.current)
    onActive(false)
  }, [onActive])
  useEffect(() => {
    if (!countdown) return
    const timer = window.setInterval(() => setSeconds(value => Math.max(value - 1, 0)), 1000)
    return () => window.clearInterval(timer)
  }, [countdown])

  function end(call: Session, message = '') {
    if (session.current !== call) return
    session.current = null
    stopSession(call)
    setStatus(null)
    setOpening(false)
    setSeconds(0)
    setMuted(false)
    setError(message)
    onActive(false)
    refresh()
  }

  async function start() {
    if (session.current || disabled) return
    if (!navigator.mediaDevices?.getUserMedia || !window.AudioContext) {
      setError('麦克风需要支持录音的浏览器与 HTTPS 或本机地址。')
      return
    }
    const call: Session = {
      controller: new AbortController(), playback: new AudioContext(), recording: false,
      sources: new Set(), nextAudio: 0, audioEpoch: 0,
    }
    void call.playback.resume().catch(() => undefined)
    session.current = call
    setStatus('connecting')
    setError('')
    setTranscript('')
    setReply('')
    onActive(true)
    try {
      const ticket = await clientApi<Ticket>(base + '/call', 'POST')
      call.ticket = ticket
      if (session.current !== call) {
        void clientApi('/calls/' + ticket.id, 'DELETE').catch(() => undefined)
        return
      }
      const scheme = window.location.protocol === 'https:' ? 'wss:' : 'ws:'
      const socket = new WebSocket(scheme + '//' + window.location.host + '/api/client/calls/' + ticket.id + '/socket',
        ['liveta-call', ticket.token])
      call.socket = socket
      socket.binaryType = 'arraybuffer'
      call.timer = window.setTimeout(() => end(call, '通话连接超时，请重试。'), 20000)
      socket.onclose = () => end(call, '通话连接已结束。')
      socket.onerror = () => end(call, '无法连接通话，请重试。')
      socket.onmessage = ({ data }) => {
        if (session.current !== call) return
        if (data instanceof ArrayBuffer) {
          void playAudio(call, data).catch(() => setError('无法播放本轮语音。'))
          return
        }
        const event = JSON.parse(data) as CallEvent
        switch (event.event) {
          case 'ready':
            window.clearTimeout(call.timer)
            setSeconds(event.seconds ?? ticket.seconds)
            setStatus('ready')
            refresh()
            break
          case 'delta': setReply(value => value + (event.text ?? '')); break
          case 'transcript': setTranscript(event.user ?? ''); setReply(event.text ?? ''); break
          case 'audio': call.rate = event.rate; break
          case 'error': setError(event.text ?? '通话出错。'); break
          case 'idle': setStatus('ready'); break
          case 'clear': clearAudio(call); setStatus('ready'); break
          case 'ended': end(call, event.text); break
        }
      }
    } catch (error) {
      end(call, errorText(error))
    }
  }

  async function finish(call: Session) {
    if (!call.recording || !call.microphone) return
    window.clearTimeout(call.timer)
    setStatus('replying')
    await call.microphone.finish()
    call.recording = false
    call.microphone = undefined
    if (call.socket?.readyState === WebSocket.OPEN) call.socket.send('send')
  }

  async function record() {
    const call = session.current
    if (!call || opening || muted || status !== 'ready') return
    setOpening(true)
    setReply('')
    setTranscript('')
    setError('')
    clearAudio(call)
    try {
      call.microphone = await openMicrophone(pcm => {
        if (call.socket?.readyState === WebSocket.OPEN && call.socket.bufferedAmount < 128000) call.socket.send(pcm)
      }, call.controller.signal)
      call.recording = true
      setStatus('recording')
      call.timer = window.setTimeout(() => void finish(call), 29500)
    } catch (error) {
      if (!call.controller.signal.aborted) setError(errorText(error))
    } finally {
      if (!call.controller.signal.aborted) setOpening(false)
    }
  }

  function mute() {
    const call = session.current
    if (!call) return
    call.socket?.send(muted ? 'unmute' : 'mute')
    if (call.recording) {
      call.recording = false
      window.clearTimeout(call.timer)
      call.microphone?.stop()
      call.microphone = undefined
      if (status === 'recording') setStatus('ready')
    }
    setMuted(!muted)
  }

  return <div className="lt-tool-panel">
    {!status ? <button className="lt-primary" disabled={disabled} onClick={() => void start()}>开始通话</button> : <>
      <p role="status">{status === 'connecting' ? '正在连接…' : '通话中 · 剩余 ' + Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0')}</p>
      <div className="lt-row lt-wrap">
        <button disabled={status !== 'ready' || muted || opening} onClick={() => void record()}>{opening ? '正在打开麦克风…' : '开始说话'}</button>
        {status === 'recording' &&
          <button className="lt-primary" onClick={() => { if (session.current) void finish(session.current) }}>发送语音</button>}
        {status !== 'connecting' && <>
          <button disabled={opening || status === 'replying'} aria-pressed={muted} onClick={mute}>{muted ? '取消静音' : '静音'}</button>
          <button onClick={() => { if (session.current) { clearAudio(session.current); session.current.socket?.send('interrupt') } }}
            disabled={status === 'recording' || opening}>打断</button>
        </>}
        <button onClick={() => { if (session.current) end(session.current) }}>挂断</button>
      </div>
      {transcript && <p>你：{transcript}</p>}
      {reply && <p aria-live="polite">角色：{reply}</p>}
    </>}
    {error && <p className="lt-error" role="alert">{error}</p>}
  </div>
}
