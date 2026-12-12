import { DimensionFieldSelection } from './DimensionFieldSelection'
import { useDraftTracker } from '../../workspace/useDraftTracker'
import { ChoicePicker } from '../../workspace/ChoicePicker'
import { saveBeforePreview } from './savedPreview'
import { ViewSqlButton } from '../../components/ViewSqlButton'
import { FilterEditor } from './FilterEditor'
import { TransformationsPanel } from './TransformationsPanel'
import { ObjectPivotEditor } from './ObjectPivotEditor'
import { PlanningResult, type DimensionTableStatus } from '../DimensionTablePanel'
import { metadataApi } from '../api'
import { RawDataPreview } from './RawDataPreview'
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import type { DimensionMembers, SourceColumn } from '../types'
import { Actions, Check, Select, Text, type EditorProps } from './Fields'

export function DimensionMembersEditor({
  initial,
  data,
  onSave,
  onSaveForPreview,
  editing,
  onCancel,
  busy,
  guided = false,
  onDirty,
  base,
  populationControl,
}: EditorProps<DimensionMembers> & {
  base?: string
  populationControl?: (value: DimensionMembers) => ReactNode
}) {
  const Picker = guided ? ChoicePicker : Select
  const [value, set] = useState(initial)
  useDraftTracker(value, initial, onDirty)
  const form = useRef<HTMLFormElement>(null)
  const d = value.definition
  const update = (patch: Partial<typeof d>) =>
    set((current) => ({ ...current, definition: { ...current.definition, ...patch } }))
  const source = data.sources.find((s) => s.objectId === d.sourceId)
  const [inputColumns, setInputColumns] = useState<SourceColumn[] | null>(null)
  const [preview, setPreview] = useState<DimensionTableStatus | null>(null)
  const [previewBusy, setPreviewBusy] = useState(false)
  const [previewError, setPreviewError] = useState('')
  const previewRequest = useRef<AbortController | null>(null)
  useEffect(() => {
    previewRequest.current?.abort()
    setPreview(null)
    setPreviewError('')
    setPreviewBusy(false)
    return () => previewRequest.current?.abort()
  }, [value])
  const reconcileColumns = useCallback((columns: SourceColumn[] | null) => {
    setInputColumns(columns)
    setPreview(null)
    if (!columns) return
    set((current) => {
      const d = current.definition
      const previous = new Map(d.columns.map((c) => [c.sourceColumnId, c]))
      const next = columns.map((c) =>
        previous.has(c.columnId)
          ? { ...previous.get(c.columnId)!, name: c.name }
          : { columnId: c.columnId, name: c.name, displayName: c.name, sourceColumnId: c.columnId },
      )
      const ids = new Set(next.map((c) => c.columnId))
      const oldIds = new Set(d.columns.map((c) => c.columnId))
      const keys = d.keyColumnIds.filter((cid) => ids.has(cid))
      const time =
        d.time && ids.has(d.time.dateColumnId) && ids.has(d.time.orderingColumnId) ? d.time : null
      const definition = {
        ...d,
        columns: next,
        keyColumnIds: keys,
        labelColumnId: ids.has(d.labelColumnId)
          ? d.labelColumnId
          : (keys[0] ?? next[0]?.columnId ?? ''),
        attributeColumnIds: [
          ...new Set([
            ...d.attributeColumnIds.filter((cid) => ids.has(cid)),
            ...next.filter((c) => !oldIds.has(c.columnId)).map((c) => c.columnId),
          ]),
        ],
        time,
      }
      return JSON.stringify(definition) === JSON.stringify(d)
        ? current
        : { ...current, definition, isTimeDim: !!time }
    })
  }, [])
  const cols = d.columns.map((c) => ({ value: c.columnId, label: c.displayName }))
  const exposed = new Set([...d.keyColumnIds, ...d.attributeColumnIds])
  return (
    <form
      className="dimension-definition-form"
      ref={form}
      onSubmit={(e) => {
        e.preventDefault()
        void onSave({
          ...value,
          displayName: value.name,
          definition: { ...d, attributeColumnIds: [...exposed] },
        })
      }}
    >
      <div className="meta-grid">
        <Text
          label="Dimension name"
          value={value.name}
          onChange={(name) => set({ ...value, name, displayName: name })}
        />
        {guided && (
          <Text
            label="Description"
            value={value.description}
            required={false}
            onChange={(description) => set({ ...value, description })}
          />
        )}
      </div>
      {populationControl?.(value)}
      <div className="meta-grid">
        <Picker
          label={guided ? 'Source table' : 'Managed table'}
          value={d.sourceId}
          items={data.sources
            .filter(
              (s) =>
                s.definition.inScope &&
                (!s.definition.category ||
                  ['dimension', 'supporting'].includes(s.definition.category)),
            )
            .map((s) => ({
              value: s.objectId,
              label: s.name,
              detail: `${s.definition.columns.length} fields · ${s.definition.columns
                .slice(0, 3)
                .map((c) => c.name)
                .join(', ')}`,
            }))}
          onChange={(sourceId) => {
            const s = data.sources.find((s) => s.objectId === sourceId)
            if (!s) return
            set({
              ...value,
              ...(guided && !editing && !value.name.trim()
                ? { name: s.name, displayName: s.name }
                : {}),
              isTimeDim: false,
              definition: {
                sourceId,
                columns: s.definition.columns.map((c) => ({
                  columnId: c.columnId,
                  name: c.name,
                  displayName: c.name,
                  sourceColumnId: c.columnId,
                })),
                keyColumnIds: s.definition.keyColumns,
                labelColumnId:
                  s.definition.keyColumns[0] ?? s.definition.columns[0]?.columnId ?? '',
                attributeColumnIds: s.definition.columns.map((c) => c.columnId),
                time: null,
                filters: null,
              },
            })
          }}
        />
      </div>
      <TransformationsPanel
        label="Dimension transformations"
        tabs={[
          {
            label: 'Filters',
            configured: !!d.filters,
            content: (
              <FilterEditor
                embedded
                value={d.filters}
                onChange={(filters) => update({ filters })}
                columns={d.columns.map((c) => ({
                  columnId: c.columnId,
                  name: c.displayName,
                  physicalType: (inputColumns ?? source?.definition.columns ?? []).find(
                    (s) => s.columnId === c.sourceColumnId,
                  )?.physicalType,
                }))}
              />
            ),
          },
          {
            label: 'Pivot Data',
            configured: !!d.pivot?.enabled,
            content: (
              <ObjectPivotEditor
                showConfiguration
                key={d.sourceId}
                objectId={value.objectId}
                source={source}
                base={base}
                kind="dimension-members"
                value={d.pivot}
                onChange={(pivot) => {
                  update({ pivot })
                  setPreview(null)
                }}
                onColumns={reconcileColumns}
                disabled={busy || previewBusy}
              />
            ),
          },
        ]}
      />
      {d.columns.length > 0 && (
        <DimensionFieldSelection
          value={d}
          sourceColumns={inputColumns ?? source?.definition.columns ?? []}
          onChange={update}
        />
      )}
      <Check
        label="Time dimension"
        value={value.isTimeDim}
        onChange={(isTimeDim) =>
          set({
            ...value,
            isTimeDim,
            definition: {
              ...d,
              time: isTimeDim
                ? {
                    baseGrain: 'day',
                    dateColumnId: d.keyColumnIds[0] ?? '',
                    orderingColumnId: d.keyColumnIds[0] ?? '',
                  }
                : null,
            },
          })
        }
      />
      {value.isTimeDim && d.time && (
        <div className="meta-grid">
          <Select
            label="Time grain"
            value={d.time.baseGrain}
            items={['day', 'week', 'month']}
            onChange={(v) =>
              update({ time: { ...d.time!, baseGrain: v as 'day' | 'week' | 'month' } })
            }
          />
          <Select
            label="Date column"
            value={d.time.dateColumnId}
            items={cols}
            onChange={(dateColumnId) => update({ time: { ...d.time!, dateColumnId } })}
          />
          <Select
            label="Ordering column"
            value={d.time.orderingColumnId}
            items={cols}
            onChange={(orderingColumnId) => update({ time: { ...d.time!, orderingColumnId } })}
          />
        </div>
      )}
      <details className="meta-advanced">
        <summary>More settings</summary>
        <Select
          label="Member label column"
          value={d.labelColumnId}
          items={cols}
          onChange={(labelColumnId) => update({ labelColumnId })}
        />
        <Text
          label="Description"
          value={value.description}
          required={false}
          onChange={(description) => set({ ...value, description })}
        />
      </details>

      {previewError && (
        <p className="meta-error" role="alert">
          {previewError}
        </p>
      )}
      {preview && (
        <PlanningResult data={preview} name={value.name + ' — transformed'} showRefresh={false} />
      )}
      <RawDataPreview
        source={source}
        disabled={busy || previewBusy}
        renderActions={(rawButton) => (
          <Actions
            busy={busy || previewBusy}
            canSave={d.keyColumnIds.length > 0 && (!d.pivot?.enabled || !!inputColumns)}
            onCancel={onCancel}
          >
            {rawButton}
            <button
              type="button"
              className="secondary-button"
              disabled={
                !base ||
                !source ||
                !d.keyColumnIds.length ||
                (d.pivot?.enabled && !inputColumns) ||
                previewBusy ||
                busy
              }
              onClick={async () => {
                if (!form.current?.reportValidity()) return
                try {
                  if (
                    !(await saveBeforePreview(
                      {
                        ...value,
                        displayName: value.name,
                        definition: { ...d, attributeColumnIds: [...exposed] },
                      },
                      initial,
                      editing,
                      onSaveForPreview,
                    ))
                  )
                    return
                } catch (e) {
                  setPreviewError(e instanceof Error ? e.message : 'Save failed.')
                  return
                }
                const controller = new AbortController()
                previewRequest.current?.abort()
                previewRequest.current = controller
                setPreviewBusy(true)
                setPreviewError('')
                setPreview(null)
                try {
                  const result = await metadataApi.request<DimensionTableStatus>(
                    base + '/dimension-members/' + value.objectId + '/preview',
                    'GET',
                    undefined,
                    undefined,
                    controller.signal,
                  )
                  if (!controller.signal.aborted) setPreview(result)
                } catch (e) {
                  if (!controller.signal.aborted)
                    setPreviewError(e instanceof Error ? e.message : 'Preview failed.')
                } finally {
                  if (!controller.signal.aborted) setPreviewBusy(false)
                }
              }}
            >
              {previewBusy ? 'Loading preview…' : 'Preview'}
            </button>
            <ViewSqlButton
              disabled={
                !base ||
                !source ||
                !d.keyColumnIds.length ||
                (d.pivot?.enabled && !inputColumns) ||
                previewBusy ||
                busy
              }
              loadSql={(signal) => {
                if (!form.current?.reportValidity())
                  throw new Error('Complete the required fields first.')
                return metadataApi.request(
                  base + '/dimension-members/' + value.objectId + '/preview?sql_only=true',
                  'GET',
                  undefined,
                  undefined,
                  signal,
                )
              }}
            />
          </Actions>
        )}
      />
    </form>
  )
}
