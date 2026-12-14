import {
  createObservableSource, definePlugin, defineStore, isRouteActive, resolveContributionText, validatePluginManifest,
  type DerivedComponentProps, type ObservableSource, type PluginHostPreferenceSnapshot, type PluginLocale, type PluginManifest,
  type PluginNavigationContribution, type PluginRouterService, type PluginSettingsCategory, type PluginUIServiceSnapshot,
  type ScheduleEffectiveSnapshot, type ShellOwnerProps, type SlotName,
} from "@orahako/sdk"
import { BackLayerProvider, Toaster, type RegisterBackLayer } from "@orahako/ui-primitives"
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, type ComponentProps } from "react"
import manifestJson from "../manifest.json"
import { hasSlice, requireSlice, type QuerySnapshot, type StudentInfo } from "@orahako/academic-sdk"
import { buildCatalog, type HostDestination, type ServiceUsage } from "./catalog"
import { campusDictionary } from "./dictionary"
import { createCampusNavigation, isTeaching, type CampusNavigation } from "./navigation"
import { CampusView, type CampusViewState } from "./view"
import { selectQuote, type Quote, type QuoteHistory } from "./quotes"
import type { LoadCampusAnnouncement } from "./teaching"
import type { TimetableSelection } from "./timetable"
import "./shell.css"

const slots = {
  "shell.gate": { kind: "chain" },
  "shell.banner": { kind: "list" },
  "shell.activity": { kind: "list" },
  "shell.header.actions": { kind: "list" },
  "shell.header.below": { kind: "list" },
  "shell.sidebar.footer": { kind: "list" },
  "shell.overlay": { kind: "list" },
  "profile.accountActions": { kind: "list" },
} as const
const manifest = validatePluginManifest(manifestJson)

declare module "@orahako/sdk" {
  interface OrahakoServiceMap {
    profile: { readonly avatarUrl: ObservableSource<string | null> }
    announcement: { readonly endpoint: string | null; readonly check: (options: { signal: AbortSignal }) => ReturnType<LoadCampusAnnouncement> }
  }
  interface SlotMap {
    "shell.gate": { kind: "chain"; owner: Record<string, never> }
    "shell.banner": { kind: "list"; owner: Record<string, never> }
    "shell.activity": { kind: "list"; owner: Record<string, never> }
    "shell.header.actions": { kind: "list"; owner: Record<string, never> }
    "shell.header.below": { kind: "list"; owner: Record<string, never> }
    "shell.sidebar.footer": { kind: "list"; owner: Record<string, never> }
    "shell.overlay": { kind: "list"; owner: Record<string, never> }
    "profile.accountActions": { kind: "list"; owner: Record<string, never> }
  }
}

type QuoteBook = "modern" | "poems"

const preferences = defineStore({
  init: (): { favorites: readonly string[]; quotes?: QuoteHistory; poems?: QuoteHistory; usage?: ServiceUsage; profileStatus?: string } => ({ favorites: [] }),
  persist: { key: "favorites", mode: "local" },
  actions: {
    setProfileStatus: ({ set }, profileStatus: string) => set((state) => ({ ...state, profileStatus })),
    toggle: ({ set }, id: string) => set((state) => ({
      ...state,
      favorites: state.favorites.includes(id) ? state.favorites.filter((key) => key !== id) : [...state.favorites, id],
    })),
    recordUse: ({ set }, id: string) => set((state) => ({
      ...state, usage: { ...state.usage, [id]: (state.usage?.[id] ?? 0) + 1 },
    })),
    chooseQuote: ({ get, set }, book: QuoteBook, corpus: readonly Quote[], day: number, rotate: boolean) => {
      const state = get()
      const key = book === "poems" ? "poems" : "quotes"
      const history = state[key] ?? {}
      const next = selectQuote(corpus, history, day, rotate)
      if (next === history) return false
      set({ ...state, [key]: next })
      return true
    },
  },
})

interface Inject {
  readonly hooks: {
    readonly ui: ObservableSource<PluginUIServiceSnapshot>
    readonly navigationRevision: ObservableSource<number>
    readonly location: PluginRouterService["current"]
    readonly quoteReady: ObservableSource<boolean>
    readonly schedule: ObservableSource<ScheduleEffectiveSnapshot | undefined>
    readonly avatar: ObservableSource<string | null>
    readonly account: ObservableSource<{ isAuthenticated: boolean }>
    readonly settingsCategories: ObservableSource<readonly PluginSettingsCategory[]>
    readonly hostPreferences: ObservableSource<PluginHostPreferenceSnapshot>
    readonly student: ObservableSource<QuerySnapshot<StudentInfo> | undefined>
  }
  readonly loadQuotes: () => Promise<readonly Quote[]>
  readonly loadPoems: () => Promise<readonly Quote[]>
  readonly destinations: (locale: PluginLocale) => readonly HostDestination[]
  readonly marketNavigation: () => readonly PluginNavigationContribution[]
  readonly navigationLabel: (item: PluginNavigationContribution, locale: PluginLocale) => string
  readonly campusNavigation: CampusNavigation
  readonly defaultLanding?: string
  readonly packageInfo: Pick<PluginManifest, "name" | "version">
  readonly push: PluginRouterService["push"]
  readonly getLocation: PluginRouterService["current"]["getSnapshot"]
  readonly visitHref: (location: ReturnType<PluginRouterService["current"]["getSnapshot"]>) => string
  readonly setLocale: (locale: PluginLocale) => void
  readonly back: PluginRouterService["back"]
  readonly replace: PluginRouterService["replace"]
  readonly registerBackHandler: RegisterBackLayer
  readonly refreshSchedule?: () => Promise<void>
  readonly defaultMarketUrl?: string
  readonly loadAnnouncement?: LoadCampusAnnouncement
}

type ShellProps = DerivedComponentProps<ShellOwnerProps, typeof campusDictionary, typeof slots, typeof preferences, Inject>

function CampusPage({ useStudent, ...props }: ComponentProps<typeof CampusView> & { useStudent: ShellProps["useStudent"] }) {
  const student = useStudent()
  return <CampusView {...props} student={student?.data} studentLoading={student?.isLoading} studentError={student?.status === "error"}
    retryStudent={student && (() => { void student.refresh().catch(() => {}) })} />
}

function CampusShell(props: ShellProps) {
  const location = props.useLocation()
  const { campusNavigation, t } = props
  useLayoutEffect(campusNavigation.registerTeachingBack, [campusNavigation])
  const ui = props.useUi()
  const revision = props.useNavigationRevision()
  const favorites = props.useStore((state) => state.favorites)
  const usage = props.useStore((state) => state.usage)
  const profileStatus = props.useStore((state) => state.profileStatus)
  const quoteReady = props.useQuoteReady()
  const schedule = props.useSchedule()
  const avatar = props.useAvatar()
  const signedIn = props.useAccount((account) => account.isAuthenticated)
  const settingsCategories = props.useSettingsCategories()
  const { activeTheme, startupPage, marketEnabled, customMarketUrl } = props.useHostPreferences()
  const themed = Boolean(activeTheme && ui.themes.find((theme) =>
    activeTheme === `${theme.pluginId}:${theme.id}` || activeTheme === theme.id)?.css.trim())
  useLayoutEffect(() => {
    campusNavigation.openDefaultLanding(startupPage, props.defaultLanding)
  }, [campusNavigation, startupPage, props.defaultLanding])
  const destinations = useMemo(() => props.destinations(props.locale), [props.destinations, props.locale, ui, revision])
  const services = useMemo(() => {
    const appearancePlugins = new Set([...ui.themes, ...ui.shells].map(({ pluginId }) => pluginId))
    return buildCatalog(destinations.filter(({ pluginId }) => !appearancePlugins.has(pluginId)))
  }, [destinations, ui.themes, ui.shells])
  const campusScreen = campusNavigation.getScreen(location)
  const isProfile = isRouteActive(location, "me", "orahako.profile", "me")
  const screen = campusScreen ?? (isProfile ? "profile" : "today")
  const viewStateRef = useRef<CampusViewState | undefined>(undefined)
  const pendingUse = useRef<{ id: string; href: string } | undefined>(undefined)
  const recordUse = (id: string) => {
    const target = props.getLocation()
    if (target !== location) pendingUse.current = { id, href: props.visitHref(target) }
  }
  const onPresented = useCallback(() => {
    const pending = pendingUse.current
    if (!pending || props.getLocation() !== location) return
    pendingUse.current = undefined
    if (pending.href === props.visitHref(location)) props.actions.recordUse(pending.id)
  }, [location, props.getLocation, props.visitHref, props.actions])
  const { ttWeek, ttDay, ttView } = location.params
  const day = ttDay === undefined ? undefined : Number(ttDay)
  const timetableSelection: TimetableSelection = { weekChoice: ttWeek,
    dayChoice: day !== undefined && Number.isInteger(day) && day >= 0 && day < 7 ? day : undefined,
    view: ttView === "day" ? "day" : "week" }
  const Page = signedIn && isTeaching(campusScreen) ? CampusPage : CampusView
  const book = screen === "campus" ? "poems" : "modern"
  const quoteHistory = props.useStore((state) => book === "poems" ? state.poems : state.quotes)
  const hostPage = ui.pages.find((page) => location.route ? page.route === location.route : page.pluginId === location.pluginId && page.id === location.pageId)
  const hostContent = campusScreen || isProfile ? undefined : props.children ?? undefined
  const categoryId = location.params.category
  const title = categoryId === "notifications" && hostPage?.id === "category" ? t("shell.notificationSettings")
    : destinations.find((dest) => dest.pluginId === hostPage?.pluginId && dest.pageId === hostPage.id)?.label ?? hostPage?.title
  const marketTabs = useMemo(() => props.marketNavigation(), [props.marketNavigation, revision])
  const open = (target: HostDestination) => props.push({ pluginId: target.pluginId, pageId: target.pageId, params: target.params })
  const pluginManager = destinations.find(({ pluginId, pageId }) => pluginId === "orahako.plugin-manager" && pageId === "plugins")
  const hasMarket = Boolean(marketTabs.length && marketEnabled && (customMarketUrl?.trim() || props.defaultMarketUrl))
  const onPluginManager = isRouteActive(location, "plugins", "orahako.plugin-manager", "plugins")
  const marketNavigation = onPluginManager && marketTabs.length ? marketTabs.map((entry) => {
    const selected = (location.params.tab ?? "discover") === (entry.params?.tab ?? "discover")
    return { id: entry.id, label: props.navigationLabel(entry, props.locale), icon: entry.icon, badge: entry.badge,
      selected, onClick: () => { if (!selected) props.replace({ route: "plugins", params: entry.params }) } }
  }) : undefined

  const body = (
    <main className={themed ? "kc-shell kc-shell-themed" : "kc-shell"}>
      <div className="kc-shell-activity">{props.renderSlot("shell.activity")}</div>
      <Page useStudent={props.useStudent}
        screen={screen} item={location.params.item} occurrenceDate={location.params.occurrenceDate} move={campusNavigation.move} open={open} back={props.back}
        renderPage={props.renderPage}
        banner={props.renderSlot("shell.banner")}
        locale={props.locale} t={t} packageInfo={props.packageInfo}
        services={services} destinations={destinations} favorites={favorites} toggleFavorite={props.actions.toggle}
        usage={usage} recordUse={recordUse} onPresented={onPresented} viewStateRef={viewStateRef}
        schedule={schedule} refreshSchedule={props.refreshSchedule} avatar={avatar} signedIn={signedIn}
        timetableSelection={timetableSelection}
        selectTimetable={(selection) => props.replace({ pluginId: manifest.id, pageId: "home",
          params: { ...location.params, ttWeek: selection.weekChoice, ttDay: selection.dayChoice, ttView: selection.view === "day" ? "day" : undefined } })}
        setLocale={props.setLocale}
        profileStatus={{ value: profileStatus ?? "", save: props.actions.setProfileStatus, ready: quoteReady }}
        closeTeaching={campusNavigation.closeTeaching}
        openMarketplace={hasMarket && pluginManager ? () => props.push({ route: "plugins" }) : undefined}
        loadAnnouncement={props.loadAnnouncement}
        marketNavigation={marketNavigation}
        openNotificationSettings={settingsCategories.some((category) => category.id === "notifications")
          ? () => props.push({ route: "settings-category", params: { category: "notifications" } }) : undefined}
        quotePage={{ ready: quoteReady, history: quoteHistory, loadQuotes: book === "poems" ? props.loadPoems : props.loadQuotes,
          chooseQuote: (corpus, day, rotate) => props.actions.chooseQuote(book, corpus, day, rotate) }}
        restore={() => {
          props.replace({ route: "overview" })
          props.selectShell()
        }}
        hostContent={hostContent}
        hostPageKey={hostContent === undefined ? undefined : location.href}
        hostTitle={title}
        headerBelow={props.renderSlot("shell.header.below")}
        headerActions={props.renderSlot("shell.header.actions")}
        accountActions={!hostContent && screen === "profile" ? props.renderSlot("profile.accountActions") : undefined}
        sidebarFooter={!hostContent && screen === "about" ? props.renderSlot("shell.sidebar.footer") : undefined}
      />
    </main>
  )
  return <BackLayerProvider registerBackHandler={props.registerBackHandler}>
    {props.renderSlotChain("shell.gate", body)}
    {props.renderSlot("shell.overlay")}
    <Toaster />
  </BackLayerProvider>
}

function createCampusShell() {
  const route = "kindness-campus"
  return definePlugin({
    manifest,
    inject: ["ui", "slots", "router", "navigation", "i18n", "storage", "assets", "settings"] as const,
    optionalInject: ["schedule", "profile", "session", "packageRuntime", "provider", "query", "announcement"] as const,
    apply(ctx) {
      const { ui, router, navigation, i18n } = ctx
      const announcement = ctx.announcement
      const campusNavigation = createCampusNavigation(router, route, manifest.id)
      const hostPreferences = ctx.packageRuntime?.preferenceState ?? createObservableSource<PluginHostPreferenceSnapshot>({
        activeTheme: ctx.packageRuntime?.getActiveTheme?.(),
        startupPage: ctx.packageRuntime?.getStartupPage?.(),
      })
      const store = preferences.create(ctx.storage)
      const schedule = ctx.schedule
      const scheduleSource = schedule?.state ?? createObservableSource<ScheduleEffectiveSnapshot | undefined>(undefined)
      const avatarSource = ctx.profile?.avatarUrl ?? createObservableSource<string | null>(null)
      const accountSource = ctx.session?.state ?? createObservableSource({ username: null, isAuthenticated: false })
      const studentQuery = ctx.query?.source<StudentInfo, "studentProfile">({
        feature: "campus-shell-student-info",
        slice: "studentProfile",
        releaseOnInactive: true,
        enabled: () => {
          const current = ctx.session?.getSnapshot()
          return Boolean(current?.isAuthenticated && !current.sessionExpired && hasSlice(ctx.provider?.getSnapshot().provider, "studentProfile"))
        },
        fetcher: (provider) => requireSlice(provider, "studentProfile").getStudentInfo(),
      }) ?? createObservableSource<QuerySnapshot<StudentInfo> | undefined>(undefined)
      const quoteData: Partial<Record<QuoteBook, Promise<readonly Quote[]>>> = {}
      const loadBook = async (book: QuoteBook) => {
        if (!quoteData[book]) {
          const url = ctx.assets.url(book === "poems" ? "assets/poems.json" : "assets/quotes.json")
          if (!url) throw new Error("Missing offline quote asset")
          quoteData[book] = fetch(url).then(async (response) => {
            if (!response.ok) throw new Error(`Quote asset HTTP ${response.status}`)
            return (await response.json()) as readonly Quote[]
          }).catch((error: unknown) => {
            delete quoteData[book]
            throw error
          })
        }
        return quoteData[book]
      }
      ctx.effect(() => () => store.dispose())
      for (const [name, spec] of Object.entries(slots)) {
        ctx.slots.declare({ name: name as SlotName, kind: spec.kind })
      }
      ui.registerPage({
        id: "home", route, title: manifest.name, requiresProvider: false,
        titleKey: "shell.name", dictionary: campusDictionary,
      }, function InactiveCampusPage() {
        useEffect(() => {
          router.replace({ route: "overview" })
        }, [])
        return null
      })
      ui.registerShell({
        id: "campus", name: manifest.name, supportsThemes: true, dictionary: campusDictionary,
        store, children: slots, declareChildren: false,
        inject: (): Inject => ({
          hooks: {
            ui: ui.state, navigationRevision: navigation.state, location: router.current, quoteReady: store.hydrated,
            schedule: scheduleSource, avatar: avatarSource, account: accountSource, settingsCategories: ctx.settings.state,
            hostPreferences,
            student: studentQuery,
          },
          campusNavigation,
          getLocation: router.current.getSnapshot,
          visitHref: (location) => {
            // The host replaces semantic URLs with the registered plugin/page URL.
            const target = location.route && navigation.resolve(location.route)
            return target ? router.href({ pluginId: target.pluginId, pageId: target.pageId, params: location.params }) : location.href
          },
          defaultMarketUrl: ctx.packageRuntime?.marketUrl?.(),
          loadAnnouncement: announcement?.endpoint ? (signal) => announcement.check({ signal }) : undefined,
          setLocale: (locale) => i18n.setLocale(locale),
          defaultLanding: ctx.packageRuntime?.defaultLanding?.(),
          packageInfo: manifest,
          refreshSchedule: schedule && (() => schedule.refresh()),
          loadQuotes: () => loadBook("modern"),
          loadPoems: () => loadBook("poems"),
          marketNavigation: () => navigation.forScope("plugin", "orahako.plugin-manager").filter((entry) => entry.page === "plugins"),
          navigationLabel: (item, locale) => resolveContributionText({ key: item.titleKey, literal: item.title, pluginId: item.pluginId, locale, i18n, fallback: item.id }),
          destinations: (locale) => {
            const { pages, navigation: items } = navigation.sources()
            const targets: HostDestination[] = []
            for (const item of items) {
              if (item.scope === "plugin" || item.pluginId === manifest.id || !navigation.available(item.pluginId, item.page)) continue
              targets.push({
                pluginId: item.pluginId, pageId: item.page,
                route: pages.find((page) => page.pluginId === item.pluginId && page.id === item.page)?.route,
                params: item.params,
                icon: item.icon,
                capability: item.capability,
                label: resolveContributionText({ key: item.titleKey, literal: item.title, pluginId: item.pluginId, locale, i18n, fallback: item.id }),
              })
            }
            for (const page of pages) {
              if (page.pluginId === manifest.id || (!page.primary && !page.root && !page.route) || !navigation.available(page.pluginId, page.id)) continue
              if (targets.some((entry) => entry.pluginId === page.pluginId && entry.pageId === page.id)) continue
              targets.push({
                pluginId: page.pluginId, pageId: page.id,
                route: page.route,
                label: resolveContributionText({ key: page.titleKey, literal: page.title, dictionary: page.dictionary, pluginId: page.pluginId, locale, i18n, fallback: page.route ?? page.id }),
              })
            }
            return targets
          },
          push: (target) => router.push(target),
          replace: (target) => router.replace(target),
          back: () => router.back(),
          registerBackHandler: (handler, priority) => router.registerBackGuard(() => {
            handler()
            return false
          }, priority),
        }),
      }, CampusShell)
    },
  })
}

export default createCampusShell()
