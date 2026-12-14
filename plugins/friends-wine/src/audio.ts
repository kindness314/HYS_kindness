import type { AudioLiveMetrics } from "./melody"
import { BUILTIN_TRACK_ID, loadCustomTrackBytes } from "./track-library"

type AudioContextCtor = typeof AudioContext

function resolveAudioContextCtor(): AudioContextCtor | undefined {
  if (typeof globalThis === "undefined") return undefined
  const g = globalThis as { AudioContext?: AudioContextCtor; webkitAudioContext?: AudioContextCtor }
  return g.AudioContext ?? g.webkitAudioContext
}

/**
 * Lightweight real-time kick onset & tempo tracker for adaptive Q-elastic bouncing
 * to ANY user-imported or downloaded song (70..195 BPM).
 * Keeps real kick timestamps separated from virtual beat ticks so melodic breaks
 * never corrupt the learned BPM estimate.
 */
export class AdaptiveBeatTracker {
  private bassEma = 0.25
  private lastRealKickSec = -1
  private lastBeatSec = -1
  private beatCount = 0
  private beatDurationSec = 0.5 // starts at 120 BPM before locking onto real kicks
  private intervals: number[] = []

  reset(): void {
    this.bassEma = 0.25
    this.lastRealKickSec = -1
    this.lastBeatSec = -1
    this.beatCount = 0
    this.beatDurationSec = 0.5
    this.intervals = []
  }

  sample(nowSec: number, bass: number, vocal: number): AudioLiveMetrics {
    const safeNow = Number.isFinite(nowSec) && nowSec >= 0 ? nowSec : 0
    if (this.lastBeatSec > safeNow) {
      // Loop wrap or track seek: keep learned tempo, re-anchor beat phase
      this.lastBeatSec = safeNow
      this.lastRealKickSec = -1
    }

    const sinceBeat = this.lastBeatSec >= 0 ? safeNow - this.lastBeatSec : this.beatDurationSec
    const threshold = Math.max(0.24, this.bassEma * 1.24)
    const minRefractory = Math.max(0.22, this.beatDurationSec * 0.56)

    if (bass > threshold && sinceBeat >= minRefractory) {
      if (this.lastRealKickSec >= 0) {
        const ibi = safeNow - this.lastRealKickSec
        if (ibi >= 0.3 && ibi <= 0.86) {
          this.intervals.push(ibi)
          if (this.intervals.length > 10) this.intervals.shift()
          const sorted = [...this.intervals].sort((a, b) => a - b)
          const median = sorted[Math.floor(sorted.length / 2)]
          this.beatDurationSec = this.beatDurationSec * 0.45 + median * 0.55
        } else if (ibi > 0.86 && ibi <= 1.72) {
          const half = ibi / 2
          this.intervals.push(half)
          if (this.intervals.length > 10) this.intervals.shift()
          const sorted = [...this.intervals].sort((a, b) => a - b)
          const median = sorted[Math.floor(sorted.length / 2)]
          this.beatDurationSec = this.beatDurationSec * 0.55 + median * 0.45
        }
      }
      this.lastRealKickSec = safeNow
      this.lastBeatSec = safeNow
      this.beatCount += 1
    } else if (sinceBeat >= this.beatDurationSec * 1.15 && bass > 0.14) {
      // Softly advance virtual beat during melodic sections without altering lastRealKickSec
      this.lastBeatSec = safeNow
      this.beatCount += 1
    }

    this.bassEma = this.bassEma * 0.94 + bass * 0.06

    const beatAgeSec = this.lastBeatSec >= 0 ? Math.max(0, safeNow - this.lastBeatSec) : 0
    return {
      bass,
      vocal,
      beatAgeSec,
      beatDurationSec: this.beatDurationSec,
      beatIndex: this.beatCount,
    }
  }
}

/**
 * Plays either the bundled vocal《朋友的酒》DJ MP3 or any user-imported/downloaded song
 * via Web Audio decodeAudioData + AnalyserNode (2048-pt FFT for accurate bass resolution),
 * with automatic fallback to HTMLAudioElement and single-retry fallback to the built-in
 * track if a custom audio file is corrupted.
 */
export class FriendsWineAudio {
  private readonly resolveBuiltinUrl: () => string | undefined
  private readonly beatTracker = new AdaptiveBeatTracker()
  private ctx: AudioContext | null = null
  private masterGain: GainNode | null = null
  private analyser: AnalyserNode | null = null
  private freqBins: Uint8Array<ArrayBuffer> | null = null
  private source: AudioBufferSourceNode | null = null
  private decodedBuffer: AudioBuffer | null = null
  private decodedTrackId: string | null = null
  private loadPromise: Promise<{ buffer: AudioBuffer; resolvedId: string } | null> | null = null
  private fallbackAudio: HTMLAudioElement | null = null
  private fallbackObjectUrl: string | null = null

  private activeTrackId = BUILTIN_TRACK_ID
  private running = false
  private sessionId = 0
  private volume = 0.55
  private startCtxTime = 0
  private pauseOffsetSec = 0
  private unlockBound = false

  constructor(resolveBuiltinUrl: () => string | undefined = () => undefined) {
    this.resolveBuiltinUrl = resolveBuiltinUrl
  }

  isRunning(): boolean {
    return this.running
  }

  getActiveTrackId(): string {
    return this.activeTrackId
  }

  setTrack(trackId: string): void {
    const normalized = trackId || BUILTIN_TRACK_ID
    if (normalized === this.activeTrackId) return
    const wasRunning = this.running
    if (wasRunning) this.stop()

    this.activeTrackId = normalized
    this.pauseOffsetSec = 0
    this.beatTracker.reset()
    if (this.decodedTrackId !== normalized) {
      this.decodedBuffer = null
      this.decodedTrackId = null
      this.loadPromise = null
    }
    this.disposeFallbackAudio()

    if (wasRunning) {
      this.start()
    }
  }

  setVolume(value: number): void {
    this.volume = Math.max(0, Math.min(1, value))
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(this.volume, this.ctx.currentTime, 0.03)
    }
    if (this.fallbackAudio) {
      this.fallbackAudio.volume = this.volume
    }
  }

  start(): boolean {
    if (this.running) {
      this.resumeIfSuspended()
      return true
    }
    if (this.activeTrackId === BUILTIN_TRACK_ID && !this.resolveBuiltinUrl()) {
      return false
    }

    this.running = true
    const session = ++this.sessionId
    const trackId = this.activeTrackId

    const Ctor = resolveAudioContextCtor()
    if (Ctor) {
      try {
        if (!this.ctx) {
          this.ctx = new Ctor()
          this.masterGain = this.ctx.createGain()
          this.masterGain.gain.setValueAtTime(this.volume, this.ctx.currentTime)
          this.analyser = this.ctx.createAnalyser()
          // 2048-pt FFT (~23 Hz/bin at 48 kHz) gives crisp 35-180 Hz bass separation
          this.analyser.fftSize = 2048
          this.analyser.smoothingTimeConstant = 0.72
          this.freqBins = new Uint8Array(new ArrayBuffer(this.analyser.frequencyBinCount))
          this.analyser.connect(this.masterGain)
          this.masterGain.connect(this.ctx.destination)
        }
        this.resumeIfSuspended()
        this.bindUnlockGesture()

        if (this.decodedBuffer && this.decodedTrackId === trackId) {
          this.startBufferSource(this.decodedBuffer, session)
        } else {
          void this.loadAndPlayBuffer(trackId, session, true)
        }
        return true
      } catch {
        // Fall through to HTMLAudioElement fallback
      }
    }

    void this.startFallbackElement(trackId, session, true)
    return true
  }

  stop(): void {
    if (!this.running) return
    this.running = false
    this.sessionId += 1
    this.unbindUnlockGesture()

    if (this.source && this.ctx && this.decodedBuffer) {
      const elapsed = Math.max(0, this.ctx.currentTime - this.startCtxTime)
      const dur = this.decodedBuffer.duration
      this.pauseOffsetSec = dur > 0 ? elapsed % dur : 0
      try {
        this.source.stop()
      } catch {
        // Already stopped
      }
      try {
        this.source.disconnect()
      } catch {
        // Ignore
      }
      this.source = null
    }

    if (this.ctx && this.ctx.state === "running") {
      void this.ctx.suspend().catch(() => {})
    }

    if (this.fallbackAudio && !this.fallbackAudio.paused) {
      this.pauseOffsetSec = this.fallbackAudio.currentTime || 0
      this.fallbackAudio.pause()
    }
  }

  dispose(): void {
    this.stop()
    this.decodedBuffer = null
    this.decodedTrackId = null
    this.loadPromise = null
    this.freqBins = null
    this.analyser = null
    this.masterGain = null
    this.beatTracker.reset()

    if (this.ctx) {
      const target = this.ctx
      this.ctx = null
      void target.close().catch(() => {})
    }
    this.disposeFallbackAudio()
  }

  getElapsedSeconds(): number | undefined {
    if (!this.running) return undefined
    if (this.source && this.ctx && this.ctx.state === "running" && this.decodedBuffer) {
      const dur = this.decodedBuffer.duration
      const elapsed = Math.max(0, this.ctx.currentTime - this.startCtxTime)
      return dur > 0 ? elapsed % dur : elapsed
    }
    if (this.fallbackAudio && !this.fallbackAudio.paused) {
      return this.fallbackAudio.currentTime
    }
    return undefined
  }

  getLiveMetrics(): AudioLiveMetrics | undefined {
    if (!this.running || !this.analyser || !this.freqBins || !this.ctx || this.ctx.state !== "running" || !this.source) {
      return undefined
    }
    this.analyser.getByteFrequencyData(this.freqBins)
    const binHz = this.ctx.sampleRate / this.analyser.fftSize
    const binCount = this.freqBins.length

    const bassStart = Math.max(1, Math.floor(35 / binHz))
    const bassEnd = Math.min(binCount - 1, Math.ceil(180 / binHz))
    const vocalStart = Math.max(bassEnd + 1, Math.floor(380 / binHz))
    const vocalEnd = Math.min(binCount - 1, Math.ceil(2800 / binHz))

    let bassSum = 0
    let bassMax = 0
    for (let i = bassStart; i <= bassEnd; i++) {
      const v = this.freqBins[i] / 255
      bassSum += v
      if (v > bassMax) bassMax = v
    }
    const bassAvg = bassEnd >= bassStart ? bassSum / (bassEnd - bassStart + 1) : 0
    const bass = Math.min(1, Math.max(0, (bassAvg * 0.55 + bassMax * 0.45 - 0.18) / 0.72))

    let vocalSum = 0
    let vocalMax = 0
    for (let i = vocalStart; i <= vocalEnd; i++) {
      const v = this.freqBins[i] / 255
      vocalSum += v
      if (v > vocalMax) vocalMax = v
    }
    const vocalAvg = vocalEnd >= vocalStart ? vocalSum / (vocalEnd - vocalStart + 1) : 0
    const vocal = Math.min(1, Math.max(0, (vocalAvg * 0.6 + vocalMax * 0.4 - 0.14) / 0.68))

    if (this.decodedTrackId && this.decodedTrackId !== BUILTIN_TRACK_ID) {
      const nowSec = this.getElapsedSeconds() ?? this.ctx.currentTime
      return this.beatTracker.sample(nowSec, bass, vocal)
    }

    return { bass, vocal }
  }

  private disposeFallbackAudio(): void {
    if (this.fallbackAudio) {
      this.fallbackAudio.pause()
      this.fallbackAudio.removeAttribute("src")
      this.fallbackAudio.load()
      this.fallbackAudio = null
    }
    if (this.fallbackObjectUrl && typeof URL !== "undefined" && typeof URL.revokeObjectURL === "function") {
      URL.revokeObjectURL(this.fallbackObjectUrl)
      this.fallbackObjectUrl = null
    }
  }

  private resumeIfSuspended(): void {
    if (this.ctx && this.ctx.state === "suspended") {
      void this.ctx.resume().catch(() => {})
    }
  }

  private handleUnlock = (): void => {
    if (!this.running) {
      this.unbindUnlockGesture()
      return
    }
    this.resumeIfSuspended()
    if (this.fallbackAudio && this.fallbackAudio.paused && this.fallbackAudio.src) {
      void this.fallbackAudio.play().catch(() => {})
    }
    if (this.ctx?.state === "running") {
      this.unbindUnlockGesture()
    }
  }

  private bindUnlockGesture(): void {
    if (this.unlockBound || typeof window === "undefined" || typeof window.addEventListener !== "function") return
    this.unlockBound = true
    window.addEventListener("pointerdown", this.handleUnlock, { passive: true })
    window.addEventListener("keydown", this.handleUnlock, { passive: true })
  }

  private unbindUnlockGesture(): void {
    if (!this.unlockBound || typeof window === "undefined" || typeof window.removeEventListener !== "function") return
    this.unlockBound = false
    window.removeEventListener("pointerdown", this.handleUnlock)
    window.removeEventListener("keydown", this.handleUnlock)
  }

  private async fetchTrackBytes(trackId: string): Promise<{ bytes: ArrayBuffer; mimeType: string; resolvedId: string } | null> {
    if (trackId !== BUILTIN_TRACK_ID) {
      const custom = await loadCustomTrackBytes(trackId)
      if (custom) return { ...custom, resolvedId: trackId }
    }
    const url = this.resolveBuiltinUrl()
    if (!url) return null
    const response = await fetch(url)
    if (!response.ok) return null
    return { bytes: await response.arrayBuffer(), mimeType: "audio/mpeg", resolvedId: BUILTIN_TRACK_ID }
  }

  private async loadAndPlayBuffer(trackId: string, session: number, allowBuiltinFallback: boolean): Promise<void> {
    if (!this.ctx) return
    const ctx = this.ctx
    let pending = this.loadPromise
    if (!pending) {
      pending = this.fetchTrackBytes(trackId)
        .then(async (loaded) => {
          if (!loaded) return null
          const buffer = await ctx.decodeAudioData(loaded.bytes)
          return { buffer, resolvedId: loaded.resolvedId }
        })
        .catch(() => null)
      this.loadPromise = pending
    }

    const result = await pending
    if (this.loadPromise === pending) {
      this.loadPromise = null
    }
    if (!this.running || this.sessionId !== session) return

    if (!result) {
      const ok = await this.startFallbackElement(trackId, session, allowBuiltinFallback)
      if (!ok && allowBuiltinFallback && trackId !== BUILTIN_TRACK_ID && this.running && this.sessionId === session) {
        // Corrupt custom track: fall back once to bundled built-in track instead of permanent silence
        this.pauseOffsetSec = 0
        await this.loadAndPlayBuffer(BUILTIN_TRACK_ID, session, false)
        return
      }
      if (!ok && this.running && this.sessionId === session) {
        this.running = false
        this.unbindUnlockGesture()
      }
      return
    }

    this.decodedBuffer = result.buffer
    this.decodedTrackId = result.resolvedId
    this.beatTracker.reset()
    this.startBufferSource(result.buffer, session)
  }

  private startBufferSource(buffer: AudioBuffer, session: number): void {
    if (!this.ctx || !this.analyser || !this.masterGain || !this.running || this.sessionId !== session) return
    this.disposeFallbackAudio()
    if (this.source) {
      try {
        this.source.stop()
        this.source.disconnect()
      } catch {
        // Ignore
      }
      this.source = null
    }

    const src = this.ctx.createBufferSource()
    src.buffer = buffer
    src.loop = true
    src.connect(this.analyser)

    const offset = buffer.duration > 0 ? this.pauseOffsetSec % buffer.duration : 0
    this.resumeIfSuspended()
    this.masterGain.gain.cancelScheduledValues(this.ctx.currentTime)
    this.masterGain.gain.setValueAtTime(0.001, this.ctx.currentTime)
    this.masterGain.gain.linearRampToValueAtTime(this.volume, this.ctx.currentTime + 0.08)

    src.start(0, offset)
    this.startCtxTime = this.ctx.currentTime - offset
    this.source = src
  }

  private async startFallbackElement(
    trackId: string,
    session: number,
    allowBuiltinFallback: boolean,
  ): Promise<boolean> {
    if (typeof Audio === "undefined") return false
    try {
      const loaded = await this.fetchTrackBytes(trackId)
      if (!loaded || !this.running || this.sessionId !== session) return false

      this.disposeFallbackAudio()
      if (typeof Blob === "undefined" || typeof URL === "undefined" || typeof URL.createObjectURL === "function" === false) {
        return false
      }
      this.fallbackObjectUrl = URL.createObjectURL(new Blob([loaded.bytes], { type: loaded.mimeType }))

      const element = new Audio()
      element.loop = true
      element.src = this.fallbackObjectUrl
      element.volume = this.volume
      if (this.pauseOffsetSec > 0 && Number.isFinite(element.duration)) {
        element.currentTime = this.pauseOffsetSec % element.duration
      }
      this.fallbackAudio = element
      this.bindUnlockGesture()
      try {
        await element.play()
        return true
      } catch (err) {
        // Autoplay NotAllowedError can be unlocked on next tap; format/decode errors should trigger fallback
        if (err instanceof Error && err.name === "NotAllowedError") {
          return true
        }
        this.disposeFallbackAudio()
        if (allowBuiltinFallback && trackId !== BUILTIN_TRACK_ID && this.running && this.sessionId === session) {
          return this.startFallbackElement(BUILTIN_TRACK_ID, session, false)
        }
        return false
      }
    } catch {
      this.disposeFallbackAudio()
      return false
    }
  }
}
