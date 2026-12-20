import { ipcRenderer } from 'electron'
import type { ModelPrice, ModelPriceQuery } from '../../../shared/usage-model-price'

export const modelPricesApi = {
  openRouter: (queries: ModelPriceQuery[]): Promise<Record<string, ModelPrice | null>> =>
    ipcRenderer.invoke('modelPrices:openRouter', queries)
}
