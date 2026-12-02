import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it, vi } from "vitest"
import { createTranslator, SimpleCookieJar, type HttpResponse } from "@orahako/sdk"
import { defineSchoolProvider, type ProviderRuntimeSnapshot, type QuerySnapshot, type SessionService, type SessionSnapshot } from "@orahako/academic-sdk"
import manifest from "../manifest.json"
import ecardPlugin from "../src"
import { createEcardClient, ECARD_BASE_URL, ECARD_BALANCE_PATH, ECARD_SERVICE_PATH, toEcardBalance } from "../src/client"
import { ecardDictionary } from "../src/dictionary"
import { EcardPage } from "../src/page"
import { EcardSummaryWidget } from "../src/widget"
import type { EcardSessionStatus } from "../src/types"

const account: SessionSnapshot = {
  activeSchoolId: "ysu", username: "student", credential: "fixture", isAuthenticated: true,
  hasHydrated: true, sessionExpired: false, artifacts: {},
}
const card = { balance: 128.6, cardNum: "EC20260088", availableDate: "2028-06-30", cardStatusName: "正常", months: [] }
const payload = '{code:200,remining:"128.60",cardnum:"EC20260088",availdate:"2028-06-30",cardstatusname:"正常"}'
const cas = { acquireServiceTicket: async (service: string) => ({ ticket: "test-ticket", redirectUrl: `${service}?ticket=test-ticket` }) }
const school = defineSchoolProvider({
  id: "ysu", name: "YSU", timeZone: "Asia/Shanghai", slices: { cas },
  async initialize() {}, async reset() {}, async logout() {}, async dispose() {}, async relogin() { return true },
})

function response(status: number, url: string, body = ""): HttpResponse {
  return { status, url, headers: {}, text: async () => body, arrayBuffer: async () => new TextEncoder().encode(body).buffer }
}

function hook<T>(snapshot: T) {
  return <R = T,>(select?: (value: T) => R): R => select ? select(snapshot) : snapshot as unknown as R
}

function pageProps(session = account) {
  return {
    renderSlotChain: () => null,
    locale: "en" as const, t: createTranslator(ecardDictionary, () => "en"), useSession: hook(session),
    useProvider: hook<ProviderRuntimeSnapshot>({ provider: school, schoolId: "ysu", status: "ready", error: null, generation: 1 }),
    useEcard: hook<QuerySnapshot<EcardSessionStatus>>({ status: "success", data: { ready: true, balance: card }, error: null,
      isLoading: false, isRefreshing: false, isStale: false, updatedAt: null, refresh: async () => undefined }),
  }
}

describe("kindness.ecard", () => {
  it("loads the same manifest in the runtime and installer", () => {
    expect(ecardPlugin.manifest).toEqual(manifest)
    expect(ecardPlugin.manifest.id).toBe("kindness.ecard")
  })

  it("renews an expired CAS session once and reads the balance from the signed-in account", async () => {
    const handshake = `${ECARD_BASE_URL}${ECARD_SERVICE_PATH}`
    const endpoint = `${ECARD_BASE_URL}${ECARD_BALANCE_PATH}`
    const fetchWithJar = vi.fn<SessionService['fetchWithJar']>()
      .mockResolvedValueOnce(response(200, handshake)).mockResolvedValueOnce(response(302, endpoint))
      .mockResolvedValueOnce(response(200, handshake)).mockResolvedValueOnce(response(200, endpoint, payload))
    const tickets = { acquireServiceTicket: vi.fn(cas.acquireServiceTicket) }
    const client = createEcardClient({ getSnapshot: () => account, createCookieJar: () => new SimpleCookieJar(), fetchWithJar })
    await expect(client.fetchBalance(tickets)).resolves.toEqual({ ready: true, balance: card })
    expect(tickets.acquireServiceTicket.mock.calls).toEqual([[handshake], [handshake]])
    expect(fetchWithJar.mock.calls.map(([, req]) => [req.method, req.url])).toEqual([
      ["GET", `${handshake}?ticket=test-ticket`], ["POST", endpoint], ["GET", `${handshake}?ticket=test-ticket`], ["POST", endpoint],
    ])
  })

  it("discards a pending balance response after an account switch", async () => {
    let current = account
    const fetchWithJar = vi.fn<SessionService['fetchWithJar']>(async (_, req) => {
      if (req.method === "POST") current = { ...account, username: "another-student" }
      return response(200, req.url, payload)
    })
    const client = createEcardClient({ getSnapshot: () => current, createCookieJar: () => new SimpleCookieJar(), fetchWithJar })
    await expect(client.fetchBalance(cas)).rejects.toMatchObject({ code: "AUTH_REQUIRED" })
  })

  it("distinguishes missing balances, zero balances and malformed amounts", () => {
    expect(toEcardBalance({ datas: {} })).toBeNull()
    expect(toEcardBalance({ datas: { KNYE: "0.00" } })?.balance).toBe(0)
    expect(() => toEcardBalance({ remining: "128.60 CNY" })).toThrow("invalid ecard balance")
  })

  it("renders the card details and links the summary widget to the external page", async () => {
    const props = pageProps()
    const page = renderToStaticMarkup(<EcardPage {...props} />)
    for (const text of ["Current Balance", "¥128.60", card.cardNum, card.availableDate, card.cardStatusName]) expect(page).toContain(text)
    const registerWidget = vi.fn<(spec: { inject(): { ecardHref: string; openEcard(): void } }) => void>()
    const registerPage = vi.fn<(spec: { route: string }) => void>()
    const push = vi.fn()
    const context = {
      overview: { registerWidget },
      ui: { registerPage, registerNavigation: vi.fn() },
      slots: { inject: vi.fn() },
      session: { createCookieJar: () => new SimpleCookieJar() },
      query: { registerPolicy: vi.fn(), source: vi.fn() },
      router: { href: ({ route }: { route: string }) => `/?route=${route}`, push },
      provider: {}, i18n: { register: vi.fn() }, effect: vi.fn(),
    }
    await ecardPlugin.apply(context as unknown as Parameters<typeof ecardPlugin.apply>[0], {})
    const { route } = registerPage.mock.calls[0]![0]
    expect(route).toBe("kindness.ecard")
    const { ecardHref, openEcard } = registerWidget.mock.calls[0]![0].inject()
    const widget = renderToStaticMarkup(<EcardSummaryWidget {...props} ecardHref={ecardHref} openEcard={openEcard} />)
    openEcard()
    expect(push).toHaveBeenCalledWith({ route })
    expect(widget).toContain(`href="/?route=${route}"`)
    expect(widget).toContain("¥128.60")
  })

  it("hides previous card data on the page and widget after sign-out", () => {
    const props = pageProps({ ...account, isAuthenticated: false, credential: null, username: null })
    for (const component of [<EcardPage {...props} />, <EcardSummaryWidget {...props} ecardHref="/" openEcard={() => {}} />]) {
      const markup = renderToStaticMarkup(component)
      expect(markup).toContain("Student ID unavailable")
      expect(markup).not.toContain("128.60")
    }
  })
})
