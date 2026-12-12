import type { GrainResolution } from '../types'

/** Join fields are mapping inputs, rather than optional attributes. */
export function withoutJoinFields<T extends { value: string }>(
  fields: T[],
  joinColumnIds: Iterable<string>,
): T[] {
  const joined = new Set(joinColumnIds)
  return fields.filter((field) => !joined.has(field.value))
}

/** Preserve saved outputs hidden by the picker; other definitions may reference them. */
export function retainMappedAttributes(
  saved: string[],
  selected: string[],
  joinColumnIds: Iterable<string>,
): string[] {
  const joined = new Set(joinColumnIds)
  return [
    ...new Set([
      ...saved.filter((id) => joined.has(id)),
      ...selected.filter((id) => !joined.has(id)),
    ]),
  ]
}

export function resolutionJoinColumns(resolution: GrainResolution): string[] {
  return resolution.axes
    .flatMap((axis) => [
      ...axis.rules.flatMap((rule) =>
        rule.kind === 'column'
          ? [rule.sourceColumnId ?? '']
          : [rule.selectorColumnId ?? '', rule.valueColumnId ?? ''],
      ),
      ...(axis.dateRange ? [axis.dateRange.startColumnId, axis.dateRange.endColumnId] : []),
    ])
    .filter(Boolean)
}
