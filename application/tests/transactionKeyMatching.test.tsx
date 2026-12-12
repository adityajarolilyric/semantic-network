import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it, vi } from 'vitest'
import { suggestTransactionKeys } from '../src/metadata/editors/transactionKeyMatching'
import { TransactionEditor } from '../src/metadata/editors/TransactionEditor'
import {
  emptySnapshot,
  type Dimension,
  type SourceColumn,
  type Transaction,
} from '../src/metadata/types'

const dimension: Dimension = {
  objectId: 'native',
  kind: 'dimension',
  name: 'BZT',
  displayName: 'BZT',
  description: '',
  definition: {
    population: { operation: 'source', sourceId: 'source' },
    grain: {
      keyIds: ['week', 'month', 'brand', 'zone'],
      columns: ['week_id', 'month', 'brand', 'zone'].map((name, index) => ({
        grainColumnId: ['week', 'month', 'brand', 'zone'][index],
        name,
        populationRef: { columnId: name },
      })),
    },
    memberBindings: [],
  },
}
const column = (name: string, id = name): SourceColumn => ({
  columnId: id,
  name,
  physicalType: 'String',
  nullable: false,
})
function match(name: string, names: string[]) {
  const level = {
    ...dimension,
    definition: {
      ...dimension.definition,
      grain: {
        keyIds: ['key'],
        columns: [{ grainColumnId: 'key', name, populationRef: { columnId: name } }],
      },
    },
  }
  return suggestTransactionKeys(
    level,
    names.map((name, index) => column(name, String(index))),
    [{ grainColumnId: 'key', sourceColumnId: '' }],
  )[0].sourceColumnId
}
it.each([
  ['week_id', ['Week ID'], '0'],
  ['product_id', ['productId'], '0'],
  ['location_id', ['location-id'], '0'],
  ['brand', ['Forecast.brand'], '0'],
  ['product_id', ['prodcut_id'], '0'],
  ['product_id', ['product_id', 'ProductID'], '0'],
  ['location_id', ['shipping_location_id', 'billing_location_id'], ''],
  ['product_id', ['ProductID', 'product-id'], ''],
  ['id', ['pid', 'lid'], ''],
  ['product_1_id', ['product_2_id'], ''],
  ['product_id', ['customer_id'], ''],
  ['week_id', ['week_start', 'week_end'], ''],
])('suggests %s against %j conservatively', (name, names, expected) =>
  expect(match(name, names)).toBe(expected),
)

it('keeps explicit assignments and does not reuse a source column for another key', () => {
  const current = dimension.definition.grain.keyIds.map((grainColumnId) => ({
    grainColumnId,
    sourceColumnId: grainColumnId === 'month' ? 'week_source' : '',
  }))
  const result = suggestTransactionKeys(
    dimension,
    [column('week_id', 'week_source'), column('brand', 'brand_source')],
    current,
    new Set(['brand']),
  )
  expect(result[0].sourceColumnId).toBe('')
  expect(result[1].sourceColumnId).toBe('week_source')
  expect(result[2].sourceColumnId).toBe('')
})

it('prefills Transaction mappings on Dimension selection and preserves manual changes after schema refresh', async () => {
  const data = emptySnapshot()
  const envelope = { modelId: 'm', revisionId: 'r', version: 1, createdAt: '', updatedAt: '' }
  data.dimensions = [{ ...dimension, ...envelope }]
  data.sources = [
    {
      ...envelope,
      objectId: 'source',
      kind: 'source',
      name: 'Forecast',
      description: '',
      definition: {
        tableName: 'forecast',
        inScope: true,
        keyColumns: [],
        columns: ['Week ID', 'Month', 'Brand', 'Zone', 'Alternative'].map((name, index) =>
          column(name, 'c' + index),
        ),
      },
    },
  ]
  const initial: Transaction = {
    objectId: 'tx',
    kind: 'transaction',
    name: 'Forecast',
    displayName: 'Forecast',
    description: '',
    definition: {
      sourceId: 'source',
      dimensionId: null,
      grainColumnIds: [],
      keyMappings: [],
      mappingMode: 'direct',
      expectedRowsPerGrain: 'many',
      unmatchedGrainPolicy: 'reject',
    },
  }
  const props = { initial, data, editing: false, busy: false, onSave: vi.fn(), onCancel: vi.fn() }
  const { rerender } = render(<TransactionEditor {...props} />)
  const user = userEvent.setup()
  await user.click(screen.getByRole('radio', { name: 'Bind to a Dimension' }))
  await user.selectOptions(screen.getByLabelText('Dimension', { exact: true }), 'native')
  await waitFor(() => expect(screen.getByLabelText('BZT.week_id')).toHaveValue('c0'))
  expect(screen.getByLabelText('BZT.month')).toHaveValue('c1')
  expect(screen.getByLabelText('BZT.brand')).toHaveValue('c2')
  expect(screen.getByLabelText('BZT.zone')).toHaveValue('c3')
  await user.selectOptions(screen.getByLabelText('BZT.week_id'), 'c4')
  await user.selectOptions(screen.getByLabelText('BZT.brand'), '')
  const next = {
    ...data,
    sources: [
      {
        ...data.sources[0],
        definition: {
          ...data.sources[0].definition,
          columns: [...data.sources[0].definition.columns, column('Extra', 'extra')],
        },
      },
    ],
  }
  rerender(<TransactionEditor {...props} data={next} />)
  expect(screen.getByLabelText('BZT.week_id')).toHaveValue('c4')
  expect(screen.getByLabelText('BZT.brand')).toHaveValue('')
})
