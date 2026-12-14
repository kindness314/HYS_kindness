import { afterEach, describe, expect, it, vi } from "vitest"
import { FriendsWineRuntime } from "../src/runtime"
import { defaultFriendsWineSettings } from "../src/store"

function installFakeDom() {
  const props = new Map<string, string>()
  const dataset: Record<string, string | undefined> = {}
  const listeners = new Map<string, Set<() => void>>()
  let rafCallback: ((now: number) => void) | undefined

  const doc = {
    visibilityState: "visible",
    documentElement: {
      dataset,
      style: {
        setProperty: (k: string, v: string) => props.set(k, v),
        removeProperty: (k: string) => props.delete(k),
      },
    },
    addEventListener: (event: string, fn: () => void) => {
      if (!listeners.has(event)) listeners.set(event, new Set())
      listeners.get(event)!.add(fn)
    },
    removeEventListener: (event: string, fn: () => void) => {
      listeners.get(event)?.delete(fn)
    },
  }

  const win = {
    requestAnimationFrame: vi.fn((cb: (now: number) => void) => {
      rafCallback = cb
      return 1
    }),
    cancelAnimationFrame: vi.fn(),
    setInterval: vi.fn(() => 1),
    clearInterval: vi.fn(),
  }

  vi.stubGlobal("document", doc)
  vi.stubGlobal("window", win)

  return {
    props,
    dataset,
    win,
    stepFrame: (nowMs: number) => rafCallback?.(nowMs),
  }
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe("FriendsWineRuntime", () => {
  it("activates CSS jelly vars while muted by default and cleans up on disable/dispose", () => {
    const dom = installFakeDom()
    const runtime = new FriendsWineRuntime({ ...defaultFriendsWineSettings })

    expect(dom.dataset.fwActive).toBe("true")
    expect(dom.win.requestAnimationFrame).toHaveBeenCalled()

    dom.stepFrame(100)
    expect(dom.props.get("--fw-bx-a")).toBeDefined()
    expect(dom.props.get("--fw-tx")).toBeDefined()

    runtime.update({ ...defaultFriendsWineSettings, enabled: false })
    expect(dom.dataset.fwActive).toBeUndefined()
    expect(dom.props.size).toBe(0)

    runtime.update({ ...defaultFriendsWineSettings, enabled: true, intensity: "party", spinEnabled: true })
    expect(dom.dataset.fwActive).toBe("true")
    expect(dom.dataset.fwIntensity).toBe("party")
    expect(dom.dataset.fwSpin).toBe("true")

    runtime.dispose()
    expect(dom.dataset.fwActive).toBeUndefined()
    expect(dom.dataset.fwSpin).toBeUndefined()
    expect(dom.props.size).toBe(0)
  })

  it("respects prefers-reduced-motion and pauses rAF cleanly", () => {
    const dom = installFakeDom()
    const removeEventListener = vi.fn()
    let onChange: ((event: { matches: boolean }) => void) | undefined
    Object.assign(dom.win, {
      matchMedia: () => ({
        matches: true,
        addEventListener: (_event: string, fn: (event: { matches: boolean }) => void) => {
          onChange = fn
        },
        removeEventListener,
      }),
    })

    const runtime = new FriendsWineRuntime({ ...defaultFriendsWineSettings })
    expect(dom.dataset.fwActive).toBeUndefined()
    expect(dom.win.requestAnimationFrame).not.toHaveBeenCalled()

    onChange?.({ matches: false })
    expect(dom.dataset.fwActive).toBe("true")
    expect(dom.win.requestAnimationFrame).toHaveBeenCalled()

    runtime.dispose()
    expect(removeEventListener).toHaveBeenCalledOnce()
  })
})
