/**
 * 燕山大学在线综合支付平台（epay.ysu.edu.cn）—— 基于统一 CasSlice 的独立只读客户端。
 */
import {
  isProviderError,
  ProviderError,
  ProviderErrorCode,
  wrapError,
  type CasSlice,
  type CookieJar,
  type SessionService,
} from "@orahako/academic-sdk"
import type { HttpResponse } from "@orahako/sdk"
import type { EpayRecord, EpayRecordStatus, EpaySessionStatus } from "./types"

export const EPAY_BASE_URL = "https://epay.ysu.edu.cn"
export const EPAY_SERVICE_PATH = "/pay/allPay.html"
const ALL_PAY_PATH = "/pay/allPay.html"
const INDEX_PATH = "/pay/index.html"
const MAX_HTML_LEN = 2 * 1024 * 1024 // 2 MiB

export class EpayProtocolError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "EpayProtocolError"
  }
}

export class EpayNotLoggedInError extends EpayProtocolError {
  constructor(message: string) {
    super(message)
    this.name = "EpayNotLoggedInError"
  }
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function asRecord(value: unknown): Record<string, unknown> {
  return isPlainRecord(value) ? value : {}
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function str(v: unknown): string {
  if (v === null || v === undefined) return ""
  return String(v)
}

function parseLooseJson(input: string): unknown {
  if (typeof input !== "string" || input.length > MAX_HTML_LEN) {
    throw new Error("parseLooseJson: input too large or not a string")
  }
  const pre = input.replace(
    /"(?:[^"\\]|\\[\s\S])*"|([{\[,]\s*)([A-Za-z_$][\w$]*)(\s*:)/g,
    (token, prefix: string | undefined, key: string, colon: string) =>
      prefix === undefined ? token : `${prefix}"${key}"${colon}`
  )
  return JSON.parse(pre)
}

function idxOf(names: Record<string, unknown>, key: string): number | null {
  const v = names[key]
  const n = typeof v === "number" ? v : typeof v === "string" ? Number(v) : NaN
  return Number.isInteger(n) && n > 0 ? n - 1 : null
}

function extractDObject(html: string): Record<string, unknown> | null {
  if (html.length > MAX_HTML_LEN) return null
  const marker = /\bD\s*:\s*\{/.exec(html)
  if (!marker) return null
  const start = marker.index + marker[0].lastIndexOf("{")
  let depth = 0
  let quote = ""
  let escaped = false
  for (let i = start; i < html.length; i++) {
    const ch = html[i]!
    if (quote) {
      if (escaped) escaped = false
      else if (ch === "\\") escaped = true
      else if (ch === quote) quote = ""
      continue
    }
    if (ch === '"' || ch === "'") quote = ch
    else if (ch === "{") depth++
    else if (ch === "}" && --depth === 0) {
      try {
        return asRecord(parseLooseJson(html.slice(start, i + 1)))
      } catch {
        return null
      }
    }
  }
  return null
}

export function toEpayRecords(D: unknown): EpayRecord[] {
  const d = asRecord(D)
  const qr = asRecord(d.queryResult)
  const names = asRecord(qr.names)
  if (!Array.isArray(qr.rows)) {
    throw new EpayProtocolError("invalid payment records")
  }
  const rows: readonly unknown[] = qr.rows

  const records: EpayRecord[] = []
  for (const row of rows) {
    if (!Array.isArray(row)) throw new EpayProtocolError("invalid payment row")
    const rowItems: readonly unknown[] = row
    const at = (key: string): unknown => {
      const i = idxOf(names, key)
      return i === null ? undefined : rowItems[i]
    }
    const payName = str(at("payName"))
    const id = str(at("id")).trim()
    const amountValue = at("amountN")
    const amountN = Number(amountValue)
    if (
      !id ||
      !payName.trim() ||
      (typeof amountValue !== "number" && typeof amountValue !== "string") ||
      str(amountValue).trim() === "" ||
      !Number.isFinite(amountN)
    ) {
      throw new EpayProtocolError("invalid payment identity or amount")
    }
    for (const key of ["status", "expired", "overTime"]) {
      const index = idxOf(names, key)
      if (index === null || index >= rowItems.length) {
        throw new EpayProtocolError(`missing payment field: ${key}`)
      }
    }
    records.push({
      id,
      payName,
      chargeYear: str(at("chargeYear")),
      currencyTypeShow: str(at("currencyTypeShow")),
      amountN,
      amount: str(at("amount")),
      payAmount: str(at("payAmount")),
      refundAmount: str(at("refundAmount")),
      status: str(at("status")),
      expired: str(at("expired")),
      startTime: str(at("startTime")),
      overTime: str(at("overTime")),
    })
  }
  return records
}

export function toRecordStatus(r: EpayRecord): EpayRecordStatus {
  if (r.overTime.trim() !== "") return "paid"
  if (r.expired.trim() === "1") return "expired"
  const status = r.status.trim()
  if (status === "0") return "closed"
  if (status === "1" && r.expired.trim() === "0") return "unpaid"
  return "unknown"
}

export function mergeEpayRecords(...lists: EpayRecord[][]): EpayRecord[] {
  const seen = new Set<string>()
  const merged: EpayRecord[] = []
  for (const list of lists) {
    for (const r of list) {
      if (!r.id) continue
      if (seen.has(r.id)) continue
      seen.add(r.id)
      merged.push(r)
    }
  }
  return merged
}

export function toUnpaidRecords(pending: EpayRecord[]): EpayRecord[] {
  return pending.filter(
    (r) => r.overTime.trim() === "" && r.status.trim() === "1" && r.expired.trim() === "0"
  )
}

function isLoginPage(response: HttpResponse, text: string): boolean {
  const url = new URL(response.url)
  return (
    url.hostname !== new URL(EPAY_BASE_URL).hostname ||
    /\/(?:authserver\/)?login(?:[/.]|$)/i.test(url.pathname) ||
    /<form\b[^>]*\b(?:id=["']loginForm["']|action=["'][^"']*authserver)/i.test(text) ||
    /请输入用户名|统一身份认证/.test(text)
  )
}

export interface EpayClient {
  fetchPayments(cas: CasSlice): Promise<EpaySessionStatus>
  reset(): void
}

export function createEpayClient(
  session: Pick<SessionService, "getSnapshot" | "createCookieJar" | "fetchWithJar">,
  timeoutMs = 30_000
): EpayClient {
  let jar: CookieJar = session.createCookieJar()
  let boundIdentity = ""
  let authorized = false
  let inflightAuth: Promise<void> | null = null
  let inflightStatus: Promise<EpaySessionStatus> | null = null

  function currentIdentity(): string {
    const snap = session.getSnapshot()
    return `${snap.activeSchoolId ?? ""}:${snap.username ?? ""}:${snap.credential ?? ""}`
  }

  function reset(): void {
    jar = session.createCookieJar()
    authorized = false
    inflightAuth = null
    inflightStatus = null
  }

  function syncIdentity(): string {
    const id = currentIdentity()
    if (id !== boundIdentity) {
      boundIdentity = id
      reset()
    }
    return id
  }

  function assertSameSession(targetJar: CookieJar, identity: string): void {
    if (jar !== targetJar || currentIdentity() !== identity) {
      throw new ProviderError(ProviderErrorCode.AUTH_REQUIRED, "缴费账号已切换", undefined, 401)
    }
  }

  async function ensureAuthorized(
    cas: CasSlice,
    targetJar: CookieJar,
    identity: string
  ): Promise<void> {
    assertSameSession(targetJar, identity)
    if (authorized) return
    if (inflightAuth) {
      await inflightAuth
      assertSameSession(targetJar, identity)
      return
    }

    const promise = (async () => {
      const { redirectUrl } = await cas.acquireServiceTicket(`${EPAY_BASE_URL}${EPAY_SERVICE_PATH}`)
      assertSameSession(targetJar, identity)
      let response: HttpResponse
      try {
        response = await session.fetchWithJar(targetJar, {
          method: "GET",
          url: redirectUrl,
          redirect: "follow",
          timeoutMs,
        })
      } catch (e) {
        assertSameSession(targetJar, identity)
        throw new EpayProtocolError(`epay CAS handshake failed: ${errorMessage(e)}`)
      }
      const text = await response.text()
      assertSameSession(targetJar, identity)
      if (response.status === 401 || isLoginPage(response, text)) {
        throw new EpayNotLoggedInError("epay CAS handshake redirected to login page")
      }
      if (response.status < 200 || response.status >= 300) {
        throw new EpayProtocolError(`epay CAS handshake returned HTTP ${response.status}`)
      }
      authorized = true
    })()

    inflightAuth = promise
    try {
      await promise
    } finally {
      if (inflightAuth === promise) inflightAuth = null
    }
  }

  async function requestText(
    targetJar: CookieJar,
    identity: string,
    path: string
  ): Promise<string> {
    assertSameSession(targetJar, identity)
    const url = `${EPAY_BASE_URL}${path}`
    let response: HttpResponse
    try {
      response = await session.fetchWithJar(targetJar, {
        method: "GET",
        url,
        redirect: "follow",
        timeoutMs,
      })
    } catch (e) {
      assertSameSession(targetJar, identity)
      throw new EpayProtocolError(`request failed for ${url}: ${errorMessage(e)}`)
    }
    const text = await response.text()
    assertSameSession(targetJar, identity)
    if (response.status === 401 || isLoginPage(response, text)) {
      throw new EpayNotLoggedInError(`redirected to login page: ${url}`)
    }
    if (response.status < 200 || response.status >= 300) {
      throw new EpayProtocolError(`HTTP ${response.status} from ${url}`)
    }
    return text
  }

  async function fetchRecordsFromPage(
    targetJar: CookieJar,
    identity: string,
    path: string
  ): Promise<EpayRecord[]> {
    const text = await requestText(targetJar, identity, path)
    const D = extractDObject(text)
    const queryResult = asRecord(D?.queryResult)
    if (!Array.isArray(queryResult.rows)) {
      throw new EpayProtocolError(`invalid payment response from ${EPAY_BASE_URL}${path}`)
    }
    if (queryResult.hasNextPage === true || str(queryResult.hasNextPage) === "1") {
      throw new EpayProtocolError("payment response contains additional pages")
    }
    return toEpayRecords(D)
  }

  async function fetchPayments(cas: CasSlice): Promise<EpaySessionStatus> {
    const snap = session.getSnapshot()
    if (!snap.username || !snap.credential || !snap.isAuthenticated) {
      throw new ProviderError(ProviderErrorCode.AUTH_REQUIRED, "请先登录教务", undefined, 401)
    }
    const identity = syncIdentity()
    if (inflightStatus) return inflightStatus

    const targetJar = jar
    const run = async (): Promise<EpaySessionStatus> => {
      await ensureAuthorized(cas, targetJar, identity)
      const history = await fetchRecordsFromPage(targetJar, identity, ALL_PAY_PATH)
      const pending = await fetchRecordsFromPage(targetJar, identity, INDEX_PATH)
      const records = mergeEpayRecords(pending, history)
      const unpaid = toUnpaidRecords(mergeEpayRecords(pending))
      assertSameSession(targetJar, identity)
      return { ready: true, records, unpaid }
    }

    const promise = (async () => {
      try {
        try {
          return await run()
        } catch (e) {
          assertSameSession(targetJar, identity)
          if (e instanceof EpayNotLoggedInError) {
            authorized = false
            return await run()
          }
          throw e
        }
      } catch (e) {
        if (isProviderError(e)) throw e
        if (e instanceof EpayNotLoggedInError) {
          throw new ProviderError(ProviderErrorCode.AUTH_SESSION_EXPIRED, e.message, e, 401)
        }
        if (e instanceof EpayProtocolError) {
          throw new ProviderError(ProviderErrorCode.BACKEND_PROTOCOL_ERROR, e.message, e)
        }
        throw wrapError(e)
      }
    })()

    inflightStatus = promise
    try {
      return await promise
    } finally {
      if (inflightStatus === promise) inflightStatus = null
    }
  }

  return { fetchPayments, reset }
}
