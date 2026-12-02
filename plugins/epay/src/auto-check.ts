import {
  hasSlice,
  requireSlice,
  type ProviderRuntimeSnapshot,
  type SchoolProvider,
  type SessionSnapshot,
} from "@orahako/academic-sdk"
import type { ObservableSource } from "@orahako/sdk"
import type { EpayClient } from "./client"
import type { EpayCooldowns, EpaySettingsStoreInstance } from "./store"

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

export function createEpayAutoChecker({
  session,
  provider,
  store,
  cooldowns,
  client,
  isForeground,
  onUnpaid,
}: EpayAutoCheckOptions): EpayAutoChecker {
  let active: CheckTarget | null = null
  let running: CheckTarget | null = null
  let disposed = false

  function readTarget(previous: CheckTarget | null): CheckTarget | null {
    if (
      disposed || !isForeground() ||
      !store.hydrated.getSnapshot() || !store.source.getSnapshot().notifyEnabled
    ) {
      return null
    }
    const auth = session.getSnapshot()
    if (
      !auth.hasHydrated || !auth.isAuthenticated || auth.sessionExpired ||
      auth.activeSchoolId !== "ysu" || !auth.username || !auth.credential
    ) {
      return null
    }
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

  async function check(target: CheckTarget): Promise<void> {
    if (cooldowns.isCoolingDown(target.username)) return

    running = target
    try {
      const unpaid = await client.fetchPending(requireSlice(target.provider, "cas"))
      if (running !== target || readTarget(target) !== target) return

      const result = unpaid.length > 0
        ? {
            count: unpaid.length,
            total: unpaid.reduce((sum, record) => sum + Math.round(record.amountN * 100), 0) / 100,
          }
        : null
      cooldowns.recordSuccess(target.username)
      if (result) onUnpaid(result)
    } catch {
      // An incomplete or failed read can be retried on the next readiness transition.
    } finally {
      if (running === target) running = null
    }
  }

  return {
    sync() {
      const next = readTarget(active)
      if (next === active) return
      active = next
      if (running) {
        running = null
        client.reset()
      }
      if (next) return check(next)
    },
    dispose() {
      disposed = true
      active = null
      running = null
      client.reset()
    },
  }
}
