import { useLayoutEffect, useRef, type FocusEvent } from "react"

export function useListFocus(selector: string, fallbackSelector?: string) {
  const ref = useRef<HTMLElement>(null)
  const focused = useRef<{ node: HTMLButtonElement; index: number } | undefined>(undefined)

  useLayoutEffect(() => {
    const region = ref.current
    const previous = focused.current
    if (!previous) return
    if (!region) {
      focused.current = undefined
      return
    }
    if (previous.node.isConnected) {
      if (document.activeElement === previous.node && region.contains(previous.node)) {
        previous.index = [...region.querySelectorAll(selector)].indexOf(previous.node)
      } else {
        focused.current = undefined
      }
      return
    }
    focused.current = undefined
    if (document.activeElement !== document.body) return

    const buttons = region.querySelectorAll<HTMLButtonElement>(selector)
    const fallback = fallbackSelector ? region.querySelector<HTMLElement>(fallbackSelector) : region
    const next = buttons[Math.min(previous.index, buttons.length - 1)] ?? fallback
    next?.focus()
  })

  return {
    ref,
    onFocusCapture({ currentTarget, target }: FocusEvent<HTMLElement>) {
      focused.current = undefined
      if (!(target instanceof HTMLButtonElement) || !target.matches(selector)) return
      const index = [...currentTarget.querySelectorAll(selector)].indexOf(target)
      focused.current = { node: target, index }
    },
    onBlurCapture({ currentTarget, relatedTarget, target }: FocusEvent<HTMLElement>) {
      if (relatedTarget instanceof Node) {
        if (!currentTarget.contains(relatedTarget)) focused.current = undefined
        return
      }
      const previous = focused.current
      if (!previous || previous.node !== target) return
      // A blur caused by removing the row can fire before DOM detachment.
      queueMicrotask(() => {
        if (focused.current === previous && previous.node.isConnected && document.activeElement !== previous.node) {
          focused.current = undefined
        }
      })
    },
  }
}
