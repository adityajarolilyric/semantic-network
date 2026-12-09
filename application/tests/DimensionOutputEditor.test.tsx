import { useState } from 'react'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'
import { DimensionOutputEditor } from '../src/metadata/editors/DimensionOutputEditor'
import { metadataApi } from '../src/metadata/api'
import type { Dimension } from '../src/metadata/types'

const initial: Dimension = {
  objectId: 'target',
  kind: 'dimension',
  name: 'Target',
  displayName: 'Target',
  description: '',
  definition: {
    population: {
      operation: 'cartesian_product',
      factors: [{ factorId: 'pairs', sourceId: 'valid_pairs', selectedColumnIds: ['pid', 'week'] }],
    },
    grain: {
      keyIds: ['input_product', 'week'],
      columns: [
        {
          grainColumnId: 'input_product',
          name: 'Product ID',
          populationRef: { factorId: 'pairs', columnId: 'pid' },
        },
        {
          grainColumnId: 'week',
          name: 'Week',
          populationRef: { factorId: 'pairs', columnId: 'week' },
        },
      ],
    },
    memberBindings: [
      {
        memberCatalogId: 'catalog',
        keyMappings: [{ grainColumnId: 'input_product', memberColumnId: 'pid' }],
        selectedAttributeColumnIds: ['brand'],
      },
    ],
  },
}
afterEach(() => vi.restoreAllMocks())

it('promotes an enriched attribute into the final grain and hides its lookup key', async () => {
  vi.spyOn(metadataApi, 'request').mockResolvedValue({
    columns: [
      { columnId: 'input_product', name: 'Product ID', physicalType: 'String' },
      { columnId: 'week', name: 'Week', physicalType: 'String' },
      {
        columnId: 'derived_brand',
        name: 'Brand',
        physicalType: 'String',
        lineage: { kind: 'dimensionMembers', memberCatalogId: 'catalog', columnId: 'brand' },
      },
    ],
  })
  const changed = vi.fn()
  function Editor() {
    const [value, set] = useState(initial)
    return (
      <DimensionOutputEditor
        value={value}
        base="/metadata"
        onChange={(definition) => {
          changed(definition)
          set({ ...value, definition })
        }}
      />
    )
  }
  render(<Editor />)
  const user = userEvent.setup()
  await user.click(await screen.findByLabelText('Grain key Brand'))
  await waitFor(() => expect(screen.getByLabelText('Grain key Brand')).toBeChecked())
  await user.click(await screen.findByLabelText('Grain key Product ID'))
  await user.click(screen.getByLabelText('Expose output Product ID'))
  const result = changed.mock.calls.at(-1)![0] as Dimension['definition']
  expect(result.grain.keyIds).toEqual(['week', 'derived_brand'])
  expect(result.hiddenColumnIds).toEqual(['input_product'])
  expect(result.grain.columns.find((c) => c.grainColumnId === 'input_product')).toBeTruthy()
  expect(
    result.grain.columns.find((c) => c.grainColumnId === 'derived_brand')?.populationRef,
  ).toEqual({ memberCatalogId: 'catalog', memberColumnId: 'brand' })
  expect(screen.getByLabelText('Expose output Brand')).toBeDisabled()
})
