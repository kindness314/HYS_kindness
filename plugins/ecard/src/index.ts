import { CreditCard } from "lucide-react"
import manifest from "../manifest.json"
import { hasSlice, requireSlice, type ProviderRuntimeSnapshot, type SessionSnapshot, type StudentInfo } from "@orahako/academic-sdk"
import { createObservableSource, definePlugin, validatePluginManifest, type ObservableSource } from "@orahako/sdk"
import { createLastResultQuery } from "../../shared/last-result-query"
import { safeProviderError } from "../../shared/service-request"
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
const nullAvatar = createObservableSource<string | null>(null)

declare module "@orahako/sdk" {
  interface OrahakoServiceMap {
    profile: { readonly avatarUrl: ObservableSource<string | null> }
  }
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
    const { ui, router, i18n, provider, session, query, overview, profile } = ctx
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
        const auth = session.getSnapshot()
        return (
          !disposed &&
          auth.hasHydrated && auth.isAuthenticated && !auth.sessionExpired &&
          Boolean(auth.username) && Boolean(auth.credential) &&
          activeProvider?.id === "ysu" &&
          hasSlice(activeProvider, "cas")
        )
      },
      fetcher: (activeProvider) => ecardClient.fetchBalance(requireSlice(activeProvider, "cas")),
    })

    function canQueryStudentProfile(auth: SessionSnapshot, runtime: ProviderRuntimeSnapshot): boolean {
      return (
        !disposed && auth.hasHydrated && auth.isAuthenticated && !auth.sessionExpired &&
        Boolean(auth.username) && Boolean(auth.credential) && auth.activeSchoolId === runtime.schoolId &&
        runtime.status === "ready" && runtime.provider?.id === "ysu" && hasSlice(runtime.provider, "studentProfile")
      )
    }

    const studentProfileSource = query.source<EcardStudentProfile, "studentProfile">({
      feature: ECARD_PROFILE_FEATURE,
      slice: "studentProfile",
      releaseOnInactive: true,
      requireActiveSession: true,
      enabled: () => canQueryStudentProfile(session.getSnapshot(), provider.getSnapshot()),
      async fetcher(activeProvider) {
        const auth = session.getSnapshot()
        const runtime = provider.getSnapshot()
        if (!auth.username || runtime.provider !== activeProvider || !canQueryStudentProfile(auth, runtime)) return {}

        let info: StudentInfo
        try {
          info = await requireSlice(activeProvider, "studentProfile").getStudentInfo()
        } catch (error) {
          throw safeProviderError(error, "一卡通学生资料查询失败")
        }
        const currentAuth = session.getSnapshot()
        const currentRuntime = provider.getSnapshot()
        if (!canQueryStudentProfile(currentAuth, currentRuntime) ||
          currentAuth.username !== auth.username || currentAuth.credential !== auth.credential ||
          currentRuntime.provider !== activeProvider || currentRuntime.generation !== runtime.generation ||
          info.studentId !== auth.username) return {}

        return {
          ...(info.name !== undefined ? { name: info.name } : {}),
          studentId: info.studentId,
          ...(info.department !== undefined ? { department: info.department } : {}),
        }
      },
    })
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
            avatarUrl: profile?.avatarUrl ?? nullAvatar,
          },
          openAvatar: () => router.push({ route: "avatar" }),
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
