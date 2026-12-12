import type { Snapshot, Source } from '../metadata/types'

export type TableCategory = 'dimension' | 'transaction' | 'supporting'
export type CatalogCategory = TableCategory | 'multiple' | `auto_${TableCategory}`
export const categoryLabels: Record<TableCategory, string> = {
  dimension: 'Dimensions',
  transaction: 'Transactions',
  supporting: 'Supporting Tables',
}
export function sourceCategory(source: Source, data: Snapshot): TableCategory | 'multiple' {
  if (source.definition.category) return source.definition.category
  const dimension =
    data.dimensions.some(
      (d) =>
        d.memberCatalog?.sourceId === source.objectId ||
        (d.definition.population.operation === 'source' &&
          d.definition.population.sourceId === source.objectId),
    ) || data.dimensionMembers.some((d) => d.definition.sourceId === source.objectId)
  const transaction = data.transactions.some((t) => t.definition.sourceId === source.objectId)
  return dimension && transaction
    ? 'multiple'
    : dimension
      ? 'dimension'
      : transaction
        ? 'transaction'
        : 'supporting'
}
