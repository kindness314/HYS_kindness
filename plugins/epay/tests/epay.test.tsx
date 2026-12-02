import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it, vi } from "vitest"
import { defineSchoolProvider, type CasSlice, type QuerySnapshot, type SessionSnapshot } from "@orahako/academic-sdk"
import { createTranslator, SimpleCookieJar, type CookieJar, type HttpRequest } from "@orahako/sdk"
import { createEpayClient, toRecordStatus } from "../src/client"
import { epayDictionary } from "../src/dictionary"
import { EpayHeaderActions, EpayPage, type EpayPageProps } from "../src/page"
import { EpayNotificationSettings } from "../src/settings"
import { epaySettingsStore } from "../src/store"
import type { EpaySessionStatus } from "../src/types"
import { EPAY_PLUGIN_ID } from "../src"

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
    const header = (route: string) => renderToStaticMarkup(
      <EpayHeaderActions
        {...props}
        pluginId={EPAY_PLUGIN_ID}
        useLocation={useSnapshot({ route, pathname: "/", search: "", href: "/", params: {} })}
      />
    )
    expect(header("kindness-epay")).toContain("刷新")
    expect(header("epay")).toBe("")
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
    const store = epaySettingsStore.create()
    store.actions.setNotifyEnabled(false)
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
