import {
  createObservableSource, definePlugin, defineStore, isRouteActive, resolveContributionText, validatePluginManifest,
  type DerivedComponentProps, type ObservableSource, type PluginHostPreferenceSnapshot, type PluginLocale, type PluginManifest,
  type PluginRouterService, type PluginSettingsCategory, type PluginUIServiceSnapshot,
  type ScheduleEffectiveSnapshot, type ShellOwnerProps, type SlotName,
} from "@orahako/sdk"
import { BackLayerProvider, Toaster, type RegisterBackLayer } from "@orahako/ui-primitives"
import { useEffect, useLayoutEffect, useMemo } from "react"
import manifestJson from "../manifest.json"
import type {} from "@orahako/academic-sdk"
import { buildCatalog, type HostDestination, type ServiceUsage } from "./catalog"
import { campusDictionary } from "./dictionary"
import { createCampusNavigation, type CampusNavigation } from "./navigation"
import { CampusView } from "./view"
import { selectQuote, type Quote, type QuoteHistory } from "./quotes"
import "./shell.css"

const slots = {
  "shell.gate": { kind: "chain" },
  "shell.banner": { kind: "list" },
  "shell.activity": { kind: "list" },
  "shell.header.actions": { kind: "list" },
  "shell.header.below": { kind: "list" },
  "shell.overlay": { kind: "list" },
  "profile.accountActions": { kind: "list" },
} as const
const manifest = validatePluginManifest(manifestJson)

declare module "@orahako/sdk" {
  interface OrahakoServiceMap {
    profile: { readonly avatarUrl: ObservableSource<string | null> }
  }
  interface SlotMap {
    "shell.gate": { kind: "chain"; owner: Record<string, never> }
    "shell.banner": { kind: "list"; owner: Record<string, never> }
    "shell.activity": { kind: "list"; owner: Record<string, never> }
    "shell.header.actions": { kind: "list"; owner: Record<string, never> }
    "shell.header.below": { kind: "list"; owner: Record<string, never> }
    "shell.overlay": { kind: "list"; owner: Record<string, never> }
    "profile.accountActions": { kind: "list"; owner: Record<string, never> }
  }
}

type QuoteBook = "modern" | "poems"

const preferences = defineStore({
  init: (): { favorites: readonly string[]; quotes?: QuoteHistory; poems?: QuoteHistory; usage?: ServiceUsage } => ({ favorites: [] }),
  persist: { key: "favorites", mode: "local" },
  actions: {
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
  }
  readonly loadQuotes: () => Promise<readonly Quote[]>
  readonly loadPoems: () => Promise<readonly Quote[]>
  readonly destinations: (locale: PluginLocale) => readonly HostDestination[]
  readonly campusNavigation: CampusNavigation
  readonly defaultLanding?: string
  readonly packageInfo: Pick<PluginManifest, "name" | "version">
  readonly push: PluginRouterService["push"]
  readonly back: PluginRouterService["back"]
  readonly replace: PluginRouterService["replace"]
  readonly registerBackHandler: RegisterBackLayer
  readonly refreshSchedule?: () => Promise<void>
}

type ShellProps = DerivedComponentProps<ShellOwnerProps, typeof campusDictionary, typeof slots, typeof preferences, Inject>

function CampusShell(props: ShellProps) {
  const location = props.useLocation()
  const { campusNavigation, t } = props
  useLayoutEffect(campusNavigation.registerTeachingBack, [campusNavigation])
  const ui = props.useUi()
  const revision = props.useNavigationRevision()
  const favorites = props.useStore((state) => state.favorites)
  const usage = props.useStore((state) => state.usage)
  const quoteReady = props.useQuoteReady()
  const schedule = props.useSchedule()
  const avatar = props.useAvatar()
  const signedIn = props.useAccount((account) => account.isAuthenticated)
  const settingsCategories = props.useSettingsCategories()
  const { activeTheme, startupPage } = props.useHostPreferences()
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
  const book = screen === "campus" ? "poems" : "modern"
  const quoteHistory = props.useStore((state) => book === "poems" ? state.poems : state.quotes)
  const hostPage = ui.pages.find((page) => location.route ? page.route === location.route : page.pluginId === location.pluginId && page.id === location.pageId)
  const hostContent = campusScreen || isProfile ? undefined : props.children ?? undefined
  const categoryId = location.params.category
  const title = categoryId === "notifications" && hostPage?.id === "category" ? t("shell.notificationSettings")
    : destinations.find((dest) => dest.pluginId === hostPage?.pluginId && dest.pageId === hostPage.id)?.label ?? hostPage?.title
  const open = (target: HostDestination) => props.push({ pluginId: target.pluginId, pageId: target.pageId, params: target.params })

  const body = (
    <main className={themed ? "kc-shell kc-shell-themed" : "kc-shell"}>
      {props.renderSlot("shell.banner")}
      {props.renderSlot("shell.activity")}
      <CampusView
        screen={screen} item={location.params.item} move={campusNavigation.move} open={open} back={props.back}
        locale={props.locale} t={t} packageInfo={props.packageInfo}
        services={services} destinations={destinations} favorites={favorites} toggleFavorite={props.actions.toggle}
        usage={usage} recordUse={props.actions.recordUse}
        schedule={schedule} refreshSchedule={props.refreshSchedule} avatar={avatar} signedIn={signedIn}
        closeTeaching={campusNavigation.closeTeaching}
        openNotificationSettings={settingsCategories.some((category) => category.id === "notifications")
          ? () => props.push({ route: "settings-category", params: { category: "notifications" } }) : undefined}
        quotePage={{ ready: quoteReady, history: quoteHistory, loadQuotes: book === "poems" ? props.loadPoems : props.loadQuotes,
          chooseQuote: (corpus, day, rotate) => props.actions.chooseQuote(book, corpus, day, rotate) }}
        restore={() => {
          props.replace({ route: "overview" })
          props.selectShell()
        }}
        hostContent={hostContent}
        hostTitle={title}
        headerBelow={props.renderSlot("shell.header.below")}
        headerActions={props.renderSlot("shell.header.actions")}
        accountActions={!hostContent && screen === "profile" ? props.renderSlot("profile.accountActions") : undefined}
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
    optionalInject: ["schedule", "profile", "session", "packageRuntime"] as const,
    apply(ctx) {
      const { ui, router, navigation, i18n } = ctx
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
        if (name === "profile.accountActions" && ctx.slots.hasDeclaration?.(name)) continue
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
          },
          campusNavigation,
          defaultLanding: ctx.packageRuntime?.defaultLanding?.(),
          packageInfo: manifest,
          refreshSchedule: schedule && (() => schedule.refresh()),
          loadQuotes: () => loadBook("modern"),
          loadPoems: () => loadBook("poems"),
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
