import { isRouteActive, type PluginRouterService, type RouteLocation, type RouteTargetInput } from "@orahako/sdk"

const screens = [
  "today", "messages", "services", "campus", "profile", "search", "notifications", "event",
  "teaching", "timetable", "course", "teaching-exam", "teaching-profile", "teaching-personal-info", "teaching-language", "personal-services", "about", "modern-quote",
] as const
export type Screen = typeof screens[number]

function screenFor(value: string | undefined): Screen {
  return screens.find((screen) => screen === value) ?? "today"
}

function parentWithoutHistory(screen: Screen, params: RouteLocation["params"]): Screen | undefined {
  switch (screen) {
    case "search": return params.item === "services" || params.item === "服务" ? "services" : "today"
    case "modern-quote": return "today"
    case "notifications":
    case "event": return "messages"
    case "personal-services":
    case "about": return "profile"
    default: return undefined
  }
}

export function isTeaching(screen: Screen | undefined) {
  return screen === "teaching" || screen === "timetable" || screen === "course" || screen === "teaching-profile"
    || screen === "teaching-personal-info" || screen === "teaching-language" || screen === "teaching-exam"
}

function teachingParent(screen: Screen, courseFrom: string | undefined): Screen {
  if (screen === "teaching-personal-info" || screen === "teaching-language") return "teaching-profile"
  if (screen === "course" && courseFrom === "timetable") return "timetable"
  return "teaching"
}

function timetableParams({ ttWeek, ttDay, ttView }: RouteLocation["params"]) {
  return { ttWeek, ttDay, ttView }
}

export interface CampusNavigation {
  getScreen(location: RouteLocation): Screen | undefined
  openDefaultLanding(startupPage: string | undefined, defaultLanding: string | undefined): void
  move(next: Screen, item?: string, occurrenceDate?: string): void
  closeTeaching(): void
  registerTeachingBack(): () => void
}

export function createCampusNavigation(router: PluginRouterService, route: string, pluginId: string): CampusNavigation {
  const getScreen = (location: RouteLocation) => isRouteActive(location, route, pluginId, "home")
    ? screenFor(location.params.screen) : undefined
  const today = { route, params: { screen: "today" } }
  let requestingClose = false
  const announceTeachingBack = (target: RouteTargetInput) => {
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("kindness:teaching-back", { detail: router.href(target) }))
    }
  }

  return {
    getScreen,
    openDefaultLanding(startupPage, defaultLanding) {
      const location = router.current.getSnapshot()
      if (!location.search && !location.route && !location.pluginId && !startupPage && defaultLanding === "overview") {
        router.replace({ route, params: { screen: "today" } })
      }
    },
    move(next: Screen, item?: string, occurrenceDate?: string) {
      const location = router.current.getSnapshot()
      const screen = getScreen(location)
      if (screen === next && location.params.item === item && location.params.occurrenceDate === occurrenceDate) return
      if (isTeaching(next)) {
        // One host history entry represents the teaching flow, including after reload.
        if (!isTeaching(screen)) {
          router.push({ route, params: { screen: next, item, occurrenceDate, teachingEntry: "1" } })
          return
        }
        const fromTimetable = screen === "timetable" || (screen === "course" && location.params.courseFrom === "timetable")
        const courseFrom = next === "course" && fromTimetable ? "timetable" : undefined
        router.replace({ route, params: { screen: next, item, occurrenceDate,
          teachingEntry: location.params.teachingEntry, courseFrom,
          ...((courseFrom || next === "timetable") && timetableParams(location.params)) } })
      } else if (isRouteActive(location, "plugins", "orahako.plugin-manager", "plugins")) {
        // Leaving the manager through a shell tab closes that history entry.
        router.replace({ route, params: { screen: next, item, occurrenceDate } })
      } else {
        router.push({ route, params: { screen: next, item, occurrenceDate } })
      }
    },
    closeTeaching() {
      const location = router.current.getSnapshot()
      if (!isTeaching(getScreen(location)) || requestingClose) return
      requestingClose = true
      try {
        router.back()
      } finally {
        requestingClose = false
      }
    },
    registerTeachingBack() {
      let origin: { location: RouteLocation; screen: Screen; closing: boolean } | undefined
      const unregisterStart = router.registerBackGuard(() => {
        const location = router.current.getSnapshot()
        const screen = getScreen(location)
        origin = screen && isTeaching(screen) ? { location, screen, closing: requestingClose } : undefined
        return true
      }, Number.POSITIVE_INFINITY)
      const unregisterGuard = router.registerBackGuard(() => {
        if (!origin) return true
        const { location, screen, closing } = origin
        origin = undefined
        // The public router can't identify visits. Any route update invalidates this Back.
        if (location !== router.current.getSnapshot()) return false

        const exiting = closing || screen === "teaching"
        if (exiting && location.params.teachingEntry === "1") return true
        const parent = exiting ? "today" : teachingParent(screen, location.params.courseFrom)
        const target = parent === "today" ? today : { route, params: { screen: parent, teachingEntry: location.params.teachingEntry,
          ...(parent === "timetable" && timetableParams(location.params)) } }
        announceTeachingBack(target)
        router.replace(target)
        return false
      }, Number.NEGATIVE_INFINITY)
      const unregisterFallback = router.registerBackFallback(() => {
        const location = router.current.getSnapshot()
        const screen = getScreen(location)
        if (screen === undefined) {
          return isRouteActive(location, "schedule", "orahako.schedule", "index")
            ? today : undefined
        }
        if (isTeaching(screen)) {
          // A copied URL can carry the flow marker without a host entry to return to.
          announceTeachingBack(today)
          return today
        }
        const parent = parentWithoutHistory(screen, location.params)
        return parent ? { route, params: { screen: parent } } : undefined
      })
      return () => {
        unregisterStart()
        unregisterGuard()
        unregisterFallback()
      }
    },
  }
}
