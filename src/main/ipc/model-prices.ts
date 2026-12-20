import { ipcMain } from 'electron'
import type { ModelPriceQuery } from '../../shared/usage-model-price'
import { listOpenRouterModelPrices } from '../usage-pricing/model-price-list'

export function registerModelPriceHandlers(): void {
  ipcMain.removeHandler('modelPrices:openRouter')
  ipcMain.handle('modelPrices:openRouter', (_event, queries: ModelPriceQuery[]) =>
    listOpenRouterModelPrices(queries)
  )
}
