export type JellyIntensity = "soft" | "classic" | "party"

export interface MelodyStep {
  /** Lead melody MIDI note number (0 = rest). */
  readonly lead: number
  /** Playful upward vocal-like pitch glide on iconic "哦耶耶" accents. */
  readonly slide: boolean
  /** Harmony / off-beat synth chord MIDI note (0 = rest). */
  readonly harmony: number
  /** Bouncy octave bass MIDI note (0 = rest). */
  readonly bass: number
  /** Four-on-the-floor EDM Q-elastic percussion pattern. */
  readonly drum: "kick" | "kick-snare" | "hat" | "none"
  /** Section energy multiplier (1.0 verse, 1.25 "哦耶耶" hook, 1.38 chorus climax). */
  readonly energy: number
}

export interface JellyPose {
  readonly scaleX: number
  readonly scaleY: number
  readonly translateY: number
  readonly rotateDeg: number
  readonly rotateXDeg: number
  readonly rotateYDeg: number
}

export interface AudioLiveMetrics {
  /** Normalized low-frequency kick/bass energy in [0, 1]. */
  readonly bass: number
  /** Normalized mid-frequency vocal energy in [0, 1]. */
  readonly vocal: number
  /** When playing any custom song, seconds elapsed since the latest detected kick onset. */
  readonly beatAgeSec?: number
  /** Auto-detected beat duration (60 / BPM) for adaptive custom-song sync. */
  readonly beatDurationSec?: number
  /** Monotonic detected beat counter for alternating wobble direction. */
  readonly beatIndex?: number
}

export interface JellyOptions {
  /** Optional beat-synced elastic 3D perspective spin mode (default false). */
  readonly spin?: boolean
  /** Synchronize all boxes/schedule blocks to the same 3D rotation phase (default true). */
  readonly spinSync?: boolean
  /** Adjustable X-axis 3D tilt amplitude in degrees (0..24, default 8). */
  readonly spinTiltDeg?: number
  /** Adjustable 3D spin speed percentage (50..200, default 100). */
  readonly spinSpeed?: number
}

export interface JellyFrame {
  readonly stepIndex: number
  readonly beatProgress: number
  readonly chorus: boolean
  readonly boxA: JellyPose
  readonly boxB: JellyPose
  readonly boxC: JellyPose
  readonly text: JellyPose
}

/** 130 BPM exact beat grid matching the viral vocal DJ《朋友的酒》(BV1hXbN6VEKV). */
export const TEMPO_BPM = 130
export const BEAT_PHASE_SEC = 0.2077
export const STEPS_PER_BEAT = 2
export const STEP_SECONDS = 60 / TEMPO_BPM / STEPS_PER_BEAT
export const TOTAL_STEPS = 128
export const LOOP_SECONDS = TOTAL_STEPS * STEP_SECONDS

const INTENSITY_GAIN: Record<JellyIntensity, number> = {
  soft: 0.58,
  classic: 1.0,
  party: 1.5,
}

// MIDI note numbers (A minor / C major: 6,=A4, 1=C5, 2=D5, 3=E5, 5=G5, 6=A5, 1'=C6, 2'=D6)
const _ = 0
const E2 = 40, F2 = 41, G2 = 43, A2 = 45
const C3 = 48, D3 = 50, E3 = 52, F3 = 53, G3 = 55, A3 = 57
const C4 = 60, D4 = 62, E4 = 64, F4 = 65, G4 = 67, A4 = 69
const C5 = 72, D5 = 74, E5 = 76, G5 = 79, A5 = 81
const C6 = 84, D6 = 86

/**
 * 16-bar (128 eighth-note steps)《朋友的酒》Q弹 remix arrangement:
 * - Bars 1–4  (steps 0..31):  Iconic "哦耶耶 哦耶耶 哦耶耶耶~" vocal-chop bounce hook!
 * - Bars 5–8  (steps 32..63): "昨日一去不复回 哦耶~ / 开心比什么都贵 / 覆水不能再收回 哦耶~ / 桃花谢了有玫瑰"
 * - Bars 9–12 (steps 64..95): "快把酒满上 干了这杯大声歌唱 / 好朋友好朋友今宵多欢畅" (chorus!)
 * - Bars 13–16 (steps 96..127): "理想改变了我们的模样 / 哦耶耶 哦耶耶 干杯!" climax resolve
 */
const LEAD_NOTES: readonly number[] = [
  // Bar 1 (Am): "哦-耶-耶~ 哦-耶-耶~" (3 5 6 | 3 5 6)
  E5, G5, A5, _, E5, G5, A5, _,
  // Bar 2 (G): "哦-耶-耶-耶~" (6 1' 6 5 | 3 —)
  A5, C6, A5, G5, E5, _, D5, _,
  // Bar 3 (F): "哦-耶-耶~ 哦-耶-耶~" (1 2 3 | 3 5 6)
  C5, D5, E5, _, E5, G5, A5, _,
  // Bar 4 (G -> Am): "哦-耶-耶-耶~" (5 6 1' 6 | 5 3 —)
  G5, A5, C6, A5, G5, _, E5, _,

  // Bar 5 (Am): "昨日一去不复回" + "哦耶!"
  A4, A4, C5, D5, E5, D5, C5, _,
  // Bar 6 (G -> Am): "哦耶~ 开心比什么都贵"
  E5, G5, A5, _, D5, C5, A4, _,
  // Bar 7 (F): "覆水不能再收回" + "哦耶!"
  A4, A4, C5, D5, E5, D5, C5, _,
  // Bar 8 (G -> C): "哦耶~ 桃花谢了有玫瑰"
  D5, E5, G5, _, E5, D5, C5, _,

  // Bar 9 (Am - Chorus): "快把酒满上" (6 5 6 1' 6)
  A5, G5, A5, C6, A5, _, G5, _,
  // Bar 10 (Em/C - Chorus): "干了这杯大声歌唱" (6 5 3 2 1 2 3)
  A5, G5, E5, D5, C5, D5, E5, _,
  // Bar 11 (F -> G - Chorus): "好朋友好朋友" (2 3 5 3 5 6 5)
  D5, E5, G5, E5, G5, A5, G5, _,
  // Bar 12 (C - Chorus): "今宵多欢畅~" (6 1' 2' 1')
  A5, C6, D6, _, C6, _, _, _,

  // Bar 13 (Am - Chorus 2): "理想改变了我们的模样" (1' 6 5 6 1' 6 5 3)
  C6, A5, G5, A5, C6, A5, G5, E5,
  // Bar 14 (G - Chorus 2): "珍惜朋友的肩膀" (2 3 5 3 2 1 2)
  D5, E5, G5, E5, D5, C5, D5, _,
  // Bar 15 (F -> G - Outro "哦耶耶"): "哦-耶-耶~ 哦-耶-耶~"
  E5, G5, A5, _, A5, C6, D6, _,
  // Bar 16 (Am - Resolve): "哦-耶-耶-耶!"
  C6, A5, G5, E5, A5, _, _, _,
]

// Steps where the cheeky upward "哦耶!" vocal pitch-glide fires
const SLIDE_STEPS = new Set<number>([
  1, 2, 5, 6, 9, 17, 18, 21, 22, 25, 26,
  40, 41, 42, 56, 57, 58,
  66, 67, 89, 90,
  113, 114, 117, 118, 124,
])

const HARMONY_NOTES: readonly number[] = [
  // Bars 1-4 (Am / G / F / G) — punchy off-beat EDM stabs
  _, C4, _, E4, _, C4, _, E4,
  _, D4, _, G4, _, D4, _, G4,
  _, C4, _, F4, _, C4, _, F4,
  _, D4, _, G4, _, D4, _, E4,
  // Bars 5-8 (Am / G / F / G)
  _, C4, _, E4, _, C4, _, E4,
  _, D4, _, G4, _, C4, _, E4,
  _, C4, _, F4, _, C4, _, F4,
  _, D4, _, G4, _, E4, _, G4,
  // Bars 9-12 (Chorus: Am / C / F-G / C)
  E4, C4, E4, A4, E4, C4, G4, E4,
  E4, C4, G4, E4, C4, E4, G4, E4,
  F4, C4, A4, F4, G4, D4, G4, D4,
  E4, C4, G4, E4, G4, E4, C4, _,
  // Bars 13-16 (Chorus 2 & "哦耶耶" finale)
  E4, C4, A4, E4, E4, C4, G4, E4,
  D4, G4, D4, G4, C4, E4, D4, G4,
  F4, C4, A4, F4, G4, D4, G4, D4,
  E4, C4, G4, E4, A4, _, E4, _,
]

const BASS_NOTES: readonly number[] = [
  // Bars 1-4 (Am / G / F / G): rubbery octave bass (downbeat low, offbeat high!)
  A2, A3, A2, A3, A2, A3, A2, A3,
  G2, G3, G2, G3, G2, G3, G2, G3,
  F2, F3, F2, F3, F2, F3, F2, F3,
  G2, G3, G2, G3, E2, E3, G2, G3,
  // Bars 5-8 (Verse)
  A2, E3, A2, A3, A2, E3, A2, A3,
  G2, D3, G2, G3, A2, E3, A2, A3,
  F2, C3, F2, F3, F2, C3, F2, F3,
  G2, D3, G2, G3, C3, G2, C3, G2,
  // Bars 9-12 (Chorus)
  A2, A3, A2, A3, A2, A3, G2, G3,
  C3, G3, C3, G3, E2, E3, E2, E3,
  F2, F3, F2, F3, G2, G3, G2, G3,
  C3, G3, C3, G3, C3, G2, E2, G2,
  // Bars 13-16 (Chorus 2 & Finale)
  A2, A3, A2, A3, G2, G3, E2, E3,
  G2, G3, G2, G3, C3, G3, G2, G3,
  F2, F3, F2, F3, G2, G3, G2, G3,
  A2, A3, G2, G3, A2, _, E2, A2,
]

export const MELODY_SCORE: readonly MelodyStep[] = Array.from({ length: TOTAL_STEPS }, (_, i) => {
  const stepInBar = i % 8
  const isHook = i < 32 || i >= 112
  const isChorus = i >= 64
  const drum: MelodyStep["drum"] =
    stepInBar === 0 || stepInBar === 4
      ? "kick"
      : stepInBar === 2 || stepInBar === 6
        ? "kick-snare"
        : "hat"
  return {
    lead: LEAD_NOTES[i] ?? 0,
    slide: SLIDE_STEPS.has(i),
    harmony: HARMONY_NOTES[i] ?? 0,
    bass: BASS_NOTES[i] ?? 0,
    drum,
    energy: isChorus ? 1.38 : isHook ? 1.25 : 1.0,
  }
})

export function midiToFrequency(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12)
}

/**
 * Damped jelly squash-and-stretch impulse at normalized time t in [0, 1].
 * Positive = squash wide & short, negative = rebound tall & narrow.
 */
function jellySpring(t: number): number {
  if (t < 0) return 0
  const decay = Math.exp(-5.0 * t)
  return decay * Math.cos(Math.PI * 3.4 * t)
}

function makeBoxPose(localTimeSec: number, gain: number, energy: number, beatIndex: number, phaseOffset: number): JellyPose {
  const beatDur = STEP_SECONDS * STEPS_PER_BEAT
  const shifted = ((localTimeSec - phaseOffset) % beatDur + beatDur) % beatDur
  const t = shifted / beatDur
  const spring = jellySpring(t)
  const amp = 0.056 * gain * energy
  const scaleX = 1 + spring * amp
  const scaleY = 1 - spring * amp * 1.2
  const hop = Math.max(0, -spring) * 2.4 * gain * energy
  const tiltSign = beatIndex % 2 === 0 ? 1 : -1
  const rotateDeg = tiltSign * Math.sin(t * Math.PI) * 0.95 * gain * energy
  return {
    scaleX,
    scaleY,
    translateY: -hop,
    rotateDeg,
    rotateXDeg: 0,
    rotateYDeg: 0,
  }
}

function makeTextPose(elapsedSec: number, gain: number): JellyPose {
  const loopPos = ((elapsedSec % LOOP_SECONDS) + LOOP_SECONDS) % LOOP_SECONDS
  const exactStep = loopPos / STEP_SECONDS
  const currentStep = Math.floor(exactStep) % TOTAL_STEPS

  let ageSteps = 4
  let activeNote = 0
  let activeEnergy = 1
  let activeSlide = false
  let noteStepIndex = currentStep
  for (let back = 0; back < 4; back++) {
    const idx = (currentStep - back + TOTAL_STEPS) % TOTAL_STEPS
    const step = MELODY_SCORE[idx]
    if (step.lead > 0) {
      ageSteps = back + (exactStep - Math.floor(exactStep))
      activeNote = step.lead
      activeEnergy = step.energy
      activeSlide = step.slide
      noteStepIndex = idx
      break
    }
  }

  if (activeNote === 0) {
    return { scaleX: 1, scaleY: 1, translateY: 0, rotateDeg: 0, rotateXDeg: 0, rotateYDeg: 0 }
  }

  const pitchLift = Math.max(0.75, Math.min(1.4, 0.8 + (activeNote - 69) / 24))
  const slideBoost = activeSlide ? 1.22 : 1.0
  const t = Math.min(1, ageSteps / 2.1)
  const spring = jellySpring(t)
  const amp = 0.042 * gain * activeEnergy * pitchLift * slideBoost
  const scaleX = 1 + spring * amp
  const scaleY = 1 - spring * amp * 1.22
  const bounceLift = Math.exp(-4.2 * t) * Math.sin(Math.min(1, t * 2.5) * Math.PI) * 2.6 * gain * activeEnergy * pitchLift * slideBoost
  const tiltDir = noteStepIndex % 2 === 0 ? 1 : -1
  const rotateDeg = tiltDir * Math.exp(-4.8 * t) * Math.sin(t * Math.PI * 2) * 1.1 * gain * activeEnergy * slideBoost

  return {
    scaleX,
    scaleY,
    translateY: -bounceLift,
    rotateDeg,
    rotateXDeg: 0,
    rotateYDeg: 0,
  }
}

const SPIN_BEATS_PER_TURN: Record<JellyIntensity, number> = {
  soft: 8,
  classic: 4,
  party: 2,
}

function makeAdaptiveBoxPose(
  beatAgeSec: number,
  beatDurSec: number,
  gain: number,
  energy: number,
  beatIndex: number,
  phaseOffsetSec: number,
): JellyPose {
  const safeDur = Math.max(0.26, Math.min(1.0, beatDurSec))
  const shifted = ((beatAgeSec - phaseOffsetSec) % safeDur + safeDur) % safeDur
  const t = shifted / safeDur
  const spring = jellySpring(t)
  const amp = 0.058 * gain * energy
  const scaleX = 1 + spring * amp
  const scaleY = 1 - spring * amp * 1.22
  const hop = Math.max(0, -spring) * 2.6 * gain * energy
  const tiltSign = beatIndex % 2 === 0 ? 1 : -1
  const rotateDeg = tiltSign * Math.sin(t * Math.PI) * 1.05 * gain * energy
  return { scaleX, scaleY, translateY: -hop, rotateDeg, rotateXDeg: 0, rotateYDeg: 0 }
}

function makeAdaptiveTextPose(
  beatAgeSec: number,
  beatDurSec: number,
  gain: number,
  vocal: number,
  beatIndex: number,
): JellyPose {
  const safeDur = Math.max(0.26, Math.min(1.0, beatDurSec))
  const t = Math.min(1, ((beatAgeSec % safeDur) + safeDur) % safeDur / safeDur)
  const vocalDrive = 0.35 + Math.min(1, Math.max(0, vocal)) * 1.35
  const spring = jellySpring(t)
  const amp = 0.042 * gain * vocalDrive
  const scaleX = 1 + spring * amp
  const scaleY = 1 - spring * amp * 1.22
  const bounceLift = Math.exp(-4.0 * t) * Math.sin(Math.min(1, t * 2.4) * Math.PI) * 2.6 * gain * vocalDrive
  const tiltDir = beatIndex % 2 === 0 ? 1 : -1
  const rotateDeg = tiltDir * Math.exp(-4.6 * t) * Math.sin(t * Math.PI * 2) * 1.15 * gain * vocalDrive
  return { scaleX, scaleY, translateY: -bounceLift, rotateDeg, rotateXDeg: 0, rotateYDeg: 0 }
}

function makeBeatSpin3DFromBeats(
  beatPosition: number,
  intensity: JellyIntensity,
  phaseFraction: number,
  direction: 1 | -1,
  tiltDeg: number,
  speedScale: number,
): { rotateXDeg: number; rotateYDeg: number } {
  const beatsPerTurn = SPIN_BEATS_PER_TURN[intensity]
  const raw = (((beatPosition * speedScale) / beatsPerTurn + phaseFraction) % 1 + 1) % 1
  // Beat-synced elastic 360° Y-axis 3D turntable spin + user-adjustable X-axis stereo tilt
  const elastic = raw + (0.042 / beatsPerTurn) * Math.sin(raw * Math.PI * 2 * beatsPerTurn)
  const rotateYDeg = direction * elastic * 360
  const rotateXDeg = Math.sin(raw * Math.PI * 2 * Math.max(1, beatsPerTurn / 2)) * tiltDeg
  return { rotateXDeg, rotateYDeg }
}

function applySpin3D(
  frame: {
    stepIndex: number
    beatProgress: number
    chorus: boolean
    boxA: JellyPose
    boxB: JellyPose
    boxC: JellyPose
    text: JellyPose
  },
  beatPosition: number,
  intensity: JellyIntensity,
  options: JellyOptions,
): JellyFrame {
  const sync = options.spinSync ?? true
  const tiltDeg = Math.max(0, Math.min(24, options.spinTiltDeg ?? 8))
  const speedScale = Math.max(0.5, Math.min(2, (options.spinSpeed ?? 100) / 100))

  const spinA = makeBeatSpin3DFromBeats(beatPosition, intensity, 0, 1, tiltDeg, speedScale)
  const spinB = sync ? spinA : makeBeatSpin3DFromBeats(beatPosition, intensity, 0.16, 1, tiltDeg, speedScale)
  const spinC = sync ? spinA : makeBeatSpin3DFromBeats(beatPosition, intensity, 0.32, -1, tiltDeg, speedScale)
  const wobblePhase = ((beatPosition % 2) + 2) % 2 * Math.PI

  return {
    ...frame,
    boxA: { ...frame.boxA, rotateXDeg: spinA.rotateXDeg, rotateYDeg: spinA.rotateYDeg },
    boxB: { ...frame.boxB, rotateXDeg: spinB.rotateXDeg, rotateYDeg: spinB.rotateYDeg },
    boxC: { ...frame.boxC, rotateXDeg: spinC.rotateXDeg, rotateYDeg: spinC.rotateYDeg },
    text: {
      ...frame.text,
      rotateXDeg: Math.sin(wobblePhase) * tiltDeg * 0.75,
      rotateYDeg: Math.cos(wobblePhase * 0.5) * Math.min(16, tiltDeg * 1.1 + 6),
    },
  }
}

export function sampleJellyFrame(
  elapsedSec: number,
  intensity: JellyIntensity,
  live?: AudioLiveMetrics,
  options?: JellyOptions,
): JellyFrame {
  const safeElapsed = Number.isFinite(elapsedSec) && elapsedSec >= 0 ? elapsedSec : 0
  const gain = INTENSITY_GAIN[intensity]

  // Adaptive custom-song mode: continuous beat-phase spin avoids jumps when live BPM refines
  if (live && live.beatAgeSec !== undefined && live.beatDurationSec !== undefined) {
    const beatDur = Math.max(0.28, Math.min(0.95, live.beatDurationSec))
    const beatAge = Math.max(0, live.beatAgeSec)
    const beatIndex = live.beatIndex ?? Math.floor(safeElapsed / beatDur)
    const bassEnergy = 0.48 + Math.min(1, Math.max(0, live.bass)) * 1.35
    const boxA = makeAdaptiveBoxPose(beatAge, beatDur, gain, bassEnergy, beatIndex, 0)
    const boxB = makeAdaptiveBoxPose(beatAge, beatDur, gain, bassEnergy, beatIndex, 0.055)
    const boxC = makeAdaptiveBoxPose(beatAge, beatDur, gain, bassEnergy, beatIndex, 0.11)
    const text = makeAdaptiveTextPose(beatAge, beatDur, gain, live.vocal, beatIndex)
    const beatProgress = ((beatAge % beatDur) + beatDur) % beatDur / beatDur
    const stepIndex = (beatIndex * 2 + (beatProgress >= 0.5 ? 1 : 0)) % TOTAL_STEPS
    const base = { stepIndex, beatProgress, chorus: live.bass > 0.65, boxA, boxB, boxC, text }
    return options?.spin ? applySpin3D(base, beatIndex + beatProgress, intensity, options) : base
  }

  const phaseAligned = live ? Math.max(0, safeElapsed - BEAT_PHASE_SEC) : safeElapsed
  const loopPos = phaseAligned % LOOP_SECONDS
  const stepIndex = Math.floor(loopPos / STEP_SECONDS) % TOTAL_STEPS
  const beatDur = STEP_SECONDS * STEPS_PER_BEAT
  const beatIndex = Math.floor(loopPos / beatDur)
  const beatProgress = (loopPos % beatDur) / beatDur
  const step = MELODY_SCORE[stepIndex]
  const bassBoost = live ? 0.45 + Math.min(1, Math.max(0, live.bass)) * 1.15 : 1.0
  const vocalBoost = live ? 0.55 + Math.min(1, Math.max(0, live.vocal)) * 1.15 : 1.0
  const energy = step.energy * bassBoost

  const boxA = makeBoxPose(loopPos, gain, energy, beatIndex, 0)
  const boxB = makeBoxPose(loopPos, gain, energy, beatIndex, 0.055)
  const boxC = makeBoxPose(loopPos, gain, energy, beatIndex, 0.11)
  const text = makeTextPose(phaseAligned, gain * vocalBoost)
  const base = { stepIndex, beatProgress, chorus: stepIndex >= 64, boxA, boxB, boxC, text }

  return options?.spin ? applySpin3D(base, phaseAligned / beatDur, intensity, options) : base
}
