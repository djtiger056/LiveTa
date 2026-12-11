import { ApiError } from './api'
import processorUrl from './pcm-processor.js?url&no-inline'

export type Microphone = { stop: () => void; finish: () => Promise<void> }

export async function openMicrophone(receive: (pcm: ArrayBuffer) => void, signal: AbortSignal): Promise<Microphone> {
  if (!navigator.mediaDevices?.getUserMedia || !window.AudioContext) {
    throw new ApiError(422, '麦克风需要支持录音的浏览器与 HTTPS 或本机地址。')
  }
  const context = new AudioContext()
  let stream: MediaStream | undefined
  let worklet: AudioWorkletNode | undefined
  let flushed: (() => void) | undefined
  function stop() {
    worklet?.disconnect()
    worklet?.port.close()
    stream?.getTracks().forEach(track => track.stop())
    if (context.state !== 'closed') void context.close().catch(() => undefined)
    signal.removeEventListener('abort', stop)
  }
  signal.addEventListener('abort', stop, { once: true })
  try {
    void context.resume().catch(() => undefined)
    stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true } })
    signal.throwIfAborted()
    await context.audioWorklet.addModule(processorUrl)
    signal.throwIfAborted()
    worklet = new AudioWorkletNode(context, 'liveta-microphone', { channelCount: 1 })
    worklet.port.onmessage = ({ data }) => {
      if (data === 'flushed') flushed?.()
      else if (!signal.aborted && data instanceof ArrayBuffer) receive(data)
    }
    context.createMediaStreamSource(stream).connect(worklet)
    worklet.connect(context.destination)
    return {
      stop,
      async finish() {
        await new Promise<void>(resolve => {
          const timer = window.setTimeout(resolve, 200)
          flushed = () => { window.clearTimeout(timer); resolve() }
          worklet!.port.postMessage('flush')
        })
        stop()
      },
    }
  } catch (error) {
    stop()
    if (signal.aborted) throw error
    throw new ApiError(422, '无法使用麦克风，请检查浏览器权限和录音设备。')
  }
}

export function wavFile(chunks: ArrayBuffer[]) {
  const size = chunks.reduce((total, bytes) => total + bytes.byteLength, 0)
  const header = new DataView(new ArrayBuffer(44))
  for (const [offset, name] of [[0, 'RIFF'], [8, 'WAVEfmt '], [36, 'data']] as const) {
    Array.from(name, (char, index) => header.setUint8(offset + index, char.charCodeAt(0)))
  }
  header.setUint32(4, size + 36, true)
  header.setUint32(16, 16, true)
  header.setUint16(20, 1, true)
  header.setUint16(22, 1, true)
  header.setUint32(24, 16000, true)
  header.setUint32(28, 32000, true)
  header.setUint16(32, 2, true)
  header.setUint16(34, 16, true)
  header.setUint32(40, size, true)
  return new File([header.buffer, ...chunks], 'recording.wav', { type: 'audio/wav' })
}
