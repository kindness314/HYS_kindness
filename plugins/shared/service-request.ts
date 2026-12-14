import {
  fetchWithCasRedirectGuard,
  handoffCasServiceTicket,
  isAllowedCasTargetUrl,
  isProviderError,
  ProviderError,
  ProviderErrorCode,
  type CasSlice,
  type SessionService,
} from "@orahako/academic-sdk"
import { headerSingle, type CookieJar, type HttpResponse } from "@orahako/sdk"

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308])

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

export async function handoffServicePage(
  cas: CasSlice,
  session: Pick<SessionService, "fetchWithJar">,
  jar: CookieJar,
  target: URL,
  timeoutMs: number,
  checkUrl: (url: URL) => void,
  authErrorLabel: string,
): Promise<{ response: HttpResponse; url: URL }> {
  const result = await handoffCasServiceTicket(
    {
      async acquireServiceTicket(requestedUrl) {
        const handoff = await cas.acquireServiceTicket(requestedUrl).catch((error: unknown) => {
          throw safeProviderError(error, authErrorLabel)
        })
        const url = serviceUrl(handoff.redirectUrl)
        const tickets = url.searchParams.getAll("ticket")
        if (
          !isAllowedCasTargetUrl(url.href, { origins: [target.origin] }) ||
          url.pathname !== target.pathname ||
          !handoff.ticket ||
          tickets.length !== 1 ||
          tickets[0] !== handoff.ticket
        ) {
          throw new ServiceRequestError("invalid CAS handoff destination")
        }
        checkUrl(url)
        return handoff
      },
    },
    checkedServiceSession(session, checkUrl),
    jar,
    {
      serviceUrl: target.href,
      timeoutMs,
      allowlist: { origins: [target.origin], pathPrefixes: [target.pathname] },
    },
  )
  return { response: result.response, url: serviceUrl(result.finalUrl) }
}

export async function fetchServicePage(
  session: Pick<SessionService, "fetchWithJar">,
  jar: CookieJar,
  initialUrl: URL,
  timeoutMs: number,
  checkUrl: (url: URL) => void,
): Promise<{ response: HttpResponse; url: URL }> {
  checkUrl(initialUrl)
  const allowlist = { origins: [initialUrl.origin], pathPrefixes: [initialUrl.pathname] }
  const result = await fetchWithCasRedirectGuard(
    checkedServiceSession(session, checkUrl),
    jar,
    { method: "GET", url: initialUrl.href, timeoutMs },
    { allowlist },
  )
  return { response: result.response, url: serviceUrl(result.finalUrl) }
}

function checkedServiceSession(
  session: Pick<SessionService, "fetchWithJar">,
  checkUrl: (url: URL) => void,
): Pick<SessionService, "fetchWithJar"> {
  return {
    async fetchWithJar(jar, request) {
      const url = serviceUrl(request.url)
      checkUrl(url)
      url.hash = ""
      let response: HttpResponse
      try {
        response = await session.fetchWithJar(jar, { ...request, url: url.href, proxyTargetInHeader: true })
      } catch {
        throw new ServiceRequestError("service request failed")
      }

      const finalUrl = response.url ? serviceUrl(response.url, url) : url
      checkUrl(finalUrl)
      if (REDIRECT_STATUSES.has(response.status)) {
        const location = headerSingle(response.headers, "location")
        if (!location?.trim()) throw new ServiceRequestError("service redirect is missing its destination")
        const destination = serviceUrl(location, finalUrl)
        checkUrl(destination)
        // Give the SDK the same validated Location used by the service checks.
        return { ...response, url: finalUrl.href, headers: { location: destination.href } }
      }
      return { ...response, url: finalUrl.href }
    },
  }
}

export async function readResponseText(response: HttpResponse): Promise<string> {
  try {
    return await response.text()
  } catch {
    throw new ServiceRequestError("service response could not be read")
  }
}
