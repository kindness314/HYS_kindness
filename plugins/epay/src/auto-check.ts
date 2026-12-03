import {
  hasSlice,
  requireSlice,
  type ProviderRuntimeSnapshot,
  type SchoolProvider,
  type SessionSnapshot,
} from "@orahako/academic-sdk"
import type { ObservableSource } from "@orahako/sdk"
import type { EpayClient } from "./client"
import { MIN_EPAY_CHECK_INTERVAL_MS, type EpayCooldowns, type EpaySettingsStoreInstance } from "./store"

export interface EpayCheckResult {
  readonly count: number
  readonly total: number
}

export interface EpayAutoCheckOptions {
  readonly session: Pick<ObservableSource<SessionSnapshot>, "getSnapshot">
  readonly provider: Pick<ObservableSource<ProviderRuntimeSnapshot>, "getSnapshot">
  readonly store: EpaySettingsStoreInstance
  readonly cooldowns: EpayCooldowns
  readonly client: Pick<EpayClient, "fetchPending" | "reset">
  readonly isForeground: () => boolean
  readonly onUnpaid: (result: EpayCheckResult) => void
}

export interface EpayAutoChecker {
  sync(): Promise<void> | undefined
  dispose(): void
}

interface CheckTarget {
  readonly provider: SchoolProvider
  readonly generation: number
  readonly username: string
  readonly credential: string
}

interface PendingDelivery extends CheckTarget {
  readonly checkedAt: number
  readonly result: EpayCheckResult | null
}

interface ShownReminder {
  readonly checkedAt: number
  saving: boolean
}

interface DeliveryState {
  current: PendingDelivery | null
  readonly shown: Map<string, ShownReminder>
}

// Android plugin bundles share the delivery slot within the host runtime.
const deliveryKey = Symbol.for("orahako.kindness.epay.reminder-delivery")

function deliveryState(scope?: object): DeliveryState {
  if (!scope) return { current: null, shown: new Map() }
  const realm = globalThis as typeof globalThis & { [deliveryKey]?: WeakMap<object, DeliveryState> }
  const states = realm[deliveryKey] ??= new WeakMap()
  let state = states.get(scope)
  if (!state) {
    state = { current: null, shown: new Map() }
    states.set(scope, state)
  }
  return state
}

function canRemind(auth: SessionSnapshot): auth is SessionSnapshot & { username: string; credential: string } {
  return auth.hasHydrated && auth.isAuthenticated && !auth.sessionExpired &&
    auth.activeSchoolId === "ysu" && !!auth.username && !!auth.credential
}

export function createEpayAutoChecker({
  session,
  provider,
  store,
  cooldowns,
  client,
  isForeground,
  onUnpaid,
}: EpayAutoCheckOptions): EpayAutoChecker {
  const delivery = deliveryState(cooldowns.deliveryScope)
  let active: CheckTarget | null = null
  let running: CheckTarget | null = null
  let disposed = false

  function remindersEnabled(): boolean {
    const settings = store.source.getSnapshot()
    return settings.notifyEnabled && !settings.remindersPaused
  }

  // A suspension leaves the result queued while its session, provider and age remain valid.
  function readPendingDelivery(): PendingDelivery | null {
    const pending = delivery.current
    if (!pending) return null
    const age = cooldowns.now() - pending.checkedAt
    const auth = session.getSnapshot()
    const snapshot = provider.getSnapshot()
    if (
      !(age >= 0 && age < MIN_EPAY_CHECK_INTERVAL_MS) ||
      !canRemind(auth) || auth.username !== pending.username || auth.credential !== pending.credential ||
      snapshot.schoolId !== "ysu" || snapshot.provider !== pending.provider ||
      snapshot.generation !== pending.generation ||
      (!disposed && store.hydrated.getSnapshot() && !remindersEnabled())
    ) {
      delivery.current = null
      return null
    }
    return pending
  }

  function readTarget(previous: CheckTarget | null): CheckTarget | null {
    if (
      disposed || !isForeground() ||
      !store.hydrated.getSnapshot() || !remindersEnabled()
    ) {
      return null
    }
    const auth = session.getSnapshot()
    if (!canRemind(auth)) return null
    const snapshot = provider.getSnapshot()
    if (
      snapshot.status !== "ready" || snapshot.schoolId !== "ysu" ||
      snapshot.provider?.id !== "ysu" || !hasSlice(snapshot.provider, "cas")
    ) {
      return null
    }
    if (
      previous?.provider === snapshot.provider && previous.generation === snapshot.generation &&
      previous.username === auth.username && previous.credential === auth.credential
    ) {
      return previous
    }
    return {
      provider: snapshot.provider,
      generation: snapshot.generation,
      username: auth.username,
      credential: auth.credential,
    }
  }

  async function saveDelivery(username: string, shown: ShownReminder): Promise<void> {
    if (shown.saving) return
    shown.saving = true
    try {
      await cooldowns.recordShownReminder(username, shown.checkedAt)
      delivery.shown.delete(username)
    } catch {
      // Keep the delivery timestamp for the next readiness transition.
    } finally {
      shown.saving = false
    }
  }

  function retryDelivery(username: string): Promise<void> | undefined {
    const shown = delivery.shown.get(username)
    if (!shown) return
    if (shown.saving || cooldowns.now() - shown.checkedAt < MIN_EPAY_CHECK_INTERVAL_MS) {
      return saveDelivery(username, shown)
    }
    delivery.shown.delete(username)
  }

  async function deliver(target: CheckTarget, pending: PendingDelivery): Promise<void> {
    // Let a queued lifecycle transition update readiness before claiming the result.
    await Promise.resolve()
    if (disposed || delivery.current !== pending) return
    const queued = readPendingDelivery()
    if (active !== target || readTarget(target) !== target) return
    if (!queued) return check(target, null)
    delivery.current = null

    const { result, username } = pending
    if (result) {
      const shown = { checkedAt: cooldowns.now(), saving: true }
      delivery.shown.set(username, shown)
      try {
        onUnpaid(result)
      } catch {
        delivery.shown.delete(username)
        return
      }
      shown.saving = false
      // A new process can check again if delivery never reached this point.
      return saveDelivery(username, shown)
    }
    cooldowns.recordEmptyCheck(username)
  }

  async function check(target: CheckTarget, pending: PendingDelivery | null): Promise<void> {
    if (pending) return deliver(target, pending)
    if (running === target || cooldowns.isCoolingDown(target.username)) return
    const retry = retryDelivery(target.username)
    if (retry) return retry

    running = target
    try {
      const unpaid = await client.fetchPending(requireSlice(target.provider, "cas"))
      if (running !== target || readTarget(target) !== target) return
      running = null
      const queued = readPendingDelivery()
      if (queued) return deliver(target, queued)
      if (cooldowns.isCoolingDown(target.username)) return
      const retry = retryDelivery(target.username)
      if (retry) return retry

      const result = unpaid.length > 0
        ? {
            count: unpaid.length,
            total: unpaid.reduce((sum, record) => sum + Math.round(record.amountN * 100), 0) / 100,
          }
        : null
      const nextDelivery: PendingDelivery = { ...target, checkedAt: cooldowns.now(), result }
      delivery.current = nextDelivery
      await deliver(target, nextDelivery)
    } catch {
      // An incomplete or failed read can be retried on the next readiness transition.
    } finally {
      if (running === target) running = null
    }
  }

  return {
    sync() {
      if (disposed) return
      const hadPending = delivery.current !== null
      const pending = readPendingDelivery()
      const next = readTarget(active)
      if (next === active) {
        if (next && hadPending) return check(next, pending)
        return
      }
      active = next
      if (running) {
        running = null
        client.reset()
      }
      if (next) return check(next, pending)
    },
    dispose() {
      readPendingDelivery()
      disposed = true
      active = null
      running = null
      client.reset()
    },
  }
}
