import { ArrowLeft } from "lucide-react"
import { defineDictionary, type PluginNavigationService, type PluginRouterService, type PluginSlotService, type RouteLocation } from "@orahako/sdk"
import { useCallback, useEffect, useState, type ReactNode } from "react"
import { shouldSkipForBack, startBackWithoutDelay, waitForPage, type BackSkipState } from "./delay"
import "./gate.css"

declare module "@orahako/sdk" {
  interface SlotMap {
    "shell.gate": { kind: "chain"; owner: Record<string, never> }
  }
}

const gateId = "campus-sleep"
const sleepDictionary = defineDictionary({
  zh: { loading: "加载中…", back: "返回上一页", skip: "跳过" },
  en: { loading: "Loading…", back: "Go back", skip: "Skip" },
})

function PageDelay({ children, skip, onBack, onReveal, loadingLabel, backLabel, skipLabel }: {
  children: ReactNode
  skip: boolean
  onBack: () => void
  onReveal: () => void
  loadingLabel: string
  backLabel: string
  skipLabel: string
}) {
  const [ready, setReady] = useState(skip)
  useEffect(() => {
    if (!ready) return waitForPage(() => {
      onReveal()
      setReady(true)
    })
  }, [ready, onReveal])

  return ready ? children : <div className="kc-sleep-screen">
    <header className="kc-sleep-actions">
      <button type="button" className="kc-sleep-back" aria-label={backLabel} onClick={onBack}>
        <ArrowLeft size={22} aria-hidden="true" />
      </button>
      <button type="button" className="kc-sleep-skip" onClick={() => { onReveal(); setReady(true) }}>{skipLabel}</button>
    </header>
    <div className="kc-sleep-status" role="status">
      <span className="kc-sleep-ring" aria-hidden="true" />
      <span>{loadingLabel}</span>
    </div>
  </div>
}

export function registerSleepGate({ slots, router, navigation }: {
  slots: PluginSlotService
  router: PluginRouterService
  navigation: PluginNavigationService
}) {
  const routeKey = (location: RouteLocation) => {
    const target = location.route ? navigation.resolve(location.route) : undefined
    const plugin = target?.pluginId ?? location.pluginId ?? location.route
    const page = target?.pageId ?? location.pageId ?? "index"
    return JSON.stringify([plugin, page, Object.entries(location.params).sort()])
  }

  slots.inject("shell.gate", () => slots.register({
    slot: "shell.gate",
    id: gateId,
    dictionary: sleepDictionary,
    inject: () => ({ hooks: { location: router.current } }),
  }, function SleepGate(props) {
    const location = props.useLocation()
    const [backSkip, setBackSkip] = useState<BackSkipState>()
    const key = routeKey(location)
    const skip = shouldSkipForBack(backSkip, key)
    useEffect(() => {
      if (skip) setBackSkip(undefined)
    }, [skip])

    const clearBackSkip = useCallback(() => setBackSkip(undefined), [])

    return <PageDelay
      key={key}
      skip={skip}
      onBack={() => setBackSkip(startBackWithoutDelay(router, routeKey))}
      onReveal={clearBackSkip}
      loadingLabel={props.t("loading")}
      backLabel={props.t("back")}
      skipLabel={props.t("skip")}
    >
      {props.children}
    </PageDelay>
  }))
}
