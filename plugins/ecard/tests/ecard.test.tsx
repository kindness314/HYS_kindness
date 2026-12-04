import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it, vi } from "vitest"
import { createObservableSource, createTranslator, SimpleCookieJar, type HttpResponse } from "@orahako/sdk"
import { defineSchoolProvider, type ProviderRuntimeSnapshot, type QuerySnapshot, type SessionService, type SessionSnapshot } from "@orahako/academic-sdk"
import type * as UiPrimitives from "@orahako/ui-primitives"
import manifest from "../manifest.json"
import ecardPlugin from "../src"
import { createEcardClient, ECARD_BASE_URL, ECARD_BALANCE_PATH, ECARD_SERVICE_PATH, toEcardBalance } from "../src/client"
import { ecardDictionary } from "../src/dictionary"
import { EcardPage } from "../src/page"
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
      session: {},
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

  it("does not read the student profile when the balance request fails", () => {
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

  it("renders the 1:1 YSU campus card with dynamic student profile and falls back to username", () => {
    const withProfile = renderToStaticMarkup(
      <EcardPage
        {...pageProps()}
        useStudentProfile={hook<QuerySnapshot<EcardStudentProfile>>({
          status: "success",
          data: {
            name: "林酸橙",
            studentId: "2024000001",
            department: "信息科学与工程学院",
          },
          error: null,
          isLoading: false,
          isRefreshing: false,
          isStale: false,
          updatedAt: null,
          refresh: async () => undefined,
        })}
      />
    )
    expect(withProfile).toContain('data-ecard-wallet-card=""')
    expect(withProfile).toContain('data-ecard-balance-card=""')
    expect(withProfile).toContain('data-ecard-details-card=""')
    expect(withProfile).toContain("林酸橙")
    expect(withProfile).toContain("2024000001")
    expect(withProfile).toContain("信息科学与工程学院")

    const fallback = renderToStaticMarkup(<EcardPage {...pageProps()} />)
    expect(fallback).toContain('data-ecard-wallet-card=""')
    expect(fallback).toContain(account.username!)
  })

  it("uses a dedicated non-persistent query policy and strips extra StudentInfo fields", async () => {
    const registerPolicy = vi.fn()
    const profileAccount = { ...account, username: "2024000001" }
    const descriptors: Array<{ feature: string; slice: string; fetcher(p: unknown): Promise<unknown> }> = []
    const context = {
      ui: { registerPage: vi.fn(), registerNavigation: vi.fn() },
      session: { createCookieJar: () => new SimpleCookieJar(), state: createObservableSource(profileAccount), getSnapshot: () => profileAccount },
      provider: {
        state: createObservableSource<ProviderRuntimeSnapshot>({ provider: school, generation: 1, schoolId: "ysu", status: "ready", error: null }),
        getSnapshot: () => ({ provider: school, generation: 1, schoolId: "ysu", status: "ready", error: null }),
      },
      router: { href: () => "/", push: vi.fn() },
      i18n: { register: vi.fn() },
      effect: vi.fn(),
      query: {
        registerPolicy,
        source: (desc: { feature: string; slice: string; fetcher(p: unknown): Promise<unknown> }) => {
          descriptors.push(desc)
          return createObservableSource({ status: "idle", data: undefined, error: null, isLoading: false, isRefreshing: false, isStale: false, updatedAt: null, refresh: async () => undefined })
        },
      },
    }
    await ecardPlugin.apply(context as unknown as Parameters<typeof ecardPlugin.apply>[0], {})

    expect(registerPolicy).toHaveBeenCalledWith("kindness.ecard:profile", { ttl: 3_600_000, persist: false })
    const profileDesc = descriptors.find((d) => d.slice === "studentProfile")
    expect(profileDesc?.feature).toBe("kindness.ecard:profile")
    let returnedStudentId: string | undefined = "2024000001"
    const providerWithFullInfo = defineSchoolProvider({
      id: "ysu", name: "YSU", timeZone: "Asia/Shanghai",
      slices: {
        cas,
        studentProfile: {
          async getStudentInfo() {
            return {
              name: "林酸橙",
              studentId: returnedStudentId,
              department: "信息科学与工程学院",
              major: "计算机科学与技术",
              className: "计科24-1",
              gender: "女",
              phone: "13800000000",
              email: "demo@example.edu.cn",
              idCard: "130000200601010000",
            } as never
          },
        },
      },
      async initialize() {}, async reset() {}, async logout() {}, async dispose() {}, async relogin() { return true },
    })
    await expect(profileDesc!.fetcher(providerWithFullInfo)).resolves.toEqual({
      name: "林酸橙",
      studentId: "2024000001",
      department: "信息科学与工程学院",
    })
    returnedStudentId = "2024000002"
    await expect(profileDesc!.fetcher(providerWithFullInfo)).resolves.toEqual({})

    returnedStudentId = undefined
    await expect(profileDesc!.fetcher(providerWithFullInfo)).resolves.toEqual({})
  })
})
