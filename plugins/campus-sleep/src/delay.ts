import type { PluginRouterService, RouteLocation } from "@orahako/sdk"

export const ASYNC_BACK_WINDOW_MS = 1_500

export type BackSkipState =
  | { readonly mode: "target"; readonly key: string }
  | { readonly mode: "pending"; readonly fromKey: string; readonly at: number }

export function backWithoutDelay(
  router: Pick<PluginRouterService, "current" | "back">,
  key: (location: RouteLocation) => string | undefined,
) {
  const before = key(router.current.getSnapshot())
  router.back()
  const after = key(router.current.getSnapshot())
  return before === after ? undefined : after
}

export function startBackWithoutDelay(
  router: Pick<PluginRouterService, "current" | "back">,
  key: (location: RouteLocation) => string | undefined,
  now = Date.now,
): BackSkipState | undefined {
  const before = key(router.current.getSnapshot())
  router.back()
  const after = key(router.current.getSnapshot())
  if (after !== undefined && after !== before) {
    return { mode: "target", key: after }
  }
  return before === undefined ? undefined : { mode: "pending", fromKey: before, at: now() }
}

export function shouldSkipForBack(
  state: BackSkipState | undefined,
  currentKey: string | undefined,
  now = Date.now,
): boolean {
  if (!state || currentKey === undefined) return false
  if (state.mode === "target") return state.key === currentKey
  return state.fromKey !== currentKey && now() - state.at < ASYNC_BACK_WINDOW_MS
}

export function waitForPage(reveal: () => void): () => void {
  const seconds = 10 + Math.floor(Math.random() * 81)
  const timer = setTimeout(reveal, seconds * 1000)
  return () => clearTimeout(timer)
}
