import { Wallet2 } from "lucide-react"
import { hasSlice, type ProviderRuntimeSnapshot } from "@orahako/academic-sdk"
import type { DerivedComponentProps, ObservableSource, SlotComponent } from "@orahako/sdk"
import { GroupedList, GroupedListIcon, SettingsSection, Switch } from "@orahako/ui-primitives"
import type { EpayDictionary } from "./dictionary"
import type { EpaySettingsStoreInstance } from "./store"

export interface EpayNotificationSettingsInject {
  readonly hooks: {
    readonly provider: ObservableSource<ProviderRuntimeSnapshot>
    readonly settingsHydrated: ObservableSource<boolean>
  }
  readonly retryHydration?: () => void
}

export type EpayNotificationSettingsProps = DerivedComponentProps<
  Record<string, never>,
  EpayDictionary,
  undefined,
  EpaySettingsStoreInstance,
  EpayNotificationSettingsInject
>

export const EpayNotificationSettings: SlotComponent<EpayNotificationSettingsProps> = (props) => {
  const { t, useStore, actions } = props
  const providerSnap = props.useProvider()
  const hydrated = props.useSettingsHydrated()
  const snapshot = useStore((s) => s)
  const notifyEnabled = snapshot.notifyEnabled
  const failedChoice = snapshot.failedNotifyEnabled

  if ((!hydrated && !snapshot.hydrationFailed) || providerSnap.provider?.id !== "ysu" || !hasSlice(providerSnap.provider, "cas")) {
    return null
  }

  return (
    <SettingsSection title={t("settings.epayReminderTitle")} data-epay-reminder-settings="">
      <GroupedList inset="icon">
        <div className="flex items-center gap-3 px-4 py-3">
          <GroupedListIcon>
            <Wallet2 className="size-4" />
          </GroupedListIcon>
          <div className="flex min-w-0 flex-1 flex-col">
            <span className="text-[15px] md:text-sm">{t("epay.remindLabel")}</span>
            <span className="text-xs text-muted-foreground">{t("epay.remindDesc")}</span>
          </div>
          {(failedChoice !== undefined || snapshot.hydrationFailed) && (
            <div className="flex flex-col items-end gap-1 text-xs text-destructive">
              <span role="alert">{t(snapshot.hydrationFailed ? "epay.remindReadFailed" : "epay.remindSaveFailed")}</span>
              <button type="button" className="underline" onClick={() => {
                if (snapshot.hydrationFailed) props.retryHydration?.()
                else if (failedChoice !== undefined) void actions.setNotifyEnabled(failedChoice)
              }}>
                {t("epay.retry")}
              </button>
            </div>
          )}
          <Switch
            aria-label={t("epay.remindLabel")}
            checked={notifyEnabled}
            disabled={!hydrated || snapshot.saving}
            onCheckedChange={actions.setNotifyEnabled}
          />
        </div>
      </GroupedList>
    </SettingsSection>
  )
}
