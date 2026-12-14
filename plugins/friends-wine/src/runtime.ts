import { FriendsWineAudio } from "./audio"
import { sampleJellyFrame, type JellyPose } from "./melody"
import type { FriendsWineSettings } from "./store"

const CSS_VARS = [
  "--fw-bx-a", "--fw-by-a", "--fw-bt-a", "--fw-br-a", "--fw-rx-a", "--fw-ry-a",
  "--fw-bx-b", "--fw-by-b", "--fw-bt-b", "--fw-br-b", "--fw-rx-b", "--fw-ry-b",
  "--fw-bx-c", "--fw-by-c", "--fw-bt-c", "--fw-br-c", "--fw-rx-c", "--fw-ry-c",
  "--fw-tx", "--fw-ty", "--fw-tt", "--fw-tr", "--fw-trx", "--fw-try",
] as const

function writePose(style: CSSStyleDeclaration, prefix: string, pose: JellyPose): void {
  style.setProperty(`--fw-${prefix}x`, pose.scaleX.toFixed(4))
  style.setProperty(`--fw-${prefix}y`, pose.scaleY.toFixed(4))
  style.setProperty(`--fw-${prefix}t`, `${pose.translateY.toFixed(2)}px`)
  style.setProperty(`--fw-${prefix}r`, `${pose.rotateDeg.toFixed(2)}deg`)
}

export class FriendsWineRuntime {
  private readonly audio: FriendsWineAudio
  private settings: FriendsWineSettings
  private rafId: number | undefined
  private originMs = 0
  private lastElapsedSec = 0
  private disposed = false
  private reducedMotionQuery: MediaQueryList | null = null
  private prefersReducedMotion = false

  constructor(initial: FriendsWineSettings, resolveTrackUrl?: () => string | undefined) {
    this.audio = new FriendsWineAudio(resolveTrackUrl)
    this.audio.setTrack(initial.activeTrackId)
    this.settings = initial
    this.originMs = typeof performance !== "undefined" ? performance.now() : Date.now()
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", this.handleVisibility)
    }
    if (typeof window !== "undefined" && typeof window.matchMedia === "function") {
      this.reducedMotionQuery = window.matchMedia("(prefers-reduced-motion: reduce)")
      this.prefersReducedMotion = this.reducedMotionQuery.matches
      this.reducedMotionQuery.addEventListener?.("change", this.handleReducedMotion)
    }
    this.sync()
  }

  update(next: FriendsWineSettings): void {
    if (this.disposed) return
    this.settings = next
    this.audio.setVolume(next.volume / 100)
    this.audio.setTrack(next.activeTrackId)
    this.sync()
  }

  dispose(): void {
    this.disposed = true
    if (typeof document !== "undefined") {
      document.removeEventListener("visibilitychange", this.handleVisibility)
    }
    if (this.reducedMotionQuery) {
      this.reducedMotionQuery.removeEventListener?.("change", this.handleReducedMotion)
      this.reducedMotionQuery = null
    }
    this.stopLoop()
    this.audio.dispose()
    this.clearRoot()
  }

  private handleVisibility = (): void => {
    if (this.disposed) return
    this.sync()
  }

  private handleReducedMotion = (event: MediaQueryListEvent): void => {
    if (this.disposed) return
    this.prefersReducedMotion = event.matches
    this.sync()
  }

  private sync(): void {
    if (typeof document === "undefined") return
    const hidden = document.visibilityState === "hidden"
    const motionAllowed = this.settings.enabled && !hidden && !this.prefersReducedMotion
    const audioAllowed = this.settings.enabled && !hidden && this.settings.soundEnabled

    this.audio.setVolume(this.settings.volume / 100)
    if (audioAllowed && !this.audio.isRunning()) {
      this.audio.start()
    } else if (!audioAllowed && this.audio.isRunning()) {
      this.audio.stop()
      const nowMs = typeof performance !== "undefined" ? performance.now() : Date.now()
      this.originMs = nowMs - this.lastElapsedSec * 1000
    }

    if (!motionAllowed) {
      this.stopLoop()
      if (!this.settings.enabled || this.prefersReducedMotion) this.clearRoot()
      return
    }

    const root = document.documentElement
    root.dataset.fwActive = "true"
    root.dataset.fwIntensity = this.settings.intensity
    if (this.settings.spinEnabled) root.dataset.fwSpin = "true"
    else delete root.dataset.fwSpin

    if (this.rafId === undefined && typeof window !== "undefined" && typeof window.requestAnimationFrame === "function") {
      this.rafId = window.requestAnimationFrame(this.tick)
    }
  }

  private tick = (nowMs: number): void => {
    this.rafId = undefined
    if (this.disposed || !this.settings.enabled || document.visibilityState === "hidden") return

    const audioElapsed = this.settings.soundEnabled ? this.audio.getElapsedSeconds() : undefined
    const live = this.settings.soundEnabled ? this.audio.getLiveMetrics() : undefined
    const elapsedSec = audioElapsed !== undefined ? audioElapsed : Math.max(0, (nowMs - this.originMs) / 1000)
    this.lastElapsedSec = elapsedSec

    const frame = sampleJellyFrame(elapsedSec, this.settings.intensity, live, {
      spin: this.settings.spinEnabled,
      spinSync: this.settings.spinSync,
      spinTiltDeg: this.settings.spinTilt,
      spinSpeed: this.settings.spinSpeed,
    })
    const root = document.documentElement
    const style = root.style
    writePose(style, "b", frame.boxA)
    style.setProperty("--fw-bx-a", frame.boxA.scaleX.toFixed(4))
    style.setProperty("--fw-by-a", frame.boxA.scaleY.toFixed(4))
    style.setProperty("--fw-bt-a", `${frame.boxA.translateY.toFixed(2)}px`)
    style.setProperty("--fw-br-a", `${frame.boxA.rotateDeg.toFixed(2)}deg`)
    style.setProperty("--fw-rx-a", `${frame.boxA.rotateXDeg.toFixed(2)}deg`)
    style.setProperty("--fw-ry-a", `${frame.boxA.rotateYDeg.toFixed(2)}deg`)

    style.setProperty("--fw-bx-b", frame.boxB.scaleX.toFixed(4))
    style.setProperty("--fw-by-b", frame.boxB.scaleY.toFixed(4))
    style.setProperty("--fw-bt-b", `${frame.boxB.translateY.toFixed(2)}px`)
    style.setProperty("--fw-br-b", `${frame.boxB.rotateDeg.toFixed(2)}deg`)
    style.setProperty("--fw-rx-b", `${frame.boxB.rotateXDeg.toFixed(2)}deg`)
    style.setProperty("--fw-ry-b", `${frame.boxB.rotateYDeg.toFixed(2)}deg`)

    style.setProperty("--fw-bx-c", frame.boxC.scaleX.toFixed(4))
    style.setProperty("--fw-by-c", frame.boxC.scaleY.toFixed(4))
    style.setProperty("--fw-bt-c", `${frame.boxC.translateY.toFixed(2)}px`)
    style.setProperty("--fw-br-c", `${frame.boxC.rotateDeg.toFixed(2)}deg`)
    style.setProperty("--fw-rx-c", `${frame.boxC.rotateXDeg.toFixed(2)}deg`)
    style.setProperty("--fw-ry-c", `${frame.boxC.rotateYDeg.toFixed(2)}deg`)

    style.setProperty("--fw-tx", frame.text.scaleX.toFixed(4))
    style.setProperty("--fw-ty", frame.text.scaleY.toFixed(4))
    style.setProperty("--fw-tt", `${frame.text.translateY.toFixed(2)}px`)
    style.setProperty("--fw-tr", `${frame.text.rotateDeg.toFixed(2)}deg`)
    style.setProperty("--fw-trx", `${frame.text.rotateXDeg.toFixed(2)}deg`)
    style.setProperty("--fw-try", `${frame.text.rotateYDeg.toFixed(2)}deg`)

    this.rafId = window.requestAnimationFrame(this.tick)
  }

  private stopLoop(): void {
    if (this.rafId !== undefined && typeof window !== "undefined") {
      window.cancelAnimationFrame(this.rafId)
      this.rafId = undefined
    }
  }

  private clearRoot(): void {
    if (typeof document === "undefined") return
    const root = document.documentElement
    delete root.dataset.fwActive
    delete root.dataset.fwIntensity
    delete root.dataset.fwSpin
    for (const key of CSS_VARS) root.style.removeProperty(key)
    for (const key of ["--fw-bx", "--fw-by", "--fw-bt", "--fw-br"]) root.style.removeProperty(key)
  }
}
