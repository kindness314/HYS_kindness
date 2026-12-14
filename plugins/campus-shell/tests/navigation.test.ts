import { createObservableSource, formatRouteHref, parseRouteLocation, type PluginRouterService } from "@orahako/sdk"
import { describe, expect, it, vi } from "vitest"
import { createCampusNavigation } from "../src/navigation"

function setup(initialHref: string, beforeBack?: () => Promise<void>) {
  const entries = [initialHref]
  let index = 0
  const current = createObservableSource(parseRouteLocation(initialHref))
  const guards: { handler: Parameters<PluginRouterService["registerBackGuard"]>[0]; priority: number }[] = []
  const fallbacks: Parameters<PluginRouterService["registerBackFallback"]>[0][] = []
  let pending: Promise<void> | undefined
  const navigate = (delta: number) => {
    if (index + delta < 0 || index + delta >= entries.length) return false
    index += delta
    current.set(parseRouteLocation(entries[index]))
    return true
  }
  const router: PluginRouterService = {
    current,
    href: formatRouteHref,
    push(target) {
      const href = router.href(target)
      entries.splice(++index, entries.length, href)
      current.set(parseRouteLocation(href))
    },
    replace(target) {
      const href = router.href(target)
      entries[index] = href
      current.set(parseRouteLocation(href))
    },
    back() {
      if (pending) return
      const ordered = guards.slice().reverse().sort((a, b) => b.priority - a.priority)
      const navigateBack = () => {
        if (navigate(-1)) return
        for (const fallback of fallbacks.slice().reverse()) {
          const destination = fallback()
          if (destination !== undefined) {
            router.replace(destination)
            return
          }
        }
      }
      for (const [position, entry] of ordered.entries()) {
        const outcome = entry.handler()
        if (outcome === false) return
        if (typeof outcome !== "boolean") {
          pending = (async () => {
            if (!await outcome) return
            for (const next of ordered.slice(position + 1)) {
              if (guards.includes(next) && !await next.handler()) return
            }
            navigateBack()
          })().finally(() => { pending = undefined })
          return
        }
      }
      navigateBack()
    },
    registerBackGuard(handler, priority = 0) {
      const entry = { handler, priority }
      guards.push(entry)
      return () => { guards.splice(guards.indexOf(entry), 1) }
    },
    registerBackFallback(handler) {
      fallbacks.push(handler)
      return () => { fallbacks.splice(fallbacks.lastIndexOf(handler), 1) }
    },
  }
  const campus = createCampusNavigation(router, "kindness-campus", "kindness.campus-shell")
  const stop = campus.registerTeachingBack()
  if (beforeBack) router.registerBackGuard(() => beforeBack().then(() => true), 100)
  return { router, campus, location: current.getSnapshot, stop, navigate, settleBack: () => pending }
}

describe("campus route resolution", () => {
  it("opens Today at an empty root with the default Overview landing", () => {
    const { campus, location } = setup("/")
    campus.openDefaultLanding(undefined, "overview")
    expect(location().params.screen).toBe("today")
    expect(location().route).toBe("kindness-campus")
  })

  it.each(["settings", "overview"])("allows the host to use configured startup %s", (startup) => {
    const { campus, location } = setup("/")
    campus.openDefaultLanding(startup, "overview")
    expect(location().href).toBe("/")
  })

  it("allows the host to use a different composition landing", () => {
    const { campus, location } = setup("/")
    campus.openDefaultLanding(undefined, "grades")
    expect(location().href).toBe("/")
  })

  it.each([
    "/?route=kindness-campus&screen=timetable",
    "/?plugin=kindness.campus-shell&page=home&screen=timetable",
  ])("retains a directly opened timetable at %s", (href) => {
    const { campus, location } = setup(href)
    campus.openDefaultLanding(undefined, "overview")
    expect(campus.getScreen(location())).toBe("timetable")
    expect(location().href).toBe(href)
  })

  it.each(["/?route=settings", "/?plugin=orahako.overview&page=index"])("leaves host routing in charge at %s", (href) => {
    const { campus, location } = setup(href)
    campus.openDefaultLanding(undefined, "overview")
    expect(campus.getScreen(location())).toBeUndefined()
    expect(location().href).toBe(href)
  })
})

it("keeps a deliberate return to market but closes market when leaving via a shell tab", () => {
  const { campus, router, location } = setup("/?route=kindness-campus&screen=services")
  router.push({ pluginId: "orahako.plugin-manager", pageId: "plugins", params: { campusPluginTab: "market" } })
  router.push({ route: "plugin-detail", params: { id: "example" } })
  router.back()
  expect(location().params.campusPluginTab).toBe("market")
  campus.move("today")
  campus.move("teaching")
  campus.closeTeaching()
  expect(location().params.screen).toBe("today")
  router.back()
  expect(location().params.screen).toBe("services")
})

it.each([
  ["search", "today"], ["search&item=services", "services"], ["search&item=%E6%9C%8D%E5%8A%A1", "services"],
  ["modern-quote", "today"], ["event", "messages"], ["notifications", "messages"],
  ["personal-services", "profile"], ["about", "profile"],
])("returns a directly opened %s page to %s when there is no history", (screen, parent) => {
  const { router, location } = setup(`/?route=kindness-campus&screen=${screen}`)
  router.back()
  expect(location().params.screen).toBe(parent)
})

it.each(["/?route=schedule", "/?plugin=orahako.schedule&page=index"])(
  "backs from original schedule at %s, using Today only when there is no history",
  (href) => {
    const direct = setup(href)
    direct.router.back()
    expect(direct.location().params.screen).toBe("today")

    const opened = setup("/?route=kindness-campus&screen=services")
    opened.router.push(href)
    opened.router.back()
    expect(opened.location().params.screen).toBe("services")
  },
)

it("keeps one browser entry for teaching between its origin and original schedule", () => {
  const { campus, router, location, navigate } = setup("/?route=kindness-campus&screen=services")
  campus.move("teaching")
  campus.move("timetable")
  const timetable = location().href
  router.push({ route: "schedule" })

  navigate(-1)
  expect(location().href).toBe(timetable)
  navigate(-1)
  expect(location().params.screen).toBe("services")
  navigate(1)
  expect(location().href).toBe(timetable)
  navigate(1)
  expect(location().route).toBe("schedule")
})

it("closes a remounted teaching flow in one change to its exact market entry", () => {
  const { campus, router, location, navigate, stop } = setup("/?route=kindness-campus&screen=services")
  router.push({ route: "plugins", params: { tab: "market" } })
  const market = location().href
  campus.move("teaching")
  campus.move("teaching-profile")
  campus.move("teaching-personal-info")
  stop()

  const remounted = createCampusNavigation(router, "kindness-campus", "kindness.campus-shell")
  remounted.registerTeachingBack()
  router.back()
  expect(location().params.screen).toBe("teaching-profile")
  const visited: string[] = []
  const unsubscribe = router.current.subscribe(() => visited.push(location().href))
  remounted.closeTeaching()
  unsubscribe()
  expect(visited).toEqual([market])
  navigate(1)
  expect(location().params.screen).toBe("teaching-profile")
})

it("closes a direct teaching flow to Today without visiting an unrelated prior route", () => {
  const { campus, router, location } = setup("/unrelated?route=plugins")
  router.push("/?route=kindness-campus&screen=teaching-profile&returnScreen=notifications")
  campus.move("teaching-personal-info")

  const visited: string[] = []
  const unsubscribe = router.current.subscribe(() => visited.push(location().href))
  campus.closeTeaching()
  unsubscribe()
  expect(visited).toEqual(["/?route=kindness-campus&screen=today"])
})

it("falls back to Today when an opened teaching link has no host history", () => {
  const { campus, router, location } = setup("/?route=kindness-campus&screen=teaching-profile&teachingEntry=1")
  router.registerBackFallback(() => undefined)
  campus.closeTeaching()
  expect(location().href).toBe("/?route=kindness-campus&screen=today")
})

it("announces the teaching parent before replacing the active route", () => {
  const { campus, router, location } = setup("/?route=kindness-campus&screen=teaching-profile")
  const browser = new EventTarget()
  vi.stubGlobal("window", browser)
  try {
    campus.move("teaching-personal-info")
    const notifications: [string, string | undefined][] = []
    browser.addEventListener("kindness:teaching-back", (event) => {
      notifications.push([(event as CustomEvent<string>).detail, location().params.screen])
    })
    router.back()
    expect(notifications).toEqual([["/?route=kindness-campus&screen=teaching-profile", "teaching-personal-info"]])
    expect(location().params.screen).toBe("teaching-profile")
  } finally {
    vi.unstubAllGlobals()
  }
})

it("keeps occurrences of the same notification distinct in history", () => {
  const { campus, router, location } = setup("/?route=kindness-campus&screen=messages")
  campus.move("event", "recurring", "2026-12-08")
  campus.move("event", "recurring", "2026-12-09")
  campus.move("event", "recurring", "2026-12-09")
  expect(location().params.occurrenceDate).toBe("2026-12-09")
  router.back()
  expect(location().params.occurrenceDate).toBe("2026-12-08")
})

it("restores selected timetable filters after changing course details", () => {
  const { campus, router, location } = setup("/?route=kindness-campus&screen=timetable&ttWeek=2026-09-14&ttDay=1&ttView=day")
  campus.move("course", "course", "2026-09-15")
  expect(location().params.occurrenceDate).toBe("2026-09-15")
  campus.move("course", "course", "2026-09-22")
  router.back()
  expect(location().params).toMatchObject({ screen: "timetable", ttWeek: "2026-09-14", ttDay: "1", ttView: "day" })
  expect(location().params.occurrenceDate).toBeUndefined()
})

describe("campus teaching history", () => {
  it("closes an academic detail in one route change", () => {
    const { campus, router } = setup("/?route=kindness-campus&screen=services")
    campus.move("teaching")
    campus.move("teaching-profile")
    campus.move("teaching-personal-info")
    const visited: string[] = []
    const stop = router.current.subscribe(() => visited.push(router.current.getSnapshot().params.screen))
    campus.closeTeaching()
    stop()
    expect(visited).toEqual(["services"])
  })

  it("exits teaching after an asynchronous guard approves the return", async () => {
    const { campus, location, settleBack } = setup("/?route=kindness-campus&screen=services", async () => {})
    campus.move("teaching")
    campus.move("teaching-profile")
    campus.closeTeaching()
    await settleBack()
    expect(location().params.screen).toBe("services")
  })

  it("does not let a vetoed close consume the next ordinary Back", () => {
    const { campus, router, location } = setup("/?route=kindness-campus&screen=services")
    campus.move("teaching")
    campus.move("teaching-profile")
    const stop = router.registerBackGuard(() => false, 100)
    campus.closeTeaching()
    expect(location().params.screen).toBe("teaching-profile")
    stop()
    router.back()
    expect(location().params.screen).toBe("teaching")
  })

  it.each([false, true])("does not pop navigation while a teaching return is pending (reopened same route: %s)", async (reopen) => {
    const { campus, router, location, settleBack } = setup("/?route=kindness-campus&screen=services")
    campus.move("teaching")
    campus.move("teaching-profile")
    const origin = location().href
    const { promise, resolve: allow } = Promise.withResolvers<boolean>()
    router.registerBackGuard(() => promise, 100)
    campus.closeTeaching()
    router.push({ route: "settings" })
    if (reopen) router.push(origin)
    const destination = location().href
    allow(true)
    await settleBack()
    expect(location().href).toBe(destination)
  })

  it.each(["canonical", "reopen", "replace-reopen", "different"])("does not pop after %s changes the route while teaching Back waits", async (change) => {
    const { campus, router, location, settleBack } = setup("/?route=kindness-campus&screen=services")
    campus.move("teaching")
    campus.move("teaching-exam", "current-exam")
    const { promise, resolve } = Promise.withResolvers<boolean>()
    router.registerBackGuard(() => promise, 100)
    router.back()
    const canonical = { pluginId: "kindness.campus-shell", pageId: "home", params: { ...location().params } }
    if (change === "canonical") router.replace(canonical)
    else if (change === "reopen") router.push(canonical)
    else if (change === "replace-reopen") {
      router.replace({ route: "settings" })
      router.replace(canonical)
    }
    else router.replace({ ...canonical, params: { ...canonical.params, item: "other-exam" } })
    const active = location().href
    resolve(true)
    await settleBack()
    expect(location().href).toBe(active)
  })

  it("does not fill history with repeated visits to the same campus page", () => {
    const { campus, router, location } = setup("/?route=kindness-campus&screen=services")
    campus.move("search", "services")
    campus.move("search", "services")
    router.back()
    expect(location().params.screen).toBe("services")
  })

  it("returns from an exam to academic home without leaving the teaching flow", () => {
    const { campus, router, location } = setup("/?route=overview")
    campus.move("teaching")
    campus.move("teaching-exam", "exam:1")
    expect(location().params.screen).toBe("teaching-exam")
    router.back()
    expect(location().params.screen).toBe("teaching")
    router.back()
    expect(location().route).toBe("overview")
  })

  it("returns to the academic profile from personal information", () => {
    const { campus, router, location } = setup("/?route=overview")
    campus.move("teaching")
    campus.move("teaching-profile")
    campus.move("teaching-personal-info")
    expect(location().params.screen).toBe("teaching-personal-info")
    router.back()
    expect(location().params.screen).toBe("teaching-profile")
    campus.closeTeaching()
    expect(location().route).toBe("overview")
  })

  it("closes a course to its exact origin and Back never reopens teaching", () => {
    const { campus, router, location } = setup("/?route=kindness-campus&screen=services")
    router.push({ route: "kindness-campus", params: { screen: "search", item: "services" } })
    const origin = location().href
    campus.move("teaching")
    campus.move("timetable")
    campus.move("course", "linear-algebra")
    campus.closeTeaching()
    expect(location().href).toBe(origin)
    router.back()
    expect(location().params.screen).toBe("services")
  })

  it("backs from course to timetable to teaching, then returns to the host page", () => {
    const { campus, router, location } = setup("/?route=grades")
    campus.move("teaching")
    campus.move("timetable")
    campus.move("course", "linear-algebra")
    for (const screen of ["timetable", "teaching"]) {
      router.back()
      expect(location().params.screen).toBe(screen)
    }
    router.back()
    expect(location().route).toBe("grades")
  })

  it("closes a direct course link with a safe campus fallback", () => {
    const { campus, location } = setup("/?plugin=kindness.campus-shell&page=home&screen=course&returnScreen=timetable")
    campus.closeTeaching()
    expect(location().params.screen).toBe("today")
  })
})
