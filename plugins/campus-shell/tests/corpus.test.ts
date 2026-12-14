import { readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"
import type { Quote } from "../src/quotes"

const asset = new URL("../assets/quotes.json", import.meta.url)
const corpus = JSON.parse(readFileSync(asset, "utf8")) as readonly Quote[]
const provenance = JSON.parse(readFileSync(new URL("../assets/quotes-sources.json", import.meta.url), "utf8")) as {
  sources: { author: string; work: string; year: number; excerpts: number }[]
}

describe("bundled literature", () => {
  it("ships only documented early works with intact credits and unique stable identifiers", () => {
    expect(corpus.length).toBeGreaterThan(10_000)
    expect(new Set(corpus.map(([id]) => id)).size).toBe(corpus.length)
    const counts = new Map<string, number>()
    for (const source of provenance.sources) {
      expect(source.year).toBeLessThanOrEqual(1930)
      const key = `${source.author}\0${source.work}`
      counts.set(key, (counts.get(key) ?? 0) + source.excerpts)
    }
    const normalized = new Set<string>()
    for (const [id, text, author, work] of corpus) {
      const key = text.normalize("NFKC").replace(/[\p{P}\p{Z}\s]/gu, "")
      if (!/^[0-9a-f]{16}$/.test(id) || !key || !author.trim() || !work.trim()) {
        throw new Error(`Invalid quote or attribution for ${id}`)
      }
      if (/[\uE000-\uF8FF\uFFFD\uFE50-\uFE6F]/.test(`${text}${author}${work}`)) {
        throw new Error(`Private-use or malformed character in quote ${id}`)
      }
      normalized.add(key)
      const workKey = `${author}\0${work}`
      counts.set(workKey, (counts.get(workKey) ?? 0) - 1)
    }
    expect(normalized.size).toBe(corpus.length)
    expect([...counts.values()].every((count) => count === 0)).toBe(true)
  })

  it("preserves the independent poetry library", () => {
    const poems = JSON.parse(readFileSync(new URL("../assets/poems.json", import.meta.url), "utf8")) as readonly Quote[]
    expect(poems).toHaveLength(30_000)
    expect(new Set(poems.map(([id]) => id)).size).toBe(poems.length)
  })
})
