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
const optIn = JSON.stringify({ version: 3, state: { notifyEnabled: true } })

async function mount({
  session = signedIn,
  provider = ready,
  pending = () => Promise.resolve(unpaid),
  plugin = epayPlugin,
  stored = Promise.resolve<string | null>(optIn),
  locale = "zh",
  backends,
  sessionSource,
  native,
  router,
}: {
  session?: SessionSnapshot
  provider?: ProviderRuntimeSnapshot
  pending?: () => Promise<string>
  stored?: Promise<string | null>
  locale?: "zh" | "en"
  backends?: PluginStorageService
  plugin?: typeof epayPlugin
  sessionSource?: ReturnType<typeof createObservableSource<SessionSnapshot>>
  native?: { readonly isNative: boolean; readonly onForeground?: (listener: () => void) => () => void }
  router?: { push(target: { route: string }): void }
} = {}) {
  const cleanups: (() => void)[] = []
  const sessionState = sessionSource ?? createObservableSource(session)
  const providerState = createObservableSource(provider)
  const showToast = vi.spyOn(toast, "warning").mockImplementation(() => "test-toast")
  const dismissToast = vi.spyOn(toast, "dismiss").mockImplementation((id) => id ?? "dismissed-fixture")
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
    i18n: { register() {}, translator: (dictionary: Parameters<typeof createTranslator>[0]) => createTranslator(dictionary, () => locale) },
    storage: backends ?? { local: storage, secure: memoryBackend() },
    provider: { state: providerState, getSnapshot: providerState.getSnapshot },
    session: {
      state: sessionState, getSnapshot: sessionState.getSnapshot, subscribe: sessionState.subscribe,
      createCookieJar: () => new SimpleCookieJar(), fetchWithJar,
    },
    query: { registerPolicy: () => () => {}, source: () => ({ getSnapshot: () => ({ refresh }) }) },
    ...(native ? { native } : {}),
    ...(router ? { router } : {}),
    effect(register: () => () => void) { cleanups.push(register()) },
  }
  await plugin.apply(context as unknown as Parameters<typeof epayPlugin.apply>[0], {})
  return {
    refresh, sessionState, providerState, showToast, dismissToast, storage,
    requestedPaths: () => fetchWithJar.mock.calls.map(([, request]) => new URL(request.url).pathname),
    dispose: () => { for (const cleanup of cleanups.splice(0).reverse()) cleanup() },
  }
}

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})


describe("production unpaid-fee reminder", () => {
  it("reads the migrated web preference through the scoped host storage adapter", async () => {
    vi.stubGlobal("document", new TestDocument())
    const rawLocalStorage = { getItem: vi.fn(() => null) }
    vi.stubGlobal("window", { localStorage: rawLocalStorage })
    const local = memoryBackend({ "epay-settings": optIn })
    const read = vi.spyOn(local, "getItem")
    const app = await mount({ backends: { local, secure: memoryBackend() } })
    try {
      await flush()
      expect(rawLocalStorage.getItem).not.toHaveBeenCalled()
      expect(read).toHaveBeenCalledExactlyOnceWith("epay-settings")
      expect(app.showToast).toHaveBeenCalledOnce()
    } finally {
      app.dispose()
    }
  })

  it("dismisses the displayed fee toast when the account changes and when the plugin stops", async () => {
    vi.stubGlobal("document", new TestDocument())
    const app = await mount()
    app.showToast.mockReturnValueOnce("first-fee-toast").mockReturnValueOnce("second-fee-toast")
    await flush()
    expect(app.showToast).toHaveBeenCalledOnce()
    app.sessionState.set({ ...signedIn, username: "other-fixture" })
    expect(app.dismissToast).toHaveBeenNthCalledWith(1, "first-fee-toast")
    await flush()
    expect(app.showToast).toHaveBeenCalledTimes(2)
    app.dispose()
    expect(app.dismissToast).toHaveBeenNthCalledWith(2, "second-fee-toast")
  })

  it("retries a rejected initial App state without registering a second listener", async () => {
    const document = new TestDocument()
    vi.stubGlobal("document", document)
    const getState = vi.fn(async () => ({ isActive: true })).mockRejectedValueOnce(new Error("unavailable"))
    const addListener = vi.fn(async () => ({ remove: async () => {} }))
    vi.stubGlobal("window", { Capacitor: { isNativePlatform: () => true, getPlatform: () => "android",
      Plugins: { App: { addListener, getState } } } })
    const app = await mount()
    await flush()
    expect(app.requestedPaths()).toEqual([])
    document.setVisibility("hidden")
    document.setVisibility("visible")
    await flush()
    expect(getState).toHaveBeenCalledTimes(2)
    expect(addListener).toHaveBeenCalledOnce()
    expect(app.showToast).toHaveBeenCalledOnce()
    app.dispose()
  })

  it("retries saving the Android cooldown without displaying the reminder again", async () => {
    const document = new TestDocument()
    vi.stubGlobal("document", document)
    vi.stubGlobal("window", { Capacitor: { isNativePlatform: () => true, getPlatform: () => "android" } })
    const secure = memoryBackend()
    vi.spyOn(secure, "setItem").mockRejectedValueOnce(new Error("unavailable"))
    const app = await mount({ backends: { local: memoryBackend({ "epay-settings": optIn }), secure } })
    await flush()
    expect(app.showToast).toHaveBeenCalledOnce()
    document.setVisibility("hidden")
    document.setVisibility("visible")
    await flush()
    expect(secure.setItem).toHaveBeenCalledTimes(2)
    expect(app.showToast).toHaveBeenCalledOnce()
    expect(app.requestedPaths()).toEqual(["/pay/allPay.html", "/pay/index.html"])
    app.dispose()
  })

  it.each([
    null, "bad json", '{"version":1,"state":{}}', '{"version":2,"state":{"notifyEnabled":true}}',
    '{"version":2,"state":{"notifyEnabled":false}}', '{"version":3,"state":{"notifyEnabled":"yes"}}',
    '{"version":4,"state":{"notifyEnabled":true}}',
  ])("requires an explicit saved preference for %s", async (value) => {
    vi.stubGlobal("document", new TestDocument())
    vi.stubGlobal("window", {})
    const app = await mount({ stored: Promise.resolve(value) })
    await flush()
    expect(app.requestedPaths()).toEqual([])
    app.dispose()
  })

  it("retries native registration on visibility and ignores an older state snapshot", async () => {
    const document = new TestDocument()
    vi.stubGlobal("document", document)
    const state = Promise.withResolvers<{ isActive: boolean }>()
    let change!: (value: { isActive: boolean }) => void
    const remove = vi.fn(async () => {})
    const addListener = vi.fn(async (_event: string, callback: typeof change) => {
      change = callback
      return { remove }
    }).mockRejectedValueOnce(new Error("bridge unavailable"))
    vi.stubGlobal("window", { Capacitor: { isNativePlatform: () => true, getPlatform: () => "android",
      Plugins: { App: { addListener, getState: () => state.promise } } } })
    const app = await mount()
    await flush()
    document.setVisibility("hidden")
    document.setVisibility("visible")
    await flush()
    expect(addListener).toHaveBeenCalledTimes(2)
    change({ isActive: false })
    state.resolve({ isActive: true })
    await flush()
    expect(app.requestedPaths()).toEqual([])
    change({ isActive: true })
    await flush()
    expect(app.showToast).toHaveBeenCalledOnce()
    app.dispose()
    expect(remove).toHaveBeenCalledOnce()
  })

  it("keeps a slow Android cooldown write from repeating an already shown reminder after remount", async () => {
    vi.stubGlobal("document", new TestDocument())
    vi.stubGlobal("window", { Capacitor: { isNativePlatform: () => true, getPlatform: () => "android" } })
    const backends = { local: memoryBackend({ "epay-settings": optIn }), secure: memoryBackend() }
    const set = backends.secure.setItem
    const write = Promise.withResolvers<void>()
    vi.spyOn(backends.secure, "setItem").mockImplementationOnce(async (key, value) => {
      await write.promise
      await set(key, value)
    })
    const first = await mount({ backends })
    await flush()
    expect(backends.secure.setItem).toHaveBeenCalledOnce()
    expect(first.showToast).toHaveBeenCalledOnce()
    first.dispose()
    // A fresh module graph models a separately loaded external plugin bundle.
    vi.resetModules()
    const replacement = await mount({ backends, sessionSource: first.sessionState, plugin: (await import("../src")).epayPlugin })
    await flush()
    write.resolve()
    await flush()
    expect(replacement.showToast).toHaveBeenCalledOnce()
    expect(replacement.requestedPaths()).toEqual([])
    expect(backends.secure.setItem).toHaveBeenCalledOnce()
    replacement.dispose()
  })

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
      "epay-settings", JSON.stringify({ version: 3, state: { notifyEnabled: false } })
    )
    app.dispose()
  })

  it.each([false, true])("waits for a successful settings read before using notifyEnabled=%s", async (enabled) => {
    const document = new TestDocument()
    vi.stubGlobal("document", document)
    vi.stubGlobal("window", {})
    const value = JSON.stringify({ version: 3, state: { notifyEnabled: enabled } })
    const local = memoryBackend({ "epay-settings": value })
    const read = vi.spyOn(local, "getItem").mockRejectedValueOnce(new Error("unavailable"))
    const app = await mount({ backends: { local, secure: memoryBackend() } })
    await flush()
    expect(app.requestedPaths()).toEqual([])
    expect(app.showToast).not.toHaveBeenCalled()
    document.setVisibility("hidden")
    document.setVisibility("visible")
    await flush()
    expect(read).toHaveBeenCalledTimes(2)
    expect(app.showToast).toHaveBeenCalledTimes(enabled ? 1 : 0)
    expect(await local.getItem("epay-settings")).toBe(value)
    app.dispose()
  })

  it.each([1, 2])("checks after opting in following a v%s Android upgrade and restores the shown cooldown", async (version) => {
    vi.stubGlobal("document", new TestDocument())
    vi.stubGlobal("window", { Capacitor: { getPlatform: () => "android", isNativePlatform: () => true } })
    const now = 1_760_000_000_000
    const clock = vi.spyOn(Date, "now").mockReturnValue(now)
    const username = signedIn.username!
    const local = memoryBackend({ "epay-settings": JSON.stringify({ version, state: {
      notifyEnabled: true,
      ...(version === 1 ? { accountSettings: { [username]: { lastCheckedAt: now } } } : {}),
    } }) })
    const oldKey = "epay-reminder-cooldowns"
    const oldCooldown = JSON.stringify({ [username]: now - 1000 })
    const secure = memoryBackend({ [oldKey]: oldCooldown })
    const backends = { local, secure }

    const first = await mount({ backends })
    await flush()
    expect(first.requestedPaths()).toEqual([])
    expect(await local.getItem("epay-settings")).toBe(JSON.stringify({ version: 3, state: { notifyEnabled: false } }))
    first.dispose()
    await local.setItem("epay-settings", optIn)

    const optedIn = await mount({ backends })
    await flush()
    expect(optedIn.requestedPaths()).toEqual(["/pay/allPay.html", "/pay/index.html"])
    expect(optedIn.showToast).toHaveBeenCalledOnce()
    optedIn.dispose()
    expect(await secure.getItem(oldKey)).toBe(oldCooldown)
    expect(await secure.getItem("epay-reminder-cooldowns")).toBe(oldCooldown)

    const restarted = await mount({ backends })
    await flush()
    expect(restarted.requestedPaths()).toEqual([])
    restarted.dispose()

    clock.mockReturnValue(now + MIN_EPAY_CHECK_INTERVAL_MS)
    const expired = await mount({ backends })
    await flush()
    expect(expired.requestedPaths()).toEqual(["/pay/allPay.html", "/pay/index.html"])
    expired.dispose()
  })

  it("checks again after an Android process restart following an empty result", async () => {
    vi.stubGlobal("document", new TestDocument())
    vi.stubGlobal("window", { Capacitor: { getPlatform: () => "android", isNativePlatform: () => true } })
    const backends = { local: memoryBackend({ "epay-settings": optIn }), secure: memoryBackend() }
    const first = await mount({ backends, pending: async () => empty })
    await flush()
    expect(first.requestedPaths()).toEqual(["/pay/allPay.html", "/pay/index.html"])
    expect(first.showToast).not.toHaveBeenCalled()
    first.dispose()

    const remounted = await mount({ backends, sessionSource: first.sessionState })
    await flush()
    expect(remounted.requestedPaths()).toEqual([])
    remounted.dispose()

    const restarted = await mount({ backends })
    await flush()
    expect(restarted.showToast).toHaveBeenCalledExactlyOnceWith(expect.stringContaining("50.00"))
    restarted.dispose()
  })

  it("keeps Web cooldowns in memory and checks again after a remount", async () => {
    vi.stubGlobal("document", new TestDocument())
    vi.stubGlobal("window", { Capacitor: { getPlatform: () => "web", isNativePlatform: () => false } })
    const local = memoryBackend({ "epay-settings": optIn })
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
    expect(await local.getItem("epay-settings")).toBe(optIn)
    restarted.dispose()
  })

  it("supports foreground reminders and secure cooldowns on non-Capacitor native hosts (e.g. HarmonyOS)", async () => {
    const doc = new TestDocument()
    doc.visibilityState = "hidden"
    vi.stubGlobal("document", doc)
    vi.stubGlobal("window", new EventTarget())
    const local = memoryBackend({ "epay-settings": optIn })
    const secure = memoryBackend()
    const writeSecure = vi.spyOn(secure, "setItem")
    const backends = { local, secure }
    const push = vi.fn()

    const first = await mount({ backends, native: { isNative: true }, router: { push } })
    await flush()
    expect(first.showToast).not.toHaveBeenCalled()

    doc.setVisibility("visible")
    await flush()
    expect(first.showToast).toHaveBeenCalledOnce()
    expect(writeSecure).toHaveBeenCalledOnce()
    const toastOptions = first.showToast.mock.calls[0]?.[1] as { action?: { onClick?: () => void } } | undefined
    toastOptions?.action?.onClick?.()
    expect(push).toHaveBeenCalledWith({ route: "kindness-epay" })
    first.dispose()

    first.showToast.mockClear()
    const restarted = await mount({ backends, native: { isNative: true } })
    await flush()
    expect(restarted.requestedPaths()).toEqual([])
    expect(restarted.showToast).not.toHaveBeenCalled()
    restarted.dispose()
  })

  it("subscribes to SDK 0.5.1 native.onForeground without requiring DOM hidden event and cleans up on dispose", async () => {
    const doc = new TestDocument()
    vi.stubGlobal("document", doc)
    vi.stubGlobal("window", {})
    let fireForeground: (() => void) | undefined
    const unsubscribe = vi.fn()
    const onForeground = vi.fn((listener: () => void) => {
      fireForeground = listener
      return unsubscribe
    })
    const pending = vi.fn(() => Promise.resolve(unpaid)).mockResolvedValueOnce("<html>no fee table</html>")

    const app = await mount({ pending, native: { isNative: true, onForeground } })
    await flush()
    expect(onForeground).toHaveBeenCalledOnce()
    expect(pending).toHaveBeenCalledTimes(1)
    expect(app.showToast).not.toHaveBeenCalled()

    // Trigger native foreground event directly without any prior DOM hidden transition
    fireForeground?.()
    await flush()
    expect(pending).toHaveBeenCalledTimes(2)
    expect(app.showToast).toHaveBeenCalledOnce()

    app.dispose()
    expect(unsubscribe).toHaveBeenCalledOnce()
    fireForeground?.()
    await flush()
    expect(pending).toHaveBeenCalledTimes(2)
  })

  it("gracefully falls back when host native.onForeground throws synchronously", async () => {
    const doc = new TestDocument()
    vi.stubGlobal("document", doc)
    vi.stubGlobal("window", new EventTarget())
    const throwingOnForeground = vi.fn(() => {
      throw new TypeError("g.onStateChange(...).then is not a function")
    })
    const pending = vi.fn(() => Promise.resolve(unpaid)).mockResolvedValueOnce("<html>no fee table</html>")

    const app = await mount({ pending, native: { isNative: true, onForeground: throwingOnForeground } })
    await flush()
    expect(throwingOnForeground).toHaveBeenCalledOnce()
    expect(pending).toHaveBeenCalledTimes(1)

    doc.setVisibility("hidden")
    await flush()
    doc.setVisibility("visible")
    await flush()
    expect(pending).toHaveBeenCalledTimes(2)
    expect(app.showToast).toHaveBeenCalledOnce()
    app.dispose()
  })
})
