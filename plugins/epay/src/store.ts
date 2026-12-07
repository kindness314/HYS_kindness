import {
  createObservableSource,
  type PluginStorageService,
  type StoreActionContext,
  type StoreInstance,
} from "@orahako/sdk"

export const MIN_EPAY_CHECK_INTERVAL_MS = 3 * 3600 * 1000
const SETTINGS_KEY = "epay-settings"
const SETTINGS_VERSION = 3
const COOLDOWN_KEY = "epay-shown-reminder-cooldowns"
const coordinatorKey = Symbol.for("orahako.kindness.epay.cooldown-coordinators")

interface CooldownCoordinator {
  checks: Map<string, number>
  emptyChecks?: Map<string, number>
  queue: Promise<void>
  preferenceQueue?: Promise<void>
}

const realm = globalThis as typeof globalThis & {
  [coordinatorKey]?: WeakMap<object, CooldownCoordinator>
}
const coordinators = realm[coordinatorKey] ??= new WeakMap<object, CooldownCoordinator>()

export interface EpaySettingsState {
  readonly hydrationFailed?: boolean
  readonly notifyEnabled: boolean
  readonly remindersPaused?: boolean
  readonly saving?: boolean
  readonly failedNotifyEnabled?: boolean
}

interface EpaySettingsActions {
  setNotifyEnabled(context: StoreActionContext<EpaySettingsState>, next: boolean): Promise<void>
}

export type EpaySettingsStoreInstance = StoreInstance<EpaySettingsState, EpaySettingsActions>

interface EpayReminderStores {
  readonly settings: EpaySettingsStoreInstance
  readonly cooldowns: EpayCooldowns
  retryHydration(): void
}

export interface EpayCooldowns {
  readonly deliveryScope?: object
  isCoolingDown(username: string): boolean
  readonly now: () => number
  recordEmptyCheck(username: string): void
  recordShownReminder(username: string, checkedAt?: number): Promise<void>
}

function readRecord(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {}
}

function parseRecord(raw: string | null): Record<string, unknown> {
  try {
    return readRecord(raw === null ? null : JSON.parse(raw))
  } catch {
    return {}
  }
}

function isRecent(checkedAt: unknown, now: number): checkedAt is number {
  return typeof checkedAt === "number" && checkedAt >= 0 && checkedAt <= now &&
    now - checkedAt < MIN_EPAY_CHECK_INTERVAL_MS
}

function recentChecks(raw: string | null, now: number): Map<string, number> {
  const checks = new Map<string, number>()
  for (const [username, checkedAt] of Object.entries(parseRecord(raw))) {
    if (username && isRecent(checkedAt, now)) checks.set(username, checkedAt)
  }
  return checks
}

function rememberCheck(checks: Map<string, number>, username: string, checkedAt: number): void {
  for (const [account, timestamp] of checks) {
    if (!isRecent(timestamp, checkedAt)) checks.delete(account)
  }
  checks.set(username, checkedAt)
}

function encodeSettings(notifyEnabled: boolean): string {
  return JSON.stringify({ version: SETTINGS_VERSION, state: { notifyEnabled } })
}

export function createEpayReminderStores(
  storage?: PluginStorageService,
  persistCooldowns = false,
  now = Date.now,
  hostScope?: object,
): EpayReminderStores {
  const local = storage?.local
  const nativeStorage = persistCooldowns ? storage?.secure : undefined
  const preferences = nativeStorage ?? local
  const scopeKey = nativeStorage && (hostScope ?? nativeStorage)
  const coordinator: CooldownCoordinator = (scopeKey && coordinators.get(scopeKey)) ?? {
    checks: new Map<string, number>(),
    queue: Promise.resolve(),
  }
  if (scopeKey) coordinators.set(scopeKey, coordinator)
  const emptyChecks = nativeStorage ? (coordinator.emptyChecks ??= new Map<string, number>()) : undefined
  const source = createObservableSource<EpaySettingsState>({ notifyEnabled: false })
  const hydrated = createObservableSource(!preferences)
  let disposed = false
  let resumeRead: (() => void) | undefined

  function retryHydration() {
    const resume = resumeRead
    resumeRead = undefined
    resume?.()
  }

  function enqueue<T>(operation: () => Promise<T>, queue: "queue" | "preferenceQueue" = "queue"): Promise<T> {
    if (!nativeStorage) return operation()
    const result = (coordinator[queue] ?? Promise.resolve()).then(operation)
    coordinator[queue] = result.then(() => {}, () => {})
    return result
  }

  const cooldowns: EpayCooldowns = {
    deliveryScope: scopeKey ? coordinator : undefined,
    now,
    isCoolingDown(username) {
      const currentTime = now()
      return isRecent(coordinator.checks.get(username), currentTime) ||
        isRecent(emptyChecks?.get(username), currentTime)
    },
    recordEmptyCheck(username) {
      // An empty result only throttles this running app. A restart may check again.
      rememberCheck(emptyChecks ?? coordinator.checks, username, now())
    },
    async recordShownReminder(username, checkedAt = now()) {
      if (!nativeStorage) {
        rememberCheck(coordinator.checks, username, checkedAt)
        return
      }
      return enqueue(async () => {
        const checks = recentChecks(await nativeStorage.getItem(COOLDOWN_KEY), now())
        checks.set(username, checkedAt)
        await nativeStorage.setItem(COOLDOWN_KEY, JSON.stringify(Object.fromEntries(checks)))
        coordinator.checks = checks
      })
    },
  }

  async function restoreSettings(backend: NonNullable<typeof preferences>) {
    if (disposed) return
    const raw = await backend.getItem(SETTINGS_KEY)
    if (disposed) return
    // An existing secure value takes precedence over the previous local preference.
    const legacyStorage = nativeStorage && raw === null ? local : undefined
    const saved = parseRecord(legacyStorage ? await legacyStorage.getItem(SETTINGS_KEY) : raw)
    if (disposed) return
    // Earlier versions could store an enabled default as though the user had opted in.
    if ((saved.version === 1 || saved.version === 2) && (legacyStorage || !nativeStorage)) {
      await (legacyStorage ?? backend).setItem(SETTINGS_KEY, encodeSettings(false))
    }
    const notifyEnabled = saved.version === SETTINGS_VERSION && readRecord(saved.state).notifyEnabled === true
    if (!disposed && legacyStorage) await backend.setItem(SETTINGS_KEY, encodeSettings(notifyEnabled))
    if (disposed) return
    source.set({ notifyEnabled })
    hydrated.set(true)
  }

  async function hydrate(backend: NonNullable<typeof preferences>) {
    while (!disposed) {
      try {
        if (nativeStorage) {
          await enqueue(async () => {
            if (disposed) return
            const secureRaw = await nativeStorage.getItem(COOLDOWN_KEY)
            const checks = recentChecks(secureRaw, now())
            const sanitized = checks.size ? JSON.stringify(Object.fromEntries(checks)) : null
            if (sanitized !== secureRaw) {
              if (sanitized === null) await nativeStorage.removeItem(COOLDOWN_KEY)
              else await nativeStorage.setItem(COOLDOWN_KEY, sanitized)
            }
            coordinator.checks = checks
          })
        }
        await enqueue(() => restoreSettings(backend), "preferenceQueue")
        return
      } catch {
        if (disposed) return
        await new Promise<void>((resolve) => {
          resumeRead = resolve
          source.set({ notifyEnabled: false, hydrationFailed: true })
        })
      }
    }
  }

  const settings = {
    source,
    hydrated,
    actions: {
      async setNotifyEnabled(next: boolean) {
        const { notifyEnabled, saving, failedNotifyEnabled } = source.getSnapshot()
        if (disposed || !hydrated.getSnapshot() || saving ||
          (notifyEnabled === next && failedNotifyEnabled === undefined)) return
        const remindersPaused = !next
        source.set({ notifyEnabled, remindersPaused, saving: true })
        try {
          if (preferences) {
            await enqueue(() => preferences.setItem(SETTINGS_KEY, encodeSettings(next)), "preferenceQueue")
          }
        } catch {
          if (!disposed) source.set({ notifyEnabled, remindersPaused, failedNotifyEnabled: next })
          return
        }
        if (!disposed) source.set({ notifyEnabled: next })
      },
    },
    dispose() {
      disposed = true
      retryHydration()
    },
  }
  if (preferences) void hydrate(preferences)
  return { settings, cooldowns, retryHydration }
}
