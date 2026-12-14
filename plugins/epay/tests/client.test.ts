import { ProviderError, ProviderErrorCode, type CasSlice, type SessionSnapshot } from "@orahako/academic-sdk"
import { SimpleCookieJar, type CookieJar, type HttpRequest, type HttpResponse } from "@orahako/sdk"
import { describe, expect, it, vi } from "vitest"
import { createEpayClient } from "../src/client"

const account: SessionSnapshot = {
  activeSchoolId: "ysu", username: "student-a", credential: "test-session", hasHydrated: true,
  sessionExpired: false, isAuthenticated: true, artifacts: {},
}
const base = "https://epay.ysu.edu.cn"
const pendingPath = `${base}/pay/index.html`
const historyPath = `${base}/pay/allPay.html`
const pendingRow = ["u1", "住宿费", 1200, "1", "0", ""]

function paymentHtml(rows: unknown[][], fields = {}) {
  const names = { id: 1, payName: 2, amountN: 3, status: 4, expired: 5, overTime: 6 }
  return `<script>var cfg = { D: ${JSON.stringify({ queryResult: { names, rows, ...fields } })} };</script>`
}

function response(url: string, body = "", status = 200): HttpResponse {
  return { status, url, headers: {}, text: async () => body, arrayBuffer: async () => new ArrayBuffer(0) }
}

function setup(readPage: (url: string) => HttpResponse | Promise<HttpResponse>) {
  let state = account
  const listeners = new Set<() => void>()
  const cas: CasSlice = {
    acquireServiceTicket: vi.fn(async (service: string) => ({
      ticket: "test-ticket", redirectUrl: `${service}?ticket=test-ticket`,
    })),
  }
  const fetchWithJar = vi.fn(async (_jar: CookieJar, request: HttpRequest) => {
    if (request.url === `${historyPath}?ticket=test-ticket`) return response(historyPath)
    return readPage(request.url)
  })
  return {
    cas, fetchWithJar,
    client: createEpayClient({
      getSnapshot: () => state,
      subscribe: (listener) => {
        listeners.add(listener)
        return () => { listeners.delete(listener) }
      },
      createCookieJar: () => new SimpleCookieJar(),
      fetchWithJar,
    }),
    setSession: (snapshot: SessionSnapshot) => {
      state = snapshot
      for (const listener of listeners) listener()
    },
  }
}

const protocolError = { code: ProviderErrorCode.BACKEND_PROTOCOL_ERROR }
const expiredSession = { code: ProviderErrorCode.AUTH_SESSION_EXPIRED, status: 401 }

describe("payment client protocol", () => {
  it("rejects a foreign CAS handoff before dispatch", async () => {
    const { client, cas, fetchWithJar } = setup(url => response(url, paymentHtml([pendingRow])))
    vi.mocked(cas.acquireServiceTicket).mockResolvedValue({
      ticket: "test-ticket", redirectUrl: "https://example.invalid/pay/allPay.html?ticket=test-ticket",
    })
    await expect(client.fetchPending(cas)).rejects.toMatchObject(protocolError)
    expect(fetchWithJar).not.toHaveBeenCalled()
  })

  it("checks business redirects before dispatch and keeps the handoff ticket in the proxy header", async () => {
    const { client, cas, fetchWithJar } = setup(url => ({
      ...response(url, "", 302), headers: { Location: "/pay/other.html" },
    }))
    await expect(client.fetchPending(cas)).rejects.toMatchObject(protocolError)
    expect(fetchWithJar.mock.calls.map(([, request]) => request)).toEqual([
      expect.objectContaining({ url: `${historyPath}?ticket=test-ticket`, redirect: "manual", proxyTargetInHeader: true }),
      expect.objectContaining({ url: pendingPath, redirect: "manual" }),
    ])
  })

  it("limits same-page redirects even when each changes the URL", async () => {
    const { client, cas, fetchWithJar } = setup(url => {
      const hop = Number(new URL(url).searchParams.get("hop")) + 1
      return hop < 20
        ? { ...response(url, "", 302), headers: { Location: `?hop=${hop}` } }
        : response(url, paymentHtml([pendingRow]))
    })
    await expect(client.fetchPending(cas)).rejects.toMatchObject(protocolError)
    expect(fetchWithJar.mock.calls.length).toBeGreaterThan(2)
    expect(fetchWithJar.mock.calls.length).toBeLessThan(20)
  })

  it("omits URL-bearing transport and CAS errors from messages, causes, and details", async () => {
    const privateUrl = `${historyPath}?ticket=fixture-private-value`
    const { client, cas, fetchWithJar } = setup(() => { throw new Error(`Failed at ${privateUrl}`) })
    fetchWithJar.mockRejectedValueOnce(new Error(`Failed at ${privateUrl}`))
    await expect(client.fetchPending(cas)).rejects.toMatchObject({
      ...protocolError, message: expect.not.stringContaining(privateUrl), cause: undefined, details: undefined,
    })
    vi.mocked(cas.acquireServiceTicket).mockRejectedValueOnce(new ProviderError(
      ProviderErrorCode.AUTH_SESSION_EXPIRED, privateUrl, new Error(privateUrl), 401, { privateUrl },
    ))
    await expect(client.fetchPending(cas)).rejects.toMatchObject({
      ...expiredSession, message: expect.not.stringContaining(privateUrl), cause: undefined, details: undefined,
    })
  })

  it("rejects swapped business pages even when both contain valid empty rows", async () => {
    const { client, cas } = setup(url => response(url === pendingPath ? historyPath : pendingPath, paymentHtml([])))
    await expect(client.fetchPending(cas)).rejects.toMatchObject(protocolError)
    await expect(client.fetchPayments(cas)).rejects.toMatchObject(protocolError)
  })

  it("surfaces authentication alongside a malformed pending page", async () => {
    const { client, cas } = setup(url => response(url, "", url === pendingPath ? 200 : 401))
    await expect(client.fetchPayments(cas)).rejects.toMatchObject(expiredSession)
  })

  it("follows a same-page CAS redirect manually before reading pending fees", async () => {
    const handoff = `${historyPath}?ticket=redirect-fixture`
    const { client, cas, fetchWithJar } = setup(url => url === handoff
      ? { ...response(url, "", 302), headers: { Location: "/pay/allPay.html?view=list#fees" } }
      : response(url, paymentHtml([pendingRow])))
    vi.mocked(cas.acquireServiceTicket).mockResolvedValue({ ticket: "redirect-fixture", redirectUrl: handoff })
    await expect(client.fetchPending(cas)).resolves.toMatchObject([{ id: "u1" }])
    expect(fetchWithJar.mock.calls.map(([, request]) => request.url)).toEqual([
      handoff, `${historyPath}?view=list`, pendingPath,
    ])
  })

  it.each([
    (html: string) => `<!-- ${html} -->`,
    (html: string) => `<template>${html}</template>`,
    (html: string) => `<textarea>${html}</textarea>`,
    (html: string) => `<noscript>${html}</noscript>`,
    (html: string) => html.replace("<script>", '<script src="/elsewhere.js">'),
    (html: string) => html.replace("<script>", '<script type="text/plain" type="text/javascript">'),
    (html: string) => html.replace("<script>", '<script language="vbscript">'),
    (html: string) => html.replace("<script>", '<script type="text/plain">'),
    (html: string) => `<script>/* ${html.replace(/<\/?script>/g, "")} */</script>`,
  ])("reads the active Eterna dataset after inert configuration %#", async (inert) => {
    const inactive = setup(url => response(url, inert(paymentHtml([pendingRow]))))
    await expect(inactive.client.fetchPending(inactive.cas)).rejects.toMatchObject(protocolError)

    const empty = paymentHtml([]).replace("var cfg", "var $E")
    const real = paymentHtml([pendingRow]).replace("var cfg = {", "var $E = { G: { D: {} },")
    const { client, cas } = setup(url => response(url, `${inert(empty)}${real}`))
    await expect(client.fetchPending(cas)).resolves.toMatchObject([{ id: "u1", amountN: 1200 }])
  })

  it.each([
    (html: string) => html + paymentHtml([]),
    (html: string) => html.replace("{ D:", "{ D: { queryResult: { rows: [] } }, D:"),
    (html: string) => html.replace("{ D:", '{ "D": { queryResult: { rows: [] } }, D:'),
    (html: string) => html.replace('{"queryResult":', '{"queryResult":{"rows":[]},"queryResult":'),
    (html: string) => html + paymentHtml([]).replace("cfg =", "cfg /* comment */ ="),
    (html: string) => html.replace("{ D:", '{ ["D"]: {}, D:'),
    (html: string) => html.replace('"rows":', '"rows":[],"rows":'),
    (html: string) => html.replace('"id":1', '"id":2,"id":1'),
    (html: string) => html + paymentHtml([]).replace("var cfg", "window.$E"),
    (html: string) => html.replace(" };</script>", " } || replacement;</script>"),
  ])("rejects ambiguous active datasets %#", async (ambiguous) => {
    const { client, cas } = setup(url => response(url, ambiguous(paymentHtml([pendingRow]))))
    await expect(client.fetchPending(cas)).rejects.toMatchObject(protocolError)
  })

  it("allows comments around the Eterna assignment and ignores comparisons", async () => {
    const html = paymentHtml([pendingRow]).replace("var cfg =", "$E === fallback; var $E /* config */ = /* dataset */")
    const { client, cas } = setup(url => response(url, html))
    await expect(client.fetchPending(cas)).resolves.toMatchObject([{ id: "u1" }])
  })

  it.each([{}, [], true, -3, 1.5, 9007199254740992, "", "u 1", "a\u0000b"])(
    "rejects invalid payment identifiers (%j)", async (id) => {
      const { client, cas } = setup(url => response(url, paymentHtml([[id, ...pendingRow.slice(1)]])))
      await expect(client.fetchPending(cas)).rejects.toMatchObject(protocolError)
    },
  )

  it.each(["-", "0", 0, "paid", "2025-02-29", "2025-09-02 25:00:00"])(
    "rejects malformed completion times (%j)", async (overTime) => {
      const { client, cas } = setup(url => response(url, paymentHtml([[...pendingRow.slice(0, 5), overTime]])))
      await expect(client.fetchPending(cas)).rejects.toMatchObject(protocolError)
    },
  )

  it("preserves the official completed status and numeric pending IDs", async () => {
    const paidRow = ["p1", "学费", 500, "1", "0", "2024-02-29 09:08:07"]
    const { client, cas } = setup(url => response(url, paymentHtml([paidRow, [123, ...pendingRow.slice(1)]])))
    await expect(client.fetchPending(cas)).resolves.toMatchObject([{ id: "123" }])
  })

  it("rejects a repeated identifier with a different fee identity", async () => {
    const otherFee = [pendingRow[0], "学费", ...pendingRow.slice(2)]
    const { client, cas } = setup(url => response(url, paymentHtml([pendingRow, otherFee])))
    await expect(client.fetchPending(cas)).rejects.toMatchObject(protocolError)
  })

  it("reads fresh pending fees without fetching history records", async () => {
    const readPage = vi.fn()
      .mockReturnValueOnce(response(pendingPath, paymentHtml([pendingRow], {
        pageNum: 0, pageSize: 15, rowCount: 1, totalCount: 1, hasNextPage: 0,
      })))
      .mockReturnValueOnce(response(pendingPath, paymentHtml([], { pageNum: "0", hasNextPage: "0" })))
    const { client, cas, fetchWithJar } = setup(readPage)

    await expect(client.fetchPending(cas)).resolves.toMatchObject([{ id: "u1", amountN: 1200 }])
    await expect(client.fetchPending(cas)).resolves.toEqual([])
    expect(fetchWithJar.mock.calls.map(([, request]) => request.url)).toEqual([
      `${historyPath}?ticket=test-ticket`, pendingPath, pendingPath,
    ])
  })

  it.each([
    { hasNextPage: true },
    { hasNextPage: "1" },
    { pageNum: 1, hasNextPage: 0 },
    { hasNextPage: "unknown" },
    { rowCount: 2, hasNextPage: 0 },
    { totalCount: 2 },
    { rowCount: 1, totalCount: 2, hasNextPage: 0 },
    { rowCount: 1, totalCount: 1, hasNextPage: 1 },
  ])("rejects pending rows when their completeness cannot be established (%j)", async (fields) => {
    const { client, cas } = setup((url) => response(url, paymentHtml([pendingRow], fields)))

    await expect(client.fetchPending(cas)).rejects.toMatchObject(protocolError)
  })

  it.each([
    ["future-status", "0", ""],
    ["1", null, ""],
    ["1", "0", {}],
  ])("rejects unclassifiable pending rows (%s, %s, %s)", async (status, expired, overTime) => {
    const unknownRow = ["u2", "书费", 500, status, expired, overTime]
    const { client, cas } = setup((url) => response(url, paymentHtml([pendingRow, unknownRow])))

    await expect(client.fetchPending(cas)).rejects.toMatchObject(protocolError)
  })

  it.each([[500, 1200], [1200, 500]])("rejects conflicting unpaid amounts %i and %i", async (first, second) => {
    const rows = [first, second].map(amount => ["u1", "住宿费", amount, "1", "0", ""])
    const { client, cas } = setup(url => response(url, paymentHtml(url === pendingPath ? rows : [])))

    await expect(client.fetchPending(cas)).rejects.toMatchObject(protocolError)
    await expect(client.fetchPayments(cas)).resolves.toMatchObject({
      pending: { data: null, error: protocolError },
      history: { data: { records: [] }, error: null },
    })
  })

  it("counts identical unpaid rows once", async () => {
    const { client, cas } = setup(url => response(url, paymentHtml([pendingRow, pendingRow])))

    await expect(client.fetchPending(cas)).resolves.toMatchObject([{ id: "u1", amountN: 1200 }])
  })

  it.each([false, true])("preserves a confirmed pending fee and its independent paid history (partial: %s)", async hasNextPage => {
    const historicalCopy = [...pendingRow.slice(0, 5), "2025-09-02"]
    const otherFee = ["p1", "学费", 500, "1", "0", "2025-09-02"]
    const { client, cas } = setup(url => response(url, url === pendingPath
      ? paymentHtml([pendingRow])
      : paymentHtml([historicalCopy, otherFee], { hasNextPage, rowCount: 2, totalCount: hasNextPage ? 3 : 2 })))

    await expect(client.fetchPayments(cas)).resolves.toMatchObject({
      pending: { data: { unpaid: [{ id: "u1", overTime: "" }] }, error: null },
      history: { data: { complete: !hasNextPage, records: [{ id: "u1", overTime: "2025-09-02" }, { id: "p1" }] }, error: null },
    })
  })

  it("retains unrelated history when a pending fee disagrees with the historical amount", async () => {
    const historicalCopy = ["u1", "住宿费", 1250, "2", "0", "2025-09-02"]
    const otherFee = ["p1", "学费", 500, "2", "0", "2025-09-02"]
    const { client, cas } = setup(url => response(url, url === pendingPath
      ? paymentHtml([pendingRow])
      : paymentHtml([historicalCopy, otherFee], { rowCount: 2, totalCount: 2, hasNextPage: false })))

    await expect(client.fetchPayments(cas)).resolves.toMatchObject({
      pending: { data: { unpaid: [{ id: "u1", amountN: 1200 }] }, error: null },
      history: { data: { complete: false, records: [{ id: "p1", amountN: 500 }] }, error: null },
    })
  })

  it("ignores login forms inside inactive markup", async () => {
    const html = `<template><form id="loginForm"></form></template>${paymentHtml([pendingRow])}`
    const { client, cas } = setup(url => response(url, html))
    await expect(client.fetchPending(cas)).resolves.toMatchObject([{ id: "u1" }])
  })

  it("does not interpret authentication text or escaped form markup in fee names as expiry", async () => {
    const name = '统一身份认证 <form id="loginForm">'
    const body = `<footer>请输入用户名</footer><form action="https://["></form>${paymentHtml([["u1", name, 1200, "1", "0", ""]])}`
    const { client, cas } = setup((url) => response(url, body))

    await expect(client.fetchPending(cas)).resolves.toMatchObject([{ payName: name }])
    expect(cas.acquireServiceTicket).toHaveBeenCalledTimes(1)
  })

  it.each([
    ["CAS login redirect", { ...response(pendingPath, "", 302), headers: { Location: "https://cer.ysu.edu.cn/authserver/login" } }],
    ["inline login form", response(pendingPath, '<form class="signup" id="loginForm"></form>')],
    ["CAS form action", response(pendingPath, '<form action="/authserver/login"></form>')],
    ["HTTP 401", response(pendingPath, "", 401)],
  ] as const)("reauthorizes once and preserves expiry for %s", async (_label, loggedOut) => {
    const { client, cas } = setup(() => loggedOut)

    await expect(client.fetchPending(cas)).rejects.toMatchObject(expiredSession)
    expect(cas.acquireServiceTicket).toHaveBeenCalledTimes(2)
  })

  it("keeps an unexpected redirect distinct from an authentication response", async () => {
    const { client, cas } = setup(() => response("https://unexpected.invalid/landing"))

    await expect(client.fetchPending(cas)).rejects.toMatchObject(protocolError)
    expect(cas.acquireServiceTicket).toHaveBeenCalledTimes(1)
  })

  it("recovers pending fees when a new CAS ticket restores a lapsed payment session", async () => {
    const readPage = vi.fn()
      .mockReturnValueOnce(response(pendingPath, "", 401))
      .mockReturnValueOnce(response(pendingPath, paymentHtml([pendingRow])))
    const { client, cas } = setup(readPage)

    await expect(client.fetchPending(cas)).resolves.toMatchObject([{ id: "u1" }])
    expect(cas.acquireServiceTicket).toHaveBeenCalledTimes(2)
  })

  it("rejects with a protocol error when both payment pages return HTTP 503", async () => {
    const { client, cas } = setup(url => response(url, "", 503))

    await expect(client.fetchPayments(cas)).rejects.toMatchObject({
      ...protocolError, message: expect.stringContaining("HTTP 503"),
    })
  })

  it("rejects page queries as expired when both sections require reauthentication", async () => {
    const { client, cas } = setup((url) => response(url, "", 401))

    await expect(client.fetchPayments(cas)).rejects.toMatchObject(expiredSession)
    expect(cas.acquireServiceTicket).toHaveBeenCalledTimes(2)
  })

  it("keeps a history authentication error local when pending is confirmed", async () => {
    const { client, cas } = setup((url) => url === historyPath
      ? response(url, "", 401)
      : response(url, paymentHtml([pendingRow])))

    await expect(client.fetchPayments(cas)).resolves.toMatchObject({
      pending: { data: { unpaid: [{ id: "u1" }] }, error: null },
      history: { data: null, error: expiredSession },
    })
  })

  it("discards an in-flight pending response even if the same identity is restored before it returns", async () => {
    const started = Promise.withResolvers<void>()
    const oldBody = Promise.withResolvers<string>()
    const readPage = vi.fn()
      .mockReturnValueOnce({
        ...response(pendingPath),
        text: () => {
          started.resolve()
          return oldBody.promise
        },
      })
      .mockReturnValueOnce(response(pendingPath, paymentHtml([])))
    const { client, cas, setSession } = setup(readPage)
    const old = client.fetchPending(cas)
    const rejected = expect(old).rejects.toMatchObject({ code: ProviderErrorCode.AUTH_REQUIRED })
    await started.promise
    setSession({ ...account, isAuthenticated: false })
    setSession(account)

    await expect(client.fetchPending(cas)).resolves.toEqual([])
    oldBody.resolve(paymentHtml([pendingRow]))
    await rejected
    expect(cas.acquireServiceTicket).toHaveBeenCalledTimes(2)
  })

  it("keeps revocation as the result when a response body rejects after session expiry", async () => {
    const started = Promise.withResolvers<void>()
    const body = Promise.withResolvers<string>()
    const { client, cas, setSession } = setup((url) => ({
      ...response(url),
      text: () => { started.resolve(); return body.promise },
    }))
    const result = expect(client.fetchPending(cas)).rejects.toMatchObject(expiredSession)
    await started.promise
    setSession({ ...account, sessionExpired: true })
    body.reject(new Error("response closed"))
    await result
  })

  it("rejects work during expiry and starts a fresh jar after recovery", async () => {
    const { client, cas, setSession, fetchWithJar } = setup(url => response(url, paymentHtml([pendingRow])))
    await client.fetchPending(cas)
    setSession({ ...account, sessionExpired: true })
    await expect(client.fetchPending(cas)).rejects.toMatchObject(expiredSession)
    expect(fetchWithJar).toHaveBeenCalledTimes(2)
    setSession(account)
    await client.fetchPending(cas)
    expect(fetchWithJar.mock.calls[2]![0]).not.toBe(fetchWithJar.mock.calls[0]![0])
  })

  it("reuses a dataset returned directly by the CAS handshake without fetching allPay twice", async () => {
    const historyRow = ["p1", "学费", 4800, "2", "0", "2025-09-02"]
    const fetchWithJar = vi.fn(async (_jar: CookieJar, request: HttpRequest) => {
      if (request.url === `${historyPath}?ticket=test-ticket`) {
        return response(historyPath, paymentHtml([historyRow]))
      }
      if (request.url === pendingPath) return response(pendingPath, paymentHtml([pendingRow]))
      return response(historyPath, paymentHtml([historyRow]))
    })
    const cas: CasSlice = {
      acquireServiceTicket: vi.fn(async (service: string) => ({
        ticket: "test-ticket", redirectUrl: `${service}?ticket=test-ticket`,
      })),
    }
    const client = createEpayClient({
      getSnapshot: () => account,
      subscribe: () => () => {},
      createCookieJar: () => new SimpleCookieJar(),
      fetchWithJar,
    })

    const first = await client.fetchPayments(cas)
    expect(first.pending.data?.unpaid.map((r) => r.id)).toEqual(["u1"])
    expect(first.history.data?.records.map((r) => r.id)).toEqual(["p1"])
    expect(fetchWithJar.mock.calls.map(([, req]) => req.url).sort()).toEqual([
      `${historyPath}?ticket=test-ticket`,
      pendingPath,
    ])

    await client.fetchPayments(cas)
    expect(fetchWithJar.mock.calls.filter(([, req]) => req.url === historyPath)).toHaveLength(1)
  })
})
