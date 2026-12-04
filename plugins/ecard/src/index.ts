import { CreditCard } from "lucide-react"
import manifest from "../manifest.json"
import { hasSlice, requireSlice, type QuerySnapshot } from "@orahako/academic-sdk"
import { definePlugin, validatePluginManifest, type ObservableSource } from "@orahako/sdk"
import { createLastResultQuery } from "../../shared/last-result-query"
import { createEcardClient } from "./client"
import { ecardDictionary, type EcardDictionary } from "./dictionary"
import {
  EcardPage,
  type EcardPageInject,
  type EcardPageProps,
} from "./page"
import type { EcardBalance, EcardSessionStatus, EcardStudentProfile } from "./types"
import {
  ECARD_BALANCE_WIDGET_ID,
  EcardSummaryWidget,
  type EcardSummaryWidgetInject,
  type EcardSummaryWidgetProps,
} from "./widget"

const ecardManifest = validatePluginManifest(manifest)
export const ECARD_PLUGIN_ID = ecardManifest.id
const ECARD_PROFILE_FEATURE = `${ECARD_PLUGIN_ID}:profile`

const ONE_HOUR_TTL_MS = 1000 * 60 * 60

interface OptionalProfileService {
  readonly avatarUrl?: ObservableSource<string | null>
}

declare module "@orahako/sdk" {
  interface OrahakoServiceMap {
    profile: OptionalProfileService
  }
}

const STATIC_EMPTY_STUDENT_PROFILE: ObservableSource<QuerySnapshot<EcardStudentProfile>> = {
  getSnapshot: () => ({
    status: "idle",
    data: undefined,
    error: null,
    isLoading: false,
    isRefreshing: false,
    isStale: false,
    updatedAt: null,
    refresh: async () => undefined,
  }),
  subscribe: () => () => undefined,
}

const STATIC_NULL_AVATAR: ObservableSource<string | null> = {
  getSnapshot: () => null,
  subscribe: () => () => undefined,
}
export type {
  EcardBalance,
  EcardDictionary,
  EcardPageInject,
  EcardPageProps,
  EcardSessionStatus,
  EcardStudentProfile,
  EcardSummaryWidgetInject,
  EcardSummaryWidgetProps,
}

export const ecardPlugin = definePlugin({
  manifest: ecardManifest,
  inject: ["ui", "router", "i18n", "provider", "session", "query"] as const,
  optionalInject: ["overview", "profile"] as const,
  apply(ctx) {
    const { ui, router, i18n, provider, session, query, overview } = ctx
    const profileService = (ctx as { readonly profile?: OptionalProfileService }).profile
    i18n.register(ecardDictionary)
    let disposed = false

    query.registerPolicy(ECARD_PLUGIN_ID, { ttl: ONE_HOUR_TTL_MS, persist: false })
    query.registerPolicy(ECARD_PROFILE_FEATURE, { ttl: ONE_HOUR_TTL_MS, persist: false })
    const ecardClient = createEcardClient(session, undefined, provider.state)

    const ecardSource = createLastResultQuery<EcardSessionStatus>(query.source, session.state, provider.state, {
      feature: ECARD_PLUGIN_ID,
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
      fetcher: (activeProvider) => ecardClient.fetchBalance(requireSlice(activeProvider, "cas")),
    })
    const rawStudentProfileSource = query.source<EcardStudentProfile, "studentProfile">({
      feature: ECARD_PROFILE_FEATURE,
      slice: "studentProfile",
      enabled: () => {
        const activeProvider = provider.getSnapshot?.()?.provider
        return (
          !disposed &&
          session.getSnapshot?.()?.isAuthenticated === true &&
          activeProvider?.id === "ysu" &&
          hasSlice(activeProvider, "studentProfile")
        )
      },
      fetcher: async (activeProvider): Promise<EcardStudentProfile> => {
        const { username } = session.getSnapshot()
        const info = await requireSlice(activeProvider, "studentProfile").getStudentInfo()
        if (!username || info.studentId !== username) return {}
        return {
          ...(info.name !== undefined ? { name: info.name } : {}),
          studentId: info.studentId,
          ...(info.department !== undefined ? { department: info.department } : {}),
        }
      },
    })
    const studentProfileSource: ObservableSource<QuerySnapshot<EcardStudentProfile>> =
      rawStudentProfileSource &&
      typeof rawStudentProfileSource.getSnapshot === "function" &&
      typeof rawStudentProfileSource.subscribe === "function"
        ? rawStudentProfileSource
        : STATIC_EMPTY_STUDENT_PROFILE
    const avatarUrlSource: ObservableSource<string | null> =
      profileService?.avatarUrl ?? STATIC_NULL_AVATAR

    const pullRefresh = {
      onRefresh: ecardSource.refresh,
      // canary.8 uses the same shell button at every width when the gesture is disabled.
      gesture: globalThis.navigator?.maxTouchPoints !== 0,
    }

    ui.registerPage(
      {
        id: "index",
        route: ECARD_PLUGIN_ID,
        title: "一卡通余额",
        titleKey: "ecard.title",
        capability: "cas",
        dictionary: ecardDictionary,
        pullRefresh,
        inject: (): EcardPageInject => ({
          hooks: {
            session: session.state,
            provider: provider.state,
            ecard: ecardSource,
            studentProfile: studentProfileSource,
            avatarUrl: avatarUrlSource,
          },
          openAvatar: router?.push ? () => router.push({ route: "avatar" }) : undefined,
        }),
      },
      EcardPage
    )
    ui.registerNavigation({
      id: "ecard",
      title: "一卡通余额",
      titleKey: "ecard.nav",
      page: "index",
      icon: CreditCard,
      group: "fees",
      capability: "cas",
      order: 10,
    })

    overview?.registerWidget(
      {
        id: ECARD_BALANCE_WIDGET_ID,
        title: "一卡通余额",
        titleKey: "widget.title",
        description: "查看一卡通余额，点击进入详情页。",
        descriptionKey: "widget.description",
        icon: CreditCard,
        region: "summary",
        defaultVisible: false,
        order: 10,
        slice: "cas",
        dictionary: ecardDictionary,
        inject: (): EcardSummaryWidgetInject => ({
          hooks: {
            session: session.state,
            provider: provider.state,
            ecard: ecardSource,
          },
          ecardHref: router.href({ route: ECARD_PLUGIN_ID }),
          openEcard: () => {
            router.push({ route: ECARD_PLUGIN_ID })
          },
        }),
      },
      EcardSummaryWidget
    )

    ctx.effect(() => () => {
      disposed = true
      ecardSource.dispose()
      ecardClient.reset()
    })
  },
})

export default ecardPlugin
