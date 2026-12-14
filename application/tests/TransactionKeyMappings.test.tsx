import { useState } from 'react'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it, vi } from 'vitest'
import { TransactionKeyMappings } from '../src/metadata/editors/TransactionKeyMappings'
import { TransactionEditor } from '../src/metadata/editors/TransactionEditor'
import { contextGraphFixture } from './fixtures/contextGraph'
import type { Dimension, Transaction } from '../src/metadata/types'

it('shows matched pairs first and adds one dropdown pair without exposing all fields', async () => {
  const level: Dimension = {
    objectId: 'pl',
    kind: 'dimension',
    name: 'PL',
    displayName: 'PL',
    description: '',
    definition: {
      population: { operation: 'source', sourceId: 's' },
      memberBindings: [],
      grain: {
        keyIds: ['p', 'l'],
        columns: [
          { grainColumnId: 'p', name: 'product_id', populationRef: { columnId: 'pid' } },
          { grainColumnId: 'l', name: 'location_id', populationRef: { columnId: 'lid' } },
        ],
      },
    },
  }
  const change = vi.fn()
  function Harness() {
    const [mappings, setMappings] = useState<Transaction['definition']['keyMappings']>([
      { grainColumnId: 'p', sourceColumnId: 'pid' },
      { grainColumnId: 'l', sourceColumnId: '' },
    ])
    return (
      <TransactionKeyMappings
        level={level}
        mappings={mappings}
        columns={['pid', 'lid', 'qty'].map((id) => ({
          columnId: id,
          name: id,
          physicalType: 'String',
          nullable: false,
        }))}
        onChange={(next, keys) => {
          change(next, keys)
          setMappings(next)
        }}
      />
    )
  }
  const user = userEvent.setup()
  const { container } = render(<Harness />)
  expect(container.querySelectorAll('.compact-key-mapping-row')).toHaveLength(1)
  expect(screen.queryByLabelText('PL.location_id')).not.toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Add mapping' }))
  expect(container.querySelectorAll('.compact-key-mapping-row')).toHaveLength(2)
  const location = screen.getByLabelText('PL.location_id')
  expect(location.querySelector('option[value="pid"]')).toBeNull()
  await user.selectOptions(location, 'lid')
  expect(change).toHaveBeenLastCalledWith(
    [
      { grainColumnId: 'p', sourceColumnId: 'pid' },
      { grainColumnId: 'l', sourceColumnId: 'lid' },
    ],
    ['l'],
  )
  expect(screen.getByRole('button', { name: 'Add mapping' })).toBeDisabled()
  await user.click(screen.getByRole('button', { name: 'Remove mapping for product_id' }))
  expect(container.querySelectorAll('.compact-key-mapping-row')).toHaveLength(1)
  expect(change.mock.lastCall![0][0].sourceColumnId).toBe('')
  expect(screen.getByRole('button', { name: 'Add mapping' })).toBeEnabled()
})

it('blocks Save for a removed required mapping until a replacement is selected', async () => {
  const data = contextGraphFixture()
  const initial = data.transactions.find((tx) => tx.objectId === 'forecast-tx')!
  const save = vi.fn(async () => {})
  const user = userEvent.setup()
  render(
    <TransactionEditor
      initial={initial}
      data={data}
      editing
      busy={false}
      onSave={save}
      onCancel={vi.fn()}
    />,
  )
  const button = screen.getByRole('button', { name: 'Save metadata' })
  expect(button).toBeEnabled()
  await user.click(screen.getByRole('button', { name: 'Remove mapping for product_id' }))
  expect(button).toBeDisabled()
  await user.click(screen.getByRole('button', { name: 'Add mapping' }))
  expect(button).toBeDisabled()
  await user.selectOptions(screen.getByLabelText('Product Location Week.product_id'), 'id')
  expect(button).toBeEnabled()
  await user.click(button)
  expect(save).toHaveBeenCalledWith(
    expect.objectContaining({
      definition: expect.objectContaining({
        keyMappings: [{ grainColumnId: 'key', sourceColumnId: 'id' }],
      }),
    }),
  )
})
