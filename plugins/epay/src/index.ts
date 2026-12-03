import { Wallet } from "lucide-react"
import { toast } from "sonner"
import manifest from "../manifest.json"
import { hasSlice, requireSlice } from "@orahako/academic-sdk"
import { definePlugin, validatePluginManifest } from "@orahako/sdk"
import { createLastResultQuery } from "../../shared/last-result-query"
import { createEpayAutoChecker, type EpayAutoCheckOptions, type EpayCheckResult } from "./auto-check"
import { createEpayClient, toRecordStatus } from "./client"
import { epayDictionary, type EpayDictionary } from "./dictionary"
import {
  EpayPage,
  type EpayPageInject,
  type EpayPageProps,
} from "./page"
import {
  EpayNotificationSettings,
  type EpayNotificationSettingsInject,
  type EpayNotificationSettingsProps,
} from "./settings"
import "./slots"
import {
  createEpayReminderStores,
  type EpaySettingsState,
  type EpaySettingsStoreInstance,
} from "./store"
import type { EpayRecord, EpayRecordStatus, EpaySessionStatus } from "./types"

const epayManifest = validatePluginManifest(manifest)
export const EPAY_PLUGIN_ID = epayManifest.id
const EPAY_QUERY_FEATURE = `${EPAY_PLUGIN_ID}.v3`

interface AppState {
  readonly isActive: boolean
}

interface AppStateListener {
  remove(): Promise<void>
}

interface CapacitorApp {
  getState(): Promise<AppState>
  addListener(event: "appStateChange", listener: (state: AppState) => void): Promise<AppStateListener>
}

interface CapacitorWindow extends Window {
  readonly Capacitor?: {
    getPlatform(): string
    isNativePlatform(): boolean
    readonly Plugins?: { readonly App?: CapacitorApp }
  }
}

export type {
  EpayAutoCheckOptions,
  EpayCheckResult,
  EpayDictionary,
  EpayNotificationSettingsInject,
  EpayNotificationSettingsProps,
  EpayPageInject,
  EpayPageProps,
  EpayRecord,
  EpayRecordStatus,
  EpaySessionStatus,
  EpaySettingsState,
  EpaySettingsStoreInstance,
}

export const epayPlugin = definePlugin({
  manifest: epayManifest,
  inject: ["ui", "slots", "i18n", "storage", "provider", "session", "query"] as const,
  apply(ctx) {
    const { ui, slots, i18n, storage, provider, session, query } = ctx
    i18n.register(epayDictionary)
    const translate = i18n.translator(epayDictionary)

    let disposed = false
    const capacitor = typeof window === "undefined" ? undefined : (window as CapacitorWindow).Capacitor
    const native = capacitor?.isNativePlatform() === true
    const android = native && capacitor?.getPlatform() === "android"
    const unregisterPolicy = query.registerPolicy(EPAY_QUERY_FEATURE, { ttl: 60 * 60 * 1000, persist: false })
    ctx.effect(() => unregisterPolicy)
    const browser = typeof window !== "undefined" && (window.window === window || "localStorage" in window)
      ? window : undefined
    const { settings: settingsStore, cooldowns, retryHydration } = createEpayReminderStores(
      storage, android, Date.now, android ? session.state : undefined, browser,
    )
    const epayClient = createEpayClient(session)

    const epaySource = createLastResultQuery<EpaySessionStatus>(query.source, session.state, provider.state, {
      feature: EPAY_QUERY_FEATURE,
      slice: "cas",
      enabled: () => {
        const activeProvider = provider.getSnapshot().provider
        return (
          !disposed &&
          session.getSnapshot().isAuthenticated &&
          Boolean(session.getSnapshot().username) &&
          Boolean(session.getSnapshot().credential) &&
          activeProvider?.id === "ysu" &&
          hasSlice(activeProvider, "cas")
        )
      },
      fetcher: (activeProvider) => epayClient.fetchPayments(requireSlice(activeProvider, "cas")),
    })

    const getRecordStatus = (record: EpayRecord): EpayRecordStatus => toRecordStatus(record)

    const pullRefresh = {
      onRefresh: epaySource.refresh,
      gesture: globalThis.navigator?.maxTouchPoints !== 0,
    }

    ui.registerPage(
      {
        id: "index",
        route: "kindness-epay",
        title: "缴费查询",
        titleKey: "epay.title",
        capability: "cas",
        dictionary: epayDictionary,
        pullRefresh,
        inject: (): EpayPageInject => ({
          hooks: {
            session: session.state,
            provider: provider.state,
            epay: epaySource,
          },
          getRecordStatus,
        }),
      },
      EpayPage
    )

    ui.registerNavigation({
      id: "epay",
      title: "缴费查询",
      titleKey: "epay.nav",
      page: "index",
      icon: Wallet,
      group: "fees",
      capability: "cas",
      order: 20,
    })

    slots.inject("settings.notifications.appReminders", () =>
      slots.register(
        {
          id: "reminder-settings",
          slot: "settings.notifications.appReminders",
          order: 20,
          dictionary: epayDictionary,
          store: settingsStore,
          inject: (): EpayNotificationSettingsInject => ({
            hooks: {
              provider: provider.state,
              settingsHydrated: settingsStore.hydrated,
            },
            retryHydration,
          }),
        },
        EpayNotificationSettings
      )
    )

    const documentRef = typeof document === "undefined" ? undefined : document
    const nativeApp = native ? capacitor?.Plugins?.App : undefined
    let nativeActive: boolean | undefined = nativeApp ? undefined : true
    let nativeListener: AppStateListener | undefined
    const isForeground = () => documentRef?.visibilityState === "visible" && nativeActive === true

    const reminder = createEpayAutoChecker({
      session,
      provider,
      store: settingsStore,
      cooldowns,
      client: createEpayClient(session),
      isForeground,
      onUnpaid: ({ count, total }) => {
        toast.warning(translate("epay.unpaidNotify", { count, total: total.toFixed(2) }))
      },
    })
    const sync = () => { void reminder.sync() }
    const syncForeground = () => {
      if (isForeground()) retryHydration()
      sync()
    }
    const unsubSession = session.state.subscribe(sync)
    const unsubProvider = provider.state.subscribe(sync)
    const unsubHydration = settingsStore.hydrated.subscribe(sync)
    const unsubSettings = settingsStore.source.subscribe(sync)
    let readingNativeState = false
    async function ensureNativeState() {
      if (!nativeApp || disposed || readingNativeState || (nativeListener && nativeActive !== undefined)) return
      readingNativeState = true
      try {
        if (!nativeListener) {
          const listener = await nativeApp.addListener("appStateChange", ({ isActive }) => {
            if (disposed) return
            nativeActive = isActive
            syncForeground()
          })
          if (disposed) {
            await listener.remove()
            return
          }
          nativeListener = listener
        }
        if (nativeActive === undefined) {
          const { isActive } = await nativeApp.getState()
          if (disposed || nativeActive !== undefined) return
          nativeActive = isActive
          syncForeground()
        }
      } catch {
        // Retry missing registration or initial state on the next visible transition.
      } finally {
        readingNativeState = false
      }
    }
    const onVisibilityChange = () => {
      if (documentRef?.visibilityState === "visible") void ensureNativeState()
      syncForeground()
    }
    documentRef?.addEventListener("visibilitychange", onVisibilityChange)
    void ensureNativeState()
    sync()

    ctx.effect(() => () => {
      disposed = true
      unsubSession()
      unsubProvider()
      unsubHydration()
      unsubSettings()
      documentRef?.removeEventListener("visibilitychange", onVisibilityChange)
      void nativeListener?.remove().catch(() => {})
      reminder.dispose()
      epaySource.dispose()
      epayClient.reset()
      settingsStore.dispose()
    })
  },
})

export default epayPlugin
