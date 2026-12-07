import type { PluginRouterService, RouteLocation } from "@orahako/sdk"

export function backWithoutDelay(router: Pick<PluginRouterService, "current" | "back">, key: (location: RouteLocation) => string | undefined) {
  const before = key(router.current.getSnapshot())
  router.back()
  const after = key(router.current.getSnapshot())
  return before === after ? undefined : after
}

export function waitForPage(reveal: () => void): () => void {
  const seconds = 10 + Math.floor(Math.random() * 81)
  const timer = setTimeout(reveal, seconds * 1000)
  return () => clearTimeout(timer)
}
