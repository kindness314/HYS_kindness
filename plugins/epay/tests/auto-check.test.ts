import { beforeEach, describe, expect, it, vi } from "vitest"
import { setImmediate as flush } from "node:timers/promises"
import {
  defineSchoolProvider,
  type CasSlice,
  type ProviderRuntimeSnapshot,
  type SessionSnapshot,
} from "@orahako/academic-sdk"
import {
  createObservableSource,
  type MutableObservableSource,
  type PluginKeyValueStorage,
  type PluginStorageService,
} from "@orahako/sdk"
import { createEpayAutoChecker, type EpayAutoChecker } from "../src/auto-check"
import {
  createEpayReminderStores, MIN_EPAY_CHECK_INTERVAL_MS, type EpaySettingsStoreInstance,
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
    store.actions.setNotifyEnabled(true)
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

describe("Android reminder delivery during cooldown persistence", () => {
  const fetchPending = vi.fn<(cas: CasSlice) => Promise<EpayRecord[]>>()
  const onUnpaid = vi.fn()
  let session: MutableObservableSource<SessionSnapshot>
  let provider: MutableObservableSource<ProviderRuntimeSnapshot>
  let foreground: boolean
  let currentSession: SessionSnapshot
  let storage: PluginStorageService
  let firstWrite: PromiseWithResolvers<void>
  let now: number
  let nextAccount = 0

  beforeEach(() => {
    vi.resetAllMocks()
    currentSession = { ...signedIn, username: `delivery-student-${++nextAccount}` }
    session = createObservableSource(currentSession)
    provider = createObservableSource(readyProvider)
    foreground = true
    now = Date.now()
    firstWrite = Promise.withResolvers<void>()
    let gateFirstWrite = true
    const local = new Map<string, string>()
    const secure = new Map([["epay-settings", JSON.stringify({ version: 3, state: { notifyEnabled: true } })]])
    storage = {
      local: {
        getItem: async (key) => local.get(key) ?? null,
        setItem: async (key, value) => { local.set(key, value) },
        removeItem: async (key) => { local.delete(key) },
      },
      secure: {
        getItem: async (key) => secure.get(key) ?? null,
        async setItem(key, value) {
          if (key === "epay-shown-reminder-cooldowns" && gateFirstWrite) {
            gateFirstWrite = false
            await firstWrite.promise
          }
          secure.set(key, value)
        },
        removeItem: async (key) => { secure.delete(key) },
      },
    }
  })

  async function mount(
    createChecker = createEpayAutoChecker,
    createStores = createEpayReminderStores,
  ) {
    const { settings, cooldowns } = createStores({ local: { ...storage.local }, secure: { ...storage.secure } }, true, () => now, session)
    await flush()
    const checker = createChecker({
      session, provider, store: settings, cooldowns, client: { fetchPending, reset() {} }, onUnpaid,
      isForeground: () => foreground,
    })
    const unsubscribe = settings.hydrated.subscribe(() => { void checker.sync() })
    return {
      checker,
      settings,
      dispose() {
        unsubscribe()
        checker.dispose()
        settings.dispose()
      },
    }
  }

  async function enterBackground(checker: EpayAutoChecker) {
    foreground = false
    await checker.sync()
  }

  async function mountFreshBundle() {
    vi.resetModules()
    // Load a separate plugin bundle against new wrappers for the same host storage.
    const { createEpayAutoChecker: createChecker } = await import("../src/auto-check")
    const { createEpayReminderStores: createStores } = await import("../src/store")
    return mount(createChecker, createStores)
  }

  it("checks again in a new process when the previous process went hidden before delivery", async () => {
    const original = await mount()
    const result = Promise.withResolvers<EpayRecord[]>()
    fetchPending.mockReturnValueOnce(result.promise).mockResolvedValueOnce([makeRecord(50)])
    const first = original.checker.sync()
    result.resolve([makeRecord(1200)])
    await Promise.resolve()
    await enterBackground(original.checker)
    firstWrite.resolve()
    await first
    expect(onUnpaid).not.toHaveBeenCalled()
    original.dispose()

    // A new process keeps secure storage but loses the session source and its delivery state.
    session = createObservableSource(currentSession)
    foreground = true
    const replacement = await mountFreshBundle()
    await replacement.checker.sync()

    expect(onUnpaid).toHaveBeenCalledExactlyOnceWith({ count: 1, total: 50 })
    expect(fetchPending).toHaveBeenCalledTimes(2)
    replacement.dispose()
  })

  it("shows the reminder before writing the cooldown and does not replay it on resume", async () => {
    const writeCooldown = vi.spyOn(storage.secure, "setItem")
    const { checker, dispose } = await mount()
    fetchPending.mockResolvedValue([makeRecord(1200)])
    const first = checker.sync()
    await flush()
    expect(onUnpaid).toHaveBeenCalledExactlyOnceWith({ count: 1, total: 1200 })
    expect(onUnpaid).toHaveBeenCalledBefore(writeCooldown)
    await enterBackground(checker)

    firstWrite.resolve()
    await first
    foreground = true
    await checker.sync()

    expect(onUnpaid).toHaveBeenCalledTimes(1)
    expect(fetchPending).toHaveBeenCalledTimes(1)
    dispose()
  })

  it("delivers once when visibility returns before the original claim runs", async () => {
    const { checker, dispose } = await mount()
    const result = Promise.withResolvers<EpayRecord[]>()
    fetchPending.mockReturnValueOnce(result.promise)
    const first = checker.sync()
    result.resolve([makeRecord(1200)])
    await Promise.resolve()
    void enterBackground(checker)
    foreground = true
    const resumed = checker.sync()

    firstWrite.resolve()
    await Promise.all([first, resumed])
    expect(onUnpaid).toHaveBeenCalledExactlyOnceWith({ count: 1, total: 1200 })
    expect(fetchPending).toHaveBeenCalledTimes(1)
    dispose()
  })

  it("delivers on resume when visibility changed before its callback ran", async () => {
    const { checker, dispose } = await mount()
    const result = Promise.withResolvers<EpayRecord[]>()
    fetchPending.mockReturnValueOnce(result.promise)
    const first = checker.sync()
    result.resolve([makeRecord(1200)])
    await Promise.resolve()
    foreground = false
    firstWrite.resolve()
    await first
    expect(onUnpaid).not.toHaveBeenCalled()

    now += MIN_EPAY_CHECK_INTERVAL_MS - 1
    foreground = true
    await checker.sync()
    expect(onUnpaid).toHaveBeenCalledExactlyOnceWith({ count: 1, total: 1200 })
    expect(fetchPending).toHaveBeenCalledTimes(1)
    dispose()
  })

  it.each(["unpaid fees", "no unpaid fees"])("checks again after three hours with %s queued", async (fees) => {
    const { checker, dispose } = await mount()
    const result = Promise.withResolvers<EpayRecord[]>()
    fetchPending.mockReturnValueOnce(result.promise).mockResolvedValueOnce([makeRecord(50)])
    const first = checker.sync()
    result.resolve(fees === "unpaid fees" ? [makeRecord(1200)] : [])
    await Promise.resolve()
    await enterBackground(checker)
    await first

    now += MIN_EPAY_CHECK_INTERVAL_MS
    foreground = true
    const resumed = checker.sync()
    firstWrite.resolve()
    await resumed

    expect(onUnpaid).toHaveBeenCalledExactlyOnceWith({ count: 1, total: 50 })
    expect(fetchPending).toHaveBeenCalledTimes(2)
    dispose()
  })

  it.each([
    "opt-out", "account switch", "credential change", "provider generation change",
  ])("discards pending delivery on %s while hidden", async (change) => {
    const { checker, settings, dispose } = await mount()
    const result = Promise.withResolvers<EpayRecord[]>()
    fetchPending.mockResolvedValue([]).mockReturnValueOnce(result.promise)
    const first = checker.sync()
    result.resolve([makeRecord(1200)])
    await Promise.resolve()
    await enterBackground(checker)

    if (change === "opt-out") {
      await settings.actions.setNotifyEnabled(false)
      await checker.sync()
      await settings.actions.setNotifyEnabled(true)
    } else if (change === "account switch") {
      session.set({ ...signedIn, username: "student-b" })
      await checker.sync()
      session.set(currentSession)
    } else if (change === "credential change") {
      session.set({ ...currentSession, credential: "renewed-test-credential" })
      await checker.sync()
      session.set(currentSession)
    } else {
      provider.set({ ...readyProvider, generation: 2 })
      await checker.sync()
    }
    foreground = true
    const resumed = checker.sync()
    firstWrite.resolve()
    await Promise.all([first, resumed])

    expect(onUnpaid).not.toHaveBeenCalled()
    expect(fetchPending).toHaveBeenCalledTimes(2)
    dispose()
  })

  it("delivers only the newly active account's fees when the account changes before the claim", async () => {
    const { checker, dispose } = await mount()
    const result = Promise.withResolvers<EpayRecord[]>()
    fetchPending.mockReturnValueOnce(result.promise).mockResolvedValueOnce([makeRecord(50)])
    const oldAccount = checker.sync()
    result.resolve([makeRecord(1200)])
    await Promise.resolve()

    session.set({ ...currentSession, username: `${currentSession.username}-next` })
    const nextAccount = checker.sync()
    firstWrite.resolve()
    await Promise.all([oldAccount, nextAccount])

    expect(onUnpaid).toHaveBeenCalledExactlyOnceWith({ count: 1, total: 50 })
    expect(fetchPending).toHaveBeenCalledTimes(2)
    dispose()
  })

  it("suppresses delivery immediately when saving an opt-out fails", async () => {
    vi.spyOn(storage.secure, "setItem").mockRejectedValueOnce(new Error("secure storage unavailable"))
    const { checker, settings, dispose } = await mount()
    const result = Promise.withResolvers<EpayRecord[]>()
    fetchPending.mockReturnValueOnce(result.promise)
    const first = checker.sync()
    result.resolve([makeRecord(1200)])
    await Promise.resolve()
    await settings.actions.setNotifyEnabled(false)
    await checker.sync()
    firstWrite.resolve()
    await first

    expect(onUnpaid).not.toHaveBeenCalled()
    expect(fetchPending).toHaveBeenCalledTimes(1)
    dispose()
  })

  it("checks again after opting out and back in with undelivered fees", async () => {
    const { checker, settings, dispose } = await mount()
    const result = Promise.withResolvers<EpayRecord[]>()
    fetchPending.mockReturnValueOnce(result.promise).mockResolvedValueOnce([])
    const first = checker.sync()
    result.resolve([makeRecord(1200)])
    await Promise.resolve()
    await enterBackground(checker)
    firstWrite.resolve()
    await first

    await settings.actions.setNotifyEnabled(false)
    await checker.sync()
    await settings.actions.setNotifyEnabled(true)
    foreground = true
    await checker.sync()

    expect(onUnpaid).not.toHaveBeenCalled()
    expect(fetchPending).toHaveBeenCalledTimes(2)
    dispose()
  })

  it("discards the undisplayed result and checks again after a bundle reload", async () => {
    const original = await mount()
    const result = Promise.withResolvers<EpayRecord[]>()
    fetchPending.mockReturnValueOnce(result.promise).mockResolvedValueOnce([makeRecord(50)])
    const first = original.checker.sync()
    result.resolve([makeRecord(1200)])
    await Promise.resolve()
    await enterBackground(original.checker)
    original.dispose()
    await first
    expect(onUnpaid).not.toHaveBeenCalled()

    foreground = true
    const replacement = await mountFreshBundle()
    const resumed = replacement.checker.sync()
    firstWrite.resolve()
    await resumed
    expect(onUnpaid).toHaveBeenCalledExactlyOnceWith({ count: 1, total: 50 })
    expect(fetchPending).toHaveBeenCalledTimes(2)

    await enterBackground(replacement.checker)
    foreground = true
    await replacement.checker.sync()
    session = createObservableSource(currentSession)
    const next = await mountFreshBundle()
    await next.checker.sync()
    expect(onUnpaid).toHaveBeenCalledTimes(1)
    expect(fetchPending).toHaveBeenCalledTimes(2)
    next.dispose()
    replacement.dispose()
  })

  it("shows only one reminder when two ready bundles query independently", async () => {
    const original = await mount()
    const replacement = await mountFreshBundle()
    const result = Promise.withResolvers<EpayRecord[]>()
    fetchPending.mockReturnValue(result.promise)
    const first = original.checker.sync()
    const second = replacement.checker.sync()
    result.resolve([makeRecord(1200)])
    await flush()
    await enterBackground(replacement.checker)
    foreground = true
    await replacement.checker.sync()
    firstWrite.resolve()
    await Promise.all([first, second])

    expect(onUnpaid).toHaveBeenCalledExactlyOnceWith({ count: 1, total: 1200 })
    expect(fetchPending).toHaveBeenCalledTimes(2)
    replacement.dispose()
    original.dispose()
  })

  it.each([false, true])("handles a failed cooldown write on resume (expired: %s)", async (expired) => {
    const { checker, dispose } = await mount()
    fetchPending.mockResolvedValueOnce([makeRecord(1200)]).mockResolvedValueOnce([makeRecord(50)])
    const first = checker.sync()
    await flush()
    await enterBackground(checker)
    foreground = true
    const resumed = checker.sync()
    firstWrite.reject(new Error("secure storage unavailable"))
    await Promise.all([first, resumed])
    expect(onUnpaid).toHaveBeenCalledExactlyOnceWith({ count: 1, total: 1200 })

    now += expired ? MIN_EPAY_CHECK_INTERVAL_MS : MIN_EPAY_CHECK_INTERVAL_MS - 1
    await enterBackground(checker)
    foreground = true
    await checker.sync()
    await enterBackground(checker)
    foreground = true
    await checker.sync()
    expect(onUnpaid).toHaveBeenCalledTimes(expired ? 2 : 1)
    expect(onUnpaid).toHaveBeenLastCalledWith({ count: 1, total: expired ? 50 : 1200 })
    expect(fetchPending).toHaveBeenCalledTimes(expired ? 2 : 1)
    if (!expired) {
      // A process replacement now sees the result of the retried secure write.
      session = createObservableSource(currentSession)
      const replacement = await mountFreshBundle()
      await replacement.checker.sync()
      expect(fetchPending).toHaveBeenCalledTimes(1)
      now += 1
      await enterBackground(replacement.checker)
      foreground = true
      await replacement.checker.sync()
      expect(fetchPending).toHaveBeenCalledTimes(2)
      expect(onUnpaid).toHaveBeenLastCalledWith({ count: 1, total: 50 })
      replacement.dispose()
    }
    dispose()
  })
})

describe("reminder preference migration", () => {
  it.each([true, false])("migrates legacy notifyEnabled=%s to a fresh opt-in", async (notifyEnabled) => {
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
    const { settings: store } = createEpayReminderStores({ local: backend, secure: backend })

    await flush()
    expect(JSON.parse(stored)).toEqual({ version: 3, state: { notifyEnabled: false } })
    expect(store.source.getSnapshot().notifyEnabled).toBe(false)
    store.dispose()
  })
})
