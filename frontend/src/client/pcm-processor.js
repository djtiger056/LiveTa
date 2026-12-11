/* global AudioWorkletProcessor, registerProcessor, sampleRate */
class MicrophoneProcessor extends AudioWorkletProcessor {
  constructor() {
    super()
    this.phase = 0
    this.sum = 0
    this.count = 0
    this.reset()
    this.port.onmessage = () => {
      this.flush()
      this.port.postMessage('flushed')
    }
  }

  reset() {
    this.buffer = new ArrayBuffer(3200)
    this.pcm = new DataView(this.buffer)
    this.length = 0
  }

  flush() {
    if (!this.length) return
    const packet = this.buffer.slice(0, this.length * 2)
    this.port.postMessage(packet, [packet])
    this.reset()
  }

  process(inputs) {
    const samples = inputs[0]?.[0]
    if (!samples) return true
    for (const sample of samples) {
      this.sum += sample
      this.count += 1
      this.phase += 16000
      if (this.phase < sampleRate) continue
      this.phase -= sampleRate
      const value = Math.min(1, Math.max(-1, this.sum / this.count))
      this.pcm.setInt16(this.length++ * 2, Math.round(value * (value < 0 ? 32768 : 32767)), true)
      this.sum = 0
      this.count = 0
      if (this.length === 1600) this.flush()
    }
    return true
  }
}
registerProcessor('liveta-microphone', MicrophoneProcessor)
