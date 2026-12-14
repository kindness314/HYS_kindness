import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it, vi } from "vitest"
import { createObservableSource, createTranslator, SimpleCookieJar, type HttpResponse } from "@orahako/sdk"
import { defineSchoolProvider, type ProviderRuntimeSnapshot, type QueryDescriptor, type QuerySnapshot, type SessionService, type SessionSnapshot } from "@orahako/academic-sdk"
import type * as UiPrimitives from "@orahako/ui-primitives"
import manifest from "../manifest.json"
import ecardPlugin from "../src"
import { createEcardClient, ECARD_BASE_URL, ECARD_BALANCE_PATH, ECARD_SERVICE_PATH, toEcardBalance } from "../src/client"
import { ecardDictionary } from "../src/dictionary"
import { EcardPage, type EcardPageInject } from "../src/page"
import { EcardSummaryWidget } from "../src/widget"
import type { EcardSessionStatus, EcardStudentProfile } from "../src/types"

const { useIsMobile } = vi.hoisted(() => ({ useIsMobile: vi.fn(() => false) }))
vi.mock("@orahako/ui-primitives", async (importOriginal) => ({
  ...(await importOriginal<typeof UiPrimitives>()),
  useIsMobile,
}))

const account: SessionSnapshot = {
  activeSchoolId: "ysu", username: "student", credential: "fixture", isAuthenticated: true,
  hasHydrated: true, sessionExpired: false, artifacts: {},
}
const card = { balance: 128.6, cardNumberEnding: "0088", availableDate: "2028-06-30", cardStatusName: "正常" }
const payload = '{code:200,remining:"128.60",cardnum:"fixture-card-0088",availdate:"2028-06-30",cardstatusname:"正常"}'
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
  const listeners = new Set<() => void>()
  const subscribe = (listener: () => void) => {
    listeners.add(listener)
    return () => { listeners.delete(listener) }
  }
  return { getSnapshot, subscribe, listeners, createCookieJar: () => new SimpleCookieJar(), fetchWithJar }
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
    useStudentProfile: hook<QuerySnapshot<EcardStudentProfile>>({ status: "idle", data: undefined, error: null,
      isLoading: false, isRefreshing: false, isStale: false, updatedAt: null, refresh: async () => undefined }),
    useAvatarUrl: hook<string | null>(null),
  }
}

describe("kindness.ecard", () => {
  it("rejects a CAS ticket addressed to another service before any network request", async () => {
    const session = balanceSession(payload)
    const ticket = "test-ticket"
    const handoff = { acquireServiceTicket: async () => ({
      ticket, redirectUrl: `${ECARD_BASE_URL}/publicapp/other.do?ticket=${ticket}`,
    }) }
    await expect(createEcardClient(session).fetchBalance(handoff)).rejects.toMatchObject({ code: "BACKEND_PROTOCOL_ERROR" })
    expect(session.fetchWithJar).not.toHaveBeenCalled()
  })

  it("keeps the CAS ticket in the proxy header and rejects a foreign redirect before dispatch", async () => {
    const session = balanceSession(payload)
    const target = `${ECARD_BASE_URL}${ECARD_SERVICE_PATH}?ticket=test-ticket`
    session.fetchWithJar.mockResolvedValueOnce({
      ...response(302, target), headers: { Location: "https://example.invalid/fee" },
    })
    await expect(createEcardClient(session).fetchBalance(cas)).rejects.toMatchObject({ code: "BACKEND_PROTOCOL_ERROR" })
    expect(session.fetchWithJar.mock.calls.map(([, request]) => request)).toEqual([
      expect.objectContaining({ url: target, redirect: "manual", proxyTargetInHeader: true }),
    ])
  })

  it("discards the card jar on expiry and starts recovery with a fresh jar", async () => {
    let current = account
    const session = balanceSession(payload, () => current)
    const client = createEcardClient(session)
    await client.fetchBalance(cas)
    current = { ...account, sessionExpired: true }
    for (const listener of session.listeners) listener()
    await expect(client.fetchBalance(cas)).rejects.toMatchObject({ code: "AUTH_SESSION_EXPIRED" })
    expect(session.fetchWithJar).toHaveBeenCalledTimes(2)
    current = account
    await client.fetchBalance(cas)
    expect(session.fetchWithJar.mock.calls[2]![0]).not.toBe(session.fetchWithJar.mock.calls[0]![0])
  })

  it("loads the same manifest in the runtime and installer", () => {
    expect(ecardPlugin.manifest).toEqual(manifest)
    expect(ecardPlugin.manifest.id).toBe("kindness.ecard")
  })

  it("renews an expired CAS session once and reads the balance from the signed-in account", async () => {
    const handshake = `${ECARD_BASE_URL}${ECARD_SERVICE_PATH}`
    const endpoint = `${ECARD_BASE_URL}${ECARD_BALANCE_PATH}`
    const fetchWithJar = vi.fn<SessionService['fetchWithJar']>()
      .mockResolvedValueOnce(response(200, handshake))
      .mockResolvedValueOnce({ ...response(302, endpoint), headers: { Location: "/authserver/login?service=ecard" } })
      .mockResolvedValueOnce(response(200, handshake)).mockResolvedValueOnce(response(200, endpoint, payload))
    const tickets = { acquireServiceTicket: vi.fn(cas.acquireServiceTicket) }
    const client = createEcardClient({ ...balanceSession(payload), fetchWithJar })
    await expect(client.fetchBalance(tickets)).resolves.toEqual({ ready: true, balance: card })
    expect(tickets.acquireServiceTicket.mock.calls).toEqual([[handshake], [handshake]])
    expect(fetchWithJar.mock.calls.map(([, req]) => [req.method, req.url])).toEqual([
      ["GET", `${handshake}?ticket=test-ticket`], ["POST", endpoint], ["GET", `${handshake}?ticket=test-ticket`], ["POST", endpoint],
    ])
  })

  it("rebinds authorization when the CAS slice changes", async () => {
    const session = balanceSession(payload)
    const client = createEcardClient(session)
    await client.fetchBalance(cas)
    const nextCas = { acquireServiceTicket: vi.fn(cas.acquireServiceTicket) }
    await expect(client.fetchBalance(nextCas)).resolves.toEqual({ ready: true, balance: card })
    const [oldHandshake, oldBalance, newHandshake, newBalance] = session.fetchWithJar.mock.calls
    expect(nextCas.acquireServiceTicket).toHaveBeenCalledOnce()
    expect(oldBalance![0]).toBe(oldHandshake![0])
    expect(newBalance![0]).toBe(newHandshake![0])
    expect(newBalance![0]).not.toBe(oldBalance![0])
  })

  it("takes a new ticket after the provider resets with the same CAS slice", async () => {
    const session = balanceSession(payload)
    const provider = createObservableSource<ProviderRuntimeSnapshot>({ provider: school, generation: 1, schoolId: "ysu", status: "ready", error: null })
    const client = createEcardClient(session, undefined, provider)
    const tickets = { acquireServiceTicket: vi.fn(cas.acquireServiceTicket) }
    await client.fetchBalance(tickets)
    provider.set({ ...provider.getSnapshot(), generation: 2 })
    await expect(client.fetchBalance(tickets)).resolves.toEqual({ ready: true, balance: card })
    expect(tickets.acquireServiceTicket).toHaveBeenCalledTimes(2)
    expect(session.fetchWithJar.mock.calls[2]![0]).not.toBe(session.fetchWithJar.mock.calls[0]![0])
  })

  it("uses the shell refresh button on a device with no touch input and reports failed pulls", async () => {
    const error = new Error("offline")
    const host = createObservableSource<QuerySnapshot<EcardSessionStatus>>({
      data: undefined, updatedAt: null, error: null, status: "idle",
      isLoading: false, isRefreshing: false, isStale: false,
      refresh: async () => {
        host.set({ ...host.getSnapshot(), error, status: "error" })
        return undefined
      },
    })
    const registerPage = vi.fn<(spec: { pullRefresh: { gesture: boolean; onRefresh(): Promise<void> } }) => void>()
    const context = {
      ui: { registerPage, registerNavigation: vi.fn() },
      session: { state: createObservableSource(account) },
      provider: { state: createObservableSource<ProviderRuntimeSnapshot>({ provider: school, generation: 1, schoolId: "ysu", status: "ready", error: null }) },
      i18n: { register: vi.fn() }, effect: vi.fn(),
      query: { registerPolicy: vi.fn(), source: () => host },
    }
    vi.stubGlobal("navigator", { maxTouchPoints: 0 })
    try {
      await ecardPlugin.apply(context as unknown as Parameters<typeof ecardPlugin.apply>[0], {})
      const { pullRefresh } = registerPage.mock.calls[0]![0]
      expect(pullRefresh.gesture).toBe(false)
      await expect(pullRefresh.onRefresh()).rejects.toBe(error)
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it.each([
    { location: "https://cer.ysu.edu.cn/authserver/reAuthCheck/reAuthLoginView.do?isMultifactor=true" },
    { location: "/authserver/reAuthCheck/reAuthLoginView.do?isMultifactor=true" },
    { location: ["/authserver/reAuthCheck/reAuthLoginView.do?isMultifactor=true"] },
  ])("renews once after a trusted CAS reauthentication Location $location", async ({ location }) => {
    const session = balanceSession(payload)
    const handshake = `${ECARD_BASE_URL}${ECARD_SERVICE_PATH}`
    const endpoint = `${ECARD_BASE_URL}${ECARD_BALANCE_PATH}`
    session.fetchWithJar
      .mockResolvedValueOnce(response(200, handshake))
      .mockResolvedValueOnce({ ...response(302, endpoint), headers: { Location: location } })
    const tickets = { acquireServiceTicket: vi.fn(cas.acquireServiceTicket) }
    await expect(createEcardClient(session).fetchBalance(tickets)).resolves.toEqual({ ready: true, balance: card })
    expect(tickets.acquireServiceTicket).toHaveBeenCalledTimes(2)
    expect(session.fetchWithJar.mock.calls.map(([, req]) => req.url)).toEqual([
      `${handshake}?ticket=test-ticket`, endpoint, `${handshake}?ticket=test-ticket`, endpoint,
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
      .mockResolvedValueOnce(response(200, endpoint, '<!-- banner -->\n<!doctype html><html><form action="/authserver/login">请输入用户名</form></html>'))
    const tickets = { acquireServiceTicket: vi.fn(cas.acquireServiceTicket) }
    await expect(createEcardClient(session).fetchBalance(tickets)).resolves.toEqual({ ready: true, balance: card })
    expect(tickets.acquireServiceTicket).toHaveBeenCalledTimes(2)
  })

  it.each([
    'Unexpected authserver diagnostic <form action="/authserver/login">',
    '<html><!-- <form action="/authserver/login"> --></html>',
  ])("treats login keywords in text or comments as a protocol error", async (body) => {
    const tickets = { acquireServiceTicket: vi.fn(cas.acquireServiceTicket) }
    const client = createEcardClient(balanceSession(body))
    await expect(client.fetchBalance(tickets)).rejects.toMatchObject({ code: "BACKEND_PROTOCOL_ERROR" })
    expect(tickets.acquireServiceTicket).toHaveBeenCalledTimes(1)
  })

  it("reports maintenance HTML mentioning CAS as a protocol error without renewing", async () => {
    const tickets = { acquireServiceTicket: vi.fn(cas.acquireServiceTicket) }
    const client = createEcardClient(balanceSession("<html><h1>系统维护</h1>统一身份认证服务暂停</html>"))
    await expect(client.fetchBalance(tickets)).rejects.toMatchObject({ code: "BACKEND_PROTOCOL_ERROR" })
    expect(tickets.acquireServiceTicket).toHaveBeenCalledTimes(1)
  })

  it.each([
    [200, 'https://cer.ysu.edu.cn/authserver/login', '', true],
    [200, 'https://cer.ysu.edu.cn/authserver/reAuthCheck/reAuthLoginView.do?isMultifactor=true', '', true],
    [302, '', 'https://cer.ysu.edu.cn/authserver/reAuthCheck/reAuthLoginView.do?isMultifactor=true', true],
    [302, '', '/authserver/reAuthCheck/reAuthLoginView.do.extra', false],
    [302, '', 'https://cer.ysu.edu.cn.invalid/authserver/reAuthCheck/reAuthLoginView.do', false],
    [302, '', '/maintenance?next=/authserver/reAuthCheck/reAuthLoginView.do', false],
    [200, `${ECARD_BASE_URL}/maintenance`, '', false],
    [302, '', '/maintenance?next=/authserver/login', false],
    [302, '', '', false],
    [401, '', '', true],
    [403, '', '', true],
  ] as const)('classifies HTTP %s at %s with Location %s', async (status, url, location, expired) => {
    const session = balanceSession(payload)
    session.fetchWithJar.mockImplementation(async (_, req) => req.method === 'GET'
      ? response(200, req.url)
      : { ...response(status, url || req.url), headers: { location } })
    const tickets = { acquireServiceTicket: vi.fn(cas.acquireServiceTicket) }
    await expect(createEcardClient(session).fetchBalance(tickets)).rejects.toMatchObject({
      code: expired ? 'AUTH_SESSION_EXPIRED' : 'BACKEND_PROTOCOL_ERROR',
    })
    expect(tickets.acquireServiceTicket).toHaveBeenCalledTimes(expired ? 2 : 1)
  })

  it("discards the old balance and cookies after sign-out and sign-in with identical credentials", async () => {
    let current = account
    const session = balanceSession(payload, () => current)
    const started = Promise.withResolvers<void>()
    const body = Promise.withResolvers<string>()
    session.fetchWithJar.mockImplementationOnce(async (_, req) => response(200, req.url))
      .mockImplementationOnce(async (_, req) => ({ ...response(200, req.url), text: () => {
        started.resolve()
        return body.promise
      } }))
    const client = createEcardClient(session)
    const tickets = { acquireServiceTicket: vi.fn(cas.acquireServiceTicket) }
    const pending = client.fetchBalance(tickets)
    await started.promise
    current = { ...account, isAuthenticated: false }
    session.listeners.forEach(listener => listener())
    current = account
    session.listeners.forEach(listener => listener())
    body.resolve(payload)
    await expect(pending).rejects.toMatchObject({ code: "AUTH_REQUIRED" })
    await expect(client.fetchBalance(tickets)).resolves.toEqual({ ready: true, balance: card })
    expect(tickets.acquireServiceTicket).toHaveBeenCalledTimes(2)
    expect(session.fetchWithJar.mock.calls[2]![0]).not.toBe(session.fetchWithJar.mock.calls[0]![0])
    client.reset()
    expect(session.listeners.size).toBe(0)
  })

  it("discards a pending balance response after an account switch", async () => {
    let current = account
    const fetchWithJar = vi.fn<SessionService['fetchWithJar']>(async (_, req) => {
      if (req.method === "POST") current = { ...account, username: "another-student" }
      return response(200, req.url, payload)
    })
    const client = createEcardClient({ ...balanceSession(payload, () => current), fetchWithJar })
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
    { body: payload.replace('{', '{datas:null,'), balance: card },
    { body: '{code:200,datas:{}}', balance: null },
    { body: '{code:200}', balance: null },
    { body: '{code:200,datas:{KNYE:"0.00"}}', balance: { balance: 0, cardNumberEnding: "", availableDate: "", cardStatusName: "" } },
  ])("projects the balance response %#", async ({ body, balance }) => {
    const client = createEcardClient(balanceSession(body))
    await expect(client.fetchBalance(cas)).resolves.toEqual({ ready: true, balance })
  })

  it("keeps and displays only the final four digits of the card number", async () => {
    const privateNumber = "fixture-card-prefix-6721"
    const result = await createEcardClient(balanceSession(JSON.stringify({
      code: 200, remining: "128.60", cardnum: privateNumber,
    }))).fetchBalance(cas)
    expect(JSON.stringify(result).includes(privateNumber)).toBe(false)
    const props = pageProps(account, { data: result })
    const page = renderToStaticMarkup(<EcardPage {...props} />)
    expect(page.includes(privateNumber)).toBe(false)
    expect(page).toContain("6721")
  })

  it("does not use a generic response ID as a card number", () => {
    const balance = toEcardBalance({ remining: "10.00", id: "fixture-row-prefix-6732" })
    expect(JSON.stringify(balance).includes("6732")).toBe(false)
  })

  it("distinguishes missing balances, zero balances and malformed amounts", () => {
    expect(toEcardBalance({ datas: {} })).toBeNull()
    expect(toEcardBalance({ datas: { KNYE: "0.00" } })?.balance).toBe(0)
    expect(() => toEcardBalance({ remining: "128.60 CNY" })).toThrow("invalid ecard balance")
  })

  it("renders the card details and links the summary widget to the external page", async () => {
    const props = pageProps()
    const page = renderToStaticMarkup(<EcardPage {...props} />)
    for (const text of ["Current Balance", "¥128.60", card.cardNumberEnding, card.availableDate, card.cardStatusName]) expect(page).toContain(text)
    const registerWidget = vi.fn<(spec: { inject(): { ecardHref: string; openEcard(): void } }) => void>()
    const registerPage = vi.fn<(spec: { route: string }) => void>()
    const push = vi.fn()
    const context = {
      overview: { registerWidget },
      ui: { registerPage, registerNavigation: vi.fn() },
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

  it("labels a balance inherited after a credential change as stale", () => {
    const page = renderToStaticMarkup(<EcardPage {...pageProps(account, { isStale: true })} />)
    expect(page).toContain("¥128.60")
    expect(page).toContain("Stale")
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

  it("only reads the student profile when the wallet is rendered", () => {
    const props = pageProps(account, { data: undefined, status: "error", error: new Error("offline") })
    const readProfile = vi.fn()
    const useStudentProfile: typeof props.useStudentProfile = (selector) => {
      readProfile()
      return props.useStudentProfile(selector)
    }
    const markup = renderToStaticMarkup(<EcardPage {...props} useStudentProfile={useStudentProfile} />)
    expect(markup).toContain("Retry")
    expect(readProfile).not.toHaveBeenCalled()
  })

  it("renders the YSU wallet, balance, details and optional avatar", () => {
    const profileAccount = { ...account, username: "2024000001" }
    const props = pageProps(profileAccount, { updatedAt: 1_800_000_000_000 })
    const avatarUrl = "data:image/png;base64,fixture"
    const markup = renderToStaticMarkup(
      <EcardPage
        {...props}
        useStudentProfile={hook<QuerySnapshot<EcardStudentProfile>>({
          ...props.useStudentProfile(),
          status: "success",
          data: { name: "林酸橙", studentId: profileAccount.username, department: "信息科学与工程学院" },
        })}
        useAvatarUrl={hook(avatarUrl)}
        openAvatar={() => undefined}
      />
    )
    for (const text of [
      'data-ecard-wallet-card=""', 'data-ecard-balance-card=""', 'data-ecard-details-card=""',
      'viewBox="0 0 856 540"', "Updated", "林酸橙", "2024000001", "信息科学与工程学院", avatarUrl, "设置自定义头像",
    ]) expect(markup).toContain(text)
    const fallback = renderToStaticMarkup(<EcardPage {...props} />)
    expect(fallback).toContain('data-ecard-wallet-card=""')
    expect(fallback).toContain(profileAccount.username)
    expect(fallback).not.toContain(avatarUrl)

    const switched = renderToStaticMarkup(
      <EcardPage {...pageProps()}
        useStudentProfile={hook<QuerySnapshot<EcardStudentProfile>>({
          ...props.useStudentProfile(),
          status: "success",
          data: { name: "林酸橙", studentId: profileAccount.username, department: "信息科学与工程学院" },
        })}
      />
    )
    expect(switched).toContain(account.username)
    expect(switched).not.toContain(profileAccount.username)
    expect(switched).not.toContain("林酸橙")
    expect(switched).not.toContain("信息科学与工程学院")
  })

  it("queries only the current student's minimal profile under a dedicated non-persistent policy", async () => {
    const registerPolicy = vi.fn()
    const registerPage = vi.fn<(spec: { inject(): EcardPageInject }) => void>()
    const push = vi.fn()
    const avatarUrl = createObservableSource<string | null>("data:image/png;base64,fixture")
    const profileAccount = { ...account, username: "2024000001" }
    const sessionState = createObservableSource(profileAccount as SessionSnapshot)
    const profileInfo = {
      name: "林酸橙", studentId: profileAccount.username, department: "信息科学与工程学院",
      major: "计算机科学与技术", className: "计科24-1", gender: "女",
      phone: "fixture-phone", email: "fixture-email", idCard: "fixture-id",
    }
    const getStudentInfo = vi.fn(async () => profileInfo)
    const providerWithFullInfo = defineSchoolProvider({
      ...school, slices: { cas, studentProfile: { getStudentInfo } },
    })
    const providerState = createObservableSource<ProviderRuntimeSnapshot>({
      provider: providerWithFullInfo, generation: 1, schoolId: "ysu", status: "ready", error: null,
    })
    const descriptors: QueryDescriptor<unknown>[] = []
    const context = {
      ui: { registerPage, registerNavigation: vi.fn() },
      session: { state: sessionState, getSnapshot: sessionState.getSnapshot },
      provider: { state: providerState, getSnapshot: providerState.getSnapshot },
      router: { push }, profile: { avatarUrl }, i18n: { register: vi.fn() }, effect: vi.fn(),
      query: {
        registerPolicy,
        source: (descriptor: QueryDescriptor<unknown>) => {
          descriptors.push(descriptor)
          return createObservableSource(pageProps().useStudentProfile())
        },
      },
    }
    await ecardPlugin.apply(context as unknown as Parameters<typeof ecardPlugin.apply>[0], {})

    const { hooks, openAvatar } = registerPage.mock.calls[0]![0].inject()
    expect(hooks.avatarUrl.getSnapshot()).toBe(avatarUrl.getSnapshot())
    openAvatar?.()
    expect(push).toHaveBeenCalledWith({ route: "avatar" })
    expect(getStudentInfo).not.toHaveBeenCalled()
    expect(registerPolicy).toHaveBeenCalledWith("kindness.ecard:profile", { ttl: 3_600_000, persist: false })
    const descriptor = descriptors.find((candidate) => candidate.slice === "studentProfile")!
    expect(descriptor).toMatchObject({ feature: "kindness.ecard:profile", releaseOnInactive: true })
    const enabled = descriptor.enabled as () => boolean
    expect(enabled()).toBe(true)
    await expect(descriptor.fetcher(providerWithFullInfo)).resolves.toEqual({
      name: "林酸橙", studentId: "2024000001", department: "信息科学与工程学院",
    })

    getStudentInfo.mockResolvedValueOnce({ ...profileInfo, studentId: "2024000002" })
    await expect(descriptor.fetcher(providerWithFullInfo)).resolves.toEqual({})
    getStudentInfo.mockResolvedValueOnce({ ...profileInfo, studentId: "" })
    await expect(descriptor.fetcher(providerWithFullInfo)).resolves.toEqual({})

    getStudentInfo.mockRejectedValueOnce(new Error("private-response-fixture"))
    await expect(descriptor.fetcher(providerWithFullInfo)).rejects.toMatchObject({ message: "一卡通学生资料查询失败" })

    const pending = descriptor.fetcher(providerWithFullInfo)
    sessionState.set({ ...profileAccount, sessionExpired: true })
    expect(enabled()).toBe(false)
    await expect(pending).resolves.toEqual({})
  })
})
