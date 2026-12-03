import { setImmediate as flush } from "node:timers/promises"
import { expect, it, vi } from "vitest"
import type { PluginKeyValueStorage } from "@orahako/sdk"
import { createEpayReminderStores, MIN_EPAY_CHECK_INTERVAL_MS } from "../src/store"

const now = 1_760_000_000_000
const settingsKey = "epay-settings"
const cooldownKey = "epay-shown-reminder-cooldowns"
const preference = (notifyEnabled: boolean) => JSON.stringify({ version: 3, state: { notifyEnabled } })

function memory(initial: Record<string, string> = {}): PluginKeyValueStorage {
  const data = new Map(Object.entries(initial))
  return {
    getItem: async (key) => data.get(key) ?? null,
    setItem: async (key, value) => { data.set(key, value) },
    removeItem: async (key) => { data.delete(key) },
  }
}

it("publishes only a saved opt-in and suppresses a failed opt-out until it can be retried", async () => {
  const local = memory({ [settingsKey]: preference(false) })
  const write = vi.spyOn(local, "setItem")
  const { settings } = createEpayReminderStores({ local, secure: memory() })
  await flush()

  write.mockRejectedValueOnce(new Error("unavailable"))
  await settings.actions.setNotifyEnabled(true)
  expect(settings.source.getSnapshot()).toMatchObject({ notifyEnabled: false, failedNotifyEnabled: true })
  expect(await local.getItem(settingsKey)).toBe(preference(false))
  await settings.actions.setNotifyEnabled(true)
  expect(settings.source.getSnapshot().notifyEnabled).toBe(true)
  expect(await local.getItem(settingsKey)).toBe(preference(true))

  write.mockRejectedValueOnce(new Error("unavailable"))
  const disable = settings.actions.setNotifyEnabled(false)
  expect(settings.source.getSnapshot()).toMatchObject({ notifyEnabled: true, remindersPaused: true })
  await disable
  expect(settings.source.getSnapshot()).toMatchObject({ notifyEnabled: true, remindersPaused: true, failedNotifyEnabled: false })
  expect(await local.getItem(settingsKey)).toBe(preference(true))
  await settings.actions.setNotifyEnabled(false)
  expect(settings.source.getSnapshot()).toEqual({ notifyEnabled: false })
  expect(await local.getItem(settingsKey)).toBe(preference(false))
  settings.dispose()
})

it("does not include a failed account in a concurrent successful secure write", async () => {
  const secure = memory()
  const storage = { local: memory(), secure }
  const { cooldowns, settings } = createEpayReminderStores(storage, true, () => now)
  await flush()
  const write = Promise.withResolvers<void>()
  vi.spyOn(secure, "setItem").mockReturnValueOnce(write.promise)
  const failed = expect(cooldowns.recordShownReminder("account-a")).rejects.toThrow("unavailable")
  const saved = cooldowns.recordShownReminder("account-b")
  await flush()
  expect(cooldowns.isCoolingDown("account-a")).toBe(false)
  write.reject(new Error("unavailable"))
  await failed
  await saved
  expect(JSON.parse((await secure.getItem(cooldownKey))!)).toEqual({ "account-b": now })
  expect(cooldowns.isCoolingDown("account-b")).toBe(true)
  settings.dispose()
})

it("merges a late secure write with a different account's success after remount", async () => {
  const secure = memory({ [cooldownKey]: JSON.stringify({ expired: now - MIN_EPAY_CHECK_INTERVAL_MS }) })
  const storage = { local: memory(), secure }
  const hostScope = {}
  const first = createEpayReminderStores(storage, true, () => now, hostScope)
  await flush()
  const nativeWrite = secure.setItem
  const writes = Promise.withResolvers<void>()
  vi.spyOn(secure, "setItem").mockImplementationOnce(async (key, value) => {
    await writes.promise
    await nativeWrite(key, value)
  })
  const a = first.cooldowns.recordShownReminder("account-a")
  await flush()
  first.settings.dispose()
  vi.resetModules()
  const { createEpayReminderStores: remount } = await import("../src/store")
  const next = remount({ local: { ...storage.local }, secure: { ...secure } }, true, () => now, hostScope)
  await flush()
  const b = next.cooldowns.recordShownReminder("account-b")
  await flush()
  writes.resolve()
  await Promise.all([a, b])
  expect(JSON.parse((await secure.getItem(cooldownKey))!)).toEqual({ "account-a": now, "account-b": now })
  next.settings.dispose()
})

it("restores a shown reminder's cooldown without restoring an empty check", async () => {
  const storage = { local: memory(), secure: memory() }
  const first = createEpayReminderStores(storage, true, () => now, {})
  await flush()
  first.cooldowns.recordEmptyCheck("account-a")
  await first.cooldowns.recordShownReminder("account-b")
  expect(first.cooldowns.isCoolingDown("account-a")).toBe(true)
  first.settings.dispose()

  const next = createEpayReminderStores(storage, true, () => now, {})
  await flush()
  expect(next.cooldowns.isCoolingDown("account-a")).toBe(false)
  expect(next.cooldowns.isCoolingDown("account-b")).toBe(true)
  next.settings.dispose()
})

const communityKey = `orahako-plugin:kindness.epay:${settingsKey}`
const builtInKey = `orahako-plugin:orahako.epay:${settingsKey}`

function browserStorage(initial: Record<string, string>) {
  const values = new Map(Object.entries(initial))
  return {
    localStorage: {
      getItem: vi.fn((key: string) => values.get(key) ?? null),
      setItem: vi.fn((key: string, value: string) => { values.set(key, value) }),
      removeItem: (key: string) => { values.delete(key) },
      clear: () => values.clear(),
      key: (index: number) => [...values.keys()][index] ?? null,
      get length() { return values.size },
    },
  }
}

it.each([true, false])("requires a new opt-in after upgrading v2 notifyEnabled=%s", async (notifyEnabled) => {
  const browser = browserStorage({ [communityKey]: JSON.stringify({ version: 2, state: { notifyEnabled } }) })
  const first = createEpayReminderStores(undefined, false, () => now, undefined, browser)
  await flush()
  expect(first.settings.source.getSnapshot().notifyEnabled).toBe(false)
  expect(browser.localStorage.getItem(communityKey)).toBe(preference(false))
  await first.settings.actions.setNotifyEnabled(true)
  first.settings.dispose()

  const next = createEpayReminderStores(undefined, false, () => now, undefined, browser)
  await flush()
  expect(next.settings.source.getSnapshot().notifyEnabled).toBe(true)
  next.settings.dispose()
})

it("reports a failed durable opt-out even when the injected host adapter would resolve it", async () => {
  const browser = browserStorage({ [communityKey]: preference(true) })
  const hostLocal = memory()
  const hostWrite = vi.spyOn(hostLocal, "setItem")
  const { settings } = createEpayReminderStores({ local: hostLocal, secure: memory() }, false, () => now, undefined, browser)
  await flush()
  browser.localStorage.setItem.mockImplementationOnce(() => { throw new DOMException("Unavailable", "QuotaExceededError") })
  await settings.actions.setNotifyEnabled(false)
  expect(settings.source.getSnapshot()).toMatchObject({ notifyEnabled: true, remindersPaused: true, failedNotifyEnabled: false })
  expect(browser.localStorage.getItem(communityKey)).toBe(preference(true))
  await settings.actions.setNotifyEnabled(false)
  expect(browser.localStorage.getItem(communityKey)).toBe(preference(false))
  expect(hostWrite).not.toHaveBeenCalled()
  settings.dispose()
})

it.each([false, true])("reads only the community preference when built-in data exists (%s)", async (explicitOptIn) => {
  const legacy = JSON.stringify({ version: 1, state: { notifyEnabled: true, accountSettings: {
    recent: { lastCheckedAt: now - 1 },
  } } })
  const browser = browserStorage({ [builtInKey]: legacy, ...(explicitOptIn ? { [communityKey]: preference(true) } : {}) })
  const secure = memory()
  const backends = { secure, local: memory() }
  const first = createEpayReminderStores(backends, true, () => now, {}, browser)
  await flush()
  expect(first.settings.source.getSnapshot().notifyEnabled).toBe(explicitOptIn)
  expect(first.cooldowns.isCoolingDown("recent")).toBe(false)
  expect(browser.localStorage.getItem.mock.calls.every(([key]) => key === communityKey)).toBe(true)
  expect(browser.localStorage.setItem).not.toHaveBeenCalled()
  first.settings.dispose()
})

it("can retry hydration after the browser blocks access to localStorage", async () => {
  const browser = browserStorage({ [communityKey]: preference(true) })
  let blocked = true
  const browserAccess = { get localStorage() {
    if (blocked) throw new DOMException("Blocked", "SecurityError")
    return browser.localStorage
  } }
  const { settings, retryHydration } = createEpayReminderStores(undefined, false, () => now, undefined, browserAccess)
  await flush()
  expect(settings.hydrated.getSnapshot()).toBe(false)
  expect(settings.source.getSnapshot()).toMatchObject({ notifyEnabled: false, hydrationFailed: true })
  blocked = false
  retryHydration()
  await flush()
  expect(settings.hydrated.getSnapshot()).toBe(true)
  expect(settings.source.getSnapshot()).toEqual({ notifyEnabled: true })
  settings.dispose()
})
