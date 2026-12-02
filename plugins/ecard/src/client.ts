/**
 * ehall 一卡通余额（ehall.ysu.edu.cn）—— 基于统一 CasSlice 的独立只读客户端。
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
  return (
    /^\s*<(?:!doctype\s+html|html|head|body|form)\b/i.test(text) &&
    /authserver|reAuthCheck|isMultifactor|身份认证|请输入用户名/i.test(text)
  )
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
  if (datas !== undefined && !isPlainRecord(datas)) {
    throw new EcardProtocolError("invalid ecard datas")
  }

  const balanceRaw = root.remining ?? datas?.KNYE
  const availRaw = root.availdate ?? datas?.KYXQ
  const statusRaw = root.cardstatusname ?? datas?.MC
  const cardNum = str(root.cardnum ?? datas?.KH ?? root.id)
  if (balanceRaw === undefined || balanceRaw === null) return null

  const months = Array.isArray(root.yearMonths)
    ? root.yearMonths.map((m) => str(m)).filter(Boolean)
    : []

  return {
    balance: parseBalance(balanceRaw),
    cardNum,
    availableDate: str(availRaw),
    cardStatusName: str(statusRaw),
    months,
  }
}

export interface EcardClient {
  fetchBalance(cas: CasSlice): Promise<EcardSessionStatus>
  reset(): void
}

export function createEcardClient(
  session: Pick<SessionService, "getSnapshot" | "createCookieJar" | "fetchWithJar">,
  timeoutMs = 30_000
): EcardClient {
  let jar: CookieJar = session.createCookieJar()
  let boundIdentity = ""
  let authorized = false
  let inflightAuth: Promise<void> | null = null
  let authorizationGeneration = 0

  function currentIdentity(): string | null {
    const snap = session.getSnapshot()
    if (!snap.username || !snap.credential || !snap.isAuthenticated) return null
    return `${snap.activeSchoolId ?? ""}:${snap.username}:${snap.credential}`
  }

  function reset(): void {
    jar = session.createCookieJar()
    authorized = false
    inflightAuth = null
  }

  function syncIdentity(id: string): void {
    if (id !== boundIdentity) {
      boundIdentity = id
      reset()
    }
  }

  function assertSameSession(targetJar: CookieJar, identity: string): void {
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
      const { redirectUrl } = await cas.acquireServiceTicket(
        `${ECARD_BASE_URL}${ECARD_SERVICE_PATH}`
      )
      assertSameSession(targetJar, identity)
      let resp: HttpResponse
      try {
        resp = await session.fetchWithJar(targetJar, {
          method: "GET",
          url: redirectUrl,
          redirect: "follow",
          timeoutMs,
        })
      } catch {
        assertSameSession(targetJar, identity)
        throw new EcardProtocolError("ecard CAS handshake failed")
      }
      assertSameSession(targetJar, identity)
      if (resp.status === 401 || resp.status === 403) {
        throw new EcardNotLoggedInError("ecard CAS handshake rejected")
      }
      if (resp.status < 200 || resp.status >= 300) {
        throw new EcardProtocolError(`ecard CAS handshake HTTP ${resp.status}`)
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
    if ((resp.status >= 300 && resp.status < 400) || resp.status === 401 || resp.status === 403) {
      throw new EcardNotLoggedInError("ecard session expired")
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new EcardProtocolError(`ecard HTTP ${resp.status}`)
    }
    if (resp.url) {
      let finalUrl: URL
      try {
        finalUrl = new URL(resp.url)
      } catch {
        throw new EcardProtocolError("invalid ecard response URL")
      }
      if (finalUrl.origin !== ECARD_BASE_URL || finalUrl.pathname !== ECARD_BALANCE_PATH) {
        throw new EcardNotLoggedInError("ecard response left the balance endpoint")
      }
    }
    const text = await resp.text()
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
    const identity = currentIdentity()
    if (identity === null) {
      throw new ProviderError(
        ProviderErrorCode.AUTH_REQUIRED,
        "请先登录后查询一卡通",
        undefined,
        401
      )
    }
    syncIdentity(identity)
    const targetJar = jar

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
      if (isProviderError(e)) throw e
      if (e instanceof EcardNotLoggedInError) {
        throw new ProviderError(ProviderErrorCode.AUTH_SESSION_EXPIRED, e.message, e, 401)
      }
      if (e instanceof EcardProtocolError) {
        throw new ProviderError(ProviderErrorCode.BACKEND_PROTOCOL_ERROR, e.message, e, 500)
      }
      throw wrapError(e)
    }
  }

  return { fetchBalance, reset }
}
