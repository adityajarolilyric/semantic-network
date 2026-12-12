import { SupportingTableDetails } from '../src/workspace/SupportingTableDetails'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest'
import { CategoryDialog, type CategoryPlan } from '../src/workspace/CategoryDialog'
import { TableCatalog } from '../src/components/TableCatalog'
import { ModelExplorer } from '../src/workspace/ModelExplorer'
import { metadataApi } from '../src/metadata/api'
import { emptySnapshot, type Source } from '../src/metadata/types'
import { sourceCategory } from '../src/workspace/tableCategories'

const source: Source = {
  kind: 'source',
  objectId: 's',
  name: 'Items',
  description: '',
  definition: {
    tableName: 'Items',
    inScope: true,
    keyColumns: [],
    columns: [
      { columnId: 'id', name: 'item_id', physicalType: 'String', nullable: false },
      { columnId: 'qty', name: 'qty', physicalType: 'Float64', nullable: false },
    ],
  },
}
const plan: CategoryPlan = {
  category: 'dimension',
  sourceVersion: 4,
  revisionVersion: 7,
  keyColumnIds: ['id'],
  keyOptions: source.definition.columns,
  requiresKeys: true,
  remove: [{ objectId: 'old', name: 'Old transaction', kind: 'transaction' }],
  create: [{ objectId: 'dim', name: 'Items', kind: 'dimension' }],
  blockers: [],
  canApply: true,
}
const original = HTMLDialogElement.prototype.showModal
beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute('open', '')
  }
})
afterAll(() => {
  HTMLDialogElement.prototype.showModal = original
})
afterEach(() => vi.restoreAllMocks())

it('allows category assignment from Data Library while showing the inferred role', async () => {
  const change = vi.fn()
  render(
    <TableCatalog
      tables={[{ name: 'Items', engine: 'MergeTree', rowCount: 2, columnCount: 2 }]}
      selected={null}
      loading={false}
      error=""
      truncated={false}
      onSelect={vi.fn()}
      onRefresh={vi.fn()}
      management={{
        managed: new Set(['Items']),
        disabled: false,
        onChange: vi.fn(),
        categories: { Items: 'auto_transaction' },
        onCategoryChange: change,
      }}
    />,
  )
  expect(screen.getByLabelText('Category for Items')).toHaveValue('auto_transaction')
  await userEvent.selectOptions(screen.getByLabelText('Category for Items'), 'dimension')
  expect(change).toHaveBeenCalledWith('Items', 'dimension')
})

it('shows impact and commits one versioned backend category command', async () => {
  const saved = vi.fn()
  const request = vi
    .spyOn(metadataApi, 'request')
    .mockImplementation(async (_path, method) =>
      method === 'PUT' ? ({ source, warnings: [] } as never) : (plan as never),
    )
  render(
    <CategoryDialog
      source={source}
      category="dimension"
      base="/scope"
      onClose={vi.fn()}
      onSaved={saved}
      onChanged={vi.fn()}
    />,
  )
  expect(await screen.findByText('Definitions to replace')).toBeVisible()
  expect(screen.getByText('Old transaction')).toBeVisible()
  await waitFor(() => expect(screen.getByRole('button', { name: 'Apply category' })).toBeEnabled())
  expect(screen.getByLabelText(/item_id/)).toBeChecked()
  await userEvent.click(screen.getByRole('button', { name: 'Apply category' }))
  await waitFor(() => expect(saved).toHaveBeenCalledWith([]))
  expect(request.mock.calls.filter(([, method]) => method === 'PUT')).toEqual([
    [
      '/scope/sources/s/category',
      'PUT',
      { category: 'dimension', keyColumnIds: ['id'], expectedRevisionVersion: 7 },
      4,
    ],
  ])
})

it('blocks conversion when another measure depends on the transaction', async () => {
  const request = vi.spyOn(metadataApi, 'request').mockResolvedValue({
    ...plan,
    canApply: false,
    blockers: ['Sales Qty depends on Sales. Reassign or remove that dependency first.'],
  } as never)
  render(
    <CategoryDialog
      source={source}
      category="dimension"
      base="/scope"
      onClose={vi.fn()}
      onSaved={vi.fn()}
      onChanged={vi.fn()}
    />,
  )
  expect(await screen.findByText(/Sales Qty depends on Sales/)).toBeVisible()
  expect(screen.getByRole('button', { name: 'Apply category' })).toBeDisabled()
  expect(request.mock.calls.some(([, method]) => method === 'PUT')).toBe(false)
})

it('shows a supporting table in the explorer and keeps category metadata authoritative', async () => {
  const data = emptySnapshot()
  data.sources = [
    {
      ...source,
      definition: { ...source.definition, category: 'supporting' },
      modelId: 'm',
      revisionId: 'r',
      createdAt: '',
      updatedAt: '',
      version: 1,
    },
  ]
  const select = vi.fn()
  expect(sourceCategory(data.sources[0], data)).toBe('supporting')
  render(
    <ModelExplorer
      data={data}
      activeTab="supporting"
      editable
      disabled={false}
      onCreate={vi.fn()}
      onSelect={select}
    >
      <p>Details</p>
    </ModelExplorer>,
  )
  expect(screen.getByRole('treeitem', { name: 'Supporting Tables 1' })).toBeVisible()
  await userEvent.click(screen.getByRole('treeitem', { name: 'Items' }))
  expect(select).toHaveBeenCalledWith(data.sources[0])
})

it('saves supporting primary keys with the existing versioned source API', async () => {
  const saved = vi.fn()
  const response = {
    ...source,
    definition: { ...source.definition, category: 'supporting', keyColumns: ['id'] },
    version: 5,
  }
  const request = vi.spyOn(metadataApi, 'request').mockResolvedValue(response as never)
  render(<SupportingTableDetails source={source} version={4} base="/scope" onSaved={saved} />)
  const user = userEvent.setup()
  await user.click(screen.getByRole('button', { name: 'Edit Primary keys' }))
  await user.click(
    within(screen.getByRole('group', { name: 'Primary keys' })).getByLabelText('item_id'),
  )
  await user.click(screen.getByRole('button', { name: 'Save keys' }))
  await waitFor(() => expect(saved).toHaveBeenCalledWith(response))
  expect(request).toHaveBeenCalledWith(
    '/scope/sources/s',
    'PUT',
    expect.objectContaining({ definition: expect.objectContaining({ keyColumns: ['id'] }) }),
    4,
  )
})
