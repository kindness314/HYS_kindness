export interface EpayRecord {
  id: string
  payName: string
  chargeYear: string
  currencyTypeShow: string
  amountN: number
  amount: string
  payAmount: string
  refundAmount: string
  status: string
  expired: string
  startTime: string
  overTime: string
}

export type EpayRecordStatus = "paid" | "unpaid" | "closed" | "expired" | "unknown"

export interface EpayPending {
  records: EpayRecord[]
  unpaid: EpayRecord[]
}

export interface EpayHistory {
  records: EpayRecord[]
  complete: boolean
  conflictingIds?: string[]
}

export type EpaySection<T> = { data: T; error: null } | { data: null; error: Error }

export interface EpaySessionStatus {
  pending: EpaySection<EpayPending>
  history: EpaySection<EpayHistory>
}
