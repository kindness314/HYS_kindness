import { describe, expect, it } from "vitest"
import { AdaptiveBeatTracker } from "../src/audio"
import {
  LOOP_SECONDS,
  MELODY_SCORE,
  midiToFrequency,
  sampleJellyFrame,
  STEP_SECONDS,
  TOTAL_STEPS,
} from "../src/melody"
import { defaultFriendsWineSettings } from "../src/store"
import { BUILTIN_TRACK_ID, deriveTrackNameFromUrl, formatTrackSize, sanitizeTrackName } from "../src/track-library"

describe("friends-wine melody & jelly physics", () => {
  it("defaults to bounce enabled with melody sound & spin OFF on built-in track", () => {
    expect(defaultFriendsWineSettings.enabled).toBe(true)
    expect(defaultFriendsWineSettings.soundEnabled).toBe(false)
    expect(defaultFriendsWineSettings.spinEnabled).toBe(false)
    expect(defaultFriendsWineSettings.activeTrackId).toBe(BUILTIN_TRACK_ID)
    expect(defaultFriendsWineSettings.intensity).toBe("classic")
  })

  it("defines a complete 128-step hook + verse + chorus arrangement", () => {
    expect(MELODY_SCORE).toHaveLength(TOTAL_STEPS)
    expect(MELODY_SCORE[0].energy).toBeGreaterThan(1)
    expect(MELODY_SCORE[32].energy).toBe(1)
    expect(MELODY_SCORE[64].energy).toBeGreaterThan(MELODY_SCORE[0].energy)
    expect(MELODY_SCORE.some((step) => step.slide)).toBe(true)
    expect(midiToFrequency(69)).toBeCloseTo(440, 4)
    expect(midiToFrequency(60)).toBeCloseTo(261.6256, 2)
  })

  it("squashes wide and short on beat impact and staggers adjacent boxes", () => {
    const impactA = sampleJellyFrame(0, "classic")
    const impactB = sampleJellyFrame(0.055, "classic")
    const impactC = sampleJellyFrame(0.11, "classic")
    expect(impactA.boxA.scaleX).toBeGreaterThan(1.03)
    expect(impactA.boxA.scaleY).toBeLessThan(0.96)
    expect(impactB.boxB.scaleX).toBeGreaterThan(1.03)
    expect(impactC.boxC.scaleX).toBeGreaterThan(1.03)
    expect(impactA.boxA.scaleX).not.toBeCloseTo(impactA.boxB.scaleX, 2)
    expect(impactB.boxB.scaleX).not.toBeCloseTo(impactB.boxC.scaleX, 2)
  })

  it("boosts bounce amplitude during chorus and scales with intensity presets", () => {
    const verseImpact = sampleJellyFrame(32 * STEP_SECONDS, "classic")
    const chorusImpact = sampleJellyFrame(64 * STEP_SECONDS, "classic")
    expect(chorusImpact.chorus).toBe(true)
    expect(chorusImpact.boxA.scaleX - 1).toBeGreaterThan(verseImpact.boxA.scaleX - 1)

    const soft = sampleJellyFrame(32 * STEP_SECONDS, "soft")
    const party = sampleJellyFrame(32 * STEP_SECONDS, "party")
    expect(soft.boxA.scaleX - 1).toBeLessThan(verseImpact.boxA.scaleX - 1)
    expect(party.boxA.scaleX - 1).toBeGreaterThan(verseImpact.boxA.scaleX - 1)
  })

  it("drives melody-reactive text bounce on active notes and loops seamlessly", () => {
    const atNote = sampleJellyFrame(0.03, "classic")
    expect(atNote.text.scaleX).not.toBe(1)
    expect(atNote.text.translateY).toBeLessThanOrEqual(0)

    const loopStart = sampleJellyFrame(0.05, "classic")
    const nextLoop = sampleJellyFrame(LOOP_SECONDS + 0.05, "classic")
    expect(nextLoop.boxA.scaleX).toBeCloseTo(loopStart.boxA.scaleX, 4)
    expect(nextLoop.text.scaleY).toBeCloseTo(loopStart.text.scaleY, 4)
  })

  it("amplifies box squash and text bounce with live bass and vocal metrics", () => {
    const quiet = sampleJellyFrame(0.2077, "classic", { bass: 0.05, vocal: 0.05 })
    const loud = sampleJellyFrame(0.2077, "classic", { bass: 0.95, vocal: 0.95 })
    expect(loud.boxA.scaleX - 1).toBeGreaterThan(quiet.boxA.scaleX - 1)
    expect(Math.abs(loud.text.scaleX - 1)).toBeGreaterThanOrEqual(Math.abs(quiet.text.scaleX - 1))
  })

  it("supports optional 3D perspective X/Y-axis spin with synced default and adjustable tilt/stagger", () => {
    const steady = sampleJellyFrame(0.6, "classic", undefined, { spin: false })
    const synced = sampleJellyFrame(0.6, "classic", undefined, { spin: true, spinSync: true, spinTiltDeg: 8 })
    const staggered = sampleJellyFrame(0.6, "classic", undefined, { spin: true, spinSync: false, spinTiltDeg: 16 })
    const flatTilt = sampleJellyFrame(0.6, "classic", undefined, { spin: true, spinSync: true, spinTiltDeg: 0 })

    expect(steady.boxA.rotateYDeg).toBe(0)
    expect(steady.boxA.rotateXDeg).toBe(0)
    expect(Math.abs(synced.boxA.rotateDeg)).toBeLessThan(5)
    expect(synced.boxA.rotateYDeg).toBeGreaterThan(20)
    expect(synced.boxB.rotateYDeg).toBeCloseTo(synced.boxA.rotateYDeg, 4)
    expect(synced.boxC.rotateYDeg).toBeCloseTo(synced.boxA.rotateYDeg, 4)
    expect(staggered.boxC.rotateYDeg).toBeLessThan(-20)
    expect(Math.abs(flatTilt.boxA.rotateXDeg)).toBeCloseTo(0, 4)
    expect(Math.abs(staggered.boxA.rotateXDeg)).toBeGreaterThan(Math.abs(synced.boxA.rotateXDeg))
  })

  it("adapts kick onset detection and tempo lock to arbitrary custom song BPMs", () => {
    const tracker = new AdaptiveBeatTracker()
    // Simulate a 150 BPM custom song (beat every 0.40s)
    let latest = tracker.sample(0, 0.1, 0.2)
    for (let beat = 0; beat < 8; beat++) {
      const tBeat = beat * 0.4
      latest = tracker.sample(tBeat, 0.85, 0.5)
      latest = tracker.sample(tBeat + 0.12, 0.12, 0.35)
      latest = tracker.sample(tBeat + 0.25, 0.1, 0.2)
    }
    expect(latest.beatDurationSec).toBeDefined()
    expect(latest.beatDurationSec!).toBeGreaterThan(0.35)
    expect(latest.beatDurationSec!).toBeLessThan(0.45)

    const adaptiveFrame = sampleJellyFrame(2.8, "classic", {
      bass: 0.9,
      vocal: 0.8,
      beatAgeSec: 0,
      beatDurationSec: 0.4,
      beatIndex: 7,
    })
    expect(adaptiveFrame.boxA.scaleX).toBeGreaterThan(1.05)
    expect(adaptiveFrame.boxA.scaleY).toBeLessThan(0.94)
  })

  it("sanitizes custom track names and formats file sizes cleanly", () => {
    expect(sanitizeTrackName("  my-song.mp3  ")).toBe("my-song")
    expect(deriveTrackNameFromUrl("https://cdn.example.com/audio/hello%20world.m4a")).toBe("hello world")
    expect(formatTrackSize(2.5 * 1024 * 1024)).toBe("2.5 MB")
    expect(formatTrackSize(128 * 1024)).toBe("128 KB")
  })
})
