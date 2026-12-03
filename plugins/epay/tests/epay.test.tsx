import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it, vi } from "vitest"
import { defineSchoolProvider, type CasSlice, type QuerySnapshot, type SessionSnapshot } from "@orahako/academic-sdk"
import { createTranslator, SimpleCookieJar, type CookieJar, type HttpRequest } from "@orahako/sdk"
import { createEpayClient, toRecordStatus } from "../src/client"
import { epayDictionary } from "../src/dictionary"
import { EpayPage, type EpayPageProps } from "../src/page"
import { EpayNotificationSettings } from "../src/settings"
import { createEpayReminderStores } from "../src/store"
import type { EpaySessionStatus } from "../src/types"

const account: SessionSnapshot = {
  activeSchoolId: "ysu", username: "student-a", credential: "test-session", hasHydrated: true,
  sessionExpired: false, isAuthenticated: true, artifacts: {},
}
const t = createTranslator(epayDictionary, () => "zh")

function useSnapshot<T>(value: T) {
  return <R = T,>(selector?: (snapshot: T) => R): R => selector ? selector(value) : value as unknown as R
}

function paymentHtml(rows: unknown[][], pageFields = "") {
  return `var cfg = { D: { queryResult: { names: { id: 1, payName: 2, amountN: 3, status: 4, expired: 5, overTime: 6 }, rows: ${JSON.stringify(rows)} ${pageFields} } } };`
}

const cas: CasSlice = {
  acquireServiceTicket: async (service) => ({ ticket: "test-ticket", redirectUrl: `${service}?ticket=test-ticket` }),
}
const provider = defineSchoolProvider({
  id: "ysu", name: "燕山大学", timeZone: "Asia/Shanghai", slices: { cas },
  async initialize() {}, async reset() {}, async logout() {}, async dispose() {}, async relogin() { return true },
})
const useProvider = useSnapshot({ provider, status: "ready" as const, schoolId: "ysu", generation: 1, error: null })

function queryProps(data: EpaySessionStatus, state = account): EpayPageProps {
  return {
    renderSlotChain: () => null,
    locale: "zh", t, getRecordStatus: toRecordStatus,
    useProvider,
    useSession: useSnapshot(state),
    useEpay: useSnapshot<QuerySnapshot<EpaySessionStatus>>({
      status: "success", isLoading: false, isRefreshing: false, isStale: false,
      updatedAt: null, error: null, data, refresh: async () => data,
    }),
  }
}

function clientForPages(pending: string, history: string) {
  const fetchWithJar = vi.fn(async (_jar: CookieJar, request: HttpRequest) => {
    const url = new URL(request.url)
    const html = url.searchParams.has("ticket") ? "" : url.pathname === "/pay/index.html" ? pending : history
    return {
      status: 200,
      url: request.url,
      headers: {},
      text: async () => html,
      arrayBuffer: async () => new TextEncoder().encode(html).buffer,
    }
  })
  return {
    client: createEpayClient({
      getSnapshot: () => account,
      subscribe: () => () => {},
      createCookieJar: () => new SimpleCookieJar(),
      fetchWithJar,
    }),
    fetchWithJar,
  }
}

describe("external payment plugin", () => {
  it.each([true, false])("deduplicates paid fees from a single successful section (%s)", async pendingWorks => {
    const row = ["p1", "已缴学费", 50, "2", "0", "2025-09-02"]
    const valid = paymentHtml([row, row])
    const { client } = clientForPages(pendingWorks ? valid : "", pendingWorks ? "" : valid)
    const page = renderToStaticMarkup(<EpayPage {...queryProps(await client.fetchPayments(cas))} />)
    expect(page.match(/已缴学费/g)).toHaveLength(1)
  })

  it.each(["initializing", "error", "unavailable", "ready"] as const)("handles provider state %s without an active refresh", async status => {
    const data = await clientForPages(paymentHtml([]), paymentHtml([])).client.fetchPayments(cas)
    const props = { ...queryProps(data), useProvider: useSnapshot({ ...useProvider(), provider: null, status }) }
    const page = renderToStaticMarkup(<EpayPage {...props} />)
    expect(page).toContain(status === "initializing" ? "skeleton" : status === "ready" ? "不支持缴费查询" : "教务服务暂不可用")
  })

  it("labels retained results after a failed refresh", async () => {
    const data = await clientForPages(paymentHtml([["u1", "住宿费", 1200, "1", "0", ""]]), paymentHtml([])).client.fetchPayments(cas)
    const props = queryProps(data)
    const snapshot = { ...props.useEpay(), updatedAt: Date.UTC(2026, 5, 1, 12, 30), error: new Error("offline"), isStale: true }
    const page = renderToStaticMarkup(<EpayPage {...props} useEpay={useSnapshot(snapshot)} />)
    for (const text of ["住宿费", "上次成功查询", new Date(snapshot.updatedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })]) expect(page).toContain(text)
  })

  it("reads pending fees from the pending page and renders paid history separately", async () => {
    const pending = ["u1", "住宿费", 1200, "1", "0", ""]
    const history = [pending, ["p1", "上年学费", 4800, "2", "0", "2025-09-02"], ["h1", "历史项目", 500, "1", "0", ""]]
    const pendingPage = [pending, ["c1", "关闭项目", 500, "0", "0", ""], ["e1", "过期项目", 600, "1", "1", ""]]
    const { client, fetchWithJar } = clientForPages(paymentHtml(pendingPage), paymentHtml(history))
    const data = await client.fetchPayments(cas)
    expect(data.pending.data?.unpaid.map((record) => record.id)).toEqual(["u1"])
    expect(data.history.data?.records.map((record) => record.id)).toEqual(["u1", "p1", "h1"])
    expect(fetchWithJar.mock.calls.every(([, request]) => request.method === "GET")).toBe(true)

    const props = queryProps(data)
    const page = renderToStaticMarkup(<EpayPage {...props} />)
    for (const text of ["住宿费", "上年学费", "1200.00", "待缴合计", "已缴费用", "1 笔"]) expect(page).toContain(text)
    for (const text of ["已支付", "当前无待缴费用", "关闭项目", "过期项目", "历史项目"]) expect(page).not.toContain(text)
    expect(page).not.toContain('aria-label="刷新"')
  })

  it("displays independently confirmed paid history for the same ID as an outstanding fee", async () => {
    const pending = paymentHtml([["u1", "住宿费", 1200, "1", "0", ""]])
    const history = paymentHtml([
      ["u1", "住宿费", 1200, "2", "0", "2025-09-02"],
      ["p1", "上年学费", 4800, "2", "0", "2025-09-02"],
    ], ", pageNum: 0, rowCount: 2, totalCount: 2, hasNextPage: false")
    const { client } = clientForPages(pending, history)
    const data = await client.fetchPayments(cas)
    const page = renderToStaticMarkup(<EpayPage {...queryProps(data)} />)

    expect(page).toMatch(/未缴费用.*住宿费.*待缴合计.*¥1200\.00/)
    expect(page).toMatch(/已缴费用.*2 笔.*住宿费.*上年学费/)
    expect(page).not.toContain("缴费历史不完整")
  })

  it("shows the sum of the displayed fee amounts for fractional input", async () => {
    const pending = paymentHtml([
      ["u1", "住宿费", 2.675, "1", "0", ""],
      ["u2", "书费", 1.25, "1", "0", ""],
    ])
    const { client } = clientForPages(pending, paymentHtml([]))
    const page = renderToStaticMarkup(<EpayPage {...queryProps(await client.fetchPayments(cas))} />)

    expect(page).toMatch(/住宿费.*¥2\.68.*书费.*¥1\.25.*待缴合计.*¥3\.93/)
  })

  it("shows loaded history with an incomplete notice while keeping the confirmed pending total", async () => {
    const pending = paymentHtml([["u1", "住宿费", 1200, "1", "0", ""]])
    const history = paymentHtml([
      ["p1", "上年学费", 4800, "2", "0", "2025-09-02"],
      ["p2", "上年住宿费", 900, "2", "0", "2025-09-03"],
    ], ", hasNextPage: 1")
    const { client, fetchWithJar } = clientForPages(pending, history)
    const page = renderToStaticMarkup(<EpayPage {...queryProps(await client.fetchPayments(cas))} />)

    for (const text of ["住宿费", "待缴合计", "1200.00", "上年学费", "上年住宿费", "缴费历史不完整"]) expect(page).toContain(text)
    expect(page).not.toContain("2 笔")
    expect(page).not.toContain("查无缴费记录")
    expect(fetchWithJar.mock.calls.map(([, request]) => request.url).sort()).toEqual([
      "https://epay.ysu.edu.cn/pay/allPay.html",
      "https://epay.ysu.edu.cn/pay/allPay.html?ticket=test-ticket",
      "https://epay.ysu.edu.cn/pay/index.html",
    ])
  })

  it("keeps the confirmed pending fees visible when the history response fails", async () => {
    const { client } = clientForPages(paymentHtml([["u1", "住宿费", 1200, "1", "0", ""]]), "invalid history")
    const page = renderToStaticMarkup(<EpayPage {...queryProps(await client.fetchPayments(cas))} />)

    for (const text of ["住宿费", "待缴合计", "查询缴费历史失败"]) expect(page).toContain(text)
    expect(page).not.toContain("查无缴费记录")
  })

  it("shows the confirmed pending total and unrelated paid fees when history has conflicting amounts", async () => {
    const pending = paymentHtml([
      ["u1", "住宿费", 1200, "1", "0", ""],
      ["p1", "上年住宿费", 900, "2", "0", "2025-09-02"],
    ])
    const history = paymentHtml([
      ["u1", "住宿费", 1250, "2", "0", "2025-09-02"],
      ["p1", "上年住宿费", 950, "2", "0", "2025-09-02"],
      ["p2", "上年学费", 4800, "2", "0", "2025-09-02"],
    ], ", rowCount: 3, totalCount: 3, hasNextPage: false")
    const { client } = clientForPages(pending, history)
    const page = renderToStaticMarkup(<EpayPage {...queryProps(await client.fetchPayments(cas))} />)

    expect(page).toMatch(/未缴费用.*住宿费.*待缴合计.*¥1200\.00/)
    expect(page).toMatch(/已缴费用.*缴费历史不完整.*上年学费/)
    expect(page.match(/住宿费/g)).toHaveLength(1)
    for (const text of ["1250.00", "900.00", "950.00", "查询缴费历史失败"]) expect(page).not.toContain(text)
  })

  it.each([
    [["p1", "上年学费", 4800, "2", "0", "unknown"]],
    [["p1", "上年学费", 4800, "2", "0", "2025-09-02"], ["p1", "上年学费", 4900, "2", "0", "2025-09-02"]],
  ])("keeps a confirmed pending total when history is invalid (%j)", async (...history) => {
    const pending = paymentHtml([["u1", "住宿费", 1200, "1", "0", ""]])
    const { client } = clientForPages(pending, paymentHtml(history))
    const page = renderToStaticMarkup(<EpayPage {...queryProps(await client.fetchPayments(cas))} />)

    for (const text of ["住宿费", "1200.00", "待缴合计", "查询缴费历史失败"]) expect(page).toContain(text)
    expect(page).not.toContain("上年学费")
  })

  it.each([
    paymentHtml([["u1", "住宿费", 1200, "1", "0", ""]], ", hasNextPage: true"),
    paymentHtml([["u1", "住宿费", 1200, "unexpected", "0", ""]]),
  ])("keeps paid history visible when the pending total cannot be confirmed", async (pending) => {
    const { client } = clientForPages(pending, paymentHtml([["p1", "上年学费", 4800, "2", "0", "2025-09-02"]]))
    const page = renderToStaticMarkup(<EpayPage {...queryProps(await client.fetchPayments(cas))} />)

    for (const text of ["上年学费", "暂无法计算合计"]) expect(page).toContain(text)
    for (const text of ["住宿费", "待缴合计", "当前无待缴费用", "查无缴费记录"]) expect(page).not.toContain(text)
  })

  it("shows the global empty state only when both sources confirm empty results", async () => {
    const empty = paymentHtml([])
    const complete = await clientForPages(empty, empty).client.fetchPayments(cas)
    const partial = await clientForPages(empty, paymentHtml([], ", hasNextPage: 1")).client.fetchPayments(cas)

    expect(renderToStaticMarkup(<EpayPage {...queryProps(complete)} />)).toContain("查无缴费记录")
    const page = renderToStaticMarkup(<EpayPage {...queryProps(partial)} />)
    expect(page).toContain("当前无待缴费用")
    expect(page).toContain("缴费历史不完整")
    expect(page).not.toContain("查无缴费记录")
  })

  it("labels inherited fee data as stale even without a query error", async () => {
    const { client } = clientForPages(paymentHtml([["u1", "住宿费", 50, "1", "0", ""]]), paymentHtml([]))
    const props = queryProps(await client.fetchPayments(cas))
    const query = { ...props.useEpay(), isStale: true }
    const page = renderToStaticMarkup(<EpayPage {...props} useEpay={useSnapshot(query)} />)
    expect(page).toContain("住宿费")
    expect(page).toContain("当前显示上次成功查询的记录。")
  })

  it("hides cached fees when session authentication is revoked", async () => {
    const { client } = clientForPages(paymentHtml([["u1", "住宿费", 1200, "1", "0", ""]]), paymentHtml([]))
    const data = await client.fetchPayments(cas)
    const page = renderToStaticMarkup(<EpayPage {...queryProps(data, { ...account, isAuthenticated: false })} />)

    expect(page).toContain("查询需登录教务统一身份账号")
    expect(page).not.toContain("住宿费")
  })

  it("offers a retry for a legacy cached query after a plugin hot update", () => {
    const legacyRecord = { id: "old", payName: "旧版缓存缴费" }
    const legacy = { ready: true, records: [legacyRecord], unpaid: [legacyRecord] }
    const page = renderToStaticMarkup(<EpayPage {...queryProps(legacy as unknown as EpaySessionStatus)} />)

    expect(page).toContain("重试")
    expect(page).not.toContain("旧版缓存缴费")
    expect(page).not.toContain("当前无待缴费用")
  })

  it("shows the user's reminder setting on supported providers", () => {
    const { settings: store } = createEpayReminderStores()
    const settings = renderToStaticMarkup(
      <EpayNotificationSettings
        t={t}
        renderSlotChain={() => null}
        locale="zh"
        useProvider={useProvider}
        useSettingsHydrated={useSnapshot(true)}
        useStore={useSnapshot(store.source.getSnapshot())}
        actions={store.actions}
      />
    )
    expect(settings).toContain("未缴自动提醒")
    expect(settings).toContain('aria-checked="false"')
    store.dispose()
  })
})
