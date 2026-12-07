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

it("keeps a saved Android opt-out across remount while the old local opt-in still exists", async () => {
  const local = memory({ [settingsKey]: preference(true) })
  const secure = memory()
  const backends = { local, secure }
  const { settings } = createEpayReminderStores(backends, true, () => now)
  await flush()
  expect(settings.source.getSnapshot().notifyEnabled).toBe(true)

  vi.spyOn(secure, "setItem").mockRejectedValueOnce(new Error("unavailable"))
  await settings.actions.setNotifyEnabled(false)
  expect(settings.source.getSnapshot()).toMatchObject({ notifyEnabled: true, remindersPaused: true, failedNotifyEnabled: false })
  await settings.actions.setNotifyEnabled(false)
  expect(settings.source.getSnapshot()).toEqual({ notifyEnabled: false })
  settings.dispose()

  expect(await local.getItem(settingsKey)).toBe(preference(true))
  const next = createEpayReminderStores(backends, true, () => now, {})
  await flush()
  expect(next.settings.source.getSnapshot()).toEqual({ notifyEnabled: false })
  next.settings.dispose()
})

it("saves an Android opt-out while a cooldown write is pending", async () => {
  const secure = memory({ [settingsKey]: preference(true) })
  const { cooldowns, settings } = createEpayReminderStores({ local: memory(), secure }, true, () => now)
  await flush()
  const gate = Promise.withResolvers<void>()
  const write = secure.setItem
  vi.spyOn(secure, "setItem").mockImplementationOnce(async (key, value) => {
    await gate.promise
    await write(key, value)
  })
  const cooldown = cooldowns.recordShownReminder("account-a")
  await flush()
  const optOut = settings.actions.setNotifyEnabled(false)
  await flush()
  const savedWhileCooldownPending = await secure.getItem(settingsKey)
  gate.resolve()
  await Promise.all([cooldown, optOut])
  expect(savedWhileCooldownPending).toBe(preference(false))
  settings.dispose()
})

it("waits for durable migration before using an older Android opt-in", async () => {
  const local = memory({ [settingsKey]: preference(true) })
  const secure = memory()
  vi.spyOn(secure, "setItem").mockRejectedValueOnce(new Error("unavailable"))
  const { settings, retryHydration } = createEpayReminderStores({ local, secure }, true, () => now)
  await flush()
  expect(settings.hydrated.getSnapshot()).toBe(false)
  expect(settings.source.getSnapshot()).toEqual({ notifyEnabled: false, hydrationFailed: true })
  retryHydration()
  await flush()
  expect(settings.hydrated.getSnapshot()).toBe(true)
  expect(settings.source.getSnapshot()).toEqual({ notifyEnabled: true })
  settings.dispose()
})

it("retries a rejected secure read without falling back to an older Android opt-in", async () => {
  const local = memory({ [settingsKey]: preference(true) })
  const secure = memory({ [settingsKey]: preference(false) })
  const read = secure.getItem
  let blocked = true
  vi.spyOn(secure, "getItem").mockImplementation(async (key) => {
    if (blocked && key === settingsKey) throw new Error("unavailable")
    return read(key)
  })
  const { settings, retryHydration } = createEpayReminderStores({ local, secure }, true, () => now)
  await flush()
  expect(settings.hydrated.getSnapshot()).toBe(false)
  expect(settings.source.getSnapshot()).toEqual({ notifyEnabled: false, hydrationFailed: true })
  blocked = false
  retryHydration()
  await flush()
  expect(settings.hydrated.getSnapshot()).toBe(true)
  expect(settings.source.getSnapshot()).toEqual({ notifyEnabled: false })
  settings.dispose()
})

it.each([true, false])("requires a new opt-in after upgrading v2 notifyEnabled=%s", async (notifyEnabled) => {
  const local = memory({ [settingsKey]: JSON.stringify({ version: 2, state: { notifyEnabled } }) })
  const storage = { local, secure: memory() }
  const first = createEpayReminderStores(storage, false, () => now)
  await flush()
  expect(first.settings.source.getSnapshot().notifyEnabled).toBe(false)
  expect(await local.getItem(settingsKey)).toBe(preference(false))
  await first.settings.actions.setNotifyEnabled(true)
  first.settings.dispose()

  const next = createEpayReminderStores(storage, false, () => now)
  await flush()
  expect(next.settings.source.getSnapshot().notifyEnabled).toBe(true)
  next.settings.dispose()
})

it("can retry hydration after the scoped storage adapter rejects a read", async () => {
  const local = memory({ [settingsKey]: preference(true) })
  vi.spyOn(local, "getItem").mockRejectedValueOnce(new DOMException("Blocked", "SecurityError"))
  const { settings, retryHydration } = createEpayReminderStores({ local, secure: memory() })
  await flush()
  expect(settings.hydrated.getSnapshot()).toBe(false)
  expect(settings.source.getSnapshot()).toMatchObject({ notifyEnabled: false, hydrationFailed: true })
  retryHydration()
  await flush()
  expect(settings.hydrated.getSnapshot()).toBe(true)
  expect(settings.source.getSnapshot()).toEqual({ notifyEnabled: true })
  settings.dispose()
})
