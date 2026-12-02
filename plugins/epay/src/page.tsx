import { useMemo } from "react"
import { RefreshCw, Wallet } from "lucide-react"
import {
  hasSlice,
  isProviderError,
  ProviderErrorCode,
  type ProviderRuntimeSnapshot,
  type QuerySnapshot,
  type SessionSnapshot,
} from "@orahako/academic-sdk"
import { mergeEpayRecords } from "./client"
import type { EpayRecord, EpayRecordStatus, EpaySessionStatus } from "./types"
import {
  isRouteActive,
  type DerivedComponentProps,
  type ObservableSource,
  type RouteLocation,
  type SlotComponent,
} from "@orahako/sdk"
import {
  Alert,
  AlertDescription,
  Badge,
  Button,
  cn,
  Empty,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
  GroupedList,
  SettingsSection,
  Skeleton,
} from "@orahako/ui-primitives"
import type { EpayDictionary } from "./dictionary"

export interface EpayPageInject {
  readonly hooks: {
    readonly session: ObservableSource<SessionSnapshot>
    readonly provider: ObservableSource<ProviderRuntimeSnapshot>
    readonly epay: ObservableSource<QuerySnapshot<EpaySessionStatus>>
  }
  readonly getRecordStatus: (record: EpayRecord) => EpayRecordStatus
}

export type EpayPageProps = DerivedComponentProps<
  Record<string, never>,
  EpayDictionary,
  undefined,
  undefined,
  EpayPageInject
>

export interface EpayHeaderActionsInject {
  readonly hooks: EpayPageInject["hooks"] & {
    readonly location: ObservableSource<RouteLocation>
  }
  readonly pluginId: string
}

type EpayHeaderActionsProps = DerivedComponentProps<
  Record<string, never>,
  EpayDictionary,
  undefined,
  undefined,
  EpayHeaderActionsInject
>

function canQueryEpay(provider: ProviderRuntimeSnapshot, session: SessionSnapshot): boolean {
  return (
    provider.status === "ready" &&
    provider.provider?.id === "ysu" &&
    hasSlice(provider.provider, "cas") &&
    session.hasHydrated &&
    Boolean(session.username) &&
    Boolean(session.credential) &&
    session.isAuthenticated
  )
}

export const EpayHeaderActions: SlotComponent<EpayHeaderActionsProps> = (props) => {
  const location = props.useLocation()
  const onPage = isRouteActive(location, "kindness-epay", props.pluginId)
  return onPage ? <EpayHeaderRefresh {...props} /> : null
}

function EpayHeaderRefresh({ t, useSession, useProvider, useEpay }: EpayHeaderActionsProps) {
  const session = useSession()
  const provider = useProvider()
  const query = useEpay()
  const canQuery = canQueryEpay(provider, session)
  const loading = canQuery && (query.isLoading || query.isRefreshing)

  return (
    <Button
      type="button"
      variant="ghost"
      size="icon-sm"
      className="md:hidden"
      onClick={() => {
        if (canQuery) void query.refresh()
      }}
      disabled={loading}
      aria-label={t("epay.refresh")}
    >
      <RefreshCw className={cn("size-4", loading && "animate-spin")} />
    </Button>
  )
}

function isAuthError(error: Error | null): boolean {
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

function feeSectionTitle(label: string, count: string) {
  return (
    <span className="text-sm font-semibold text-foreground">
      {label}<span className="font-normal text-muted-foreground"> · {count}</span>
    </span>
  )
}

export const EpayPage: SlotComponent<EpayPageProps> = (props) => {
  const { t, getRecordStatus } = props
  const session = props.useSession()
  const providerSnap = props.useProvider()
  const epayQuery = props.useEpay()

  const isReady = providerSnap.status === "ready"
  const canQuery = canQueryEpay(providerSnap, session)

  const updatedAt = canQuery && epayQuery.updatedAt !== null ? new Date(epayQuery.updatedAt) : null
  const loading = canQuery && (epayQuery.isLoading || epayQuery.isRefreshing)
  const queryError = canQuery ? epayQuery.error : null
  const revoked = queryError && "code" in queryError && queryError.code === ProviderErrorCode.AUTH_REQUIRED
  const snapshotData = canQuery && !revoked ? epayQuery.data : null
  const data = snapshotData?.pending && snapshotData.history ? snapshotData : null
  const pending = data?.pending.data
  const history = data?.history.data

  const noAuth =
    isAuthError(queryError) ||
    (session.hasHydrated &&
      Boolean(session.username) &&
      (!session.credential || !session.isAuthenticated))

  const errorMessage = queryError
    ? noAuth
      ? t("epay.ssoUnavailable")
      : t("epay.loadFailed", { message: t("epay.errorGeneric") })
    : null

  const handleRefresh = (): void => {
    if (canQuery) {
      void epayQuery.refresh()
    }
  }

  const paid = useMemo(() => {
    const records = pending && history
      ? mergeEpayRecords(pending.records, history.records)
      : history?.records ?? pending?.records
    return records?.filter((record) => getRecordStatus(record) === "paid") ?? []
  }, [pending, history, getRecordStatus])

  const empty = pending?.records.length === 0 && history?.complete && history.records.length === 0
  const unpaid = pending?.unpaid
  const unpaidTotal = (unpaid?.reduce((sum, record) => sum + Math.round(record.amountN * 100), 0) ?? 0) / 100
  const pendingError = data?.pending.error
  const historyError = data?.history.error
  const historyIncomplete = history?.complete === false

  if (session.hasHydrated && !session.username) {
    return (
      <div>
        <Empty>
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <Wallet />
            </EmptyMedia>
            <EmptyTitle>{t("epay.noAccount")}</EmptyTitle>
          </EmptyHeader>
        </Empty>
      </div>
    )
  }

  if (noAuth && !data) {
    return (
      <div>
        <Empty>
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <Wallet />
            </EmptyMedia>
            <EmptyTitle>{t("epay.ssoUnavailable")}</EmptyTitle>
          </EmptyHeader>
          <Button variant="outline" onClick={handleRefresh} disabled={!canQuery || loading}>
            {t("epay.retry")}
          </Button>
        </Empty>
      </div>
    )
  }

  if (!session.hasHydrated || !isReady || (!data && loading)) {
    return (
      <div className="flex flex-col gap-4">
        <Skeleton className="h-24 w-full" />
        <Skeleton className="h-40 w-full" />
        <Skeleton className="h-28 w-full" />
      </div>
    )
  }

  if (!data) {
    return (
      <div>
        <Empty>
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <Wallet />
            </EmptyMedia>
            <EmptyTitle>{errorMessage || t("epay.errorGeneric")}</EmptyTitle>
          </EmptyHeader>
          <Button variant="outline" onClick={handleRefresh} disabled={!canQuery || loading}>
            {t("epay.retry")}
          </Button>
        </Empty>
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-5" data-epay-page="">
      <div className="hidden items-center justify-end gap-3 sm:flex">
        {updatedAt ? (
          <span className="text-xs text-muted-foreground">
            {t("epay.updatedAt", {
              time: updatedAt.toLocaleTimeString([], {
                hour: "2-digit",
                minute: "2-digit",
              }),
            })}
          </span>
        ) : null}
        <Button
          variant="outline"
          size="sm"
          className="hidden md:inline-flex"
          onClick={handleRefresh}
          disabled={loading}
          aria-label={t("epay.refresh")}
        >
          <RefreshCw className={cn("size-4", loading && "animate-spin")} />
          {t("epay.refresh")}
        </Button>
      </div>

      {errorMessage && (
        <Alert variant="destructive">
          <AlertDescription>{errorMessage}</AlertDescription>
        </Alert>
      )}

      {pendingError ? (
        <SettingsSection title={t("epay.unpaidTitle")}>
          <Alert variant="destructive">
            <AlertDescription>
              {t(isAuthError(pendingError) ? "epay.ssoUnavailable" : "epay.pendingUnavailable")}
            </AlertDescription>
          </Alert>
        </SettingsSection>
      ) : unpaid?.length ? (
        <SettingsSection title={feeSectionTitle(t("epay.unpaidTitle"), t("epay.recordCount", { count: unpaid.length }))}>
          <GroupedList inset="edge">
            {unpaid.map((item, idx) => (
              <div key={`${item.id}-${idx}`} className="flex items-baseline justify-between gap-3 px-4 py-3.5">
                <div className="min-w-0 flex-1">
                  <p className="text-[15px] font-medium break-words text-foreground">{item.payName}</p>
                  <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                    <Badge variant="destructive">{t("epay.statusUnpaid")}</Badge>
                    {item.chargeYear}
                  </div>
                </div>
                <span className="shrink-0 text-right text-sm font-semibold whitespace-nowrap text-destructive tabular-nums">
                  ¥{item.amountN.toFixed(2)}
                </span>
              </div>
            ))}
            <div className="flex items-center justify-between px-4 py-3">
              <span className="text-sm text-muted-foreground">{t("epay.unpaidTotal")}</span>
              <span className="text-base font-bold text-destructive tabular-nums">¥{unpaidTotal.toFixed(2)}</span>
            </div>
          </GroupedList>
        </SettingsSection>
      ) : pending && !empty ? (
        <p className="px-1 text-sm font-medium text-foreground">{t("epay.allPaid")}</p>
      ) : null}

      {(paid.length > 0 || historyError || historyIncomplete) && (
        <SettingsSection title={history?.complete && paid.length > 0
          ? feeSectionTitle(t("epay.paidTitle"), t("epay.recordCount", { count: paid.length }))
          : t("epay.paidTitle")}>
          {historyError ? (
            <Alert variant="destructive">
              <AlertDescription>
                {t(isAuthError(historyError) ? "epay.ssoUnavailable" : "epay.historyUnavailable")}
              </AlertDescription>
            </Alert>
          ) : historyIncomplete ? (
            <Alert>
              <AlertDescription>{t("epay.historyIncomplete")}</AlertDescription>
            </Alert>
          ) : null}
          {paid.length > 0 && <GroupedList inset="edge">
            {paid.map((item, idx) => (
              <div
                key={`${item.id}-${idx}`}
                className="flex items-baseline justify-between gap-3 px-4 py-3.5"
              >
                <p className="min-w-0 flex-1 text-[15px] break-words text-foreground">{item.payName}</p>
                <span className="shrink-0 text-right text-sm whitespace-nowrap text-foreground tabular-nums">
                  ¥{item.amountN.toFixed(2)}
                </span>
              </div>
            ))}
          </GroupedList>}
        </SettingsSection>
      )}

      {empty && (
        <Empty>
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <Wallet />
            </EmptyMedia>
            <EmptyTitle>{t("epay.empty")}</EmptyTitle>
          </EmptyHeader>
        </Empty>
      )}
    </div>
  )
}
