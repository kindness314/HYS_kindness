export interface EcardBalance {
  balance: number
  cardNumberEnding: string
  availableDate: string
  cardStatusName: string
}

export interface EcardSessionStatus {
  ready: boolean
  balance: EcardBalance | null
}
