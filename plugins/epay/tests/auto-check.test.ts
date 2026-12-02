import { beforeEach, describe, expect, it, vi } from "vitest"
import { setImmediate as flush } from "node:timers/promises"
import {
  defineSchoolProvider,
  type CasSlice,
  type ProviderRuntimeSnapshot,
  type SessionSnapshot,
} from "@orahako/academic-sdk"
import { createObservableSource, type MutableObservableSource, type PluginKeyValueStorage } from "@orahako/sdk"
import { createEpayAutoChecker, type EpayAutoChecker } from "../src/auto-check"
import {
  createEpayReminderStores, epaySettingsStore, MIN_EPAY_CHECK_INTERVAL_MS, type EpaySettingsStoreInstance,
} from "../src/store"
import type { EpayRecord } from "../src/types"

function makeRecord(amountN: number, id = "1"): EpayRecord {
  return {
    id,
    payName: "学费",
    chargeYear: "2026",
    currencyTypeShow: "人民币",
    amountN,
    amount: amountN.toFixed(2),
    payAmount: "0.00",
    refundAmount: "0.00",
    status: "1",
    expired: "0",
    startTime: "2026-09-01",
    overTime: "",
  }
}

const cas: CasSlice = {
  acquireServiceTicket: async (url) => ({ ticket: "test-ticket", redirectUrl: `${url}?ticket=test-ticket` }),
}
const school = defineSchoolProvider({
  id: "ysu", name: "燕山大学", timeZone: "Asia/Shanghai", slices: { cas },
  async initialize() {}, async reset() {}, async logout() {}, async dispose() {}, async relogin() { return true },
})
const readyProvider: ProviderRuntimeSnapshot = {
  provider: school, status: "ready", schoolId: "ysu", generation: 1, error: null,
}
const signedIn: SessionSnapshot = {
  activeSchoolId: "ysu", username: "student-a", credential: "session-a", isAuthenticated: true,
  hasHydrated: true, sessionExpired: false, artifacts: {},
}

describe("automatic unpaid-fee checks", () => {
  const fetchPending = vi.fn<(cas: CasSlice) => Promise<EpayRecord[]>>()
  const onUnpaid = vi.fn()
  let session: MutableObservableSource<SessionSnapshot>
  let provider: MutableObservableSource<ProviderRuntimeSnapshot>
  let store: EpaySettingsStoreInstance
  let checker: EpayAutoChecker
  let foreground: boolean
  let now: number

  beforeEach(() => {
    vi.resetAllMocks()
    now = 1_760_000_000_000
    foreground = true
    session = createObservableSource(signedIn)
    provider = createObservableSource(readyProvider)
    const { settings, cooldowns } = createEpayReminderStores(undefined, false, () => now)
    store = settings
    checker = createEpayAutoChecker({
      session, provider, store, cooldowns, client: { fetchPending, reset() {} }, onUnpaid,
      isForeground: () => foreground,
    })
  })

  async function resume() {
    foreground = false
    await checker.sync()
    foreground = true
    await checker.sync()
  }

  it("deduplicates a fresh check and throttles subsequent foreground checks for three hours", async () => {
    const pending = Promise.withResolvers<EpayRecord[]>()
    fetchPending.mockReturnValueOnce(pending.promise)
    const first = checker.sync()
    session.set({ ...signedIn, artifacts: { irrelevant: "changed" } })
    await checker.sync()
    pending.resolve([makeRecord(0.1), makeRecord(0.2, "2")])
    await first

    expect(onUnpaid).toHaveBeenCalledExactlyOnceWith({ count: 2, total: 0.3 })
    expect(fetchPending).toHaveBeenCalledExactlyOnceWith(cas)
    now += MIN_EPAY_CHECK_INTERVAL_MS - 1
    await resume()
    expect(fetchPending).toHaveBeenCalledTimes(1)

    now += 1
    fetchPending.mockResolvedValueOnce([makeRecord(800)])
    await resume()
    expect(onUnpaid).toHaveBeenLastCalledWith({ count: 1, total: 800 })
  })

  it("consumes the interval only after a successful authoritative result, including an empty list", async () => {
    fetchPending.mockRejectedValueOnce(new Error("incomplete pending page"))
    await checker.sync()
    fetchPending.mockResolvedValueOnce([])
    await resume()
    await resume()

    expect(fetchPending).toHaveBeenCalledTimes(2)
    expect(onUnpaid).not.toHaveBeenCalled()
  })

  it("keeps the cooldown for each account only within the active plugin instance", async () => {
    fetchPending.mockResolvedValue([makeRecord(300)])
    await checker.sync()
    session.set({ ...signedIn, username: "student-b", credential: "session-b" })
    await checker.sync()
    session.set(signedIn)
    await checker.sync()

    expect(fetchPending).toHaveBeenCalledTimes(2)
    expect(onUnpaid).toHaveBeenCalledTimes(2)
  })

  it("waits for exact readiness and respects the opt-out", async () => {
    store.actions.setNotifyEnabled(false)
    await checker.sync()
    session.set({ ...signedIn, hasHydrated: false })
    store.actions.setNotifyEnabled(true)
    await checker.sync()
    provider.set({ ...readyProvider, status: "initializing" })
    session.set(signedIn)
    await checker.sync()
    session.set({ ...signedIn, sessionExpired: true })
    await checker.sync()
    provider.set(readyProvider)
    await checker.sync()
    expect(fetchPending).not.toHaveBeenCalled()

    fetchPending.mockResolvedValueOnce([makeRecord(50)])
    session.set(signedIn)
    await checker.sync()
    expect(onUnpaid).toHaveBeenCalledExactlyOnceWith({ count: 1, total: 50 })
  })

  it.each([
    "account switch", "expired session", "provider replacement", "suspension", "opt-out",
  ])("discards a request interrupted by %s even when the original state returns", async (interruption) => {
    const pending = Promise.withResolvers<EpayRecord[]>()
    fetchPending.mockReturnValueOnce(pending.promise)
    const stale = checker.sync()

    switch (interruption) {
      case "account switch":
        session.set({ ...signedIn, username: "student-b", credential: "session-b" })
        fetchPending.mockRejectedValueOnce(new Error("unavailable"))
        break
      case "expired session":
        session.set({ ...signedIn, sessionExpired: true })
        break
      case "provider replacement":
        provider.set({ ...readyProvider, status: "initializing", generation: 2 })
        break
      case "suspension":
        foreground = false
        break
      case "opt-out":
        store.actions.setNotifyEnabled(false)
        break
    }
    await checker.sync()
    session.set(signedIn)
    provider.set(readyProvider)
    foreground = true
    store.actions.setNotifyEnabled(true)
    fetchPending.mockResolvedValueOnce([makeRecord(50)])
    await checker.sync()
    pending.resolve([makeRecord(1200)])
    await stale

    expect(onUnpaid).toHaveBeenCalledExactlyOnceWith({ count: 1, total: 50 })
  })

  it("discards a result that finishes while hidden before the visibility callback runs", async () => {
    const pending = Promise.withResolvers<EpayRecord[]>()
    fetchPending.mockReturnValueOnce(pending.promise)
    const stale = checker.sync()
    foreground = false
    pending.resolve([makeRecord(1200)])
    await stale
    expect(onUnpaid).not.toHaveBeenCalled()

    fetchPending.mockResolvedValueOnce([makeRecord(50)])
    await resume()
    expect(onUnpaid).toHaveBeenCalledExactlyOnceWith({ count: 1, total: 50 })
  })
})

describe("reminder preference migration", () => {
  it.each([true, false])("rewrites old storage and keeps notifyEnabled=%s", async (notifyEnabled) => {
    const legacy = JSON.stringify({
      version: 1,
      state: { notifyEnabled, accountSettings: { "10000000": { lastCheckedAt: Date.now() } } },
    })
    let stored = legacy
    const backend: PluginKeyValueStorage = {
      getItem: async () => stored,
      setItem: async (_key, value) => { stored = value },
      removeItem: async () => { stored = "" },
    }
    const store = epaySettingsStore.create({ local: backend, secure: backend })

    await flush()
    expect(JSON.parse(stored)).toEqual({ version: 2, state: { notifyEnabled } })
    expect(store.source.getSnapshot().notifyEnabled).toBe(notifyEnabled)
    store.dispose()
  })
})
