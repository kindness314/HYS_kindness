import type { PluginLocale } from "@orahako/sdk"
import { RefreshCw } from "lucide-react"
import { useEffect, useMemo, useState } from "react"
import { campusTranslators, dateLocales, type CampusTranslator } from "./dictionary"
import { localDay, type Quote, type QuoteHistory } from "./quotes"

export interface QuotePageProps {
  readonly locale?: PluginLocale
  readonly t?: CampusTranslator
  readonly ready: boolean
  readonly loadQuotes: () => Promise<readonly Quote[]>
  readonly history?: QuoteHistory
  readonly chooseQuote: (corpus: readonly Quote[], day: number, rotate: boolean) => boolean
  readonly compact?: boolean
  readonly openFull?: () => void
}

export function QuotePage({ ready, loadQuotes, history, chooseQuote, locale = "zh", t = campusTranslators[locale], compact = false, openFull }: QuotePageProps) {
  const [day, setDay] = useState(localDay)
  const [corpus, setCorpus] = useState<readonly Quote[]>()
  const [error, setError] = useState(false)
  const [retry, setRetry] = useState(0)
  const [exhausted, setExhausted] = useState(false)

  useEffect(() => {
    let disposed = false
    setCorpus(undefined)
    setError(false)
    setExhausted(false)
    loadQuotes().then((data) => {
      if (!disposed) setCorpus(data)
    }, () => {
      if (!disposed) setError(true)
    })
    return () => { disposed = true }
  }, [loadQuotes, retry])

  useEffect(() => {
    let timer: number | undefined
    const sync = () => {
      clearTimeout(timer)
      const now = new Date()
      setDay(localDay(now))
      const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1)
      timer = window.setTimeout(sync, tomorrow.getTime() - now.getTime() + 100)
    }
    const onVisibility = () => {
      if (document.visibilityState === "visible") sync()
    }
    sync()
    document.addEventListener("visibilitychange", onVisibility)
    return () => {
      clearTimeout(timer)
      document.removeEventListener("visibilitychange", onVisibility)
    }
  }, [])

  const quoteById = useMemo(
    () => (corpus ? new Map(corpus.map((entry) => [entry[0], entry] as const)) : undefined),
    [corpus],
  )
  const dateFormat = useMemo(
    () => new Intl.DateTimeFormat(dateLocales[locale], { month: "long", day: "numeric", timeZone: "UTC" }),
    [locale],
  )

  const id = history?.[day]?.at(-1)
  const quote = ready && id ? quoteById?.get(id) : undefined
  useEffect(() => {
    if (ready && corpus && !quote) setExhausted(!chooseQuote(corpus, day, false))
  }, [ready, corpus, quote, day, chooseQuote])

  const date = compact ? undefined : new Date(day * 86_400_000)
  return <section className={compact ? "kc-quote kc-quote-compact" : "kc-quote"}>
    {date && <time dateTime={date.toISOString().slice(0, 10)}>{dateFormat.format(date)}</time>}
    {quote ? <figure aria-live="polite">
      <blockquote>{quote[1]}</blockquote>
      <figcaption>{quote[2]}《{quote[3]}》</figcaption>
    </figure> : <p role="status">{t(error ? "quotes.error" : exhausted ? "quotes.exhausted" : "quotes.loading")}</p>}
    <div className="kc-quote-actions">
      {quote && openFull && <button type="button" className="kc-action kc-action-link" onClick={openFull}>{t("quotes.open")}</button>}
      {error ? <button type="button" className="kc-action" onClick={() => { setError(false); setRetry((value) => value + 1) }}>{t("quotes.retry")}</button> : quote &&
        <button type="button" className="kc-action" onClick={() => { if (corpus) setExhausted(!chooseQuote(corpus, day, true)) }} disabled={exhausted}><RefreshCw size={17} />{t("quotes.next")}</button>}
      {quote && exhausted && <small role="status">{t("quotes.exhausted")}</small>}
    </div>
  </section>
}
