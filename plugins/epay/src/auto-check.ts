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
  readonly onUnpaid: (result: EpayCheckResult) => void | (() => void)
}

export interface EpayAutoChecker {
  sync(options?: { readonly foreground?: boolean }): Promise<void> | undefined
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

// Share only timestamps for already shown reminders while their cooldown is saved.
const deliveryKey = Symbol.for("orahako.kindness.epay.shown-reminders")

function shownReminders(scope?: object): Map<string, ShownReminder> {
  if (!scope) return new Map()
  const realm = globalThis as typeof globalThis & {
    [deliveryKey]?: WeakMap<object, Map<string, ShownReminder>>
  }
  const byScope = realm[deliveryKey] ??= new WeakMap()
  let shown = byScope.get(scope)
  if (!shown) {
    shown = new Map()
    byScope.set(scope, shown)
  }
  return shown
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
  const shownByAccount = shownReminders(cooldowns.deliveryScope)
  let pendingDelivery: PendingDelivery | null = null
  let visibleReminder: { target: CheckTarget; dismiss: () => void } | undefined
  let active: CheckTarget | null = null
  let running: CheckTarget | null = null
  let disposed = false

  function remindersEnabled(): boolean {
    const settings = store.source.getSnapshot()
    return settings.notifyEnabled && !settings.remindersPaused
  }

  function isCurrent(target: CheckTarget): boolean {
    const auth = session.getSnapshot()
    const snapshot = provider.getSnapshot()
    return canRemind(auth) && auth.username === target.username && auth.credential === target.credential &&
      snapshot.schoolId === "ysu" && snapshot.provider === target.provider && snapshot.generation === target.generation
  }

  function dismissReminder() {
    const shown = visibleReminder
    visibleReminder = undefined
    shown?.dismiss()
  }

  // A suspension leaves the result queued while its session, provider and age remain valid.
  function readPendingDelivery(): PendingDelivery | null {
    const pending = pendingDelivery
    if (!pending) return null
    const age = cooldowns.now() - pending.checkedAt
    if (
      !(age >= 0 && age < MIN_EPAY_CHECK_INTERVAL_MS) ||
      !isCurrent(pending) ||
      !remindersEnabled()
    ) {
      pendingDelivery = null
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
      shownByAccount.delete(username)
    } catch {
      // Keep the delivery timestamp for the next readiness transition.
    } finally {
      shown.saving = false
    }
  }

  function retryDelivery(username: string): Promise<void> | undefined {
    const shown = shownByAccount.get(username)
    if (!shown) return
    if (shown.saving || cooldowns.now() - shown.checkedAt < MIN_EPAY_CHECK_INTERVAL_MS) {
      return saveDelivery(username, shown)
    }
    shownByAccount.delete(username)
  }

  async function deliver(target: CheckTarget, pending: PendingDelivery): Promise<void> {
    // Let a queued lifecycle transition update readiness before claiming the result.
    await Promise.resolve()
    if (disposed || pendingDelivery !== pending) return
    const queued = readPendingDelivery()
    if (active !== target || readTarget(target) !== target) return
    if (!queued) return check(target, null)
    pendingDelivery = null

    const { result, username } = pending
    if (cooldowns.isCoolingDown(username)) return
    const retry = retryDelivery(username)
    if (retry) return retry
    if (result) {
      const shown = { checkedAt: cooldowns.now(), saving: true }
      shownByAccount.set(username, shown)
      try {
        dismissReminder()
        const dismiss = onUnpaid(result)
        if (dismiss) {
          if (disposed || !isCurrent(target)) dismiss()
          else visibleReminder = { target, dismiss }
        }
      } catch {
        shownByAccount.delete(username)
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

      const result = unpaid.length > 0
        ? {
            count: unpaid.length,
            total: unpaid.reduce((sum, record) => sum + Math.round(record.amountN * 100), 0) / 100,
          }
        : null
      const nextDelivery: PendingDelivery = { ...target, checkedAt: cooldowns.now(), result }
      pendingDelivery = nextDelivery
      await deliver(target, nextDelivery)
    } catch {
      // An incomplete or failed read can be retried on the next readiness transition.
    } finally {
      if (running === target) running = null
    }
  }

  return {
    sync(options?: { readonly foreground?: boolean }) {
      if (disposed) return
      if (visibleReminder && !isCurrent(visibleReminder.target)) dismissReminder()
      const hadPending = pendingDelivery !== null
      const pending = readPendingDelivery()
      const next = readTarget(active)
      if (next === active) {
        if (next && (hadPending || options?.foreground)) return check(next, pending)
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
      pendingDelivery = null
      disposed = true
      dismissReminder()
      active = null
      running = null
      client.reset()
    },
  }
}
