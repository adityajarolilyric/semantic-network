import { fireEvent, render, renderHook, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it, vi } from 'vitest'
import { ModelExplorer } from '../src/workspace/ModelExplorer'
import { ChoicePicker } from '../src/workspace/ChoicePicker'
import { useDraftTracker } from '../src/workspace/useDraftTracker'
import { emptySnapshot } from '../src/metadata/types'
import { savedLevel } from './planningFixtures'

it('opens objects from a searchable grouped tree and exposes keyboard navigation', async () => {
  const user = userEvent.setup()
  const data = emptySnapshot()
  data.dimensions = [
    { ...savedLevel('products'), name: 'Products' },
    { ...savedLevel('brands', 'products'), name: 'Brands' },
  ]
  const select = vi.fn()
  render(
    <ModelExplorer
      data={data}
      activeTab="dimensions"
      disabled={false}
      editable
      onCreate={vi.fn()}
      onSelect={select}
      selectedId="products"
    >
      <p>Detail editor</p>
    </ModelExplorer>,
  )
  const tree = screen.getByRole('tree', { name: 'Business objects' })
  tree.focus()
  expect(screen.getByRole('treeitem', { name: 'Dimensions 2' })).toHaveFocus()
  await user.keyboard('{ArrowDown}{Enter}')
  expect(select).toHaveBeenCalledWith(data.dimensions[1])
  expect(screen.getByRole('treeitem', { name: 'Products' })).toHaveAttribute(
    'aria-selected',
    'true',
  )
  await user.type(screen.getByLabelText('Find an object'), 'product')
  expect(within(tree).queryByRole('treeitem', { name: 'Brands' })).not.toBeInTheDocument()
  expect(screen.getByText('Detail editor')).toBeVisible()
})

it('offers creation within a group and can collapse the object list', async () => {
  const create = vi.fn()
  const data = emptySnapshot()
  data.dimensions = [savedLevel('products')]
  render(
    <ModelExplorer
      data={data}
      activeTab="dimensions"
      disabled={false}
      editable
      onCreate={create}
      onSelect={vi.fn()}
    >
      <p>Detail</p>
    </ModelExplorer>,
  )
  await userEvent.click(screen.getByLabelText('Add to Transactions'))
  expect(create).toHaveBeenCalledWith('transactions')
  await userEvent.click(screen.getByRole('treeitem', { name: 'Dimensions 1' }))
  expect(screen.queryByRole('treeitem', { name: 'PRODUCTS' })).not.toBeInTheDocument()
})

it('searches descriptive choices and returns the stable identifier', async () => {
  const onChange = vi.fn()
  render(
    <ChoicePicker
      label="Dataset"
      value=""
      items={[
        { value: 'source_1', label: 'Forecast', detail: 'Quantity and week' },
        { value: 'source_2', label: 'Products' },
      ]}
      onChange={onChange}
    />,
  )
  await userEvent.type(screen.getByLabelText('Search Dataset'), 'week')
  expect(screen.queryByRole('button', { name: 'Products' })).not.toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: /Forecast/ }))
  expect(onChange).toHaveBeenCalledWith('source_1')
})

it('opens missing required choices when the form is validated', async () => {
  render(
    <form aria-label="Setup">
      <ChoicePicker label="Dataset" value="" items={[]} onChange={vi.fn()} />
      <button>Save</button>
    </form>,
  )
  fireEvent.invalid(screen.getByLabelText('Dataset'))
  expect(screen.getByLabelText('Search Dataset')).toBeVisible()
  expect(screen.getByText('Choose an option to continue.')).toBeVisible()
})

it('tracks formula and selector changes and resets only after a new saved input arrives', () => {
  const onDirty = vi.fn()
  const initial = { name: 'Original' }
  const { rerender } = renderHook(({ draft, saved }) => useDraftTracker(draft, saved, onDirty), {
    initialProps: { draft: { formula: 'a = [b]' }, saved: initial },
  })
  expect(onDirty).toHaveBeenLastCalledWith(false)
  rerender({ draft: { formula: 'a = [b] + 2' }, saved: initial })
  expect(onDirty).toHaveBeenLastCalledWith(true)
  rerender({ draft: { formula: 'a = [b] + 2' }, saved: { name: 'Saved' } })
  expect(onDirty).toHaveBeenLastCalledWith(false)
})
