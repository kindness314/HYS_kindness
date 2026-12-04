import { CreditCard } from "lucide-react"
import {
  hasSlice,
  isProviderError,
  ProviderErrorCode,
  type ProviderRuntimeSnapshot,
  type QuerySnapshot,
  type SessionSnapshot,
} from "@orahako/academic-sdk"
import type { EcardSessionStatus, EcardStudentProfile } from "./types"
import type { DerivedComponentProps, ObservableSource, SlotComponent } from "@orahako/sdk"
import {
  Alert,
  AlertDescription,
  Button,
  Card,
  CardContent,
  Empty,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
  Skeleton,
} from "@orahako/ui-primitives"
import { YsuCampusCardSvg } from "./campus-card-svg"
import type { EcardDictionary } from "./dictionary"

export interface EcardPageInject {
  readonly hooks: {
    readonly session: ObservableSource<SessionSnapshot>
    readonly provider: ObservableSource<ProviderRuntimeSnapshot>
    readonly ecard: ObservableSource<QuerySnapshot<EcardSessionStatus>>
    readonly studentProfile: ObservableSource<QuerySnapshot<EcardStudentProfile>>
    readonly avatarUrl: ObservableSource<string | null>
  }
  readonly openAvatar?: () => void
}
export type EcardPageProps = DerivedComponentProps<
  Record<string, never>,
  EcardDictionary,
  undefined,
  undefined,
  EcardPageInject
>

function canQueryEcard(provider: ProviderRuntimeSnapshot, session: SessionSnapshot): boolean {
  return (
    provider.provider?.id === "ysu" &&
    hasSlice(provider.provider, "cas") &&
    provider.status === "ready" &&
    session.hasHydrated &&
    Boolean(session.username) &&
    Boolean(session.credential) &&
    session.isAuthenticated
  )
}

export function isEcardAuthError(error: Error | null): boolean {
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

export const EcardPage: SlotComponent<EcardPageProps> = (props) => {
  const { t, locale } = props
  const session = props.useSession()
  const providerSnap = props.useProvider()
  const ecardQuery = props.useEcard()
  const available = providerSnap.provider?.id === "ysu" && hasSlice(providerSnap.provider, "cas")
  const initializing =
    !session.hasHydrated ||
    (Boolean(session.username) &&
      providerSnap.status === "initializing" &&
      providerSnap.provider === null)
  const noAccount = session.hasHydrated && !session.username
  const noAuth =
    !session.isAuthenticated || !session.credential || isEcardAuthError(ecardQuery.error)
  const enabled = canQueryEcard(providerSnap, session)

  const loading = enabled && (ecardQuery.isLoading || ecardQuery.isRefreshing)
  const balance = enabled ? (ecardQuery.data?.balance ?? null) : null
  const updatedAt = enabled ? ecardQuery.updatedAt : null
  const queryError = enabled ? ecardQuery.error : null

  const errorMessage = queryError
    ? noAuth
      ? t("ecard.noAuth")
      : balance && ecardQuery.isStale ? t("ecard.refreshFailed") : t("ecard.errorGeneric")
    : null

  const handleRefresh = (): void => {
    if (enabled) {
      void ecardQuery.refresh()
    }
  }

  if (initializing) {
    return (
      <div className="flex flex-col gap-4">
        <Skeleton className="h-36 w-full" />
        <Skeleton className="h-24 w-full" />
      </div>
    )
  }

  if (noAccount || !available) {
    return (
      <div>
        <Empty>
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <CreditCard />
            </EmptyMedia>
            <EmptyTitle>
              {t(noAccount ? "ecard.noAccount" : "ecard.unsupportedProvider")}
            </EmptyTitle>
          </EmptyHeader>
        </Empty>
      </div>
    )
  }

  if (noAuth && !balance) {
    return (
      <div>
        <Empty>
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <CreditCard />
            </EmptyMedia>
            <EmptyTitle>{t("ecard.noAuth")}</EmptyTitle>
          </EmptyHeader>
          <Button variant="outline" onClick={handleRefresh} disabled={!enabled || loading}>
            {t("ecard.retry")}
          </Button>
        </Empty>
      </div>
    )
  }

  if (!balance && loading) {
    return (
      <div className="flex flex-col gap-4">
        <Skeleton className="h-36 w-full" />
        <Skeleton className="h-24 w-full" />
      </div>
    )
  }

  if (!balance) {
    return (
      <div>
        <Empty>
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <CreditCard />
            </EmptyMedia>
            <EmptyTitle>{errorMessage || t("ecard.notAvailable")}</EmptyTitle>
          </EmptyHeader>
          <Button variant="outline" onClick={handleRefresh} disabled={!enabled || loading}>
            {t("ecard.retry")}
          </Button>
        </Empty>
      </div>
    )
  }

  return (
    <div className="mx-auto flex w-full max-w-xl flex-col gap-5" data-ecard-page="">
      {(errorMessage || ecardQuery.isStale) && (
        <Alert variant={errorMessage ? "destructive" : "default"}>
          <AlertDescription>{errorMessage ?? t("widget.staleShort")}</AlertDescription>
        </Alert>
      )}

      <CampusCard
        useStudentProfile={props.useStudentProfile}
        useAvatarUrl={props.useAvatarUrl}
        openAvatar={props.openAvatar}
        fallbackStudentId={session.username || balance.cardNum}
      />

      {/* Standalone balance summary card */}
      <Card className="px-6 py-5" data-ecard-balance-card="">
        <div className="flex items-end justify-between gap-4">
          <div>
            <div className="flex items-center gap-2 text-sm text-muted-foreground">
              <CreditCard className="size-4" />
              <span>{t("ecard.balance")}</span>
            </div>
            <p className="mt-2.5 text-4xl font-bold tracking-tight tabular-nums">
              ¥{balance.balance.toFixed(2)}
              <span className="ml-2 text-base font-normal text-muted-foreground">
                {t("ecard.balanceUnit")}
              </span>
            </p>
          </div>
          {updatedAt !== null && (
            <p className="text-right text-xs text-muted-foreground">
              {t("ecard.updatedAt", {
                time: new Date(updatedAt).toLocaleString(locale === "zh" ? "zh-CN" : "en-US"),
              })}
            </p>
          )}
        </div>
      </Card>

      {/* Card details grouped list */}
      <Card className="overflow-hidden py-0" data-ecard-details-card="">
        <CardContent className="flex flex-col divide-y divide-border/50 px-5 py-1">
          <div className="flex items-center justify-between py-3.5 text-sm">
            <span className="text-muted-foreground">{t("ecard.cardNo")}</span>
            <span className="font-mono font-medium">{balance.cardNum}</span>
          </div>
          <div className="flex items-center justify-between py-3.5 text-sm">
            <span className="text-muted-foreground">{t("ecard.validUntil")}</span>
            <span className="font-medium">{balance.availableDate}</span>
          </div>
          <div className="flex items-center justify-between py-3.5 text-sm">
            <span className="text-muted-foreground">{t("ecard.cardStatus")}</span>
            <span className="font-medium">{balance.cardStatusName}</span>
          </div>
        </CardContent>
      </Card>
    </div>
  )
}

function CampusCard({
  useStudentProfile,
  useAvatarUrl,
  openAvatar,
  fallbackStudentId,
}: Pick<EcardPageProps, "useStudentProfile" | "useAvatarUrl" | "openAvatar"> & {
  readonly fallbackStudentId: string
}) {
  const student = useStudentProfile().data
  const avatarUrl = useAvatarUrl()

  return (
    <div className="mx-auto w-full max-w-[440px]" data-ecard-wallet-card="">
      <div className="overflow-hidden rounded-[18px] shadow-[0_18px_40px_-14px_rgba(24,86,153,0.32),0_3px_10px_rgba(15,23,42,0.08)] ring-1 ring-black/8 transition-transform duration-300 hover:-translate-y-0.5 dark:shadow-[0_18px_44px_-12px_rgba(0,0,0,0.65)] dark:ring-white/15">
        <YsuCampusCardSvg
          name={student?.name}
          studentId={student?.studentId || fallbackStudentId}
          department={student?.department}
          avatarUrl={avatarUrl}
          onAvatarClick={openAvatar}
        />
      </div>
    </div>
  )
}
