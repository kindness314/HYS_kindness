import {
  isProviderError, ProviderErrorCode,
  type ProviderRuntimeSnapshot, type QueryDescriptor, type QuerySnapshot, type SessionSnapshot,
} from "@orahako/academic-sdk"
import type { ObservableSource } from "@orahako/sdk"

// The host drops nonpersistent data on refresh failure. Keep the last result
// it accepted for this account, including the host's original timestamp.
export function createLastResultQuery<T>(
  createSource: (descriptor: QueryDescriptor<T>) => ObservableSource<QuerySnapshot<T>>,
  session: ObservableSource<SessionSnapshot>,
  provider: ObservableSource<ProviderRuntimeSnapshot>,
  descriptor: QueryDescriptor<T>,
) {
  let owner: SessionSnapshot | undefined
  let generation: number | undefined
  let candidate: { data: T } | undefined
  let completed: { data: T; revision: number; beforeCommit: QuerySnapshot<T> } | undefined
  let previous: { data: T; updatedAt: number } | undefined
  let inherited: typeof previous
  let overlaidRaw: QuerySnapshot<T> | undefined
  let stale: QuerySnapshot<T> | undefined
  let unwatch: (() => void) | undefined
  let revision = 0
  let disposed = false
  // An expiry can leave the host's successful cache entry under the same key.
  let awaitingFreshData = false

  function clearHistory() {
    revision++
    candidate = undefined
    completed = undefined
    previous = undefined
    overlaidRaw = undefined
    stale = undefined
  }

  function clear() {
    clearHistory()
    inherited = undefined
    owner = undefined
    unwatch?.()
    unwatch = undefined
  }

  function checkOwner() {
    const current = session.getSnapshot()
    if (current.sessionExpired) {
      awaitingFreshData = true
      if (owner) clear()
      return
    }
    if (!owner) return
    const runtime = provider.getSnapshot()
    if (!current.isAuthenticated || !current.hasHydrated || current.activeSchoolId !== owner.activeSchoolId ||
      current.username !== owner.username || runtime.generation !== generation || runtime.schoolId !== owner.activeSchoolId) {
      awaitingFreshData = true
      clear()
    } else if (current.credential !== owner.credential) {
      const raw = source.getSnapshot()
      if (candidate && raw.status === "success" && raw.updatedAt !== null && Object.is(raw.data, candidate.data)) {
        inherited = { data: candidate.data, updatedAt: raw.updatedAt }
      } else {
        inherited = previous ?? inherited
      }
      clearHistory()
      owner = current
    }
  }

  function observe(raw: QuerySnapshot<T>) {
    checkOwner()
    if (!owner) return
    if (inherited && (!Object.is(raw.data, inherited.data) || raw.updatedAt !== inherited.updatedAt)) {
      inherited = undefined
    }
    if (isProviderError(raw.error) && (raw.error.code === ProviderErrorCode.AUTH_REQUIRED || raw.error.code === ProviderErrorCode.AUTH_SESSION_EXPIRED)) {
      clear()
    } else if (candidate && raw.status === "success" && raw.updatedAt !== null && Object.is(raw.data, candidate.data)
      && (!inherited || !raw.isRefreshing)
      && (!awaitingFreshData || (!raw.isRefreshing && raw !== completed?.beforeCommit))) {
      awaitingFreshData = false
      previous = { data: candidate.data, updatedAt: raw.updatedAt }
      candidate = undefined
      inherited = undefined
      overlaidRaw = undefined
    }
  }

  const source = createSource({ ...descriptor, async fetcher(activeProvider) {
    checkOwner()
    // A passive source may first expose the previous success when the next
    // refresh starts. The host retains that data while refreshing.
    if (candidate) observe(source.getSnapshot())
    candidate = undefined
    if (!disposed && !owner) {
      owner = session.getSnapshot()
      generation = provider.getSnapshot().generation
      const offSession = session.subscribe(checkOwner)
      const offProvider = provider.subscribe(checkOwner)
      unwatch = () => { offSession(); offProvider() }
    }
    const started = ++revision
    const data = await descriptor.fetcher(activeProvider)
    checkOwner()
    if (!disposed && started === revision && owner) {
      completed = { data, revision: started, beforeCommit: source.getSnapshot() }
      candidate = completed
    }
    return data
  } })

  return {
    async refresh(): Promise<void> {
      const before = source.getSnapshot()
      const priorRevision = revision
      const runtime = provider.getSnapshot()
      const pending = before.refresh()
      const started = revision
      const result = await pending
      const raw = source.getSnapshot()
      observe(raw)
      // The host may resolve with cached data when unready or after supersession.
      // A refresh can also join the host's existing fetch.
      if (runtime.status === "ready" && runtime.provider !== null &&
        (started !== priorRevision || before.isLoading || before.isRefreshing) &&
        completed?.revision === started && revision === started && raw !== completed.beforeCommit &&
        raw.status === "success" && !raw.isRefreshing && !raw.isStale && raw.updatedAt !== null &&
        result !== undefined && Object.is(result, completed.data) && Object.is(raw.data, result)) return
      throw raw.error ?? runtime.error ?? new Error("Refresh did not return a fresh result")
    },
    subscribe(listener: () => void) {
      const offSource = source.subscribe(() => {
        observe(source.getSnapshot())
        listener()
      })
      const offSession = session.subscribe(() => { checkOwner(); listener() })
      const offProvider = provider.subscribe(() => { checkOwner(); listener() })
      return () => { offSource(); offSession(); offProvider() }
    },
    getSnapshot(): QuerySnapshot<T> {
      const raw = source.getSnapshot()
      observe(raw)
      if ((awaitingFreshData || disposed) && raw.data !== undefined) {
        if (overlaidRaw !== raw || !stale) {
          stale = { ...raw, data: undefined, updatedAt: null, isStale: false,
            status: raw.status === "success" ? "idle" : raw.status }
          overlaidRaw = raw
        }
        return stale
      }
      const lastResult = raw.data === undefined && raw.error ? previous : undefined
      if (!lastResult && (!inherited || raw.isStale)) return raw
      if (overlaidRaw !== raw || !stale) {
        stale = lastResult
          ? { ...raw, data: lastResult.data, updatedAt: lastResult.updatedAt, isStale: true }
          : { ...raw, isStale: true }
        overlaidRaw = raw
      }
      return stale
    },
    dispose() {
      disposed = true
      clear()
    },
  }
}
