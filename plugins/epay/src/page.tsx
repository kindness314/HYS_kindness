import { useMemo } from "react"
import { Wallet } from "lucide-react"
import {
  ProviderErrorCode,
  type ProviderRuntimeSnapshot,
  type QuerySnapshot,
  type SessionSnapshot,
} from "@orahako/academic-sdk"
import { canQueryYsuCas, isAuthError } from "../../shared/ysu-cas"
import { mergeEpayRecords } from "./client"
import type { EpayRecord, EpayRecordStatus, EpaySessionStatus } from "./types"
import type { DerivedComponentProps, ObservableSource, SlotComponent } from "@orahako/sdk"
import {
  Alert,
  AlertDescription,
  Badge,
  Button,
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

function feeSectionTitle(label: string, count: string) {
  return (
    <span className="text-sm font-semibold text-foreground">
      {label}<span className="font-normal text-muted-foreground"> · {count}</span>
    </span>
  )
}

function amountInCents(amount: number): number {
  return Math.round(amount * 100)
}

function formatFeeAmount(amount: number): string {
  const rounded = Number.isInteger(amount) ? amount : amountInCents(amount) / 100
  return rounded.toFixed(2)
}

export const EpayPage: SlotComponent<EpayPageProps> = (props) => {
  const { t, getRecordStatus } = props
  const session = props.useSession()
  const providerSnap = props.useProvider()
  const epayQuery = props.useEpay()

  const providerUnavailable = providerSnap.status === "unavailable" || providerSnap.status === "error"
  const canQuery = canQueryYsuCas(providerSnap, session)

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
      (!session.credential || !session.isAuthenticated || session.sessionExpired))

  const errorMessage = queryError
    ? noAuth
      ? t("epay.ssoUnavailable")
      : t("epay.loadFailed", { message: t("epay.errorGeneric") })
    : null

  const handleRefresh = (): void => {
    if (canQuery) {
      void Promise.resolve(epayQuery.refresh()).catch(() => {})
    }
  }

  const paid = useMemo(() => {
    const conflicts = history?.conflictingIds && new Set(history.conflictingIds)
    const isConfirmedPaid = (record: EpayRecord) => getRecordStatus(record) === "paid" && !conflicts?.has(record.id)
    return mergeEpayRecords(isConfirmedPaid, pending?.records ?? [], history?.records ?? [])
  }, [pending, history, getRecordStatus])

  const empty = pending?.records.length === 0 && history?.complete && history.records.length === 0
  const unpaid = pending?.unpaid
  const unpaidTotal = (unpaid?.reduce((sum, record) => sum + amountInCents(record.amountN), 0) ?? 0) / 100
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

  if (!session.hasHydrated || providerSnap.status === "initializing" || (!data && loading)) {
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
            <EmptyTitle>{providerUnavailable ? t("epay.providerUnavailable") : !canQuery ? t("epay.unsupported") : errorMessage || t("epay.errorGeneric")}</EmptyTitle>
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
      {updatedAt && (
        <div className="flex justify-end">
          <span className="text-xs text-muted-foreground">
            {t("epay.updatedAt", {
              time: updatedAt.toLocaleTimeString([], {
                hour: "2-digit",
                minute: "2-digit",
              }),
            })}
          </span>
        </div>
      )}

      {(errorMessage || epayQuery.isStale) && (
        <Alert variant={errorMessage ? "destructive" : "default"}>
          <AlertDescription>{[errorMessage, t("epay.staleData")].filter(Boolean).join(" ")}</AlertDescription>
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
            {unpaid.map((item) => (
              <div key={item.id} className="flex items-baseline justify-between gap-3 px-4 py-3.5">
                <div className="min-w-0 flex-1">
                  <p className="text-[15px] font-medium break-words text-foreground">{item.payName}</p>
                  <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                    <Badge variant="destructive">{t("epay.statusUnpaid")}</Badge>
                    {item.chargeYear}
                  </div>
                </div>
                <span className="shrink-0 text-right text-sm font-semibold whitespace-nowrap text-destructive tabular-nums">
                  ¥{formatFeeAmount(item.amountN)}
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
            {paid.map((item) => {
              const paidDate = item.overTime.trim().slice(0, 10)
              const meta = [item.chargeYear.trim(), paidDate].filter(Boolean).join(" · ")
              return (
                <div
                  key={item.id}
                  className="flex items-baseline justify-between gap-3 px-4 py-3.5"
                >
                  <div className="min-w-0 flex-1">
                    <p className="text-[15px] break-words text-foreground">{item.payName}</p>
                    {meta && <p className="mt-0.5 text-xs text-muted-foreground tabular-nums">{meta}</p>}
                  </div>
                  <span className="shrink-0 text-right text-sm whitespace-nowrap text-foreground tabular-nums">
                    ¥{formatFeeAmount(item.amountN)}
                  </span>
                </div>
              )
            })}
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
