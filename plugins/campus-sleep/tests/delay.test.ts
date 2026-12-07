import { afterEach, describe, expect, it, vi } from "vitest"
import { createObservableSource, parseRouteLocation, type RouteLocation } from "@orahako/sdk"
import { backWithoutDelay, waitForPage } from "../src/delay"

afterEach(() => {
  vi.restoreAllMocks()
  vi.useRealTimers()
})

describe("page loading delay", () => {
  it.each([[0, 10_000], [0.999999, 90_000]])("waits for the sampled delay (%s)", (random, delay) => {
    vi.useFakeTimers()
    vi.spyOn(Math, "random").mockReturnValue(random)
    const reveal = vi.fn()
    waitForPage(reveal)
    vi.advanceTimersByTime(delay - 1)
    expect(reveal).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(reveal).toHaveBeenCalledOnce()
  })

  it("cancels the reveal when the page is replaced or the plugin is disabled", () => {
    vi.useFakeTimers()
    const reveal = vi.fn()
    const cancel = waitForPage(reveal)
    cancel()
    vi.advanceTimersByTime(90_000)
    expect(reveal).not.toHaveBeenCalled()
  })

  it("returns only the page reached by an actual back navigation", () => {
    const current = createObservableSource(parseRouteLocation("/?route=services"))
    const key = (location: RouteLocation) => location.route
    const back = () => current.set(parseRouteLocation("/?route=overview"))
    expect(backWithoutDelay({ current, back }, key)).toBe("overview")
    expect(backWithoutDelay({ current, back }, key)).toBeUndefined()
  })
})
