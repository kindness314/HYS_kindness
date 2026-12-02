import { defineStore, type PluginStorageService } from "@orahako/sdk"

export const MIN_EPAY_CHECK_INTERVAL_MS = 3 * 3600 * 1000
const COOLDOWN_KEY = "epay-reminder-cooldowns"

export interface EpaySettingsState {
  readonly notifyEnabled: boolean
}

export const epaySettingsStore = defineStore({
  init: (): EpaySettingsState => ({
    notifyEnabled: true,
  }),
  persist: {
    key: "epay-settings",
    mode: "local",
    version: 2,
    migrate(persisted) {
      const disabled = typeof persisted === "object" && persisted !== null &&
        "notifyEnabled" in persisted && persisted.notifyEnabled === false
      return { notifyEnabled: !disabled }
    },
  },
  actions: {
    setNotifyEnabled(ctx, notifyEnabled: boolean) {
      ctx.set((prev) => (prev.notifyEnabled === notifyEnabled ? prev : { notifyEnabled }))
    },
  },
})

export type EpaySettingsStoreInstance = ReturnType<typeof epaySettingsStore.create>

export interface EpayCooldowns {
  isCoolingDown(username: string): boolean
  recordSuccess(username: string): void
}

interface EpayReminderStores {
  readonly settings: EpaySettingsStoreInstance
  readonly cooldowns: EpayCooldowns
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

export function createEpayReminderStores(
  storage?: PluginStorageService,
  persistCooldowns = false,
  now = Date.now,
): EpayReminderStores {
  const secure = persistCooldowns ? storage?.secure : undefined
  const checks = new Map<string, number>()
  let writeQueue = Promise.resolve()

  function persistCooldownsSnapshot(payload: string | null): Promise<void> {
    if (!secure) return writeQueue
    writeQueue = writeQueue.then(() => payload === null
      ? secure.removeItem(COOLDOWN_KEY)
      : secure.setItem(COOLDOWN_KEY, payload)
    ).catch(() => {
      // Keep the active cooldown in memory if secure persistence fails.
    })
    return writeQueue
  }

  const cooldowns: EpayCooldowns = {
    isCoolingDown(username) {
      return isRecent(checks.get(username), now())
    },
    recordSuccess(username) {
      const checkedAt = now()
      for (const [account, timestamp] of checks) {
        if (!isRecent(timestamp, checkedAt)) checks.delete(account)
      }
      checks.set(username, checkedAt)
      if (secure) void persistCooldownsSnapshot(JSON.stringify(Object.fromEntries(checks)))
    },
  }

  const settings = epaySettingsStore.create(storage && {
    secure: storage.secure,
    local: {
      async getItem(key) {
        const [legacy, saved] = await Promise.all([
          storage.local.getItem(key).catch(() => null),
          secure?.getItem(COOLDOWN_KEY).catch(() => null) ?? null,
        ])
        const restoredAt = now()
        for (const [username, timestamp] of Object.entries(parseRecord(saved))) {
          if (username && isRecent(timestamp, restoredAt)) checks.set(username, timestamp)
        }
        const oldSettings = parseRecord(legacy)
        if (oldSettings.version === 1) {
          const oldAccounts = readRecord(readRecord(oldSettings.state).accountSettings)
          for (const [username, metadata] of Object.entries(oldAccounts)) {
            const timestamp = readRecord(metadata).lastCheckedAt
            if (username && isRecent(timestamp, restoredAt) && timestamp > (checks.get(username) ?? -1)) {
              checks.set(username, timestamp)
            }
          }
        }
        if (secure) {
          const sanitized = checks.size > 0 ? JSON.stringify(Object.fromEntries(checks)) : null
          if (sanitized !== saved) await persistCooldownsSnapshot(sanitized)
        }
        // Let the secure write settle before the settings store scrubs the legacy state.
        return legacy
      },
      setItem: (key, value) => storage.local.setItem(key, value),
      removeItem: (key) => storage.local.removeItem(key),
    },
  })

  return { settings, cooldowns }
}
