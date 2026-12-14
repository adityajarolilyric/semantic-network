import { useEffect, useRef, useState } from 'react'
import { Plus, X } from 'lucide-react'
import type { Dimension, GrainResolution, SourceColumn } from '../types'
import { Check, Select } from './Fields'
import {
  optionForPair,
  pairOptions,
  replacePair,
  resolutionPairs,
  suggestResolutionMappings,
  type MatchingTarget,
} from './resolutionMappings'

export function ResolutionMappingPairs({
  value,
  onChange,
  columns,
  level,
  targets,
  loading,
  suggestMappings,
}: {
  value: GrainResolution
  onChange: (value: GrainResolution) => void
  columns: SourceColumn[]
  level: Dimension
  targets: MatchingTarget[]
  loading: boolean
  suggestMappings: boolean
}) {
  const blocked = useRef(new Set<string>())
  const pairs = resolutionPairs(value)
  const [rowOrder, setRowOrder] = useState(() => pairs.map((pair) => pair.id))
  const pairSignature = JSON.stringify(pairs.map((pair) => pair.id))
  useEffect(() => {
    const ids = pairs.map((pair) => pair.id)
    setRowOrder((current) => [
      ...current.filter((id) => ids.includes(id)),
      ...ids.filter((id) => !current.includes(id)),
    ])
  }, [pairSignature])
  const displayPairs = [...pairs].sort((left, right) => {
    const rank = (id: string) =>
      rowOrder.includes(id) ? rowOrder.indexOf(id) : Number.MAX_SAFE_INTEGER
    return rank(left.id) - rank(right.id)
  })
  const options = pairOptions(level, targets, pairs)
  const signature = JSON.stringify(columns.map((column) => [column.columnId, column.name]))
  useEffect(() => {
    if (loading || !suggestMappings) return
    const next = suggestResolutionMappings(level, value, columns, targets, blocked.current)
    if (next !== value) onChange(next)
  }, [signature, targets, loading, suggestMappings])
  const reserved = new Set([...value.values.map((v) => v.sourceColumnId), ...value.orderColumnIds])
  const usedTargets = new Set(pairs.map((pair) => optionForPair(pair, options, targets)?.id))
  const usedSources = new Set(pairs.map((pair) => pair.source))
  const keyName = (key: string) =>
    level.definition.grain.columns.find((column) => column.grainColumnId === key)?.name ?? key
  return (
    <div className="compact-resolution-mappings">
      <div className="compact-key-mappings">
        {!!pairs.length && (
          <div className="compact-key-mapping-labels" aria-hidden="true">
            <span>Source field</span>
            <span>{level.name} field</span>
            <span />
          </div>
        )}
        {displayPairs.map((pair, index) => {
          const option = optionForPair(pair, options, targets)
          return (
            <div className="compact-key-mapping-row" key={pair.id}>
              <Select
                label={'Source field for mapping ' + (index + 1)}
                value={pair.source}
                disabled={loading}
                items={[
                  ...(pair.source && !columns.some((c) => c.columnId === pair.source)
                    ? [{ value: pair.source, label: 'Unavailable saved field' }]
                    : []),
                  ...columns
                    .filter(
                      (column) =>
                        column.columnId === pair.source ||
                        (!usedSources.has(column.columnId) && !reserved.has(column.columnId)),
                    )
                    .map((column) => ({ value: column.columnId, label: column.name })),
                ]}
                onChange={(source) => {
                  if (option) blocked.current.add(option.id)
                  onChange(replacePair(value, pair, source, option))
                }}
              />
              <Select
                label={'Dimension field for mapping ' + (index + 1)}
                value={option?.id ?? ''}
                disabled={loading}
                items={options
                  .filter(
                    (candidate) => candidate.id === option?.id || !usedTargets.has(candidate.id),
                  )
                  .map((candidate) => ({ value: candidate.id, label: candidate.name }))}
                onChange={(id) => {
                  if (option) blocked.current.add(option.id)
                  if (id) blocked.current.add(id)
                  onChange(
                    replacePair(
                      value,
                      id ? pair : { ...pair, target: null },
                      pair.source,
                      options.find((candidate) => candidate.id === id),
                    ),
                  )
                }}
              />
              <button
                type="button"
                className="text-button compact-key-remove"
                aria-label={'Remove mapping ' + (index + 1)}
                onClick={() => {
                  if (option) blocked.current.add(option.id)
                  onChange({
                    ...value,
                    axes: value.axes.map((axis) => ({
                      ...axis,
                      rules: axis.rules.filter((rule) => !pair.rules.includes(rule.ruleId)),
                    })),
                  })
                }}
              >
                <X size={15} />
              </button>
            </div>
          )
        })}
        <button
          type="button"
          className="text-button compact-key-add"
          disabled={
            loading ||
            !value.axes.some((axis) => axis.rules.length < 8) ||
            options.every((option) => usedTargets.has(option.id))
          }
          onClick={() => {
            const axis = value.axes.find((item) => item.rules.length < 8)
            if (!axis) return
            onChange({
              ...value,
              axes: value.axes.map((item) =>
                item === axis
                  ? {
                      ...item,
                      rules: [
                        ...item.rules,
                        {
                          ruleId: 'rule_' + crypto.randomUUID(),
                          kind: 'column',
                          sourceColumnId: '',
                          target: null,
                          selectors: [],
                          blankIsAbsent: true,
                        },
                      ],
                    }
                  : item,
              ),
            })
          }}
        >
          <Plus size={14} /> Add mapping
        </button>
      </div>
      <details className="resolution-matching-options">
        <summary>Matching options</summary>
        {value.axes.map((axis) => (
          <Check
            key={axis.grainColumnId}
            label={'Allow all ' + keyName(axis.grainColumnId) + ' members when blank'}
            value={axis.allowAll}
            onChange={(allowAll) =>
              onChange({
                ...value,
                axes: value.axes.map((item) => (item === axis ? { ...item, allowAll } : item)),
              })
            }
          />
        ))}
        {pairs
          .filter((pair) => pair.source)
          .map((pair) => (
            <Check
              key={pair.id}
              label={
                'Treat empty text in ' +
                (columns.find((column) => column.columnId === pair.source)?.name ?? 'saved field') +
                ' as absent'
              }
              value={pair.blank}
              onChange={(blank) =>
                onChange({
                  ...value,
                  axes: value.axes.map((axis) => ({
                    ...axis,
                    rules: axis.rules.map((rule) =>
                      pair.rules.includes(rule.ruleId) ? { ...rule, blankIsAbsent: blank } : rule,
                    ),
                  })),
                })
              }
            />
          ))}
      </details>
    </div>
  )
}
