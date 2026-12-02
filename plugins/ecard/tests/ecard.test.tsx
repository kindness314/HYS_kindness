import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it, vi } from "vitest"
import { createTranslator, SimpleCookieJar, type HttpResponse } from "@orahako/sdk"
import { defineSchoolProvider, type ProviderRuntimeSnapshot, type QuerySnapshot, type SessionService, type SessionSnapshot } from "@orahako/academic-sdk"
import type * as UiPrimitives from "@orahako/ui-primitives"
import manifest from "../manifest.json"
import ecardPlugin from "../src"
import { createEcardClient, ECARD_BASE_URL, ECARD_BALANCE_PATH, ECARD_SERVICE_PATH, toEcardBalance } from "../src/client"
import { ecardDictionary } from "../src/dictionary"
import { EcardPage } from "../src/page"
import { EcardSummaryWidget } from "../src/widget"
import type { EcardSessionStatus } from "../src/types"

const { useIsMobile } = vi.hoisted(() => ({ useIsMobile: vi.fn(() => false) }))
vi.mock("@orahako/ui-primitives", async (importOriginal) => ({
  ...(await importOriginal<typeof UiPrimitives>()),
  useIsMobile,
}))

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

function balanceSession(body: string, getSnapshot = () => account) {
  const fetchWithJar = vi.fn<SessionService["fetchWithJar"]>(async (_, req) =>
    response(200, req.url, req.method === "POST" ? body : "")
  )
  return { getSnapshot, createCookieJar: () => new SimpleCookieJar(), fetchWithJar }
}

function hook<T>(snapshot: T) {
  return <R = T,>(select?: (value: T) => R): R => select ? select(snapshot) : snapshot as unknown as R
}

function pageProps(session = account, query: Partial<QuerySnapshot<EcardSessionStatus>> = {}) {
  return {
    renderSlotChain: () => null,
    locale: "en" as const, t: createTranslator(ecardDictionary, () => "en"), useSession: hook(session),
    useProvider: hook<ProviderRuntimeSnapshot>({ provider: school, schoolId: "ysu", status: "ready", error: null, generation: 1 }),
    useEcard: hook<QuerySnapshot<EcardSessionStatus>>({ status: "success", data: { ready: true, balance: card }, error: null,
      isLoading: false, isRefreshing: false, isStale: false, updatedAt: null, refresh: async () => undefined, ...query }),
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

  it("accepts successful JSON containing login-related metadata", async () => {
    const body = payload.replace("{code:200,", '{code:200,isMultifactor:false,message:"身份认证 authserver",')
    const tickets = { acquireServiceTicket: vi.fn(cas.acquireServiceTicket) }
    const client = createEcardClient(balanceSession(body))
    await expect(client.fetchBalance(tickets)).resolves.toEqual({ ready: true, balance: card })
    expect(tickets.acquireServiceTicket).toHaveBeenCalledTimes(1)
  })

  it("renews when HTTP 200 contains a CAS login page", async () => {
    const session = balanceSession(payload)
    const endpoint = `${ECARD_BASE_URL}${ECARD_BALANCE_PATH}`
    session.fetchWithJar
      .mockResolvedValueOnce(response(200, `${ECARD_BASE_URL}${ECARD_SERVICE_PATH}`))
      .mockResolvedValueOnce(response(200, endpoint, '<!doctype html><html><form action="/authserver/login">请输入用户名</form></html>'))
    const tickets = { acquireServiceTicket: vi.fn(cas.acquireServiceTicket) }
    await expect(createEcardClient(session).fetchBalance(tickets)).resolves.toEqual({ ready: true, balance: card })
    expect(tickets.acquireServiceTicket).toHaveBeenCalledTimes(2)
  })

  it("treats non-page text containing login keywords as a protocol error", async () => {
    const tickets = { acquireServiceTicket: vi.fn(cas.acquireServiceTicket) }
    const client = createEcardClient(balanceSession("Unexpected authserver diagnostic"))
    await expect(client.fetchBalance(tickets)).rejects.toMatchObject({ code: "BACKEND_PROTOCOL_ERROR" })
    expect(tickets.acquireServiceTicket).toHaveBeenCalledTimes(1)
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

  it("discards a pending balance after login is revoked with the credentials retained", async () => {
    let current = account
    const session = balanceSession(payload, () => current)
    const bodyRead = Promise.withResolvers<void>()
    const body = Promise.withResolvers<string>()
    const endpoint = `${ECARD_BASE_URL}${ECARD_BALANCE_PATH}`
    session.fetchWithJar
      .mockResolvedValueOnce(response(200, `${ECARD_BASE_URL}${ECARD_SERVICE_PATH}`))
      .mockResolvedValueOnce({ ...response(200, endpoint), text: () => {
        bodyRead.resolve()
        return body.promise
      } })
    const tickets = { acquireServiceTicket: vi.fn(cas.acquireServiceTicket) }
    const pending = createEcardClient(session).fetchBalance(tickets)
    await bodyRead.promise
    current = { ...account, isAuthenticated: false }
    body.resolve(payload)
    await expect(pending).rejects.toMatchObject({ code: "AUTH_REQUIRED" })
    expect(tickets.acquireServiceTicket).toHaveBeenCalledTimes(1)
  })

  it.each(['"broken"', '[]', '0', 'false', 'null'])("rejects malformed datas %s", async (datas) => {
    const client = createEcardClient(balanceSession(`{code:200,datas:${datas}}`))
    await expect(client.fetchBalance(cas)).rejects.toMatchObject({ code: "BACKEND_PROTOCOL_ERROR" })
  })

  it.each([
    { body: '{code:200,datas:{}}', balance: null },
    { body: '{code:200}', balance: null },
    { body: '{code:200,datas:{KNYE:"0.00"}}', balance: { balance: 0, cardNum: "", availableDate: "", cardStatusName: "", months: [] } },
  ])("returns the balance encoded by $body", async ({ body, balance }) => {
    const client = createEcardClient(balanceSession(body))
    await expect(client.fetchBalance(cas)).resolves.toEqual({ ready: true, balance })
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

  it.each([false, true])("distinguishes stale data from a refresh failure (compact = %s)", (compact) => {
    useIsMobile.mockReturnValueOnce(compact).mockReturnValueOnce(compact)
    const stale = pageProps(account, { isStale: true })
    const failed = pageProps(account, { status: "error", error: new Error("offline") })
    const links = { ecardHref: "/", openEcard: () => {} }
    const staleMarkup = renderToStaticMarkup(<EcardSummaryWidget {...stale} {...links} />)
    const failedMarkup = renderToStaticMarkup(<EcardSummaryWidget {...failed} {...links} />)
    expect(staleMarkup).toContain("¥128.60")
    expect(staleMarkup).toContain("Stale")
    expect(staleMarkup).not.toContain("Refresh failed")
    expect(failedMarkup).toContain("¥128.60")
    expect(failedMarkup).toContain("Refresh failed")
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
