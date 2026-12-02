import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it, vi } from "vitest"
import { defineSchoolProvider, type CasSlice, type SessionSnapshot } from "@orahako/academic-sdk"
import { createTranslator, SimpleCookieJar, type CookieJar, type HttpRequest } from "@orahako/sdk"
import { createEpayClient, toRecordStatus } from "../src/client"
import { epayDictionary } from "../src/dictionary"
import { EpayHeaderActions, EpayPage, type EpayPageProps } from "../src/page"
import { EpayNotificationSettings } from "../src/settings"
import { epaySettingsStore } from "../src/store"
import { EPAY_PLUGIN_ID } from "../src"

const account: SessionSnapshot = {
  activeSchoolId: "ysu", username: "student-a", credential: "test-session", hasHydrated: true,
  sessionExpired: false, isAuthenticated: true, artifacts: {},
}
const t = createTranslator(epayDictionary, () => "zh")

function useSnapshot<T>(value: T) {
  return <R = T,>(selector?: (snapshot: T) => R): R => selector ? selector(value) : value as unknown as R
}

function paymentHtml(rows: unknown[][]) {
  return `var cfg = { D: { queryResult: { names: { id: 1, payName: 2, amountN: 3, status: 4, expired: 5, overTime: 6 }, rows: ${JSON.stringify(rows)} } } };`
}

const cas: CasSlice = {
  acquireServiceTicket: async (service) => ({ ticket: "test-ticket", redirectUrl: `${service}?ticket=test-ticket` }),
}
const provider = defineSchoolProvider({
  id: "ysu", name: "燕山大学", timeZone: "Asia/Shanghai", slices: { cas },
  async initialize() {}, async reset() {}, async logout() {}, async dispose() {}, async relogin() { return true },
})
const useProvider = useSnapshot({ provider, status: "ready" as const, schoolId: "ysu", generation: 1, error: null })

describe("external payment plugin", () => {
  it("reads pending fees from the pending page and renders paid history separately", async () => {
    const pending = ["u1", "住宿费", 1200, "1", "0", ""]
    const history = [pending, ["p1", "上年学费", 4800, "2", "0", "2025-09-02"], ["h1", "历史项目", 500, "1", "0", ""]]
    const pendingPage = [pending, ["c1", "关闭项目", 500, "0", "0", ""], ["e1", "过期项目", 600, "1", "1", ""]]
    const fetchWithJar = vi.fn(async (_jar: CookieJar, request: HttpRequest) => {
      const html = paymentHtml(request.url.endsWith("/index.html") ? pendingPage : history)
      return {
        status: 200,
        url: request.url,
        headers: {},
        text: async () => html,
        arrayBuffer: async () => new TextEncoder().encode(html).buffer,
      }
    })
    const client = createEpayClient({
      getSnapshot: () => account,
      createCookieJar: () => new SimpleCookieJar(),
      fetchWithJar,
    })
    const data = await client.fetchPayments(cas)
    expect(data.unpaid.map((record) => record.id)).toEqual(["u1"])
    expect(data.records.map((record) => record.id)).toEqual(["u1", "c1", "e1", "p1", "h1"])
    expect(fetchWithJar.mock.calls.every(([, request]) => request.method === "GET")).toBe(true)

    const props: EpayPageProps = {
      renderSlotChain: () => null,
      locale: "zh", t, getRecordStatus: toRecordStatus,
      useProvider,
      useSession: useSnapshot(account),
      useEpay: useSnapshot({
        status: "success" as const, isLoading: false, isRefreshing: false, isStale: false,
        updatedAt: null, error: null, data, refresh: async () => data,
      }),
    }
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

  it("shows the user's reminder setting on supported providers", () => {
    const store = epaySettingsStore.create()
    store.actions.setNotifyEnabled(false)
    const settings = renderToStaticMarkup(
      <EpayNotificationSettings
        t={t}
        renderSlotChain={() => null}
        locale="zh"
        useProvider={useProvider}
        useStore={useSnapshot(store.source.getSnapshot())}
        actions={store.actions}
      />
    )
    expect(settings).toContain("未缴自动提醒")
    expect(settings).toContain('aria-checked="false"')
    store.dispose()
  })
})
