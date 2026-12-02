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
  type SessionSnapshot,
} from "@orahako/academic-sdk"
import type { EpayHistory, EpayPending, EpayRecord, EpayRecordStatus, EpaySection, EpaySessionStatus } from "./types"

export const EPAY_BASE_URL = "https://epay.ysu.edu.cn"
const CAS_ORIGIN = "https://cer.ysu.edu.cn"
export const EPAY_SERVICE_PATH = "/pay/allPay.html"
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
      const value = rowItems[index]
      if (value != null && typeof value !== "string" && typeof value !== "number") {
        throw new EpayProtocolError(`invalid payment field: ${key}`)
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
  const statuses = new Map<string, EpayRecordStatus>()
  const unpaid: EpayRecord[] = []
  for (const record of pending) {
    const status = toRecordStatus(record)
    const previous = statuses.get(record.id)
    if (status === "unknown" || (previous && previous !== status)) {
      throw new EpayProtocolError("pending payment status could not be determined")
    }
    if (previous) continue
    statuses.set(record.id, status)
    if (status === "unpaid") unpaid.push(record)
  }
  return unpaid
}

function isLoginUrl(url: URL): boolean {
  if (url.origin === CAS_ORIGIN) {
    return /^\/authserver\/(?:login(?:[/.]|$)|reAuthCheck(?:\/|$))/i.test(url.pathname)
  }
  return url.origin === EPAY_BASE_URL && /^\/(?:(?:pay|authserver)\/)?login(?:[/.]|$)/i.test(url.pathname)
}

function hasLoginForm(url: URL, text: string): boolean {
  if (text.length > MAX_HTML_LEN) return false
  for (const match of text.matchAll(/<!--[\s\S]*?-->|<script\b[^>]*>[\s\S]*?<\/script\s*>|<form(?=\s|>)([^>]*)>/gi)) {
    const attrs = match[1]
    if (attrs === undefined) continue
    for (const attr of attrs.matchAll(/\s([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/g)) {
      const name = attr[1]?.toLowerCase()
      const value = attr[2] ?? attr[3] ?? attr[4] ?? ""
      if (name === "id" && value.toLowerCase() === "loginform") return true
      if (name !== "action") continue
      let action: URL
      try {
        action = new URL(value, url)
      } catch {
        continue
      }
      if (isLoginUrl(action)) return true
    }
  }
  return false
}

function isCompletePage(query: Record<string, unknown>, rowCount: number): boolean {
  const page = query.pageNum
  if (page !== undefined && page !== 0 && page !== "0") return false
  const reportedRows = query.rowCount
  if (reportedRows !== undefined && reportedRows !== rowCount && reportedRows !== String(rowCount)) return false
  const next = query.hasNextPage
  if (next !== undefined && next !== false && next !== 0 && next !== "0") return false

  // A reported total that disagrees with the rows leaves completeness uncertain,
  // even when the next-page flag indicates the end of the results.
  const total = query.totalCount
  return total === undefined || total === rowCount || total === String(rowCount)
}

function paymentError(error: unknown): ProviderError {
  if (isProviderError(error)) return error
  if (error instanceof EpayNotLoggedInError) {
    return new ProviderError(ProviderErrorCode.AUTH_SESSION_EXPIRED, error.message, error, 401)
  }
  if (error instanceof EpayProtocolError) {
    return new ProviderError(ProviderErrorCode.BACKEND_PROTOCOL_ERROR, error.message, error)
  }
  return wrapError(error)
}

async function toSection<T>(request: Promise<T>): Promise<EpaySection<T>> {
  try {
    return { data: await request, error: null }
  } catch (error) {
    return { data: null, error: paymentError(error) }
  }
}

function isAuthFailure(error: Error | null): boolean {
  return isProviderError(error) && (
    error.code === ProviderErrorCode.AUTH_REQUIRED || error.code === ProviderErrorCode.AUTH_SESSION_EXPIRED
  )
}

type RevocationCode = ProviderErrorCode.AUTH_REQUIRED | ProviderErrorCode.AUTH_SESSION_EXPIRED

interface EpayConnection {
  cas: CasSlice
  jar: CookieJar
  account: SessionSnapshot
  sessionExpired: boolean
  revoked: RevocationCode | null
  authorization: Promise<void> | null
  pending: Promise<EpayPending> | null
  payments: Promise<EpaySessionStatus> | null
}

export interface EpayClient {
  fetchPending(cas: CasSlice): Promise<EpayRecord[]>
  fetchPayments(cas: CasSlice): Promise<EpaySessionStatus>
  reset(): void
}

export function createEpayClient(
  session: Pick<SessionService, "getSnapshot" | "subscribe" | "createCookieJar" | "fetchWithJar">,
  timeoutMs = 30_000
): EpayClient {
  let connection: EpayConnection | null = null
  let unsubscribe: (() => void) | undefined

  function reset(): void {
    connection = null
    unsubscribe?.()
    unsubscribe = undefined
  }

  function observeSession(target: EpayConnection, snapshot: SessionSnapshot): void {
    if (target !== connection) return
    const { account } = target
    if (
      !snapshot.hasHydrated || !snapshot.isAuthenticated ||
      snapshot.activeSchoolId !== account.activeSchoolId ||
      snapshot.username !== account.username || snapshot.credential !== account.credential
    ) {
      target.revoked = ProviderErrorCode.AUTH_REQUIRED
    } else if (snapshot.sessionExpired && !target.sessionExpired) {
      target.revoked = ProviderErrorCode.AUTH_SESSION_EXPIRED
    }
    target.sessionExpired = snapshot.sessionExpired
    if (target.revoked) reset()
  }

  function assertCurrent(target: EpayConnection): void {
    observeSession(target, session.getSnapshot())
    if (connection !== target) {
      const code = target.revoked ?? ProviderErrorCode.AUTH_REQUIRED
      const message = code === ProviderErrorCode.AUTH_SESSION_EXPIRED ? "缴费会话已过期" : "缴费账号已切换"
      throw new ProviderError(code, message, undefined, 401)
    }
  }

  function getConnection(cas: CasSlice): EpayConnection {
    const account = session.getSnapshot()
    if (connection) observeSession(connection, account)
    if (!account.hasHydrated || !account.username || !account.credential || !account.isAuthenticated) {
      throw new ProviderError(ProviderErrorCode.AUTH_REQUIRED, "请先登录教务", undefined, 401)
    }
    if (connection?.cas === cas) return connection
    reset()
    const target: EpayConnection = {
      cas, jar: session.createCookieJar(), account, sessionExpired: account.sessionExpired,
      revoked: null, authorization: null, pending: null, payments: null,
    }
    connection = target
    unsubscribe = session.subscribe(() => observeSession(target, session.getSnapshot()))
    return target
  }

  async function requestText(target: EpayConnection, url: string, label: string): Promise<string> {
    assertCurrent(target)
    try {
      const response = await session.fetchWithJar(target.jar, {
        method: "GET",
        url,
        redirect: "follow",
        timeoutMs,
      })
      assertCurrent(target)
      if (response.status === 401) throw new EpayNotLoggedInError(`${label} returned HTTP 401`)
      const finalUrl = new URL(response.url)
      if (isLoginUrl(finalUrl)) throw new EpayNotLoggedInError(`${label} redirected to login page`)
      if (finalUrl.origin !== EPAY_BASE_URL) throw new EpayProtocolError(`${label} redirected to an unexpected origin`)
      if (response.status < 200 || response.status >= 300) {
        throw new EpayProtocolError(`${label} returned HTTP ${response.status}`)
      }
      const text = await response.text()
      assertCurrent(target)
      if (hasLoginForm(finalUrl, text)) throw new EpayNotLoggedInError(`${label} returned a login form`)
      return text
    } catch (error) {
      assertCurrent(target)
      if (error instanceof EpayProtocolError || isProviderError(error)) throw error
      throw new EpayProtocolError(`${label} failed: ${errorMessage(error)}`)
    }
  }

  function ensureAuthorized(target: EpayConnection): Promise<void> {
    if (target.authorization) return target.authorization
    const authorization = (async () => {
      const { redirectUrl } = await target.cas.acquireServiceTicket(`${EPAY_BASE_URL}${EPAY_SERVICE_PATH}`)
      await requestText(target, redirectUrl, "epay CAS handshake")
    })()
    target.authorization = authorization
    void authorization.catch(() => {
      if (target.authorization === authorization) target.authorization = null
    })
    return authorization
  }

  async function fetchRecordsFromPage(target: EpayConnection, path: string): Promise<EpayHistory> {
    for (let attempt = 0; ; attempt++) {
      assertCurrent(target)
      const authorization = ensureAuthorized(target)
      try {
        await authorization
        const text = await requestText(target, `${EPAY_BASE_URL}${path}`, `payment page ${path}`)
        const data = extractDObject(text)
        const query = asRecord(data?.queryResult)
        if (!Array.isArray(query.rows)) {
          throw new EpayProtocolError(`invalid payment response from ${EPAY_BASE_URL}${path}`)
        }
        return { records: toEpayRecords(data), complete: isCompletePage(query, query.rows.length) }
      } catch (error) {
        assertCurrent(target)
        if (!(error instanceof EpayNotLoggedInError)) throw error
        if (target.authorization === authorization) target.authorization = null
        if (attempt > 0) throw error
      }
    }
  }

  function readPending(target: EpayConnection): Promise<EpayPending> {
    target.pending ??= fetchRecordsFromPage(target, INDEX_PATH).then(({ records, complete }) => {
      if (!complete) throw new EpayProtocolError("pending payment records are incomplete")
      return { records, unpaid: toUnpaidRecords(records) }
    }).finally(() => {
      target.pending = null
    })
    return target.pending
  }

  async function fetchPending(cas: CasSlice): Promise<EpayRecord[]> {
    const target = getConnection(cas)
    try {
      return (await readPending(target)).unpaid
    } catch (error) {
      throw paymentError(error)
    } finally {
      assertCurrent(target)
    }
  }

  async function fetchPayments(cas: CasSlice): Promise<EpaySessionStatus> {
    const target = getConnection(cas)
    target.payments ??= (async () => {
      const [pending, history] = await Promise.all([
        toSection(readPending(target)),
        toSection(fetchRecordsFromPage(target, EPAY_SERVICE_PATH)),
      ])
      if (pending.error && isAuthFailure(pending.error) && isAuthFailure(history.error)) throw pending.error
      return { pending, history }
    })().finally(() => {
      target.payments = null
    })
    try {
      return await target.payments
    } finally {
      assertCurrent(target)
    }
  }

  return { fetchPending, fetchPayments, reset }
}
