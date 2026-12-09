import type { Dimension } from '../types'
import type { DimensionTableStatus } from '../DimensionTablePanel'
import { useFilterColumns } from './useFilterColumns'

/** Lookup fields remain available internally; final keys and visible columns are explicit. */
export function DimensionOutputEditor({
  value,
  base,
  onChange,
}: {
  value: Dimension
  base?: string
  onChange: (definition: Dimension['definition']) => void
}) {
  const d = value.definition
  const inputs = d.grain.columns.filter((c) => !c.populationRef.memberCatalogId)
  const candidates = useFilterColumns<DimensionTableStatus['columns'][number]>(
    base ? base + '/dimensions/schema' : undefined,
    {
      ...value,
      definition: {
        ...d,
        grain: { ...d.grain, keyIds: inputs.slice(0, 1).map((c) => c.grainColumnId) },
        hiddenColumnIds: [],
        filters: null,
      },
    },
    inputs.length > 0,
  )
  const hidden = d.hiddenColumnIds ?? []
  function materializeColumn(column: DimensionTableStatus['columns'][number]) {
    let columns = d.grain.columns
    let attributes = d.populationAttributes ?? []
    if (!columns.some((c) => c.grainColumnId === column.columnId)) {
      const attribute = attributes.find((a) => a.columnId === column.columnId)
      const origin = column.lineage
      if (attribute) {
        columns = [
          ...columns,
          {
            grainColumnId: column.columnId,
            name: column.name,
            populationRef: attribute.populationRef,
          },
        ]
        attributes = attributes.filter((a) => a.columnId !== column.columnId)
      } else if (origin?.kind === 'dimensionMembers' && origin.memberCatalogId && origin.columnId) {
        columns = [
          ...columns,
          {
            grainColumnId: column.columnId,
            name: column.name,
            populationRef: {
              memberCatalogId: origin.memberCatalogId,
              memberColumnId: origin.columnId,
            },
          },
        ]
      } else return null
    }
    return { columns, attributes }
  }

  return (
    <fieldset className="meta-subsection">
      <legend>Final grain and output</legend>
      <p className="meta-hint">
        Choose the keys that identify each final row. Hide fields used only to look up attributes,
        such as Product ID and Location ID.
      </p>
      {candidates.loading && <p role="status">Loading output columns…</p>}
      {candidates.error && (
        <p role="alert" className="meta-error">
          {candidates.error}
        </p>
      )}
      <div className="dimension-columns-wrap">
        <table className="dimension-columns">
          <thead>
            <tr>
              <th>Column</th>
              <th>Grain key</th>
              <th>Expose</th>
            </tr>
          </thead>
          <tbody>
            {candidates.columns.map((column) => {
              const key = d.grain.keyIds.includes(column.columnId)
              return (
                <tr key={column.columnId}>
                  <td>{column.name}</td>
                  <td>
                    <input
                      type="checkbox"
                      aria-label={'Grain key ' + column.name}
                      checked={key}
                      onChange={(event) => {
                        const checked = event.target.checked
                        const selected = materializeColumn(column)
                        if (!selected) return
                        const { columns, attributes } = selected
                        onChange({
                          ...d,
                          grain: {
                            columns,
                            keyIds: checked
                              ? [...d.grain.keyIds, column.columnId]
                              : d.grain.keyIds.filter((id) => id !== column.columnId),
                          },
                          populationAttributes: attributes,
                          hiddenColumnIds: checked
                            ? hidden.filter((id) => id !== column.columnId)
                            : hidden,
                        })
                      }}
                    />
                  </td>
                  <td>
                    <input
                      type="checkbox"
                      aria-label={'Expose output ' + column.name}
                      checked={!hidden.includes(column.columnId)}
                      disabled={key}
                      onChange={(event) => {
                        const selected = materializeColumn(column)
                        if (!selected) return
                        onChange({
                          ...d,
                          grain: { ...d.grain, columns: selected.columns },
                          populationAttributes: selected.attributes,
                          hiddenColumnIds: event.target.checked
                            ? hidden.filter((id) => id !== column.columnId)
                            : [...hidden, column.columnId],
                        })
                      }}
                    />
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </fieldset>
  )
}
