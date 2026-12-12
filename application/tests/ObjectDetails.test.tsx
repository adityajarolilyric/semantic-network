import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'
import { ObjectDetails } from '../src/workspace/ObjectDetails'
import { detailRelationships } from '../src/workspace/objectDetailsModel'
import { metadataApi } from '../src/metadata/api'
import { contextGraphFixture } from './fixtures/contextGraph'

afterEach(() => vi.restoreAllMocks())
function setup(dirty = false, metric = false, failure = false) {
  const data = contextGraphFixture()
  const object = metric
    ? data.measures.find((m) => m.objectId === 'fqty')!
    : data.dimensions.find((d) => d.objectId === 'base')!
  const request = vi.spyOn(metadataApi, 'request').mockImplementation(async (path) => {
    if (failure) throw new Error('Stored schema unavailable')
    if (path.includes('preview=true') || path.endsWith('/preview'))
      return {
        state: 'ready',
        rowCount: 159,
        columns: [
          { columnId: 'key', name: 'product_id', physicalType: 'String' },
          { columnId: 'fqty', name: 'Forecast Qty', physicalType: 'Float64' },
          { columnId: 'sqty', name: 'Sales Qty', physicalType: 'Float64' },
        ],
        rows: Array.from({ length: 60 }, (_, i) => ['P' + i, '100', '90']),
      } as never
    return {
      columns: [
        { columnId: 'key', name: 'product_id', physicalType: 'String' },
        { columnId: 'brand', name: 'brand', physicalType: 'String' },
      ],
    } as never
  })
  const props = {
    object,
    data,
    base: '/scope',
    version: 1,
    dirty,
    editable: true,
    busy: false,
    onSelect: vi.fn(),
    onDelete: vi.fn(),
  }
  const view = render(
    <ObjectDetails {...props}>
      <label>
        Draft formula
        <input defaultValue="original" />
      </label>
    </ObjectDetails>,
  )
  return { ...view, props, request, user: userEvent.setup() }
}

it('inspects saved semantic fields before opening the full inline editor', async () => {
  const { request, user } = setup()
  const fields = await screen.findByRole('table')
  expect((await within(fields).findAllByText('brand'))[0]).toBeVisible()
  expect(screen.getByLabelText('Draft formula')).not.toBeVisible()
  expect(request).toHaveBeenCalledWith(
    '/scope/dimensions/base/schema',
    'GET',
    undefined,
    undefined,
    expect.any(AbortSignal),
  )
  expect(request.mock.calls.some(([path]) => path.includes('preview'))).toBe(false)
  await user.click(screen.getByRole('button', { name: 'Edit definition' }))
  expect(screen.getByLabelText('Draft formula')).toBeVisible()
  await user.clear(screen.getByLabelText('Draft formula'))
  await user.type(screen.getByLabelText('Draft formula'), 'draft = 42')
  await user.click(screen.getByRole('tab', { name: /Attributes/ }))
  await user.click(screen.getByRole('button', { name: 'Edit definition' }))
  expect(screen.getByLabelText('Draft formula')).toHaveValue('draft = 42')
})

it('does not read a saved preview while a dirty definition needs saving', async () => {
  const { request, user } = setup(true)
  await user.click(screen.getByRole('tab', { name: 'Preview' }))
  expect(screen.getByRole('heading', { name: 'Save your definition first' })).toBeVisible()
  expect(request.mock.calls.some(([path]) => path.endsWith('/preview'))).toBe(false)
})

it('shows at most 50 rows with the total and excludes other metrics from a metric preview', async () => {
  const { user } = setup(false, true)
  await user.click(screen.getByRole('tab', { name: 'Preview' }))
  expect(await screen.findByText('50/159 rows')).toBeVisible()
  const preview = screen.getByRole('table')
  expect(within(preview).getByText('Forecast Qty')).toBeVisible()
  expect(within(preview).queryByText('Sales Qty')).not.toBeInTheDocument()
  expect(within(preview).getAllByRole('row')).toHaveLength(51)
})

it('lets people follow an actual saved relationship to another object', async () => {
  const { user, props } = setup()
  await user.click(
    within(screen.getByRole('complementary', { name: 'Object relationships' })).getByRole(
      'button',
      { name: 'Brand Zone Week' },
    ),
  )
  expect(props.onSelect).toHaveBeenCalledWith(
    props.data.dimensions.find((d) => d.objectId === 'derived'),
  )
})

it('does not count internal transaction grains as entities or duplicate their record link', () => {
  const data = contextGraphFixture()
  const records = data.transactions.find((t) => t.objectId === 'standalone')!
  const orders = data.measures.find((m) => m.objectId === 'orders')!
  const consumers = detailRelationships(records, data).consumers
  expect(consumers.some((link) => link.node.kind === 'grain')).toBe(false)
  const inputs = detailRelationships(orders, data).inputs
  expect(inputs.filter((link) => link.object?.objectId === 'standalone')).toHaveLength(1)
})

it('loads a schema error visibly while keeping the definition editable', async () => {
  const { user } = setup(false, false, true)
  expect(await screen.findByRole('alert')).toHaveTextContent('Stored schema unavailable')
  await user.click(screen.getByRole('button', { name: 'Edit definition' }))
  expect(screen.getByLabelText('Draft formula')).toBeVisible()
})
