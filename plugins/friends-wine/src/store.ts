import { defineStore } from "@orahako/sdk"
import type { JellyIntensity } from "./melody"
import { BUILTIN_TRACK_ID } from "./track-library"

export interface FriendsWineSettings {
  readonly enabled: boolean
  readonly soundEnabled: boolean
  readonly spinEnabled: boolean
  readonly spinSync: boolean
  readonly spinTilt: number
  readonly spinSpeed: number
  readonly activeTrackId: string
  readonly intensity: JellyIntensity
  readonly volume: number
  readonly showHeaderToggle: boolean
}

export const defaultFriendsWineSettings: FriendsWineSettings = {
  enabled: true,
  soundEnabled: false,
  spinEnabled: false,
  spinSync: true,
  spinTilt: 8,
  spinSpeed: 100,
  activeTrackId: BUILTIN_TRACK_ID,
  intensity: "classic",
  volume: 55,
  showHeaderToggle: true,
}

export const friendsWineStore = defineStore({
  init: (): FriendsWineSettings => ({ ...defaultFriendsWineSettings }),
  persist: { key: "preferences", mode: "local" },
  actions: {
    setEnabled: ({ set }, enabled: boolean) => set((state) => ({ ...state, enabled })),
    toggleEnabled: ({ set }) => set((state) => ({ ...state, enabled: !state.enabled })),
    setSoundEnabled: ({ set }, soundEnabled: boolean) => set((state) => ({ ...state, soundEnabled })),
    toggleSound: ({ set }) => set((state) => ({ ...state, soundEnabled: !state.soundEnabled })),
    setSpinEnabled: ({ set }, spinEnabled: boolean) => set((state) => ({ ...state, spinEnabled })),
    toggleSpin: ({ set }) => set((state) => ({ ...state, spinEnabled: !state.spinEnabled })),
    setSpinSync: ({ set }, spinSync: boolean) => set((state) => ({ ...state, spinSync })),
    setSpinTilt: ({ set }, spinTilt: number) =>
      set((state) => ({ ...state, spinTilt: Math.max(0, Math.min(24, Math.round(spinTilt))) })),
    setSpinSpeed: ({ set }, spinSpeed: number) =>
      set((state) => ({ ...state, spinSpeed: Math.max(50, Math.min(200, Math.round(spinSpeed))) })),
    setActiveTrackId: ({ set }, activeTrackId: string) =>
      set((state) => ({ ...state, activeTrackId: activeTrackId || BUILTIN_TRACK_ID })),
    setIntensity: ({ set }, intensity: JellyIntensity) => set((state) => ({ ...state, intensity })),
    setVolume: ({ set }, volume: number) => set((state) => ({ ...state, volume: Math.max(0, Math.min(100, Math.round(volume))) })),
    setShowHeaderToggle: ({ set }, showHeaderToggle: boolean) => set((state) => ({ ...state, showHeaderToggle })),
    reset: ({ reset }) => reset(),
  },
})
