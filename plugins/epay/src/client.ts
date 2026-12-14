/**
 * 燕山大学在线综合支付平台（epay.ysu.edu.cn）—— 基于统一 CasSlice 的独立只读客户端。
 */
import {
  isProviderError,
  ProviderError,
  ProviderErrorCode,
  type CasServiceTicket,
  type CasSlice,
  type CookieJar,
  type ProviderRuntimeSnapshot,
  type SessionService,
  type SessionSnapshot,
} from "@orahako/academic-sdk"
import type { ObservableSource } from "@orahako/sdk"
import { fetchServicePage, readResponseText, safeProviderError, ServiceRequestError, serviceUrl, ticketHandoff } from "../../shared/service-request"
import { isPlainRecord, quoteLooseJsonKeys } from "../../shared/ysu-cas"
import type { EpayHistory, EpayPending, EpayRecord, EpayRecordStatus, EpaySection, EpaySessionStatus } from "./types"

export const EPAY_BASE_URL = "https://epay.ysu.edu.cn"
const CAS_ORIGIN = "https://cer.ysu.edu.cn"
export const EPAY_SERVICE_PATH = "/pay/allPay.html"
const INDEX_PATH = "/pay/index.html"
const MAX_HTML_LEN = 2 * 1024 * 1024 // 2 MiB
const HANDSHAKE_REUSE_TTL_MS = 5_000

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

function asRecord(value: unknown): Record<string, unknown> {
  return isPlainRecord(value) ? value : {}
}

function str(v: unknown): string {
  if (v === null || v === undefined) return ""
  return String(v)
}

function parseLooseJson(input: string): unknown {
  const pre = quoteLooseJsonKeys(input, MAX_HTML_LEN)
  const parsed: unknown = JSON.parse(pre)
  if (hasDuplicateJsonKeys(pre)) throw new EpayProtocolError("duplicate payment data key")
  return parsed
}

function hasDuplicateJsonKeys(json: string): boolean {
  const scopes: (Set<string> | null)[] = []
  for (const [token, key] of json.matchAll(/("(?:[^"\\]|\\[\s\S])*")\s*:|"(?:[^"\\]|\\[\s\S])*"|[{}\[\]]/g)) {
    if (key !== undefined) {
      const keys = scopes.at(-1)!
      const name: string = JSON.parse(key)
      if (keys.has(name)) return true
      keys.add(name)
    } else if (token === "{") {
      scopes.push(new Set())
    } else if (token === "[") {
      scopes.push(null)
    } else if (token === "}" || token === "]") {
      scopes.pop()
    }
  }
  return false
}

function idxOf(names: Record<string, unknown>, key: string): number | null {
  const v = names[key]
  const n = typeof v === "number" ? v : typeof v === "string" ? Number(v) : NaN
  return Number.isInteger(n) && n > 0 ? n - 1 : null
}

function* activePaymentElements(html: string) {
  const tags = /<!--[\s\S]*?(?:--!?>|$)|<(\/?)([a-z][\w:-]*)(?=[\s/>])((?:"[^"]*"|'[^']*'|[^>"'])*)>/gi
  let templates = 0
  for (let match = tags.exec(html); match; match = tags.exec(html)) {
    const name = match[2]?.toLowerCase()
    if (!name) continue
    const closing = match[1] === "/"
    if (name === "template") templates = Math.max(0, templates + (closing ? -1 : 1))
    if (closing) continue
    if (name === "form" && !templates) yield { name, attributes: match[3] ?? "", body: "" }
    if (name === "plaintext") return
    if (!/^(?:script|style|textarea|title|xmp|iframe|noembed|noframes|noscript)$/.test(name)) continue

    const endTag = new RegExp(`</${name}(?=[\\s/>])[^>]*>`, "gi")
    const start = tags.lastIndex
    endTag.lastIndex = start
    const end = endTag.exec(html)
    if (!end) return
    tags.lastIndex = endTag.lastIndex
    if (templates || name !== "script") continue

    yield { name, attributes: match[3] ?? "", body: html.slice(start, end.index) }
  }
}

function* htmlAttributes(attributes: string) {
  const seen = new Set<string>()
  for (const [, key, doubleQuoted, singleQuoted, bare] of attributes.matchAll(/([^\s=/<>'"]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s<>]+)))?/g)) {
    const name = key!.toLowerCase()
    if (seen.has(name)) continue
    seen.add(name)
    yield [name, doubleQuoted ?? singleQuoted ?? bare ?? ""] as const
  }
}

function* inlinePaymentScripts(html: string) {
  // The legacy bare-script response has no HTML wrapper.
  if (/^\s*(?:(?:var|let|const)\s+)?(?:(?:window|globalThis)\s*\.\s*\$E|\$E|cfg)\s*=/.test(html)) {
    yield html
    return
  }

  for (const element of activePaymentElements(html)) {
    if (element.name !== "script") continue
    const attributes = new Map(htmlAttributes(element.attributes))
    const language = attributes.get("language")?.trim().toLowerCase()
    const type = attributes.get("type")?.trim().toLowerCase() ?? (language ? `text/${language}` : "")
    if (!attributes.has("src") && /^(?:|module|(?:text|application)\/(?:x-)?(?:java|ecma)script|text\/(?:javascript1\.[0-5]|jscript|livescript))$/.test(type)) {
      yield element.body
    }
  }
}

function* scriptTokens(script: string) {
  const tokens = /(\/\*[\s\S]*?(?:\*\/|$)|(?:\/\/|<!--)[^\r\n]*)|"(?:[^"\\]|\\[\s\S])*"|'(?:[^'\\]|\\[\s\S])*'|`(?:[^`\\]|\\[\s\S])*`|[\w$]+|===?|=>|\S/g
  for (let match = tokens.exec(script); match; match = tokens.exec(script)) {
    if (!match[1]) yield match
  }
}

// Read a single literal's direct properties without interpreting surrounding JavaScript.
function objectMember(script: string, tokens: ReturnType<typeof scriptTokens>, key: string): string | null {
  const scopes = ["{"]
  let previous = "{"
  let start: number | undefined
  let value: string | null = null
  let memberEnded = false
  for (let token = tokens.next(); !token.done; token = tokens.next()) {
    const match = token.value
    const text = match[0]
    if (memberEnded && text !== "," && text !== "}") return null
    memberEnded = false
    const propertyStart = scopes.length === 1 && (previous === "{" || previous === ",")
    if (propertyStart && (text === "[" || text === "." || text.includes("\\"))) return null
    if (propertyStart && (text === key || text === `"${key}"` || text === `'${key}'`)) {
      if (value !== null || tokens.next().value?.[0] !== ":") return null
      const open = tokens.next().value
      if (open?.[0] !== "{") return null
      start = open.index
      scopes.push("{")
      previous = "{"
      continue
    }

    if (text === "{" || text === "[" || text === "(") scopes.push(text)
    if (text === "}" || text === "]" || text === ")") {
      const open = scopes.pop()
      if ((open === "{" ? "}" : open === "[" ? "]" : ")") !== text) return null
      if (scopes.length === 0) return value
      if (scopes.length === 1 && start !== undefined) {
        value = script.slice(start, match.index + 1)
        start = undefined
        memberEnded = true
      }
    }
    previous = text
  }
  return null
}

function extractDObject(html: string): Record<string, unknown> | null {
  if (html.length > MAX_HTML_LEN) return null
  let dataset: string | null = null
  for (const script of inlinePaymentScripts(html)) {
    const tokens = scriptTokens(script)
    let previous = ""
    let beforePrevious = ""
    let candidate = false
    for (const token of tokens) {
      const text = token[0]
      if (candidate && text === "=") {
        if (dataset !== null || tokens.next().value?.[0] !== "{") return null
        dataset = objectMember(script, tokens, "D")
        if (dataset === null) return null
        const delimiter = tokens.next().value?.[0]
        if (delimiter !== undefined && delimiter !== ";") return null
      }
      candidate = (text === "$E" && (previous !== "." || beforePrevious === "window" || beforePrevious === "globalThis")) ||
        (text === "cfg" && /^(?:var|let|const)$/.test(previous))
      beforePrevious = previous
      previous = text
    }
  }
  if (dataset === null) return null
  const tokens = scriptTokens(dataset)
  tokens.next()
  const query = objectMember(dataset, tokens, "queryResult")
  if (query === null) return null
  try {
    return { queryResult: parseLooseJson(query) }
  } catch {
    return null
  }
}

function hasCompletionTime(value: string): boolean {
  const match = /^(\d{4}-\d{2}-\d{2})(?:[ T](?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)?)?$/.exec(value)
  if (!match || match[1]!.startsWith("0000")) return false
  const date = new Date(match[1]!)
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === match[1]
}

function sameFee(left: EpayRecord, right: EpayRecord): boolean {
  return left.amountN === right.amountN && left.payName.trim() === right.payName.trim() &&
    left.chargeYear.trim() === right.chargeYear.trim() && left.currencyTypeShow.trim() === right.currencyTypeShow.trim()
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
  const seen = new Map<string, EpayRecord>()
  for (const row of rows) {
    if (!Array.isArray(row)) throw new EpayProtocolError("invalid payment row")
    const rowItems: readonly unknown[] = row
    const at = (key: string): unknown => {
      const i = idxOf(names, key)
      return i === null ? undefined : rowItems[i]
    }
    const nameValue = at("payName")
    const idValue = at("id")
    const id = typeof idValue === "string" || (typeof idValue === "number" && Number.isSafeInteger(idValue))
      ? String(idValue)
      : ""
    const amountValue = at("amountN")
    const amountN = Number(amountValue)
    if (
      !/^[a-z0-9][a-z0-9_-]*$/i.test(id) ||
      typeof nameValue !== "string" || !nameValue.trim() ||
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
    const record: EpayRecord = {
      id,
      payName: nameValue,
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
    }
    const status = toRecordStatus(record)
    if (record.overTime.trim() && status !== "paid") throw new EpayProtocolError("invalid payment completion time")
    const previous = seen.get(id)
    if (previous && (!sameFee(previous, record) || toRecordStatus(previous) !== status)) {
      throw new EpayProtocolError("conflicting records for the same payment")
    }
    seen.set(id, record)
    records.push(record)
  }
  return records
}

export function toRecordStatus(r: EpayRecord): EpayRecordStatus {
  const overTime = r.overTime.trim()
  if (overTime) return hasCompletionTime(overTime) ? "paid" : "unknown"
  if (r.expired.trim() === "1") return "expired"
  const status = r.status.trim()
  if (status === "0") return "closed"
  if (status === "1" && r.expired.trim() === "0") return "unpaid"
  return "unknown"
}

export function mergeEpayRecords(include: (record: EpayRecord) => boolean, ...lists: EpayRecord[][]): EpayRecord[] {
  const seen = new Set<string>()
  const merged: EpayRecord[] = []
  for (const list of lists) {
    for (const r of list) {
      if (!r.id || seen.has(r.id) || !include(r)) continue
      seen.add(r.id)
      merged.push(r)
    }
  }
  return merged
}

export function toUnpaidRecords(pending: EpayRecord[]): EpayRecord[] {
  const seen = new Map<string, EpayRecord>()
  const unpaid: EpayRecord[] = []
  for (const record of pending) {
    const status = toRecordStatus(record)
    const previous = seen.get(record.id)
    if (status === "unknown" || (previous && toRecordStatus(previous) !== status)) {
      throw new EpayProtocolError("pending payment status could not be determined")
    }
    if (previous) {
      if (!sameFee(previous, record)) {
        throw new EpayProtocolError("conflicting records for the same pending payment")
      }
      continue
    }
    seen.set(record.id, record)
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
  for (const element of activePaymentElements(text)) {
    if (element.name !== "form") continue
    for (const [name, value] of htmlAttributes(element.attributes)) {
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
    return new ProviderError(ProviderErrorCode.AUTH_SESSION_EXPIRED, error.message, undefined, 401)
  }
  if (error instanceof EpayProtocolError || error instanceof ServiceRequestError) {
    return new ProviderError(ProviderErrorCode.BACKEND_PROTOCOL_ERROR, error.message)
  }
  return safeProviderError(error, "缴费查询失败")
}

async function toSection<T>(request: Promise<T>): Promise<EpaySection<T>> {
  try {
    return { data: await request, error: null }
  } catch (error) {
    return { data: null, error: paymentError(error) }
  }
}

type RevocationCode = ProviderErrorCode.AUTH_REQUIRED | ProviderErrorCode.AUTH_SESSION_EXPIRED

interface EpayConnection {
  cas: CasSlice
  jar: CookieJar
  account: SessionSnapshot
  generation: number | undefined
  revoked: RevocationCode | null
  authorization: Promise<void> | null
  handshakeHistory: { html: string; at: number } | null
  pending: Promise<EpayPending> | null
  payments: Promise<EpaySessionStatus> | null
}

export interface EpayClient {
  fetchPending(cas: CasSlice): Promise<EpayRecord[]>
  fetchPayments(cas: CasSlice): Promise<EpaySessionStatus>
  invalidatePending(): void
  reset(): void
}

export function createEpayClient(
  session: Pick<SessionService, "getSnapshot" | "subscribe" | "createCookieJar" | "fetchWithJar">,
  timeoutMs = 30_000,
  provider?: ObservableSource<ProviderRuntimeSnapshot>,
): EpayClient {
  let connection: EpayConnection | null = null
  let unsubscribe: (() => void) | undefined

  function reset(): void {
    connection = null
    unsubscribe?.()
    unsubscribe = undefined
  }

  function invalidatePending(): void {
    if (connection) connection.pending = null
  }

  function observeSession(target: EpayConnection, snapshot: SessionSnapshot): void {
    if (target !== connection) return
    const { account } = target
    const generation = provider?.getSnapshot().generation
    if (
      !snapshot.hasHydrated || !snapshot.isAuthenticated ||
      snapshot.activeSchoolId !== account.activeSchoolId ||
      snapshot.username !== account.username || snapshot.credential !== account.credential ||
      generation !== target.generation
    ) {
      target.revoked = ProviderErrorCode.AUTH_REQUIRED
    } else if (snapshot.sessionExpired) {
      target.revoked = ProviderErrorCode.AUTH_SESSION_EXPIRED
    }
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
    if (account.sessionExpired) {
      throw new ProviderError(ProviderErrorCode.AUTH_SESSION_EXPIRED, "缴费会话已过期", undefined, 401)
    }
    const generation = provider?.getSnapshot().generation
    if (connection?.cas === cas && connection.generation === generation) return connection
    reset()
    const target: EpayConnection = {
      cas, jar: session.createCookieJar(), account, generation,
      revoked: null, authorization: null, handshakeHistory: null, pending: null, payments: null,
    }
    connection = target
    const offSession = session.subscribe(() => observeSession(target, session.getSnapshot()))
    const offProvider = provider?.subscribe(() => observeSession(target, session.getSnapshot()))
    unsubscribe = () => { offSession(); offProvider?.() }
    return target
  }

  async function requestText(target: EpayConnection, url: URL, label: string, expectedPath: string): Promise<string> {
    assertCurrent(target)
    try {
      const { response, url: finalUrl } = await fetchServicePage(
        (request) => session.fetchWithJar(target.jar, request), url, timeoutMs, (destination) => {
          assertCurrent(target)
          if (isLoginUrl(destination)) throw new EpayNotLoggedInError(`${label} requires login`)
          if (destination.origin !== EPAY_BASE_URL || destination.pathname !== expectedPath) {
            throw new EpayProtocolError(`${label} left the payment endpoint`)
          }
        },
      )
      if (response.status === 401 || response.status === 403) {
        throw new EpayNotLoggedInError(`${label} returned HTTP ${response.status}`)
      }
      if (response.status < 200 || response.status >= 300) {
        throw new EpayProtocolError(`${label} returned HTTP ${response.status}`)
      }
      const text = await readResponseText(response)
      assertCurrent(target)
      if (hasLoginForm(finalUrl, text)) throw new EpayNotLoggedInError(`${label} returned a login form`)
      return text
    } catch (error) {
      assertCurrent(target)
      if (error instanceof EpayProtocolError || error instanceof ServiceRequestError || isProviderError(error)) throw error
      throw new EpayProtocolError(`${label} failed`)
    }
  }

  function ensureAuthorized(target: EpayConnection): Promise<void> {
    if (target.authorization) return target.authorization
    const authorization = (async () => {
      let handoff: CasServiceTicket
      try {
        handoff = await target.cas.acquireServiceTicket(`${EPAY_BASE_URL}${EPAY_SERVICE_PATH}`)
      } catch (error) {
        throw safeProviderError(error, "缴费 CAS 认证失败")
      }
      assertCurrent(target)
      const url = ticketHandoff(handoff, EPAY_BASE_URL, EPAY_SERVICE_PATH)
      const text = await requestText(target, url, "epay CAS handshake", EPAY_SERVICE_PATH)
      const data = extractDObject(text)
      if (Array.isArray(asRecord(data?.queryResult).rows)) {
        target.handshakeHistory = { html: text, at: Date.now() }
      }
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
        let text: string | null = null
        if (path === EPAY_SERVICE_PATH && target.handshakeHistory) {
          const cached = target.handshakeHistory
          target.handshakeHistory = null
          if (Date.now() - cached.at < HANDSHAKE_REUSE_TTL_MS) {
            text = cached.html
          }
        }
        if (text === null) {
          text = await requestText(target, serviceUrl(`${EPAY_BASE_URL}${path}`), "payment page", path)
        }
        const data = extractDObject(text)
        const query = asRecord(data?.queryResult)
        if (!Array.isArray(query.rows)) {
          throw new EpayProtocolError("invalid payment page response")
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
    if (!target.pending) {
      const request = fetchRecordsFromPage(target, INDEX_PATH).then(({ records, complete }) => {
        if (!complete) throw new EpayProtocolError("pending payment records are incomplete")
        return { records, unpaid: toUnpaidRecords(records) }
      }).finally(() => {
        if (target.pending === request) target.pending = null
      })
      target.pending = request
    }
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
      if (pending.error && history.error) {
        if (isProviderError(pending.error) && pending.error.code === ProviderErrorCode.AUTH_REQUIRED) throw pending.error
        if (isProviderError(history.error) && history.error.code.startsWith("AUTH_")) throw history.error
        throw pending.error
      }
      if (pending.data && history.data) {
        const pendingById = new Map<string, EpayRecord>()
        for (const record of pending.data.records) pendingById.set(record.id, record)
        let conflictingIds: Set<string> | undefined
        for (const record of history.data.records) {
          const authoritative = pendingById.get(record.id)
          if (authoritative && !sameFee(authoritative, record)) {
            (conflictingIds ??= new Set()).add(record.id)
          }
        }
        if (conflictingIds) {
          const conflicts = conflictingIds
          return {
            pending,
            history: {
              data: {
                records: history.data.records.filter(record => !conflicts.has(record.id)),
                complete: false,
                conflictingIds: [...conflicts],
              },
              error: null,
            },
          }
        }
      }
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

  return { fetchPending, fetchPayments, invalidatePending, reset }
}
