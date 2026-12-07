import { createObservableSource, formatRouteHref, parseRouteLocation, type PluginRouterService, type RouteLocation } from "@orahako/sdk"
import { describe, expect, it } from "vitest"
import { createCampusNavigation } from "../src/navigation"

function setup(initialHref: string) {
  const entries: RouteLocation[] = []
  const current = createObservableSource(parseRouteLocation(initialHref))
  let guard: Parameters<PluginRouterService["registerBackGuard"]>[0] | undefined
  let fallback: Parameters<PluginRouterService["registerBackFallback"]>[0] | undefined
  const router: PluginRouterService = {
    current,
    href: formatRouteHref,
    push(target) {
      entries.push(current.getSnapshot())
      router.replace(target)
    },
    replace(target) { current.set(parseRouteLocation(router.href(target))) },
    back() {
      if (guard?.() === false) return
      const previous = entries.pop()
      if (previous) current.set(previous)
      else {
        const destination = fallback?.()
        if (destination) router.replace(destination)
      }
    },
    registerBackGuard(handler) {
      guard = handler
      return () => { guard = undefined }
    },
    registerBackFallback(handler) {
      fallback = handler
      return () => { fallback = undefined }
    },
  }
  const campus = createCampusNavigation(router, "kindness-campus", "kindness.campus-shell")
  campus.registerTeachingBack()
  return { router, campus, location: current.getSnapshot }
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

describe("campus teaching history", () => {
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
