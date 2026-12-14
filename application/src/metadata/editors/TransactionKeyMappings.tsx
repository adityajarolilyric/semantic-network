import { useEffect, useState } from 'react'
import { Plus, X } from 'lucide-react'
import type { Dimension, SourceColumn, Transaction } from '../types'
import { Select } from './Fields'

type Mapping = Transaction['definition']['keyMappings'][number]

/** Show matched pairs, rather than a form row for every available source field. */
export function TransactionKeyMappings({
  level,
  columns,
  mappings,
  onChange,
}: {
  level: Dimension
  columns: SourceColumn[]
  mappings: Mapping[]
  onChange: (mappings: Mapping[], changedKeys: string[]) => void
}) {
  const [visibleKeys, setVisibleKeys] = useState(
    () => new Set(mappings.filter((m) => m.sourceColumnId).map((m) => m.grainColumnId)),
  )
  const signature = JSON.stringify(mappings.map((m) => [m.grainColumnId, m.sourceColumnId]))
  useEffect(() => {
    setVisibleKeys((current) => {
      const next = new Set(current)
      for (const mapping of mappings) if (mapping.sourceColumnId) next.add(mapping.grainColumnId)
      return next.size === current.size ? current : next
    })
  }, [signature])
  const keys = level.definition.grain.keyIds
  const name = (key: string) =>
    level.definition.grain.columns.find((column) => column.grainColumnId === key)?.name ?? key
  const rows = mappings.filter(
    (mapping) => mapping.sourceColumnId || visibleKeys.has(mapping.grainColumnId),
  )
  const remaining = keys.filter((key) => !rows.some((row) => row.grainColumnId === key))
  const missing = keys.filter(
    (key) => !mappings.some((m) => m.grainColumnId === key && m.sourceColumnId),
  )
  return (
    <div className="compact-key-mappings">
      {!!rows.length && (
        <div className="compact-key-mapping-labels" aria-hidden="true">
          <span>Source field</span>
          <span>{level.name} field</span>
          <span />
        </div>
      )}
      {rows.map((mapping, index) => (
        <div className="compact-key-mapping-row" key={mapping.grainColumnId}>
          <Select
            label={level.name + '.' + name(mapping.grainColumnId)}
            value={mapping.sourceColumnId}
            items={[
              ...(mapping.sourceColumnId &&
              !columns.some((c) => c.columnId === mapping.sourceColumnId)
                ? [{ value: mapping.sourceColumnId, label: 'Unavailable saved field' }]
                : []),
              ...columns
                .filter(
                  (column) =>
                    column.columnId === mapping.sourceColumnId ||
                    !mappings.some(
                      (other) =>
                        other.grainColumnId !== mapping.grainColumnId &&
                        other.sourceColumnId === column.columnId,
                    ),
                )
                .map((column) => ({ value: column.columnId, label: column.name })),
            ]}
            onChange={(sourceColumnId) =>
              onChange(
                mappings.map((row) =>
                  row.grainColumnId === mapping.grainColumnId ? { ...row, sourceColumnId } : row,
                ),
                [mapping.grainColumnId],
              )
            }
          />
          <Select
            label={'Dimension field for mapping ' + (index + 1)}
            value={mapping.grainColumnId}
            items={keys
              .filter(
                (key) =>
                  key === mapping.grainColumnId || !rows.some((row) => row.grainColumnId === key),
              )
              .map((key) => ({ value: key, label: name(key) }))}
            onChange={(key) => {
              if (!key || key === mapping.grainColumnId) return
              const nextVisible = new Set(visibleKeys)
              nextVisible.delete(mapping.grainColumnId)
              nextVisible.add(key)
              setVisibleKeys(nextVisible)
              onChange(
                mappings.map((row) =>
                  row.grainColumnId === mapping.grainColumnId
                    ? { ...row, sourceColumnId: '' }
                    : row.grainColumnId === key
                      ? { ...row, sourceColumnId: mapping.sourceColumnId }
                      : row,
                ),
                [mapping.grainColumnId, key],
              )
            }}
          />
          <button
            type="button"
            className="text-button compact-key-remove"
            aria-label={'Remove mapping for ' + name(mapping.grainColumnId)}
            onClick={() => {
              setVisibleKeys(
                (current) => new Set([...current].filter((key) => key !== mapping.grainColumnId)),
              )
              onChange(
                mappings.map((row) =>
                  row.grainColumnId === mapping.grainColumnId
                    ? { ...row, sourceColumnId: '' }
                    : row,
                ),
                [mapping.grainColumnId],
              )
            }}
          >
            <X size={15} />
          </button>
        </div>
      ))}
      <button
        type="button"
        className="text-button compact-key-add"
        disabled={!remaining.length}
        onClick={() => {
          const key = remaining[0]
          if (!key) return
          setVisibleKeys((current) => new Set([...current, key]))
          if (!mappings.some((row) => row.grainColumnId === key))
            onChange([...mappings, { grainColumnId: key, sourceColumnId: '' }], [key])
        }}
      >
        <Plus size={14} /> Add mapping
      </button>
      {!!missing.length && (
        <p className="meta-hint" role="status">
          Unmapped keys: {missing.map(name).join(', ')}
        </p>
      )}
    </div>
  )
}
