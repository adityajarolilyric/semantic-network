import { renderHook, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { usePopulationSources } from '../src/metadata/editors/usePopulationSources'
import { metadataApi } from '../src/metadata/api'
import {
  emptySnapshot,
  type Dimension,
  type Population,
  type SourceColumn,
  type Snapshot,
} from '../src/metadata/types'

const column = (columnId: string, name: string): SourceColumn => ({
  columnId,
  name,
  physicalType: 'String',
  nullable: false,
})
const raw = [column('col_1', 'location_id'), column('col_2', 'attribute'), column('col_3', 'value')]
const location: Dimension = {
  objectId: 'dimension_location',
  kind: 'dimension',
  name: 'Location',
  displayName: 'Location',
  description: '',
  memberCatalogId: 'location_members',
  memberCatalog: {
    sourceId: 'source_location',
    time: null,
    keyColumnIds: ['col_1'],
    labelColumnId: 'col_1',
    attributeColumnIds: ['col_1'],
    columns: [
      {
        columnId: 'col_1',
        sourceColumnId: 'col_1',
        name: 'location_id',
        displayName: 'Location ID',
      },
    ],
  },
  definition: {
    population: { operation: 'source', sourceId: 'source_location' },
    grain: {
      keyIds: ['col_1'],
      columns: [
        { grainColumnId: 'col_1', name: 'location_id', populationRef: { columnId: 'col_1' } },
      ],
    },
    memberBindings: [],
  },
}
const envelope = { modelId: 'm', revisionId: 'r', version: 1, createdAt: '', updatedAt: '' }
const data: Snapshot = {
  ...emptySnapshot(),
  dimensions: [{ ...location, ...envelope }],
  sources: [
    {
      ...envelope,
      objectId: 'source_location',
      kind: 'source' as const,
      name: 'Location',
      description: '',
      definition: { tableName: 'location', inScope: true, keyColumns: [], columns: raw },
    },
  ],
}
const population: Population = {
  operation: 'cartesian_product',
  factors: [{ factorId: 'l', sourceId: location.objectId, selectedColumnIds: [] }],
}
afterEach(() => vi.restoreAllMocks())

it('loads selected Dimension outputs and offers no physical schema fallback', async () => {
  const columns = [
    column('col_1', 'location_id'),
    column('city_output', 'city'),
    column('zone_output', 'zone'),
  ]
  const request = vi.spyOn(metadataApi, 'request').mockResolvedValue({ columns })
  const { result } = renderHook(() =>
    usePopulationSources(data, population, 'new_dimension', '/metadata'),
  )
  await waitFor(() => expect(result.current.loading).toBe(false))
  expect(result.current.items.map((i) => i.objectId)).toEqual(['dimension_location'])
  expect(result.current.items[0].definition.columns).toEqual(columns)
  expect(request).toHaveBeenCalledWith(
    '/metadata/dimensions/dimension_location/schema',
    'GET',
    undefined,
    undefined,
    expect.any(AbortSignal),
  )
})

it('shows schema errors while retaining only declared semantic keys', async () => {
  vi.spyOn(metadataApi, 'request').mockRejectedValue(new Error('Save Location first'))
  const { result } = renderHook(() =>
    usePopulationSources(data, population, 'new_dimension', '/metadata'),
  )
  await waitFor(() => expect(result.current.error).toContain('Save Location first'))
  expect(result.current.items[0].definition.columns).toEqual([column('col_1', 'location_id')])
})

it('never offers raw Source tables, including old factor references', () => {
  const rawPopulation: Population = {
    operation: 'cartesian_product',
    factors: [{ factorId: 'l', sourceId: 'source_location', selectedColumnIds: ['col_1'] }],
  }
  const { result } = renderHook(() =>
    usePopulationSources(data, rawPopulation, 'new_dimension', '/metadata'),
  )
  expect(result.current.items.some((i) => i.objectId === 'source_location')).toBe(false)
})
