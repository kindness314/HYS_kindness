import { isRouteActive, type PluginRouterService, type RouteLocation } from "@orahako/sdk"
import { BACK_PRIORITY } from "@orahako/ui-primitives"

const screens = [
  "today", "messages", "services", "campus", "profile", "search", "notifications", "event",
  "teaching", "timetable", "course", "teaching-profile", "personal-services", "about", "modern-quote",
] as const
export type Screen = typeof screens[number]

function screenFor(value: string | undefined): Screen {
  return screens.find((screen) => screen === value) ?? "today"
}

export function isTeaching(screen: Screen | undefined) {
  return screen === "teaching" || screen === "timetable" || screen === "course" || screen === "teaching-profile"
}

export interface CampusNavigation {
  getScreen(location: RouteLocation): Screen | undefined
  openDefaultLanding(startupPage: string | undefined, defaultLanding: string | undefined): void
  move(next: Screen, item?: string): void
  closeTeaching(): void
  registerTeachingBack(): () => void
}

export function createCampusNavigation(router: PluginRouterService, route: string, pluginId: string): CampusNavigation {
  const getScreen = (location: RouteLocation) => isRouteActive(location, route, pluginId, "home")
    ? screenFor(location.params.screen) : undefined

  return {
    getScreen,
    openDefaultLanding(startupPage, defaultLanding) {
      const location = router.current.getSnapshot()
      if (!location.search && !location.route && !location.pluginId && !startupPage && defaultLanding === "overview") {
        router.replace({ route, params: { screen: "today" } })
      }
    },
    move(next: Screen, item?: string) {
      const location = router.current.getSnapshot()
      const screen = getScreen(location)
      if (isTeaching(screen) && isTeaching(next)) {
        // Teaching screens share a single history entry so Close can pop the entire flow.
        const courseFrom = next === "course" && screen === "timetable" ? screen : undefined
        router.replace({ route, params: { screen: next, item, returnScreen: location.params.returnScreen, courseFrom } })
      } else {
        router.push({ route, params: { screen: next, item } })
      }
    },
    closeTeaching() {
      const location = router.current.getSnapshot()
      const screen = getScreen(location)
      if (!isTeaching(screen)) return
      if (screen !== "teaching") {
        const { returnScreen } = location.params
        router.replace({ route, params: { screen: "teaching", returnScreen } })
      }
      router.back()
    },
    registerTeachingBack() {
      const unregisterGuard = router.registerBackGuard(() => {
        const location = router.current.getSnapshot()
        const screen = getScreen(location)
        if (!isTeaching(screen) || screen === "teaching") return true
        const { returnScreen, courseFrom } = location.params
        const parent = screen === "course" && courseFrom === "timetable" ? "timetable" : "teaching"
        router.replace({ route, params: { screen: parent, returnScreen } })
        return false
      }, BACK_PRIORITY.page)
      const unregisterFallback = router.registerBackFallback(() => {
        const location = router.current.getSnapshot()
        if (getScreen(location) !== "teaching") return undefined
        const returnScreen = screenFor(location.params.returnScreen)
        return { route, params: { screen: isTeaching(returnScreen) ? "today" : returnScreen } }
      })
      return () => {
        unregisterGuard()
        unregisterFallback()
      }
    },
  }
}
