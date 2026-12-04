export interface EcardBalance {
  balance: number
  cardNum: string
  availableDate: string
  cardStatusName: string
  months: string[]
}

export interface EcardSessionStatus {
  ready: boolean
  balance: EcardBalance | null
}

export interface EcardStudentProfile {
  readonly name?: string
  readonly studentId?: string
  readonly department?: string
}
