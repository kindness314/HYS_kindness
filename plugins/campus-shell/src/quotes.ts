export type Quote = readonly [id: string, text: string, author: string, work: string]
export type QuoteHistory = Readonly<Record<number, readonly string[] | undefined>>

export function localDay(date = new Date()): number {
  return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86_400_000
}

export function selectQuote(
  corpus: readonly Quote[], history: QuoteHistory, day: number, rotate: boolean, random = Math.random,
): QuoteHistory {
  const today = history[day] ?? []
  if (!rotate && today.length && corpus.some(([id]) => id === today.at(-1))) return history

  const kept: Record<number, readonly string[]> = {}
  const seen = new Set<string>()
  for (const [key, ids] of Object.entries(history)) {
    const seenDay = Number(key)
    if (!Number.isInteger(seenDay) || seenDay < day - 29 || !ids?.length) continue
    kept[seenDay] = ids
    for (const id of ids) seen.add(id)
  }

  let count = 0
  for (const [id] of corpus) if (!seen.has(id)) count++
  if (!count) return history

  let offset = Math.floor(random() * count)
  for (const [id] of corpus) {
    if (seen.has(id)) continue
    if (offset-- === 0) return { ...kept, [day]: [...today, id] }
  }
  return history
}
