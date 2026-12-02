import { ProviderErrorCode, type CasSlice, type SessionSnapshot } from "@orahako/academic-sdk"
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

  it("does not interpret authentication text or escaped form markup in fee names as expiry", async () => {
    const name = '统一身份认证 <form id="loginForm">'
    const body = `<footer>请输入用户名</footer><form action="https://["></form>${paymentHtml([["u1", name, 1200, "1", "0", ""]])}`
    const { client, cas } = setup((url) => response(url, body))

    await expect(client.fetchPending(cas)).resolves.toMatchObject([{ payName: name }])
    expect(cas.acquireServiceTicket).toHaveBeenCalledTimes(1)
  })

  it.each([
    ["CAS login URL", response("https://cer.ysu.edu.cn/authserver/login")],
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
})
