import { AgentPickerModelRow } from './AgentPickerModelRow'
import { AgentPickerLegacyModelsToggle } from './AgentPickerLegacyModelsToggle'
import type { agentLaunchSetupModelRows } from './agent-launch-setup-option-rows'
import { useModelRowPrices } from './model-prices/use-model-row-prices'

/** The agent's own model rows, then its legacy rows above their toggle. */
export function AgentLaunchSetupModelList({
  modelRows,
  currentModel,
  searchingList,
  browsing,
  modelInArguments,
  modelDisabled,
  disabled,
  legacyExpanded,
  onToggleLegacy,
  onPickModel
}: {
  modelRows: ReturnType<typeof agentLaunchSetupModelRows>
  currentModel: string | undefined
  /** A typed query, under which legacy rows are tagged. */
  searchingList: boolean
  browsing: boolean
  modelInArguments: boolean
  modelDisabled: boolean | undefined
  disabled: boolean | undefined
  legacyExpanded: boolean
  onToggleLegacy: () => void
  onPickModel: (model: string) => void
}) {
  const priced = useModelRowPrices(modelRows.rows, modelRows.legacyRows, (model) => model)
  const renderModelRow = (model: (typeof modelRows.rows)[number]) => {
    const current =
      !browsing && (model.unlisted || (currentModel === model.id && !modelInArguments))
    return (
      <AgentPickerModelRow
        key={model.id}
        value={model.id}
        label={model.label}
        detail={modelRows.details.get(model.id)}
        price={priced.priceOf(model)}
        legacy={Boolean(searchingList && model.legacy)}
        current={current}
        disabled={modelDisabled}
        onSelect={() => (!browsing && model.unlisted) || onPickModel(model.id)}
      />
    )
  }
  // One keyed array, so a row moving between sections keeps its highlight.
  return [
    ...priced.rows.map(renderModelRow),
    ...priced.legacyRows.map(renderModelRow),
    <AgentPickerLegacyModelsToggle
      key="legacy-toggle"
      total={modelRows.legacyCount}
      expanded={legacyExpanded}
      disabled={disabled}
      selection="palette"
      onToggle={onToggleLegacy}
    />
  ]
}
