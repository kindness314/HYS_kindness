import { setImmediate as flush } from "node:timers/promises"
import { afterEach, describe, expect, it, vi } from "vitest"
import { defineSchoolProvider, type ProviderRuntimeSnapshot, type SessionSnapshot } from "@orahako/academic-sdk"
import {
  createObservableSource, createTranslator, SimpleCookieJar,
  type HttpRequest, type PluginKeyValueStorage, type PluginStorageService,
} from "@orahako/sdk"
import { toast } from "sonner"
import { epayPlugin } from "../src"
import { MIN_EPAY_CHECK_INTERVAL_MS } from "../src/store"

const school = defineSchoolProvider({
  id: "ysu", name: "燕山大学", timeZone: "Asia/Shanghai",
  slices: { cas: { acquireServiceTicket: async (url) => ({ ticket: "test-ticket", redirectUrl: `${url}?ticket=test-ticket` }) } },
  async initialize() {}, async reset() {}, async logout() {}, async dispose() {}, async relogin() { return true },
})
const ready: ProviderRuntimeSnapshot = { provider: school, schoolId: "ysu", status: "ready", generation: 1, error: null }
const signedIn: SessionSnapshot = {
  activeSchoolId: "ysu", username: "10000000", credential: "mock-ticket", isAuthenticated: true,
  hasHydrated: true, sessionExpired: false, artifacts: {},
}
const unpaid = `var cfg = { D: { queryResult: { names: { id: 1, payName: 2, amountN: 3, status: 4, expired: 5, overTime: 6 }, rows: [["fee-1", "学费", 50, "1", "0", ""]] } } };`
const empty = `var cfg = { D: { queryResult: { names: { id: 1, payName: 2, amountN: 3, status: 4, expired: 5, overTime: 6 }, rows: [] } } };`

class TestDocument extends EventTarget {
  visibilityState: DocumentVisibilityState = "visible"

  setVisibility(next: DocumentVisibilityState) {
    this.visibilityState = next
    this.dispatchEvent(new Event("visibilitychange"))
  }
}

function memoryBackend(initial: Record<string, string> = {}): PluginKeyValueStorage {
  const data = new Map(Object.entries(initial))
  return {
    getItem: async (key) => data.get(key) ?? null,
    setItem: async (key, value) => { data.set(key, value) },
    removeItem: async (key) => { data.delete(key) },
  }
}

async function mount({
  session = signedIn,
  provider = ready,
  pending = () => Promise.resolve(unpaid),
  stored = Promise.resolve<string | null>(null),
  locale = "zh",
  backends,
}: {
  session?: SessionSnapshot
  provider?: ProviderRuntimeSnapshot
  pending?: () => Promise<string>
  stored?: Promise<string | null>
  locale?: "zh" | "en"
  backends?: PluginStorageService
} = {}) {
  const cleanups: (() => void)[] = []
  const sessionState = createObservableSource(session)
  const providerState = createObservableSource(provider)
  const showToast = vi.spyOn(toast, "warning").mockImplementation(() => "test-toast")
  const fetchWithJar = vi.fn(async (_jar, request: HttpRequest) => {
    const url = new URL(request.url)
    const html = url.searchParams.has("ticket") ? "" : url.pathname === "/pay/index.html" ? await pending() : unpaid
    return {
      status: 200,
      url: request.url,
      headers: {},
      text: async () => html,
      arrayBuffer: async () => new TextEncoder().encode(html).buffer,
    }
  })
  const storage = {
    getItem: vi.fn(() => stored),
    setItem: vi.fn(async (_key: string, _value: string) => {}),
    removeItem: async () => {},
  }
  const refresh = vi.fn(async () => ({ pending: { data: { records: [], unpaid: [] }, error: null } }))
  const context = {
    ui: { registerPage() {}, registerNavigation() {} },
    slots: { inject() {} },
    router: {},
    i18n: { register() {}, translator: (dictionary: Parameters<typeof createTranslator>[0]) => createTranslator(dictionary, () => locale) },
    storage: backends ?? { local: storage, secure: memoryBackend() },
    provider: { state: providerState, getSnapshot: providerState.getSnapshot },
    session: {
      state: sessionState, getSnapshot: sessionState.getSnapshot, subscribe: sessionState.subscribe,
      createCookieJar: () => new SimpleCookieJar(), fetchWithJar,
    },
    query: { registerPolicy: () => () => {}, source: () => ({ getSnapshot: () => ({ refresh }) }) },
    effect(register: () => () => void) { cleanups.push(register()) },
  }
  await epayPlugin.apply(context as unknown as Parameters<typeof epayPlugin.apply>[0], {})
  return {
    refresh, sessionState, providerState, showToast, storage,
    requestedPaths: () => fetchWithJar.mock.calls.map(([, request]) => new URL(request.url).pathname),
    dispose: () => { for (const cleanup of cleanups.splice(0).reverse()) cleanup() },
  }
}

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe("production unpaid-fee reminder", () => {
  it("waits for both readiness sources and uses a new pending-only read even when history exists", async () => {
    vi.stubGlobal("document", new TestDocument())
    vi.stubGlobal("window", {})
    const first = Promise.withResolvers<string>()
    const pending = vi.fn(() => Promise.resolve(unpaid)).mockReturnValueOnce(first.promise)
    const app = await mount({
      session: { ...signedIn, hasHydrated: false }, provider: { ...ready, status: "initializing" }, pending,
    })
    app.providerState.set(ready)
    await flush()
    expect(app.requestedPaths()).toEqual([])
    app.sessionState.set(signedIn)
    app.sessionState.set({ ...signedIn, artifacts: { irrelevant: "changed" } })
    await flush()
    expect(app.requestedPaths()).toEqual(["/pay/allPay.html", "/pay/index.html"])
    expect(app.refresh).not.toHaveBeenCalled()
    first.resolve(unpaid)
    await flush()
    expect(app.showToast).toHaveBeenCalledExactlyOnceWith(expect.stringContaining("50.00"))
    expect(app.storage.setItem).not.toHaveBeenCalled()
    app.dispose()
  })

  it("checks again on Web foreground after a failed pending response and detaches on disposal", async () => {
    const document = new TestDocument()
    vi.stubGlobal("document", document)
    vi.stubGlobal("window", {})
    const pending = vi.fn(() => Promise.resolve(unpaid)).mockResolvedValueOnce("<html>no fee table</html>")
    const app = await mount({ pending, locale: "en" })
    await flush()
    expect(app.showToast).not.toHaveBeenCalled()

    document.setVisibility("hidden")
    await flush()
    expect(pending).toHaveBeenCalledTimes(1)
    document.setVisibility("visible")
    await flush()
    expect(pending).toHaveBeenCalledTimes(2)
    expect(app.showToast).toHaveBeenCalledExactlyOnceWith(expect.stringContaining("50.00"))

    const removeListener = vi.spyOn(document, "removeEventListener")
    app.dispose()
    expect(removeListener).toHaveBeenCalledWith("visibilitychange", expect.any(Function))
    document.setVisibility("hidden")
    document.setVisibility("visible")
    app.sessionState.set({ ...signedIn, username: "10000001" })
    app.providerState.set({ ...ready, generation: 2 })
    await flush()
    expect(pending).toHaveBeenCalledTimes(2)
  })

  it("invalidates Android work across suspension and resumes with a fresh read", async () => {
    const document = new TestDocument()
    vi.stubGlobal("document", document)
    let setAppActive!: (state: { isActive: boolean }) => void
    const remove = vi.fn(async () => {})
    const getState = Promise.withResolvers<{ isActive: boolean }>()
    vi.stubGlobal("window", { Capacitor: { getPlatform: () => "android", isNativePlatform: () => true, Plugins: { App: {
      getState: () => getState.promise,
      addListener: async (_event: "appStateChange", callback: typeof setAppActive) => {
        setAppActive = callback
        return { remove }
      },
    } } } })
    const clock = vi.spyOn(Date, "now").mockReturnValue(1_760_000_000_000)
    const first = Promise.withResolvers<string>()
    const pending = vi.fn(() => Promise.resolve(unpaid)).mockReturnValueOnce(first.promise)
    const app = await mount({ pending })
    await flush()
    expect(pending).not.toHaveBeenCalled()

    getState.resolve({ isActive: false })
    await flush()
    expect(pending).not.toHaveBeenCalled()
    setAppActive({ isActive: true })
    await flush()
    expect(pending).toHaveBeenCalledTimes(1)
    setAppActive({ isActive: false })
    first.resolve(unpaid)
    await flush()
    expect(app.showToast).not.toHaveBeenCalled()

    setAppActive({ isActive: true })
    document.dispatchEvent(new Event("visibilitychange"))
    await flush()
    expect(pending).toHaveBeenCalledTimes(2)
    expect(app.showToast).toHaveBeenCalledTimes(1)
    setAppActive({ isActive: false })
    setAppActive({ isActive: true })
    await flush()
    expect(pending).toHaveBeenCalledTimes(2)

    clock.mockReturnValue(1_760_000_000_000 + MIN_EPAY_CHECK_INTERVAL_MS)
    pending.mockResolvedValueOnce(empty)
    setAppActive({ isActive: false })
    setAppActive({ isActive: true })
    await flush()
    expect(pending).toHaveBeenCalledTimes(3)
    expect(app.showToast).toHaveBeenCalledTimes(1)
    app.dispose()
    expect(remove).toHaveBeenCalledOnce()
  })

  it("cleans up an Android listener that attaches after the plugin is disposed", async () => {
    vi.stubGlobal("document", new TestDocument())
    const listener = Promise.withResolvers<{ remove(): Promise<void> }>()
    const getState = vi.fn(async () => ({ isActive: true }))
    vi.stubGlobal("window", { Capacitor: { getPlatform: () => "android", isNativePlatform: () => true, Plugins: { App: {
      getState,
      addListener: () => listener.promise,
    } } } })
    const app = await mount()
    app.dispose()
    const remove = vi.fn(async () => {})
    listener.resolve({ remove })
    await flush()
    expect(remove).toHaveBeenCalledOnce()
    expect(app.requestedPaths()).toEqual([])
  })

  it("keeps a stored opt-out before and after removing legacy student IDs", async () => {
    const document = new TestDocument()
    vi.stubGlobal("document", document)
    vi.stubGlobal("window", {})
    const stored = Promise.withResolvers<string | null>()
    const app = await mount({ stored: stored.promise })
    await flush()
    expect(app.requestedPaths()).toEqual([])

    stored.resolve(JSON.stringify({
      version: 1, state: { notifyEnabled: false, accountSettings: { "10000000": { lastCheckedAt: 1000 } } },
    }))
    await flush()
    document.setVisibility("hidden")
    document.setVisibility("visible")
    await flush()
    expect(app.requestedPaths()).toEqual([])
    expect(app.storage.setItem).toHaveBeenCalledExactlyOnceWith(
      "epay-settings", JSON.stringify({ version: 2, state: { notifyEnabled: false } })
    )
    app.dispose()
  })

  it("migrates valid Android cooldowns to secure storage, prunes expired entries, and survives remount", async () => {
    vi.stubGlobal("document", new TestDocument())
    vi.stubGlobal("window", { Capacitor: { getPlatform: () => "android", isNativePlatform: () => true } })
    const now = 1_760_000_000_000
    const clock = vi.spyOn(Date, "now").mockReturnValue(now)
    const local = memoryBackend({ "epay-settings": JSON.stringify({
      version: 1,
      state: { notifyEnabled: true, accountSettings: {
        "10000000": { lastCheckedAt: now - 1000 },
        "10000001": { lastCheckedAt: now - MIN_EPAY_CHECK_INTERVAL_MS },
      } },
    }) })
    const secure = memoryBackend({ "epay-reminder-cooldowns": JSON.stringify({
      "10000002": now - MIN_EPAY_CHECK_INTERVAL_MS,
    }) })
    const backends = { local, secure }

    const first = await mount({ backends })
    await flush()
    expect(first.requestedPaths()).toEqual([])
    expect(await local.getItem("epay-settings")).toBe(JSON.stringify({ version: 2, state: { notifyEnabled: true } }))
    expect(await secure.getItem("epay-reminder-cooldowns")).toBe(JSON.stringify({ "10000000": now - 1000 }))
    first.dispose()

    const restarted = await mount({ backends })
    await flush()
    expect(restarted.requestedPaths()).toEqual([])
    restarted.dispose()

    clock.mockReturnValue(now + MIN_EPAY_CHECK_INTERVAL_MS)
    const fresh = await mount({ backends })
    await flush()
    expect(fresh.requestedPaths()).toEqual(["/pay/allPay.html", "/pay/index.html"])
    expect(await secure.getItem("epay-reminder-cooldowns")).toBe(JSON.stringify({
      "10000000": now + MIN_EPAY_CHECK_INTERVAL_MS,
    }))
    fresh.dispose()

    const restartedAfterSuccess = await mount({ backends })
    await flush()
    expect(restartedAfterSuccess.requestedPaths()).toEqual([])
    restartedAfterSuccess.dispose()
  })

  it("keeps Web cooldowns in memory and checks again after a remount", async () => {
    vi.stubGlobal("document", new TestDocument())
    vi.stubGlobal("window", { Capacitor: { getPlatform: () => "web", isNativePlatform: () => false } })
    const local = memoryBackend()
    const secure = memoryBackend()
    const readSecure = vi.spyOn(secure, "getItem")
    const writeSecure = vi.spyOn(secure, "setItem")
    const backends = { local, secure }
    const first = await mount({ backends })
    await flush()
    expect(first.requestedPaths()).toEqual(["/pay/allPay.html", "/pay/index.html"])
    first.dispose()

    const restarted = await mount({ backends })
    await flush()
    expect(restarted.requestedPaths()).toEqual(["/pay/allPay.html", "/pay/index.html"])
    expect(readSecure).not.toHaveBeenCalled()
    expect(writeSecure).not.toHaveBeenCalled()
    expect(await local.getItem("epay-settings")).toBeNull()
    restarted.dispose()
  })
})
