import { useEffect, useState } from 'react'
import { metadataApi } from '../api'
import { inputOf, type Population, type Snapshot, type SourceColumn } from '../types'

/** Semantic outputs plus explicitly categorised Supporting Tables. */
export function usePopulationSources(
  data: Snapshot,
  population: Population,
  currentId: string,
  base?: string,
) {
  const dimensions = data.dimensions.filter((d) => d.objectId !== currentId)
  const supporting = data.sources.filter(
    (source) => source.definition.inScope && source.definition.category === 'supporting',
  )
  const selected =
    population.operation === 'cartesian_product' ? population.factors.map((f) => f.sourceId) : []
  const requested = dimensions.filter((d) => selected.includes(d.objectId))
  const hasRawInput = selected.some(
    (id) =>
      !dimensions.some((d) => d.objectId === id) &&
      !supporting.some((source) => source.objectId === id),
  )
  const signature = JSON.stringify([base, requested.map(inputOf)])
  const [result, setResult] = useState<{
    signature: string
    columns: Record<string, SourceColumn[]>
    error: string
  } | null>(null)
  useEffect(() => {
    if (!base || !requested.length) return
    const controller = new AbortController()
    void Promise.allSettled(
      requested.map(async (dimension) => {
        const schema = await metadataApi.request<{ columns: SourceColumn[] }>(
          base + '/dimensions/' + dimension.objectId + '/schema',
          'GET',
          undefined,
          undefined,
          controller.signal,
        )
        return [dimension.objectId, schema.columns] as const
      }),
    ).then((results) => {
      if (controller.signal.aborted) return
      const columns: Record<string, SourceColumn[]> = {}
      const errors: string[] = []
      results.forEach((result, index) => {
        if (result.status === 'fulfilled') columns[result.value[0]] = result.value[1]
        else
          errors.push(
            requested[index].name +
              ': ' +
              (result.reason instanceof Error
                ? result.reason.message
                : 'Could not load saved output schema.'),
          )
      })
      setResult({ signature, columns, error: errors.join(' ') })
    })
    return () => controller.abort()
  }, [signature]) // The signature contains the full requested definitions and endpoint.
  const schemas = result?.signature === signature ? result.columns : {}
  return {
    items: [
      ...supporting,
      ...dimensions.map((d) => ({
        objectId: d.objectId,
        name: d.name,
        definition: {
          inScope: true,
          keyColumns: d.definition.grain.keyIds,
          columns:
            schemas[d.objectId] ??
            d.definition.grain.columns
              .filter((column) => d.definition.grain.keyIds.includes(column.grainColumnId))
              .map((column) => ({
                columnId: column.grainColumnId,
                name: column.name,
                physicalType: 'String',
                nullable: false,
              })),
        },
      })),
    ],
    error: hasRawInput
      ? 'Choose Dimensions or Supporting Tables for all population inputs.'
      : result?.signature === signature
        ? result.error
        : '',
    loading: requested.length > 0 && result?.signature !== signature,
  }
}
