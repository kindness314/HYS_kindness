/**
 * ehall 一卡通余额（ehall.ysu.edu.cn）—— 基于统一 CasSlice 的独立只读客户端。
 */
import {
  isProviderError,
  ProviderError,
  ProviderErrorCode,
  type CasServiceTicket,
  type CasSlice,
  type ProviderRuntimeSnapshot,
  type CookieJar,
  type SessionService,
} from "@orahako/academic-sdk"
import { headerSingle, type HttpResponse, type ObservableSource } from "@orahako/sdk"
import { fetchServicePage, readResponseText, safeProviderError, ServiceRequestError, ticketHandoff } from "../../shared/service-request"
import type { EcardBalance, EcardSessionStatus } from "./types"

export const ECARD_BASE_URL = "https://ehall.ysu.edu.cn"
export const ECARD_SERVICE_PATH = "/publicapp/sys/myyktzd/index.do"
export const ECARD_BALANCE_PATH = "/publicapp/sys/myyktzd/mySmartCard/loadSmartCardBillMain.do"
const RESPONSE_STATUS_KEYS = ["code", "status"] as const
const MAX_JSON_LEN = 2 * 1024 * 1024 // 2 MiB

export class EcardProtocolError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "EcardProtocolError"
  }
}

export class EcardNotLoggedInError extends EcardProtocolError {
  constructor(message: string) {
    super(message)
    this.name = "EcardNotLoggedInError"
  }
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function isLoginPage(text: string): boolean {
  const html = text.replace(/<!--[\s\S]*?(?:-->|$)/g, " ")
  return (
    /^\s*<(?:!doctype\s+html|html|head|body|form)\b/i.test(html) &&
    (/<form\b[^>]*\saction\s*=\s*["']?[^"'\s>]*\/authserver\/login(?=[/?#"'\s>]|$)/i.test(html) ||
      (/<form\b/i.test(html) && /<input\b[^>]*\stype\s*=\s*(?:"password"|'password'|password(?=[\s/>]))/i.test(html)))
  )
}

function responseUrl(value: string, base?: string): URL {
  try {
    return new URL(value, base)
  } catch {
    throw new EcardProtocolError("invalid ecard response URL")
  }
}

function isCasLoginUrl(url: URL): boolean {
  return (url.origin === ECARD_BASE_URL || url.origin === "https://cer.ysu.edu.cn") &&
    (/^\/authserver\/login\/?$/.test(url.pathname) || url.pathname === "/authserver/reAuthCheck/reAuthLoginView.do")
}

function str(v: unknown): string {
  return typeof v === "string" || typeof v === "number" ? String(v) : ""
}

function parseLooseJson(input: string): unknown {
  if (typeof input !== "string" || input.length > MAX_JSON_LEN) {
    throw new Error("parseLooseJson: input too large or not a string")
  }
  const pre = input.replace(
    /"(?:[^"\\]|\\[\s\S])*"|([{\[,]\s*)([A-Za-z_$][\w$]*)(\s*:)/g,
    (token, prefix: string | undefined, key: string, colon: string) =>
      prefix === undefined ? token : `${prefix}"${key}"${colon}`
  )
  return JSON.parse(pre)
}

function parseBalance(value: unknown): number {
  if (
    typeof value !== "number" &&
    (typeof value !== "string" || !/^[+-]?\d+(?:\.\d+)?$/.test(value.trim()))
  ) {
    throw new EcardProtocolError("invalid ecard balance")
  }
  const balance = Number(value)
  if (!Number.isFinite(balance)) throw new EcardProtocolError("invalid ecard balance")
  return balance
}

export function toEcardBalance(root: unknown): EcardBalance | null {
  if (!isPlainRecord(root)) throw new EcardProtocolError("invalid ecard response")
  const { datas } = root
  if (datas !== undefined && !(datas === null && root.remining != null) && !isPlainRecord(datas)) {
    throw new EcardProtocolError("invalid ecard datas")
  }

  const balanceRaw = root.remining ?? datas?.KNYE
  const availRaw = root.availdate ?? datas?.KYXQ
  const statusRaw = root.cardstatusname ?? datas?.MC
  if (balanceRaw === undefined || balanceRaw === null) return null

  const cardNumber = str(root.cardnum ?? datas?.KH).trim()
  const ending = cardNumber.slice(-4)
  const cardNumberEnding = cardNumber.length > 4 && /^\d{4}$/.test(ending) ? ending : ""

  return {
    balance: parseBalance(balanceRaw),
    cardNumberEnding,
    availableDate: str(availRaw),
    cardStatusName: str(statusRaw),
  }
}

export interface EcardClient {
  fetchBalance(cas: CasSlice): Promise<EcardSessionStatus>
  reset(): void
}

export function createEcardClient(
  session: Pick<SessionService, "getSnapshot" | "subscribe" | "createCookieJar" | "fetchWithJar">,
  timeoutMs = 30_000,
  provider?: ObservableSource<ProviderRuntimeSnapshot>,
): EcardClient {
  let jar: CookieJar | null = null
  let boundIdentity: string | null = null
  let boundCas: CasSlice | null = null
  let boundGeneration: number | undefined
  let unsubscribe: (() => void) | undefined
  let authorized = false
  let inflightAuth: Promise<void> | null = null
  let authorizationGeneration = 0

  function currentIdentity(): string | null {
    const snap = session.getSnapshot()
    if (!snap.username || !snap.credential || !snap.isAuthenticated || snap.sessionExpired) return null
    return `${snap.activeSchoolId ?? ""}:${snap.username}:${snap.credential}`
  }

  function reset(): void {
    unsubscribe?.()
    unsubscribe = undefined
    boundIdentity = null
    boundCas = null
    boundGeneration = undefined
    jar = null
    authorized = false
    inflightAuth = null
  }

  function jarForIdentity(id: string, cas: CasSlice): CookieJar {
    const generation = provider?.getSnapshot().generation
    if (jar && id === boundIdentity && cas === boundCas && generation === boundGeneration) return jar
    reset()
    const targetJar = session.createCookieJar()
    boundIdentity = id
    boundCas = cas
    boundGeneration = generation
    jar = targetJar
    const offSession = session.subscribe(() => {
      if (currentIdentity() !== boundIdentity) reset()
    })
    const offProvider = provider?.subscribe(() => {
      if (provider.getSnapshot().generation !== boundGeneration) reset()
    })
    unsubscribe = () => { offSession(); offProvider?.() }
    return targetJar
  }

  function assertSameSession(targetJar: CookieJar, identity: string): void {
    if (session.getSnapshot().sessionExpired) {
      reset()
      throw new ProviderError(ProviderErrorCode.AUTH_SESSION_EXPIRED, "一卡通会话已过期", undefined, 401)
    }
    if (jar !== targetJar || currentIdentity() !== identity) {
      throw new ProviderError(
        ProviderErrorCode.AUTH_REQUIRED,
        "一卡通查询账户已切换",
        undefined,
        401
      )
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
      let handoff: CasServiceTicket
      try {
        handoff = await cas.acquireServiceTicket(`${ECARD_BASE_URL}${ECARD_SERVICE_PATH}`)
      } catch (error) {
        throw safeProviderError(error, "一卡通 CAS 认证失败")
      }
      assertSameSession(targetJar, identity)
      const url = ticketHandoff(handoff, ECARD_BASE_URL, ECARD_SERVICE_PATH)
      const { response: resp } = await fetchServicePage(
        (request) => session.fetchWithJar(targetJar, request), url, timeoutMs, (destination) => {
          assertSameSession(targetJar, identity)
          if (isCasLoginUrl(destination)) throw new EcardNotLoggedInError("ecard CAS handshake requires login")
          if (destination.origin !== ECARD_BASE_URL || destination.pathname !== ECARD_SERVICE_PATH) {
            throw new EcardProtocolError("ecard CAS handshake left the service endpoint")
          }
        },
      )
      assertSameSession(targetJar, identity)
      if (resp.status === 401 || resp.status === 403) {
        throw new EcardNotLoggedInError("ecard CAS handshake rejected")
      }
      if (resp.status < 200 || resp.status >= 300) {
        throw new EcardProtocolError(`ecard CAS handshake HTTP ${resp.status}`)
      }
      const text = await readResponseText(resp)
      assertSameSession(targetJar, identity)
      if (text.length <= MAX_JSON_LEN && isLoginPage(text)) {
        throw new EcardNotLoggedInError("ecard CAS handshake requires login")
      }
      authorizationGeneration += 1
      authorized = true
    })()

    inflightAuth = promise
    try {
      await promise
    } finally {
      if (inflightAuth === promise) inflightAuth = null
    }
  }

  async function requestBalance(
    targetJar: CookieJar,
    identity: string
  ): Promise<EcardSessionStatus> {
    let resp: HttpResponse
    try {
      resp = await session.fetchWithJar(targetJar, {
        method: "POST",
        url: `${ECARD_BASE_URL}${ECARD_BALANCE_PATH}`,
        redirect: "manual",
        timeoutMs,
        headers: {
          Accept: "application/json, text/plain, */*",
          "X-Requested-With": "XMLHttpRequest",
        },
      })
    } catch {
      assertSameSession(targetJar, identity)
      throw new EcardProtocolError("ecard request failed")
    }
    assertSameSession(targetJar, identity)
    if (resp.status === 401 || resp.status === 403) {
      throw new EcardNotLoggedInError("ecard session expired")
    }
    if ([301, 302, 303, 307, 308].includes(resp.status)) {
      const location = headerSingle(resp.headers, "location")
      if (location && isCasLoginUrl(responseUrl(location, `${ECARD_BASE_URL}${ECARD_BALANCE_PATH}`))) {
        throw new EcardNotLoggedInError("ecard session expired")
      }
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new EcardProtocolError(`ecard HTTP ${resp.status}`)
    }
    if (resp.url) {
      const finalUrl = responseUrl(resp.url)
      if (isCasLoginUrl(finalUrl)) throw new EcardNotLoggedInError("ecard session expired")
      if (finalUrl.origin !== ECARD_BASE_URL || finalUrl.pathname !== ECARD_BALANCE_PATH) {
        throw new EcardProtocolError("ecard response left the balance endpoint")
      }
    }
    const text = await readResponseText(resp)
    assertSameSession(targetJar, identity)
    let parsed: unknown
    try {
      parsed = parseLooseJson(text)
    } catch {
      if (isLoginPage(text)) throw new EcardNotLoggedInError("ecard response requires login")
      throw new EcardProtocolError("non-JSON ecard response")
    }
    if (!isPlainRecord(parsed)) {
      throw new EcardProtocolError("invalid ecard response")
    }
    const body = parsed
    for (const key of RESPONSE_STATUS_KEYS) {
      const code = body[key]
      if (code === 401 || code === "401" || code === 403 || code === "403") {
        throw new EcardNotLoggedInError("ecard session expired")
      }
      if (code !== undefined && code !== null && code !== 200 && code !== "200") {
        throw new EcardProtocolError("ecard balance query was rejected")
      }
    }
    if (body.success === false) throw new EcardProtocolError("ecard balance query was rejected")
    if (
      !("datas" in body) &&
      !("remining" in body) &&
      str(body.code) !== "200" &&
      str(body.status) !== "200"
    ) {
      throw new EcardProtocolError("unrecognized ecard response")
    }
    return { ready: true, balance: toEcardBalance(body) }
  }

  async function fetchBalance(cas: CasSlice): Promise<EcardSessionStatus> {
    if (session.getSnapshot().sessionExpired) {
      reset()
      throw new ProviderError(ProviderErrorCode.AUTH_SESSION_EXPIRED, "一卡通会话已过期", undefined, 401)
    }
    const identity = currentIdentity()
    if (identity === null) {
      throw new ProviderError(
        ProviderErrorCode.AUTH_REQUIRED,
        "请先登录后查询一卡通",
        undefined,
        401
      )
    }
    const targetJar = jarForIdentity(identity, cas)

    try {
      for (let attempt = 0; ; attempt += 1) {
        await ensureAuthorized(cas, targetJar, identity)
        assertSameSession(targetJar, identity)
        const requestGeneration = authorizationGeneration
        try {
          const result = await requestBalance(targetJar, identity)
          assertSameSession(targetJar, identity)
          return result
        } catch (e) {
          assertSameSession(targetJar, identity)
          if (!(e instanceof EcardNotLoggedInError)) throw e
          if (requestGeneration === authorizationGeneration) authorized = false
          if (attempt > 0) throw e
        }
      }
    } catch (e) {
      assertSameSession(targetJar, identity)
      if (isProviderError(e)) {
        if (e.code === ProviderErrorCode.AUTH_REQUIRED || e.code === ProviderErrorCode.AUTH_SESSION_EXPIRED) reset()
        throw e
      }
      if (e instanceof EcardNotLoggedInError) {
        reset()
        throw new ProviderError(ProviderErrorCode.AUTH_SESSION_EXPIRED, e.message, undefined, 401)
      }
      if (e instanceof EcardProtocolError || e instanceof ServiceRequestError) {
        throw new ProviderError(ProviderErrorCode.BACKEND_PROTOCOL_ERROR, e.message, undefined, 500)
      }
      throw safeProviderError(e, "一卡通查询失败")
    }
  }

  return { fetchBalance, reset }
}
