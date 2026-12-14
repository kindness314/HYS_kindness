import { describe, expect, it } from "vitest"
import { createObservableSource } from "@orahako/sdk"
import {
  defineSchoolProvider, ProviderError, ProviderErrorCode,
  type ProviderRuntimeSnapshot, type QueryDescriptor, type QuerySnapshot, type SessionSnapshot,
} from "@orahako/academic-sdk"
import { createLastResultQuery } from "./last-result-query"

const school = defineSchoolProvider({
  id: "ysu", name: "YSU", timeZone: "Asia/Shanghai", slices: {},
  async initialize() {}, async reset() {}, async logout() {}, async dispose() {}, async relogin() { return true },
})
const signedIn: SessionSnapshot = { username: "fixture", credential: "session-one", activeSchoolId: "ysu",
  hasHydrated: true, isAuthenticated: true, sessionExpired: false, artifacts: {} }

function setup(fetchBalance: QueryDescriptor<number>["fetcher"] = async () => 42) {
  const session = createObservableSource(signedIn)
  const provider = createObservableSource<ProviderRuntimeSnapshot>({ provider: school, generation: 1, schoolId: "ysu", status: "ready", error: null })
  const initial: QuerySnapshot<number> = { data: undefined, updatedAt: null, error: null, status: "idle",
    isLoading: false, isRefreshing: false, isStale: false, refresh: async () => undefined }
  const host = createObservableSource(initial)
  let fetcher!: QueryDescriptor<number>["fetcher"]
  const source = createLastResultQuery<number>(descriptor => { fetcher = descriptor.fetcher; return host }, session, provider, {
    feature: "fees", fetcher: fetchBalance,
  })
  const succeed = async () => {
    host.set({ ...initial, data: await fetcher(school), updatedAt: 100, status: "success" })
    expect(source.getSnapshot().data).toBe(42)
  }
  const fail = (error: Error = new Error("offline")) => host.set({ ...initial, status: "error", error })
  return { session, provider, host, source, succeed, fail, initial, fetch: () => fetcher(school) }
}

describe("same-session query history", () => {
  it("rejects a host refresh failure even when the last result is still displayed", async () => {
    const { source, host, succeed, initial } = setup()
    await succeed()
    const error = new Error("offline")
    const refresh = async () => {
      host.set({ ...initial, status: "error", error })
      return undefined
    }
    host.set({ ...host.getSnapshot(), refresh })
    await expect(source.refresh()).rejects.toBe(error)
    expect(source.getSnapshot()).toMatchObject({ data: 42, error, isStale: true })
    source.dispose()
  })

  it("rejects a cached balance returned while the provider is initializing", async () => {
    const { source, host, provider, succeed } = setup()
    await succeed()
    provider.set({ ...provider.getSnapshot(), status: "initializing" })
    host.set({ ...host.getSnapshot(), refresh: async () => 42 })
    await expect(source.refresh()).rejects.toThrow()
    expect(source.getSnapshot().data).toBe(42)
    source.dispose()
  })

  it("rejects a superseded refresh even when the newer fetch publishes the same balance", async () => {
    const older = Promise.withResolvers<number>()
    const requests = [() => Promise.resolve(42), () => older.promise, () => Promise.resolve(42)]
    const { source, host, initial, succeed, fetch } = setup(() => requests.shift()!())
    await succeed()
    host.set({ ...host.getSnapshot(), refresh: async () => {
      host.set({ ...host.getSnapshot(), isRefreshing: true })
      await fetch()
      return host.getSnapshot().data
    } })
    const refresh = source.refresh()
    host.set({ ...initial, status: "success", data: await fetch(), updatedAt: 200 })
    older.resolve(42)
    await expect(refresh).rejects.toThrow()
    expect(source.getSnapshot()).toMatchObject({ data: 42, updatedAt: 200, isRefreshing: false })
    source.dispose()
  })

  it("accepts the same balance and timestamp when the host finishes a real fetch", async () => {
    const { source, host, succeed, fetch } = setup()
    await succeed()
    const refresh = async () => {
      host.set({ ...host.getSnapshot(), isRefreshing: true })
      const data = await fetch()
      host.set({ ...host.getSnapshot(), data, isRefreshing: false })
      return data
    }
    host.set({ ...host.getSnapshot(), refresh })
    await expect(source.refresh()).resolves.toBeUndefined()
    source.dispose()
  })

  it("accepts a refresh that joins the host's in-flight fetch", async () => {
    const deferred = Promise.withResolvers<number>()
    const { source, host, fetch } = setup(() => deferred.promise)
    host.set({ ...host.getSnapshot(), status: "loading", isLoading: true })
    const pending = (async () => {
      const data = await fetch()
      host.set({ ...host.getSnapshot(), data, status: "success", updatedAt: 100, isLoading: false })
      return data
    })()
    host.set({ ...host.getSnapshot(), refresh: () => pending })
    const refresh = source.refresh()
    deferred.resolve(42)
    await expect(refresh).resolves.toBeUndefined()
    source.dispose()
  })

  it("accepts successful null, no-card and partial payment results despite an earlier query error", async () => {
    const session = createObservableSource(signedIn)
    const provider = createObservableSource<ProviderRuntimeSnapshot>({ provider: school, generation: 1, schoolId: "ysu", status: "ready", error: null })
    const results = [null, { ready: true, balance: null }, { pending: { data: [] }, history: { error: new Error("history offline") } }]
    type Result = typeof results[number]
    for (const data of results) {
      let fetcher!: QueryDescriptor<Result>["fetcher"]
      const host = createObservableSource<QuerySnapshot<Result>>({
        data: undefined, updatedAt: null, error: new Error("earlier failure"), status: "error",
        isLoading: false, isRefreshing: false, isStale: false,
        refresh: async () => {
          const data = await fetcher(school)
          host.set({ ...host.getSnapshot(), status: "success", data, error: null, updatedAt: 1 })
          return data
        },
      })
      const source = createLastResultQuery<Result>(descriptor => { fetcher = descriptor.fetcher; return host }, session, provider, {
        feature: "fees", fetcher: async () => data,
      })
      await expect(source.refresh()).resolves.toBeUndefined()
      expect(source.getSnapshot().data).toBe(data)
      source.dispose()
    }
  })

  it("marks the inherited host balance stale until the new credential produces a fresh snapshot", async () => {
    const { source, host, session, succeed, fail } = setup()
    await succeed()
    const accepted = host.getSnapshot()
    let visible = source.getSnapshot()
    const unsubscribe = source.subscribe(() => { visible = source.getSnapshot() })
    session.set({ ...signedIn, credential: "session-two" })
    expect(visible).toMatchObject({ data: accepted.data, updatedAt: accepted.updatedAt, isStale: true })
    expect(source.getSnapshot()).toBe(visible)
    await succeed()
    expect(source.getSnapshot()).toBe(host.getSnapshot())
    session.set({ ...signedIn, credential: "renewed-again" })
    fail()
    expect(source.getSnapshot().data).toBeUndefined()
    unsubscribe()
    source.dispose()
  })

  it("keeps the last amount and its timestamp on a failed refresh with stable React snapshots", async () => {
    const { source, succeed, fail } = setup()
    await succeed()
    fail()
    const stale = source.getSnapshot()
    expect(stale).toMatchObject({ data: 42, status: "error", isStale: true, updatedAt: 100 })
    expect(source.getSnapshot()).toBe(stale)
    source.dispose()
  })

  it.each([true, false])("only keeps the host-accepted balance when the newer refresh succeeds = %s", async newerSucceeds => {
    const older = Promise.withResolvers<number>()
    const newer = Promise.withResolvers<number>()
    const requests = [older, newer]
    const { source, host, initial, fetch, fail } = setup(() => requests.shift()!.promise)
    const unsubscribe = source.subscribe(() => {})
    try {
      const staleRequest = fetch()
      const currentRequest = fetch()
      if (newerSucceeds) {
        newer.resolve(90)
        host.set({ ...initial, data: await currentRequest, updatedAt: 200, status: "success" })
      } else {
        newer.reject(new Error("offline"))
        await expect(currentRequest).rejects.toThrow("offline")
        fail()
      }

      older.resolve(60)
      await staleRequest // Host discards the obsolete response.
      fail()
      expect(source.getSnapshot()).toMatchObject({
        data: newerSucceeds ? 90 : undefined,
        updatedAt: newerSucceeds ? 200 : null,
        status: "error",
        isStale: newerSucceeds,
      })
    } finally {
      unsubscribe()
      source.dispose()
    }
  })

  it("retains the preceding accepted balance when the newer refresh supersedes an older success", async () => {
    const older = Promise.withResolvers<number>()
    const requests = [() => Promise.resolve(42), () => older.promise, () => Promise.reject(new Error("offline"))]
    const { source, succeed, fetch, fail } = setup(() => requests.shift()!())
    try {
      await succeed()
      const staleRequest = fetch()
      await expect(fetch()).rejects.toThrow("offline")
      fail()
      older.resolve(60)
      await staleRequest
      expect(source.getSnapshot()).toMatchObject({ data: 42, status: "error", isStale: true, updatedAt: 100 })
    } finally {
      source.dispose()
    }
  })

  it("retains a host-accepted balance when no consumer read the successful snapshot", async () => {
    const requests = [() => Promise.resolve(42), () => Promise.reject(new Error("offline"))]
    const { source, host, initial, fetch, fail } = setup(() => requests.shift()!())
    try {
      const accepted = { ...initial, data: await fetch(), updatedAt: 100, status: "success" } as const
      host.set(accepted)
      host.set({ ...accepted, isRefreshing: true })
      await expect(fetch()).rejects.toThrow("offline")
      fail()
      expect(source.getSnapshot()).toMatchObject({ data: 42, status: "error", isStale: true, updatedAt: 100 })
    } finally {
      source.dispose()
    }
  })

  it("does not invent history for a result the host never publishes", async () => {
    const { source, fetch, fail } = setup()
    try {
      await fetch()
      fail()
      expect(source.getSnapshot()).toMatchObject({ data: undefined, updatedAt: null, isStale: false })
    } finally {
      source.dispose()
    }
  })

  it("hides a successful raw snapshot through expiry until the host accepts a fresh result", async () => {
    const { source, succeed, session, host, initial, fetch } = setup()
    await succeed()
    session.set({ ...signedIn, sessionExpired: true })
    expect(source.getSnapshot()).toMatchObject({ data: undefined, updatedAt: null })
    session.set(signedIn)
    expect(source.getSnapshot().data).toBeUndefined()
    const data = await fetch()
    expect(source.getSnapshot().data).toBeUndefined()
    host.set({ ...initial, status: "success", data, updatedAt: 200 })
    expect(source.getSnapshot()).toMatchObject({ data: 42, updatedAt: 200 })
    source.dispose()
  })

  it.each(["sign-out", "credential", "school", "provider generation", "session expired", "auth error", "disposal"])("clears prior data on %s", async reason => {
    const { source, succeed, fail, session, provider } = setup()
    await succeed()
    if (reason === "sign-out") {
      session.set({ ...signedIn, isAuthenticated: false })
      session.set(signedIn)
    } else if (reason === "credential") session.set({ ...signedIn, credential: "session-two" })
    else if (reason === "school") session.set({ ...signedIn, activeSchoolId: "elsewhere" })
    else if (reason === "provider generation") provider.set({ ...provider.getSnapshot(), generation: 2 })
    else if (reason === "session expired") session.set({ ...signedIn, sessionExpired: true })
    else if (reason === "disposal") source.dispose()
    if (reason === "auth error") {
      fail(new ProviderError(ProviderErrorCode.AUTH_REQUIRED, "logged out"))
      expect(source.getSnapshot().data).toBeUndefined()
    }
    fail()
    expect(source.getSnapshot().data).toBeUndefined()
    source.dispose()
  })

  it("notifies subscribers when provider generation changes", async () => {
    const { source, succeed, provider } = setup()
    await succeed()
    let notifications = 0
    const unsubscribe = source.subscribe(() => { notifications++ })
    provider.set({ ...provider.getSnapshot(), generation: 2 })
    expect(notifications).toBe(1)
    unsubscribe()
    source.dispose()
  })

  it("masks stale raw host cache across sign-out and account switch until fresh data commits", async () => {
    const { source, succeed, session, host, initial, fetch } = setup()
    await succeed()
    // Host retains prior user's successful snapshot after sign-out / account switch
    session.set({ ...signedIn, username: "20269999" })
    expect(source.getSnapshot()).toMatchObject({ data: undefined, updatedAt: null })
    const freshData = await fetch()
    host.set({ ...initial, status: "success", data: freshData, updatedAt: 300 })
    expect(source.getSnapshot()).toMatchObject({ data: 42, updatedAt: 300 })
    source.dispose()
  })
})
