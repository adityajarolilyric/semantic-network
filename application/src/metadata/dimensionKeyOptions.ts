import type { DimensionMembers, GrainColumn, Dimension, Snapshot } from './types'

const normalizedType = (type: string): string => {
  let value = type.replace(/\s/g, '').toLowerCase()
  while (/^(nullable|lowcardinality)\(/.test(value) && value.endsWith(')'))
    value = value.slice(value.indexOf('(') + 1, -1)
  return value
}

/** Suggest an initial grain-side mapping; explicit join selections are not restricted to these candidates. */
export function dimensionKeyOptions(
  level: Dimension,
  dimension: DimensionMembers,
  memberColumnId: string,
  data: Pick<Snapshot, 'sources' | 'dimensions' | 'dimensionMembers'>,
): { value: string; label: string }[] {
  const key = dimension.definition.columns.find((c) => c.columnId === memberColumnId)
  if (!key) return []
  const keySourceColumnId = key.sourceColumnId
  const dimensionSource = data.sources.find((s) => s.objectId === dimension.definition.sourceId)
  const keySourceColumn = dimensionSource?.definition.columns.find(
    (c) => c.columnId === keySourceColumnId,
  )

  function matches(
    current: Dimension,
    column: GrainColumn,
    ancestors: Set<string>,
    inherited: boolean,
  ): boolean {
    const marker = current.objectId + ':' + column.grainColumnId
    if (ancestors.has(marker) || ancestors.size >= 128) return false
    const seen = new Set(ancestors).add(marker)
    // A parent's recorded binding is stronger than an inferred name match.
    if (inherited) {
      const binding = current.definition.memberBindings.find(
        (b) => b.memberCatalogId === dimension.objectId,
      )
      const mappings = binding?.keyMappings.filter((m) => m.memberColumnId === memberColumnId)
      if (mappings?.length) return mappings.some((m) => m.grainColumnId === column.grainColumnId)
    }
    const population = current.definition.population
    const ref = column.populationRef
    if (ref.memberCatalogId)
      return ref.memberCatalogId === dimension.objectId && ref.memberColumnId === memberColumnId
    if (population.operation === 'distinct_projection') {
      const parent = data.dimensions.find((p) => p.objectId === population.sourceDimensionId)
      const parentColumn = parent?.definition.grain.columns.find(
        (c) => c.grainColumnId === ref.sourceGrainColumnId,
      )
      return !!parent && !!parentColumn && matches(parent, parentColumn, seen, true)
    }
    const sourceId =
      population.operation === 'source'
        ? population.sourceId
        : population.factors.find((f) => f.factorId === ref.factorId)?.sourceId
    const factorDimension = data.dimensions.find((d) => d.objectId === sourceId)
    if (factorDimension) {
      const parentColumn = factorDimension.definition.grain.columns.find(
        (c) => c.grainColumnId === ref.columnId,
      )
      return !!parentColumn && matches(factorDimension, parentColumn, seen, true)
    }
    const source = data.sources.find((s) => s.objectId === sourceId)
    const sourceColumn = source?.definition.columns.find((c) => c.columnId === ref.columnId)
    if (!sourceColumn || !keySourceColumn) return false
    if (normalizedType(sourceColumn.physicalType) !== normalizedType(keySourceColumn.physicalType))
      return false
    if (sourceId === dimension.definition.sourceId && sourceColumn.columnId === keySourceColumnId)
      return true
    const otherDimensionKey = data.dimensionMembers.some(
      (other) =>
        other.objectId !== dimension.objectId &&
        other.definition.sourceId === sourceId &&
        other.definition.columns.some(
          (c) =>
            other.definition.keyColumnIds.includes(c.columnId) &&
            c.sourceColumnId === sourceColumn.columnId,
        ),
    )
    return !otherDimensionKey && sourceColumn.name === keySourceColumn.name
  }

  return level.definition.grain.columns
    .filter((column) => matches(level, column, new Set(), false))
    .map((column) => ({ value: column.grainColumnId, label: column.name }))
}
