import { ApiError } from '../src/lib/api'
import { useRef, useState } from 'react'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { MetadataWorkspace, type Tab } from '../src/metadata/MetadataWorkspace'
import { metadataApi } from '../src/metadata/api'
import {
  emptySnapshot,
  type ObjectInput,
  type ObjectDocument,
  type Transaction,
} from '../src/metadata/types'
import { useDraftTracker } from '../src/workspace/useDraftTracker'
import { contextGraphFixture } from './fixtures/contextGraph'

const data = emptySnapshot()
const envelope = {
  modelId: 'model',
  revisionId: 'revision',
  version: 1,
  createdAt: '',
  updatedAt: '',
}
function record(id: string, name: string): Transaction & typeof envelope {
  return {
    ...envelope,
    objectId: id,
    kind: 'transaction',
    name,
    displayName: name,
    description: '',
    definition: {
      sourceId: 'source',
      dimensionId: null,
      grainColumnIds: ['product'],
      mappingMode: 'direct',
      keyMappings: [],
      expectedRowsPerGrain: 'many',
      unmatchedGrainPolicy: 'reject',
    },
  }
}
const refresh = vi.fn()
vi.mock('../src/metadata/useMetadata', () => ({
  useMetadata: () => ({
    data,
    model: { modelId: 'model' },
    revision: { ...envelope, approvalStatus: 'draft' },
    models: [],
    revisions: [],
    loading: false,
    error: '',
    refresh,
  }),
}))
// Isolate workspace navigation/version orchestration; the real editors have their own tests.
vi.mock('../src/metadata/editors/TransactionEditor', () => ({ TransactionEditor: DraftEditor }))
vi.mock('../src/metadata/editors/DimensionEditor', () => ({ DimensionEditor: DraftEditor }))
function DraftEditor({
  initial,
  onSave,
  onDirty,
}: {
  initial: ObjectInput
  onSave: (value: ObjectInput) => Promise<void>
  onDirty?: (dirty: boolean) => void
}) {
  const [value, setValue] = useState(initial)
  useDraftTracker(value, initial, onDirty)
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        void onSave(value)
      }}
    >
      <label>
        Record name
        <input value={value.name} onChange={(e) => setValue({ ...value, name: e.target.value })} />
      </label>
      <button>Save record</button>
    </form>
  )
}
function Workspace() {
  const [tab, setTab] = useState<Tab>('transactions')
  const guard = useRef<((tab: Tab) => void) | null>(null)
  return (
    <>
      <button onClick={() => (guard.current ? guard.current('overview') : setTab('overview'))}>
        Open overview
      </button>
      <MetadataWorkspace tab={tab} onTab={setTab} navigationGuard={guard}>
        {() => null}
      </MetadataWorkspace>
    </>
  )
}
const originalScroll = Element.prototype.scrollIntoView
const originalModal = HTMLDialogElement.prototype.showModal
beforeAll(() => {
  Element.prototype.scrollIntoView = vi.fn()
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute('open', '')
  }
})
afterAll(() => {
  Element.prototype.scrollIntoView = originalScroll
  HTMLDialogElement.prototype.showModal = originalModal
})
beforeEach(() => {
  Object.assign(data, emptySnapshot())
  data.transactions = [record('sales', 'Sales'), record('forecast', 'Forecast')]
  refresh.mockClear()
})

it('allows changing Base Dimension while inspecting a saved dimension and uses the latest revision version', async () => {
  Object.assign(data, contextGraphFixture())
  const request = vi.spyOn(metadataApi, 'request').mockImplementation(async (path, method) => {
    if (path === '/models/model/revisions/revision' && method !== 'PUT')
      return { ...envelope, version: 7 } as never
    return { columns: [] } as never
  })
  const user = userEvent.setup()
  render(
    <MetadataWorkspace tab="dimensions" onTab={vi.fn()}>
      {() => null}
    </MetadataWorkspace>,
  )
  await user.click(screen.getByRole('treeitem', { name: /^Product Location Week/ }))
  await user.click(screen.getByText('Planning defaults', { exact: false }))
  const picker = screen.getByRole('combobox', { name: 'Base Dimension' })
  expect(picker).toBeEnabled()
  await user.selectOptions(picker, 'base')
  await waitFor(() =>
    expect(request).toHaveBeenCalledWith(
      '/models/model/revisions/revision',
      'PUT',
      { baseDimensionId: 'base', changeReason: undefined },
      7,
    ),
  )
  expect(await screen.findByText('Base Dimension saved.')).toBeVisible()
  expect(screen.getByRole('button', { name: 'Edit definition' })).toBeVisible()
  expect(refresh).toHaveBeenCalled()
})

it('protects unsaved dimension changes and enables Base Dimension again when the draft is restored', async () => {
  Object.assign(data, contextGraphFixture())
  vi.spyOn(metadataApi, 'request').mockResolvedValue({ columns: [] })
  const user = userEvent.setup()
  render(
    <MetadataWorkspace tab="dimensions" onTab={vi.fn()}>
      {() => null}
    </MetadataWorkspace>,
  )
  await user.click(screen.getByRole('treeitem', { name: /^Product Location Week/ }))
  await user.click(screen.getByText('Planning defaults', { exact: false }))
  await user.click(screen.getByRole('button', { name: 'Edit definition' }))
  const picker = screen.getByRole('combobox', { name: 'Base Dimension' })
  expect(picker).toBeEnabled()
  fireEvent.change(screen.getByLabelText('Record name'), { target: { value: 'Unsaved dimension' } })
  expect(picker).toBeDisabled()
  expect(picker).toHaveAccessibleDescription(
    'Save or cancel your dimension changes before changing the Base Dimension.',
  )
  fireEvent.change(screen.getByLabelText('Record name'), {
    target: { value: 'Product Location Week' },
  })
  expect(picker).toBeEnabled()
})

it('keeps the inline editor open after Save and advances its expected version', async () => {
  const save = vi
    .spyOn(metadataApi, 'save')
    .mockImplementation(
      async (_model, _revision, input, version) =>
        ({ ...input, ...envelope, version: (version ?? 0) + 1 }) as ObjectDocument,
    )
  const user = userEvent.setup()
  render(<Workspace />)
  await user.click(screen.getByRole('treeitem', { name: 'Sales' }))
  await user.click(screen.getByRole('button', { name: 'Edit definition' }))
  fireEvent.change(screen.getByLabelText('Record name'), { target: { value: 'Sales revised' } })
  await user.click(screen.getByRole('button', { name: 'Save record' }))
  await waitFor(() => expect(screen.getByText('Changes saved.')).toBeVisible())
  expect(screen.getByLabelText('Record name')).toHaveValue('Sales revised')
  expect(save.mock.calls[0][3]).toBe(1)
  fireEvent.change(screen.getByLabelText('Record name'), { target: { value: 'Sales final' } })
  await user.click(screen.getByRole('button', { name: 'Save record' }))
  await waitFor(() => expect(save).toHaveBeenCalledTimes(2))
  expect(save.mock.calls[1][3]).toBe(2)
  save.mockRestore()
})

it('keeps a draft when switching is cancelled and opens the next object after discard', async () => {
  const user = userEvent.setup()
  render(<Workspace />)
  await user.click(screen.getByRole('treeitem', { name: 'Sales' }))
  await user.click(screen.getByRole('button', { name: 'Edit definition' }))
  fireEvent.change(screen.getByLabelText('Record name'), { target: { value: 'Unsaved draft' } })
  await user.click(screen.getByRole('treeitem', { name: 'Forecast' }))
  expect(screen.getByRole('dialog', { name: 'Keep your changes?' })).toBeVisible()
  await user.click(screen.getByRole('button', { name: 'Stay and edit' }))
  expect(screen.getByLabelText('Record name')).toHaveValue('Unsaved draft')
  await user.click(screen.getByRole('treeitem', { name: 'Forecast' }))
  await user.click(screen.getByRole('button', { name: 'Discard changes' }))
  expect(screen.getByLabelText('Record name')).toHaveValue('Forecast')
})

it('protects the draft when leaving through the main application navigation', async () => {
  const user = userEvent.setup()
  render(<Workspace />)
  await user.click(screen.getByRole('treeitem', { name: 'Sales' }))
  await user.click(screen.getByRole('button', { name: 'Edit definition' }))
  fireEvent.change(screen.getByLabelText('Record name'), { target: { value: 'Unsaved draft' } })
  await user.click(screen.getByRole('button', { name: 'Open overview' }))
  expect(screen.getByRole('dialog', { name: 'Keep your changes?' })).toBeVisible()
  await user.click(screen.getByRole('button', { name: 'Discard changes' }))
  expect(screen.queryByRole('region', { name: 'Metadata editor' })).not.toBeInTheDocument()
})

it('leaves a failed save editable and continues to protect its draft', async () => {
  const save = vi
    .spyOn(metadataApi, 'save')
    .mockRejectedValue(new Error('Metadata is temporarily unavailable'))
  const user = userEvent.setup()
  render(<Workspace />)
  await user.click(screen.getByRole('treeitem', { name: 'Sales' }))
  await user.click(screen.getByRole('button', { name: 'Edit definition' }))
  fireEvent.change(screen.getByLabelText('Record name'), { target: { value: 'Retry this draft' } })
  await user.click(screen.getByRole('button', { name: 'Save record' }))
  expect(await screen.findByText('Metadata is temporarily unavailable')).toBeVisible()
  expect(screen.getByLabelText('Record name')).toHaveValue('Retry this draft')
  await user.click(screen.getByRole('treeitem', { name: 'Forecast' }))
  expect(screen.getByRole('dialog', { name: 'Keep your changes?' })).toBeVisible()
  save.mockRestore()
})

it('opens the Measure form directly with both types available', async () => {
  render(
    <MetadataWorkspace tab="measures" onTab={vi.fn()}>
      {() => null}
    </MetadataWorkspace>,
  )
  await userEvent.click(screen.getByRole('button', { name: 'Add metric' }))
  expect(screen.queryByText('Track a value from records')).not.toBeInTheDocument()
  expect(screen.getByRole('radio', { name: 'Reference' })).toBeChecked()
  await userEvent.click(screen.getByRole('radio', { name: 'Calculated' }))
  expect(screen.getByRole('radio', { name: 'Calculated' })).toBeChecked()
  expect(screen.queryByText('Calculate a business result')).not.toBeInTheDocument()
})

it('keeps request references behind technical details for actionable business errors', async () => {
  const save = vi
    .spyOn(metadataApi, 'save')
    .mockRejectedValue(
      new ApiError(
        'A measure named “forecast_qty” already exists. Try “forecast_qty_2”.',
        'duplicate_name',
        409,
        'request-reference',
      ),
    )
  const user = userEvent.setup()
  render(<Workspace />)
  await user.click(screen.getByRole('treeitem', { name: 'Sales' }))
  await user.click(screen.getByRole('button', { name: 'Edit definition' }))
  await user.click(screen.getByRole('button', { name: 'Save record' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('Try “forecast_qty_2”')
  expect(screen.getByText('Request ID: request-reference')).not.toBeVisible()
  await user.click(screen.getByText('Technical details', { exact: true }))
  expect(screen.getByText('Request ID: request-reference')).toBeVisible()
  save.mockRestore()
})
