import { describe, expect, it } from "vitest"
import { selectQuote, type Quote, type QuoteHistory } from "../src/quotes"

const corpus = [
  ["a", "海内存知己，天涯若比邻。", "王勃", "送杜少府之任蜀州"],
  ["b", "大漠孤烟直，长河落日圆。", "王维", "使至塞上"],
  ["c", "潮平两岸阔，风正一帆悬。", "王湾", "次北固山下"],
] as const satisfies readonly Quote[]

const first = () => 0

describe("每日好句", () => {
  it("keeps the latest sentence on reopening the same day and rotates to an unseen sentence", () => {
    const day = 20_000
    const initial = selectQuote(corpus, {}, day, false, first)
    expect(initial[day]).toEqual(["a"])
    const changed = selectQuote(corpus, initial, day, true, first)
    expect(changed[day]).toEqual(["a", "b"])
    expect(selectQuote(corpus, changed, day, false, first)).toBe(changed)
  })

  it("picks a new quote when the saved daily quote belonged to the replaced corpus", () => {
    const day = 20_000
    const legacy = { [day]: ["retired-quote"] }
    expect(selectQuote(corpus, legacy, day, false, first)[day]?.at(-1)).toBe("a")
  })

  it("rejects a repeat within the current and preceding 29 calendar days", () => {
    const day = 20_000
    const history: QuoteHistory = { [day - 30]: ["a"], [day - 29]: ["b"], [day - 1]: ["c"] }
    const result = selectQuote(corpus, history, day, false, first)
    expect(result[day]).toEqual(["a"])
    expect(result[day - 30]).toBeUndefined()
    expect(selectQuote(corpus, result, day, true, first)).toBe(result)
  })

  it("can pick the last unseen entry and remembers later dates across clock rollback", () => {
    const day = 20_000
    const history: QuoteHistory = { [day + 1]: ["a"] }
    expect(selectQuote(corpus, history, day, false, () => 0.99)).toEqual({ [day]: ["c"], [day + 1]: ["a"] })
  })
})
