import type { ObjectInput, Snapshot } from '../metadata/types'
export const nameOf = (data: Snapshot, id: string | undefined | null) =>
  Object.values(data)
    .flat()
    .find((o) => o.objectId === id)?.name
export function definitionSummary(object: ObjectInput, data: Snapshot) {
  if (object.kind === 'dimensionMembers')
    return `${new Set([...object.definition.keyColumnIds, ...object.definition.attributeColumnIds]).size} visible fields · ${object.definition.keyColumnIds.length} row identifiers`
  if (object.kind === 'dimension') {
    const p = object.definition.population
    const origin =
      p.operation === 'distinct_projection'
        ? 'Grouped from ' + (nameOf(data, p.sourceDimensionId) ?? 'a saved list')
        : p.operation === 'cartesian_product'
          ? 'Combines ' +
            p.factors.map((f) => nameOf(data, f.sourceId) ?? 'a saved list').join(' + ')
          : 'From ' + (nameOf(data, p.sourceId) ?? 'an uploaded table')
    return `${origin} · ${object.definition.grain.keyIds.length} row identifiers`
  }
  if (object.kind === 'transaction')
    return `${nameOf(data, object.definition.sourceId) ?? 'Uploaded records'} · ${object.definition.dimensionId ? 'Connected to ' + (nameOf(data, object.definition.dimensionId) ?? 'a business list') : 'Uses its own row identifiers'}`
  if (object.kind === 'measure')
    return object.definition.measureType === 'calculated'
      ? 'Calculated · ' + (object.definition.formula.displayText || 'Business formula')
      : 'From ' + (nameOf(data, object.definition.transactionId) ?? 'business records')
  return `${object.definition.columns.length} columns · ${object.definition.inScope ? 'Available to use' : 'Outside workspace scope'}`
}
