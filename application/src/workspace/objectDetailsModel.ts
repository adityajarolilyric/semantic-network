import { dimensionGrain } from '../metadata/dimensionCatalog'
import { buildContextGraph } from '../metadata/contextGraph/model'
import { numericType, typedResultType } from '../metadata/measureTypes'
import { resolveMeasureGrain } from '../metadata/grainCatalog'
import type { DimensionTableStatus } from '../metadata/DimensionTablePanel'
import type { ObjectDocument, ObjectInput, Snapshot } from '../metadata/types'

export type DetailField = DimensionTableStatus['columns'][number] & { key?: boolean }
export const readablePolicy = (value?: string | null) =>
  ({
    sum: 'Sum',
    avg: 'Average',
    single_value: 'Same value',
    weighted_by_self: 'Proportional to existing values',
    none: 'Repeat values',
    equal: 'Equal',
    weighted: 'Weighted',
  })[value ?? ''] ??
  value?.replaceAll('_', ' ') ??
  'Not configured'
export function fieldType(type: string) {
  const result = typedResultType(type)?.type
  return result && numericType(result)
    ? 'Number'
    : result === 'boolean'
      ? 'Boolean'
      : result === 'date'
        ? 'Date'
        : result === 'string'
          ? 'Text'
          : type || 'Not available'
}
export const numberField = (field: DetailField) => {
  const result = typedResultType(field.physicalType)?.type
  return !!result && numericType(result)
}
export function objectKeys(object: ObjectInput, data: Snapshot): string[] {
  if (object.kind === 'dimensionMembers')
    return object.definition.keyColumnIds.map(
      (id) => object.definition.columns.find((c) => c.columnId === id)?.name ?? 'Selected field',
    )
  if (object.kind === 'dimension')
    return object.definition.grain.keyIds.map(
      (id) =>
        object.definition.grain.columns.find((c) => c.grainColumnId === id)?.name ??
        'Selected field',
    )
  if (object.kind === 'transaction') {
    const dimension = data.dimensions.find((d) => d.objectId === object.definition.dimensionId)
    if (dimension) return objectKeys(dimension, data)
    const source = data.sources.find((s) => s.objectId === object.definition.sourceId)
    return (object.definition.grainColumnIds ?? []).map(
      (id) => source?.definition.columns.find((c) => c.columnId === id)?.name ?? 'Selected field',
    )
  }
  if (object.kind === 'measure') {
    const resolved = resolveMeasureGrain(object, data)
    const level = data.dimensions.find((d) => d.objectId === resolved.definition.nativeGrainId)
    const transaction = data.transactions.find(
      (t) => t.effectiveGrainId === resolved.definition.nativeGrainId,
    )
    return level ? objectKeys(level, data) : transaction ? objectKeys(transaction, data) : []
  }
  return []
}
export function previewPath(object: ObjectInput, data: Snapshot) {
  if (object.kind === 'measure')
    return (
      '/measures/execution/levels/' +
      encodeURIComponent(resolveMeasureGrain(object, data).definition.nativeGrainId) +
      '?preview=true'
    )
  if (object.kind === 'dimensionMembers')
    return '/dimension-members/' + object.objectId + '/preview'
  if (object.kind === 'transaction') return '/transactions/' + object.objectId + '/preview'
  return '/dimensions/' + object.objectId + '/preview'
}
export function schemaPath(object: ObjectInput, data: Snapshot) {
  if (object.kind === 'transaction') return '/transactions/' + object.objectId + '/schema'
  const owner = object.kind === 'dimensionMembers' ? dimensionGrain(data, object.objectId) : object
  return owner ? '/dimensions/' + owner.objectId + '/schema' : null
}
/** Only selected semantic output fields are used as a fallback, never raw schemas for transformed inputs. */
export function definitionFields(object: ObjectInput, data: Snapshot): DetailField[] {
  if (object.kind === 'dimensionMembers') {
    const exposed = new Set([
      ...object.definition.keyColumnIds,
      ...object.definition.attributeColumnIds,
    ])
    const source = data.sources.find((s) => s.objectId === object.definition.sourceId)
    return object.definition.columns
      .filter((c) => exposed.has(c.columnId))
      .map((c) => ({
        columnId: c.columnId,
        name: c.name,
        displayName: c.displayName,
        physicalType:
          source?.definition.columns.find((s) => s.columnId === c.sourceColumnId)?.physicalType ??
          '',
        key: object.definition.keyColumnIds.includes(c.columnId),
      }))
  }
  if (object.kind === 'dimension') {
    const hidden = new Set(object.definition.hiddenColumnIds ?? [])
    return [
      ...object.definition.grain.columns.map((c) => ({
        columnId: c.grainColumnId,
        name: c.name,
        physicalType: '',
        key: object.definition.grain.keyIds.includes(c.grainColumnId),
      })),
      ...(object.definition.populationAttributes ?? []).map((c) => ({
        columnId: c.columnId,
        name: c.name,
        physicalType: '',
      })),
    ].filter((c) => !hidden.has(c.columnId))
  }
  if (
    object.kind === 'transaction' &&
    !object.definition.pivot?.enabled &&
    !object.definition.calendarResolution &&
    object.definition.mappingMode !== 'resolve_multi_grain'
  )
    return (
      data.sources.find((s) => s.objectId === object.definition.sourceId)?.definition.columns ?? []
    ).map((c) => ({ ...c, key: object.definition.grainColumnIds?.includes(c.columnId) }))
  return []
}
export function configuredRules(object: ObjectInput): string[] {
  if (object.kind === 'measure' || object.kind === 'source') return []
  const d = object.definition
  return [
    'pivot' in d && d.pivot?.enabled ? 'Pivot' : null,
    'calendarResolution' in d && d.calendarResolution ? 'Date resolution' : null,
    'mappingMode' in d && d.mappingMode === 'resolve_multi_grain' ? 'Multi-grain resolution' : null,
    d.filters ? 'Filters' : null,
  ].filter((v): v is string => !!v)
}
export function detailRelationships(object: ObjectInput, data: Snapshot, baseId?: string | null) {
  const graph = buildContextGraph(data, baseId ?? null)
  const owner =
    object.kind === 'dimensionMembers' ? dimensionGrain(data, object.objectId) : undefined
  const selected = graph.nodes.find(
    (n) =>
      n.id ===
      `${object.kind === 'dimensionMembers' ? 'dimension' : object.kind}:${owner?.objectId ?? object.objectId}`,
  )
  const all = Object.values(data).flat() as ObjectDocument[]
  const links = (direction: 'in' | 'out') => {
    const ids = new Set(
      graph.edges
        .filter((e) => (direction === 'in' ? e.target === selected?.id : e.source === selected?.id))
        .map((e) => (direction === 'in' ? e.source : e.target)),
    )
    const seen = new Set<string>()
    return graph.nodes
      .filter((n) => ids.has(n.id) && !(direction === 'out' && n.kind === 'grain'))
      .sort((a, b) => Number(a.kind === 'grain') - Number(b.kind === 'grain'))
      .map((node) => ({
        node,
        object: all.find((o) => o.objectId === node.id.slice(node.id.indexOf(':') + 1)),
      }))
      .filter((link) => {
        const key = link.object?.objectId ?? link.node.id
        if (seen.has(key)) return false
        seen.add(key)
        return true
      })
  }
  return { inputs: links('in'), consumers: links('out') }
}
