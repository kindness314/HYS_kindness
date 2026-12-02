import {
  hasSlice,
  type QuerySnapshot,
  type SchoolProvider,
  type SessionSnapshot,
} from "@orahako/academic-sdk"
import type { ObservableSource } from "@orahako/sdk"
import type { EpaySettingsStoreInstance } from "./store"
import type { EpaySessionStatus } from "./types"

/** Minimum interval between automatic unpaid-fee checks per account: 3 hours. */
export const MIN_EPAY_CHECK_INTERVAL_MS = 3 * 3600 * 1000

export interface EpayCheckResult {
  readonly hasUnpaid: boolean
  readonly count: number
  readonly total: number
}

export interface EpayProviderLookup {
  getSnapshot(): { readonly provider: SchoolProvider | null }
}

export interface EpaySessionLookup {
  getSnapshot(): Pick<SessionSnapshot, "username" | "credential"> & {
    readonly isAuthenticated?: boolean
  }
}

/** Session fields whose readiness or change should schedule an automatic unpaid-fee check. */
export interface EpaySessionTriggerState {
  readonly hasHydrated: boolean
  readonly isAuthenticated: boolean
  readonly username: string | null
  readonly credential: string | null
}

/**
 * Returns true when a session notification changes hydration, authentication, username or
 * credential. Unchanged notifications are ignored; the cooldown and in-flight guards inside
 * `runEpayAutoCheck` remain the deduplication source for repeated requests.
 */
export function shouldTriggerEpayCheckOnSession(
  previous: EpaySessionTriggerState,
  current: EpaySessionTriggerState
): boolean {
  return (
    previous.hasHydrated !== current.hasHydrated ||
    previous.isAuthenticated !== current.isAuthenticated ||
    previous.username !== current.username ||
    previous.credential !== current.credential
  )
}

export interface EpayAutoCheckOptions {
  readonly session: EpaySessionLookup
  readonly provider: EpayProviderLookup
  readonly store: EpaySettingsStoreInstance
  readonly epaySource?: ObservableSource<QuerySnapshot<EpaySessionStatus>>
  readonly fetchPayments?: () => Promise<EpaySessionStatus>
  readonly inFlight: Map<string, string | null>
  readonly minIntervalMs?: number
  readonly now?: () => number
  readonly isDisposed?: () => boolean
}

async function ensureStoreHydrated(
  hydrated: ObservableSource<boolean>,
  isDisposed?: () => boolean
): Promise<boolean> {
  if (isDisposed?.()) return false
  if (hydrated.getSnapshot()) return true
  return await new Promise<boolean>((resolve) => {
    let settled = false
    const finish = (value: boolean) => {
      if (settled) return
      settled = true
      unsubscribe()
      resolve(value)
    }
    const unsubscribe = hydrated.subscribe(() => {
      if (isDisposed?.()) {
        finish(false)
      } else if (hydrated.getSnapshot()) {
        finish(true)
      }
    })
    if (isDisposed?.()) {
      finish(false)
    } else if (hydrated.getSnapshot()) {
      finish(true)
    }
  })
}

/**
 * Triggers a rate-limited automatic unpaid-fee check against the active school provider's
 * `epay` slice (preferring the shared `ctx.query` source when provided), reading and
 * persisting per-account cooldown timestamps on the plugin's scoped `epaySettingsStore`.
 */
export async function runEpayAutoCheck(
  options: EpayAutoCheckOptions
): Promise<EpayCheckResult | null> {
  const {
    session,
    provider,
    store,
    epaySource,
    fetchPayments,
    inFlight: checkingAccounts,
    minIntervalMs = MIN_EPAY_CHECK_INTERVAL_MS,
    now = Date.now,
    isDisposed,
  } = options

  if (!store.hydrated.getSnapshot()) {
    const hydratedOk = await ensureStoreHydrated(store.hydrated, isDisposed)
    if (!hydratedOk) return null
  }
  if (isDisposed?.()) return null

  const settings = store.source.getSnapshot()
  if (!settings.notifyEnabled) return null

  const initialAuth = session.getSnapshot()
  if (initialAuth.isAuthenticated === false) return null
  const { username, credential } = initialAuth
  if (!username || !credential) return null

  if (checkingAccounts.get(username) === credential) return null

  const account = settings.accountSettings[username]
  const lastCheckedAt = account?.lastCheckedAt ?? 0
  if (now() - lastCheckedAt < minIntervalMs) return null

  const activeProvider = provider.getSnapshot().provider
  if (activeProvider?.id !== "ysu" || !hasSlice(activeProvider, "cas")) return null
  if (!epaySource && !fetchPayments) return null

  checkingAccounts.set(username, credential)

  try {
    const status = epaySource ? await epaySource.getSnapshot().refresh() : await fetchPayments!()
    if (isDisposed?.() || !status) return null

    const currentAuth = session.getSnapshot()
    if (
      provider.getSnapshot().provider !== activeProvider ||
      currentAuth.isAuthenticated === false ||
      currentAuth.username !== username ||
      currentAuth.credential !== credential ||
      !store.source.getSnapshot().notifyEnabled
    ) {
      return null
    }

    const unpaid = status.unpaid
    store.actions.setLastCheckedAt(username, now())
    return {
      hasUnpaid: unpaid.length > 0,
      count: unpaid.length,
      total: unpaid.reduce((sum, record) => sum + Math.round(record.amountN * 100), 0) / 100,
    }
  } catch {
    return null
  } finally {
    if (checkingAccounts.get(username) === credential) {
      checkingAccounts.delete(username)
    }
  }
}
