import { Wallet } from "lucide-react"
import { toast } from "sonner"
import manifest from "../manifest.json"
import { requireSlice } from "@orahako/academic-sdk"
import { definePlugin, validatePluginManifest, type PluginNativeService } from "@orahako/sdk"
import { createLastResultQuery } from "../../shared/last-result-query"
import { canQueryYsuCas } from "../../shared/ysu-cas"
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

interface NativeAppLifecycleBridge {
  getState(): Promise<AppState>
  addListener(event: "appStateChange", listener: (state: AppState) => void): Promise<AppStateListener>
}

interface LegacyCapacitorGlobal {
  getPlatform?(): string
  isNativePlatform?(): boolean
  readonly Plugins?: { readonly App?: NativeAppLifecycleBridge }
}

function readLegacyCapacitor(): LegacyCapacitorGlobal | undefined {
  if (typeof window === "undefined") return undefined
  return (window as Window & { readonly Capacitor?: LegacyCapacitorGlobal }).Capacitor
}

function resolvePlatformRuntime(nativeService?: PluginNativeService) {
  const legacy = readLegacyCapacitor()
  const legacyNative = legacy?.isNativePlatform?.() === true
  const isNative = nativeService !== undefined ? nativeService.isNative : legacyNative
  // Persist reminder cooldowns on any native host (Android, HarmonyOS, iOS, etc.);
  // when only the legacy Capacitor bridge is present, keep its Android-only behavior.
  const persistCooldowns = nativeService !== undefined
    ? nativeService.isNative
    : legacyNative && legacy?.getPlatform?.() === "android"
  const nativeOnForeground = typeof nativeService?.onForeground === "function"
    ? (listener: () => void) => nativeService.onForeground(listener)
    : undefined
  const legacyAppLifecycle = isNative && legacyNative ? legacy?.Plugins?.App : undefined
  return { isNative, persistCooldowns, nativeOnForeground, legacyAppLifecycle }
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
  optionalInject: ["router", "native"] as const,
  apply(ctx) {
    const { ui, slots, i18n, storage, provider, session, query, router, native } = ctx
    i18n.register(epayDictionary)
    const translate = i18n.translator(epayDictionary)

    let disposed = false
    const { persistCooldowns, nativeOnForeground, legacyAppLifecycle } = resolvePlatformRuntime(native)
    const unregisterPolicy = query.registerPolicy(EPAY_QUERY_FEATURE, { ttl: 60 * 60 * 1000, persist: false })
    ctx.effect(() => unregisterPolicy)
    const { settings: settingsStore, cooldowns, retryHydration } = createEpayReminderStores(
      storage, persistCooldowns, Date.now, persistCooldowns ? session.state : undefined,
    )
    const epayClient = createEpayClient(session, undefined, provider.state)

    const epaySource = createLastResultQuery<EpaySessionStatus>(query.source, session.state, provider.state, {
      feature: EPAY_QUERY_FEATURE,
      slice: "cas",
      requireActiveSession: true,
      enabled: () => !disposed && canQueryYsuCas(provider.getSnapshot(), session.getSnapshot(), false),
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
    const windowRef = typeof window === "undefined" ? undefined : window
    let unsubNativeForeground: (() => void) | undefined
    let nativeForegroundReady = false
    let appLifecycle = legacyAppLifecycle
    let nativeActive: boolean | undefined = !nativeOnForeground && appLifecycle ? undefined : true
    let nativeListener: AppStateListener | undefined
    const isForeground = () => documentRef?.visibilityState === "visible" && nativeActive === true

    const reminder = createEpayAutoChecker({
      session,
      provider,
      store: settingsStore,
      cooldowns,
      client: {
        fetchPending: epayClient.fetchPending,
        reset: epayClient.invalidatePending,
      },
      isForeground,
      onUnpaid: ({ count, total }) => {
        const message = translate("epay.unpaidNotify", { count, total: total.toFixed(2) })
        const id = router
          ? toast.warning(message, {
              action: {
                label: translate("epay.viewAction"),
                onClick: () => { router.push({ route: "kindness-epay" }) },
              },
            })
          : toast.warning(message)
        return () => { toast.dismiss(id) }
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
    if (nativeOnForeground) {
      try {
        unsubNativeForeground = nativeOnForeground(() => {
          if (disposed) return
          if (isForeground()) retryHydration()
          void reminder.sync({ foreground: true })
        })
        nativeForegroundReady = true
        appLifecycle = undefined
      } catch {
        // Some host canary builds throw inside native.onForeground; gracefully fall back.
        nativeForegroundReady = false
        if (appLifecycle) nativeActive = undefined
      }
    }
    void nativeForegroundReady
    let readingNativeState = false
    async function ensureNativeState() {
      if (!appLifecycle || disposed || readingNativeState || (nativeListener && nativeActive !== undefined)) return
      readingNativeState = true
      try {
        if (!nativeListener) {
          const listener = await appLifecycle.addListener("appStateChange", ({ isActive }) => {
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
          const { isActive } = await appLifecycle.getState()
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
    const hasWindowEvents = typeof windowRef?.addEventListener === "function"
    if (hasWindowEvents) {
      windowRef.addEventListener("pageshow", syncForeground)
      windowRef.addEventListener("focus", syncForeground)
    }
    void ensureNativeState()
    sync()

    ctx.effect(() => () => {
      disposed = true
      unsubSession()
      unsubProvider()
      unsubHydration()
      unsubSettings()
      try {
        unsubNativeForeground?.()
      } catch {
        // Ignore host unsubscribe errors during disposal
      }
      documentRef?.removeEventListener("visibilitychange", onVisibilityChange)
      if (hasWindowEvents && typeof windowRef?.removeEventListener === "function") {
        windowRef.removeEventListener("pageshow", syncForeground)
        windowRef.removeEventListener("focus", syncForeground)
      }
      void nativeListener?.remove().catch(() => {})
      reminder.dispose()
      epaySource.dispose()
      epayClient.reset()
      settingsStore.dispose()
    })
  },
})

export default epayPlugin
