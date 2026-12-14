import { useState } from 'react'
import { render, screen, within, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it, vi } from 'vitest'
import { ResolutionMappingPairs } from '../src/metadata/editors/ResolutionMappingPairs'
import { newResolution } from '../src/metadata/editors/TransactionResolutionEditor'
import {
  resolutionPairs,
  pairOptions,
  replacePair,
  suggestResolutionMappings,
  type MatchingTarget,
} from '../src/metadata/editors/resolutionMappings'
import type { Dimension, GrainResolution, SourceColumn } from '../src/metadata/types'
const level: Dimension = {
  kind: 'dimension',
  objectId: 'native',
  name: 'PLT',
  displayName: 'PLT',
  description: '',
  definition: {
    population: { operation: 'source', sourceId: 's' },
    memberBindings: [],
    grain: {
      keyIds: ['product', 'location', 'week'],
      columns: ['product', 'location', 'week'].map((key) => ({
        grainColumnId: key,
        name: key + '_id',
        populationRef: { columnId: key },
      })),
    },
  },
}
const targets: MatchingTarget[] = [
  ...['product', 'location', 'week'].map((key) => ({
    target: { columnId: key },
    name: key + '_id',
    label: key + '_id',
    grainColumnIds: [key],
  })),
  ...['brand', 'zone', 'category'].map((name) => ({
    target: { columnId: name },
    name,
    label: name,
    grainColumnIds: [name === 'zone' ? 'location' : 'product'],
  })),
]
const columns: SourceColumn[] = [
  'Brand',
  'zone',
  'Week ID',
  'category',
  'quantity',
  'sequence',
].map((name, i) => ({
  columnId: 'c' + i,
  name,
  physicalType: i >= 4 ? 'Float64' : 'String',
  nullable: true,
}))
it('fuzzy-matches keys and attributes into paired dropdowns, then supports plus, removal and manual overrides', async () => {
  const changed = vi.fn()
  function Harness({ fields = columns }: { fields?: SourceColumn[] }) {
    const [value, setValue] = useState(newResolution(level))
    return (
      <ResolutionMappingPairs
        value={value}
        onChange={(next) => {
          changed(next)
          setValue(next)
        }}
        columns={fields}
        level={level}
        targets={targets}
        loading={false}
        suggestMappings
      />
    )
  }
  const user = userEvent.setup()
  const { container, rerender } = render(
    <Harness fields={columns.filter((c) => c.name !== 'category')} />,
  )
  await waitFor(() =>
    expect(container.querySelectorAll('.compact-key-mapping-row')).toHaveLength(3),
  )
  expect(screen.getByLabelText('Source field for mapping 1')).toHaveValue('c0')
  expect(screen.queryByRole('group', { name: /Resolve product/ })).not.toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Add matching rule' })).not.toBeInTheDocument()
  expect(
    screen.getByText('Matching options', { exact: true }).closest('details'),
  ).not.toHaveAttribute('open')
  await user.click(screen.getByRole('button', { name: 'Remove mapping 1' }))
  rerender(<Harness fields={columns} />)
  await waitFor(() =>
    expect(container.querySelectorAll('.compact-key-mapping-row')).toHaveLength(3),
  )
  const config = changed.mock.lastCall![0] as GrainResolution
  expect(resolutionPairs(config).some((pair) => pair.source === 'c0')).toBe(false)
  expect(resolutionPairs(config).some((pair) => pair.source === 'c3')).toBe(true)
  await user.click(screen.getByRole('button', { name: 'Add mapping' }))
  const pending = [...container.querySelectorAll('.compact-key-mapping-row')].find((row) => {
    const select = row.querySelectorAll('select')[1]
    return select?.value === ''
  })! as HTMLElement
  const target = within(pending).getAllByRole('combobox')[1]
  const brandOption = within(target).getByRole('option', { name: 'brand' })
  await user.selectOptions(target, brandOption.getAttribute('value')!)
  await user.selectOptions(within(pending).getAllByRole('combobox')[0], 'c0')
  expect(
    resolutionPairs(changed.mock.lastCall![0])
      .filter((pair) => pair.axes.includes('product'))
      .map((pair) => pair.source)
      .sort(),
  ).toEqual(['c0', 'c3'])
  expect(changed.mock.lastCall![0].values).toEqual([])
  expect(changed.mock.lastCall![0].orderColumnIds).toEqual([])
})
it('does not guess key coverage for unbound attributes or overwrite saved configurations', () => {
  const config = newResolution(level)
  const unknown = targets.map((target) =>
    target.name === 'brand' ? { ...target, grainColumnIds: [] } : target,
  )
  const result = suggestResolutionMappings(
    level,
    config,
    columns.filter((column) => column.name === 'Brand'),
    unknown,
    new Set(),
  )
  expect(result).toBe(config)
  const options = pairOptions(level, unknown, [])
  expect(
    options.filter((option) => option.target.columnId === 'brand').map((option) => option.name),
  ).toEqual(['brand · product_id', 'brand · location_id', 'brand · week_id'])
})
it('round-trips saved rules, aliases and options and preserves the target on source-only edits', () => {
  const config = newResolution(level)
  config.axes[0].rules = [
    {
      ruleId: 'saved',
      kind: 'column',
      sourceColumnId: 'c0',
      target: { memberCatalogId: 'Product', columnId: 'brand' },
      selectors: [],
      blankIsAbsent: false,
    },
  ]
  config.axes[0].allowAll = true
  config.values = [{ sourceColumnId: 'c4', mode: 'copy' }]
  config.orderColumnIds = ['c5']
  config.partitionColumnIds = ['series']
  config.passthroughColumnIds = ['description']
  const pair = resolutionPairs(config)[0]
  const next = replacePair(config, pair, 'c3')
  expect(next.axes[0].rules[0]).toEqual({ ...config.axes[0].rules[0], sourceColumnId: 'c3' })
  expect(next.values).toEqual(config.values)
  expect(next.orderColumnIds).toEqual(config.orderColumnIds)
  expect(next.partitionColumnIds).toEqual(['series'])
  expect(next.passthroughColumnIds).toEqual(['description'])
  expect(next.axes[0].allowAll).toBe(true)
})
it('seeds multi-grain mappings from already confirmed direct mappings', () => {
  const config = newResolution(level, [
    { grainColumnId: 'product', sourceColumnId: 'custom_product' },
  ])
  expect(config.axes[0].rules[0]).toMatchObject({
    sourceColumnId: 'custom_product',
    target: { columnId: 'product' },
  })
  expect(config.values).toEqual([])
  expect(config.orderColumnIds).toEqual([])
})
