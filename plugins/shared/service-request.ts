import { isProviderError, ProviderError, ProviderErrorCode, type CasServiceTicket } from "@orahako/academic-sdk"
import { headerSingle, type HttpRequest, type HttpResponse } from "@orahako/sdk"

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308])
const MAX_REDIRECTS = 5

export class ServiceRequestError extends Error {}

export function safeProviderError(error: unknown, message: string): ProviderError {
  return isProviderError(error)
    ? new ProviderError(error.code, message, undefined, error.status)
    : new ProviderError(ProviderErrorCode.UNKNOWN, message)
}

export function serviceUrl(value: string, base?: URL): URL {
  let url: URL
  try {
    url = new URL(value, base)
  } catch {
    throw new ServiceRequestError("invalid service URL")
  }
  if (url.protocol !== "https:" || url.username || url.password) {
    throw new ServiceRequestError("invalid service URL")
  }
  return url
}
export function ticketHandoff(target: CasServiceTicket, origin: string, path: string): URL {
  const url = serviceUrl(target.redirectUrl)
  const tickets = url.searchParams.getAll("ticket")
  if (url.origin !== origin || url.pathname !== path || !target.ticket ||
      tickets.length !== 1 || tickets[0] !== target.ticket) {
    throw new ServiceRequestError("invalid CAS handoff destination")
  }
  return url
}

export async function fetchServicePage(
  fetch: (request: HttpRequest) => Promise<HttpResponse>,
  initialUrl: URL,
  timeoutMs: number,
  checkUrl: (url: URL) => void,
): Promise<{ response: HttpResponse; url: URL }> {
  let url = new URL(initialUrl.href)
  for (let hop = 0; ; hop++) {
    checkUrl(url)
    url.hash = ""
    let response: HttpResponse
    try {
      response = await fetch({ method: "GET", url: url.href, redirect: "manual", timeoutMs, proxyTargetInHeader: true })
    } catch {
      throw new ServiceRequestError("service request failed")
    }
    const finalUrl = response.url ? serviceUrl(response.url, url) : url
    checkUrl(finalUrl)
    if (!REDIRECT_STATUSES.has(response.status)) return { response, url: finalUrl }

    const location = headerSingle(response.headers, "location")
    if (!location) throw new ServiceRequestError("service redirect is missing its destination")
    url = serviceUrl(location, finalUrl)
    checkUrl(url)
    if (hop >= MAX_REDIRECTS) throw new ServiceRequestError("service redirect limit exceeded")
  }
}

export async function readResponseText(response: HttpResponse): Promise<string> {
  try {
    return await response.text()
  } catch {
    throw new ServiceRequestError("service response could not be read")
  }
}
