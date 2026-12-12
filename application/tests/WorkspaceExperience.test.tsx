import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it, vi } from 'vitest'
import { WorkspaceOverview } from '../src/workspace/WorkspaceOverview'
import { ObjectCollection } from '../src/workspace/ObjectCollection'
import { definitionFields } from '../src/workspace/objectDetailsModel'
import { ModelExplorer } from '../src/workspace/ModelExplorer'
import { emptySnapshot } from '../src/metadata/types'
import { savedLevel } from './planningFixtures'

it('offers data actions and an explicit reset on Overview', async () => {
  const onNavigate = vi.fn()
  render(<WorkspaceOverview data={emptySnapshot()} loading={false} onNavigate={onNavigate} />)
  expect(screen.getByRole('button', { name: 'Nuke everything' })).toBeVisible()
  await userEvent.click(screen.getByRole('button', { name: 'Add data' }))
  expect(onNavigate).toHaveBeenCalledWith('sources')
})

it('searches and filters saved definitions while retaining edit and delete actions', async () => {
  const user = userEvent.setup()
  const data = emptySnapshot()
  const source = { ...savedLevel('products'), name: 'Products' }
  const grouped = { ...savedLevel('brands', 'products'), name: 'Brands' }
  data.dimensions = [source, grouped]
  const onEdit = vi.fn()
  const onDelete = vi.fn()
  render(
    <ObjectCollection
      objects={data.dimensions}
      data={data}
      editable
      disabled={false}
      onEdit={onEdit}
      onDelete={onDelete}
    />,
  )
  await user.type(screen.getByRole('textbox', { name: 'Search saved definitions' }), 'brands')
  expect(screen.getByText('1 of 2 saved definitions')).toBeVisible()
  await user.click(screen.getByRole('button', { name: 'Edit' }))
  expect(onEdit).toHaveBeenCalledWith(grouped)
  await user.click(screen.getByLabelText('More actions for Brands'))
  await user.click(screen.getByRole('button', { name: 'Delete' }))
  expect(onDelete).toHaveBeenCalledWith(grouped)
  await user.click(screen.getByRole('button', { name: 'Clear search' }))
  await user.selectOptions(screen.getByLabelText('Filter collection'), 'source')
  expect(screen.queryByRole('heading', { name: 'Brands' })).not.toBeInTheDocument()
  expect(screen.getByRole('heading', { name: 'Products' })).toBeVisible()
})

it('keeps internal helper fields out of the semantic field list', () => {
  const value = savedLevel('brands', 'products')
  value.definition.grain.columns[0].name = 'Brand'
  value.definition.hiddenColumnIds = ['lookup_product']
  const data = emptySnapshot()
  data.dimensions = [{ ...savedLevel('products'), name: 'Products' }]
  value.definition.grain.columns.push({
    grainColumnId: 'lookup_product',
    name: 'Internal product',
    populationRef: { columnId: 'pid' },
  })
  expect(definitionFields(value, data).map((c) => c.name)).toEqual(['Brand'])
})

it('renders the object explorer inside the shared sidebar without another navigation panel', () => {
  const host = document.createElement('div')
  document.body.append(host)
  const { container, unmount } = render(
    <ModelExplorer
      portalTarget={host}
      data={emptySnapshot()}
      activeTab="overview"
      editable
      disabled={false}
      onSelect={vi.fn()}
      onCreate={vi.fn()}
    >
      <p>Overview content</p>
    </ModelExplorer>,
  )
  expect(within(host).getByRole('region', { name: 'Object explorer' })).toBeVisible()
  expect(container.querySelector('.model-workbench')).toBeNull()
  expect(screen.getByText('Overview content')).toBeVisible()
  unmount()
  host.remove()
})

it('asks for confirmation before resetting and performs no request when cancelled', async () => {
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
  const fetch = vi.spyOn(globalThis, 'fetch')
  render(<WorkspaceOverview data={emptySnapshot()} loading={false} onNavigate={vi.fn()} />)
  await userEvent.click(screen.getByRole('button', { name: 'Nuke everything' }))
  expect(confirm).toHaveBeenCalledWith(expect.stringContaining('Nuke everything?'))
  expect(fetch).not.toHaveBeenCalled()
  confirm.mockRestore()
  fetch.mockRestore()
})
