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

export interface EpaySessionStatus {
  ready: boolean
  records: EpayRecord[]
  unpaid: EpayRecord[]
}
