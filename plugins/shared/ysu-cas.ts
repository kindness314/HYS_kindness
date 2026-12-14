import {
  hasSlice,
  isProviderError,
  ProviderErrorCode,
  type ProviderRuntimeSnapshot,
  type SessionSnapshot,
} from "@orahako/academic-sdk"

export function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

export function quoteLooseJsonKeys(input: string, maxLength: number): string {
  if (typeof input !== "string" || input.length > maxLength) {
    throw new Error("parseLooseJson: input too large or not a string")
  }
  return input.replace(
    /"(?:[^"\\]|\\[\s\S])*"|([{\[,]\s*)([A-Za-z_$][\w$]*)(\s*:)/g,
    (token, prefix: string | undefined, key: string, colon: string) =>
      prefix === undefined ? token : `${prefix}"${key}"${colon}`,
  )
}

export function canQueryYsuCas(
  provider: ProviderRuntimeSnapshot,
  session: SessionSnapshot,
  requireReady = true,
): boolean {
  return (
    (!requireReady || provider.status === "ready") &&
    provider.provider?.id === "ysu" &&
    hasSlice(provider.provider, "cas") &&
    session.hasHydrated &&
    Boolean(session.username) &&
    Boolean(session.credential) &&
    session.isAuthenticated &&
    !session.sessionExpired
  )
}

export function isAuthError(error: Error | null): boolean {
  if (!error) return false
  if (isProviderError(error)) {
    return (
      error.code === ProviderErrorCode.AUTH_REQUIRED ||
      error.code === ProviderErrorCode.AUTH_SESSION_EXPIRED
    )
  }
  return (
    "code" in error &&
    (error.code === ProviderErrorCode.AUTH_REQUIRED ||
      error.code === ProviderErrorCode.AUTH_SESSION_EXPIRED)
  )
}
