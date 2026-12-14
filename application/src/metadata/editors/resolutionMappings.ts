import type { Dimension, GrainResolution, ResolutionTarget, SourceColumn } from '../types'
import { suggestTransactionKeys } from './transactionKeyMatching'
export type MatchingTarget = {
  target: ResolutionTarget
  label: string
  name?: string
  grainColumnIds?: string[]
  aliases?: ResolutionTarget[]
}
export type PairOption = { id: string; name: string; target: ResolutionTarget; axes: string[] }
export type ResolutionPair = {
  id: string
  source: string
  target: ResolutionTarget | null
  axes: string[]
  rules: string[]
  blank: boolean
}
const targetKey = (target: ResolutionTarget) =>
  JSON.stringify([target.memberCatalogId ?? null, target.columnId])
export function resolutionPairs(value: GrainResolution): ResolutionPair[] {
  const rows: ResolutionPair[] = []
  for (const axis of value.axes)
    for (const rule of axis.rules) {
      if (rule.kind !== 'column') continue
      const existing =
        rule.sourceColumnId && rule.target
          ? rows.find(
              (row) =>
                row.source === rule.sourceColumnId &&
                row.target &&
                targetKey(row.target) === targetKey(rule.target!) &&
                row.blank === (rule.blankIsAbsent !== false),
            )
          : undefined
      if (existing) {
        existing.axes.push(axis.grainColumnId)
        existing.rules.push(rule.ruleId)
      } else
        rows.push({
          id: rule.ruleId,
          source: rule.sourceColumnId ?? '',
          target: rule.target ?? null,
          axes: [axis.grainColumnId],
          rules: [rule.ruleId],
          blank: rule.blankIsAbsent !== false,
        })
    }
  return rows
}
export function pairOptions(
  level: Dimension,
  targets: MatchingTarget[],
  pairs: ResolutionPair[],
): PairOption[] {
  const keys = level.definition.grain.keyIds
  const keyName = (key: string) =>
    level.definition.grain.columns.find((c) => c.grainColumnId === key)?.name ?? key
  const options: PairOption[] = []
  for (const entry of targets) {
    const name = entry.name ?? entry.label.replace(/^Native · /, '')
    const known =
      entry.grainColumnIds ??
      (keys.includes(entry.target.columnId)
        ? [entry.target.columnId]
        : keys.length === 1
          ? keys
          : [])
    const groups = known.length ? [known] : keys.map((key) => [key])
    for (const axes of groups)
      options.push({
        id: JSON.stringify([targetKey(entry.target), axes]),
        name: known.length ? name : name + ' · ' + axes.map(keyName).join(', '),
        target: entry.target,
        axes,
      })
  }
  // Preserve explicitly authored axis assignments and aliases, even if suggestions differ.
  for (const pair of pairs) {
    if (!pair.target) continue
    const entry = targets.find((t) =>
      [t.target, ...(t.aliases ?? [])].some(
        (target) => targetKey(target) === targetKey(pair.target!),
      ),
    )
    if (!entry) continue
    const existing = options.find(
      (option) =>
        targetKey(option.target) === targetKey(entry.target) && sameAxes(option.axes, pair.axes),
    )
    if (!existing)
      options.push({
        id: JSON.stringify([targetKey(pair.target), pair.axes]),
        name:
          (entry.name ?? entry.label.replace(/^Native · /, '')) +
          ' · ' +
          pair.axes.map(keyName).join(', '),
        target: pair.target,
        axes: pair.axes,
      })
  }
  return options
}
const sameAxes = (a: string[], b: string[]) =>
  a.length === b.length && a.every((id) => b.includes(id))
export function optionForPair(
  pair: ResolutionPair,
  options: PairOption[],
  targets: MatchingTarget[],
) {
  if (!pair.target) return undefined
  const entry = targets.find((t) =>
    [t.target, ...(t.aliases ?? [])].some(
      (target) => targetKey(target) === targetKey(pair.target!),
    ),
  )
  return options.find(
    (option) =>
      sameAxes(option.axes, pair.axes) &&
      (targetKey(option.target) === targetKey(pair.target!) ||
        (entry && targetKey(option.target) === targetKey(entry.target))),
  )
}
export function replacePair(
  value: GrainResolution,
  pair: ResolutionPair,
  source: string,
  option?: PairOption,
): GrainResolution {
  const destination = option?.axes ?? pair.axes
  const axes = value.axes.map((axis) => {
    const old = axis.rules.find((rule) => pair.rules.includes(rule.ruleId))
    const rules = axis.rules.filter((rule) => !pair.rules.includes(rule.ruleId))
    if (destination.includes(axis.grainColumnId))
      rules.push({
        ruleId: old?.ruleId ?? 'rule_' + crypto.randomUUID(),
        kind: 'column',
        sourceColumnId: source,
        target: option?.target ?? pair.target,
        selectors: [],
        blankIsAbsent: pair.blank,
      })
    return { ...axis, rules }
  })
  return { ...value, axes }
}
export function suggestResolutionMappings(
  level: Dimension,
  value: GrainResolution,
  columns: SourceColumn[],
  targets: MatchingTarget[],
  blocked: ReadonlySet<string>,
) {
  const pairs = resolutionPairs(value),
    options = pairOptions(level, targets, pairs)
  // Unknown provenance gives several contextual choices; abstain from auto-selecting one.
  const safe = options.filter((option) =>
    targets.some(
      (target) =>
        targetKey(target.target) === targetKey(option.target) &&
        (target.grainColumnIds?.length ||
          level.definition.grain.keyIds.includes(option.target.columnId) ||
          level.definition.grain.keyIds.length === 1),
    ),
  )
  const fake = {
    ...level,
    definition: {
      ...level.definition,
      grain: {
        keyIds: safe.map((o) => o.id),
        columns: safe.map((o) => ({
          grainColumnId: o.id,
          name: targets.find((t) => targetKey(t.target) === targetKey(o.target))?.name ?? o.name,
          populationRef: { columnId: o.id },
        })),
      },
    },
  }
  const current = safe.map((option) => ({
    grainColumnId: option.id,
    sourceColumnId:
      pairs.find((pair) => optionForPair(pair, options, targets)?.id === option.id)?.source ?? '',
  }))
  const used = new Set([
    ...pairs.map((pair) => pair.source),
    ...value.values.map((v) => v.sourceColumnId),
    ...value.orderColumnIds,
  ])
  const available = columns.filter((column) => !used.has(column.columnId))
  const suggestions = suggestTransactionKeys(fake, available, current, blocked)
  let next = value
  for (const mapping of suggestions) {
    if (
      !mapping.sourceColumnId ||
      current.find((c) => c.grainColumnId === mapping.grainColumnId)?.sourceColumnId
    )
      continue
    const option = options.find((o) => o.id === mapping.grainColumnId)!
    if (
      option.axes.some(
        (id) => (next.axes.find((a) => a.grainColumnId === id)?.rules.length ?? 0) >= 8,
      )
    )
      continue
    const pair: ResolutionPair = {
      id: '',
      source: '',
      target: null,
      axes: option.axes,
      rules: [],
      blank: true,
    }
    next = replacePair(next, pair, mapping.sourceColumnId, option)
  }
  return next
}
