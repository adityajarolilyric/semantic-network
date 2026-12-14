import { withoutJoinFields, retainMappedAttributes } from './mappingAttributes'
import { CompactFields, FieldSelector } from './DimensionFieldSelection'
import { useDraftTracker } from '../../workspace/useDraftTracker'
import { saveBeforePreview } from './savedPreview'
import { ViewSqlButton } from '../../components/ViewSqlButton'
import { useDimensionCatalog } from '../useDimensionCatalog'
import { usePopulationInputColumns } from './usePopulationInputColumns'
import { usePopulationSources } from './usePopulationSources'
import { DimensionOutputEditor } from './DimensionOutputEditor'
import { FilterEditor } from './FilterEditor'
import { TransformationsPanel } from './TransformationsPanel'
import { useFilterColumns } from './useFilterColumns'
import { projectionAttributes } from '../projectionColumns'
import { FieldHelp } from '../../components/FieldHelp'
import { useEffect, useRef, useState } from 'react'
import { metadataApi } from '../api'
import { PlanningResult, type DimensionTableStatus } from '../DimensionTablePanel'
import { projectionBindings } from '../projectionBindings'
import { dimensionKeyOptions } from '../dimensionKeyOptions'
import { PopulationRemapping, type PopulationMappingOption } from './PopulationRemapping'
import { inputOf, type Binding, type GrainColumn, type Dimension, type Population } from '../types'
import { IdentityFields, options, Select, type EditorProps } from './Fields'
export function DimensionEditor({
  initial,
  data,
  editing,
  onSave,
  onSaveForPreview,
  onCancel,
  busy,
  onDirty,
  base,
  savedVersion,
  readOnly = false,
  onSourcePopulation,
}: EditorProps<Dimension> & {
  base?: string
  savedVersion?: number
  onBuilt?: () => void
  onPersisted?: (input: Dimension, version: number, close: boolean) => void
  readOnly?: boolean
  onSourcePopulation?: (value: Dimension) => void
}) {
  const dimensionMembers = useDimensionCatalog(data, base)
  const [value, set] = useState(initial)
  useDraftTracker(value, initial, onDirty)
  const form = useRef<HTMLFormElement>(null)
  const [tableStatus, setTableStatus] = useState<DimensionTableStatus | null>(null)
  const actionInFlight = useRef(false)

  const d = value.definition
  const update = (patch: Partial<typeof d>) => {
    const definition = { ...d, ...patch }
    const columns = definition.grain.columns.filter(
      (c) =>
        !c.populationRef.memberCatalogId ||
        definition.memberBindings.some(
          (b) =>
            b.memberCatalogId === c.populationRef.memberCatalogId &&
            b.selectedAttributeColumnIds.includes(c.populationRef.memberColumnId ?? ''),
        ),
    )
    const available = new Set([
      ...columns.map((c) => c.grainColumnId),
      ...(definition.populationAttributes ?? []).map((a) => a.columnId),
    ])
    definition.grain = {
      ...definition.grain,
      columns,
      keyIds: definition.grain.keyIds.filter((id) => available.has(id)),
    }
    if (definition.hiddenColumnIds)
      definition.hiddenColumnIds = definition.hiddenColumnIds.filter((id) => available.has(id))
    set({ ...value, definition })
  }
  const p = d.population
  const savedDimension =
    data.dimensions.find((dimension) => dimension.objectId === initial.objectId) ?? initial
  function savedSourceKey(sourceId: string, columnId: string) {
    const inputDimension = data.dimensions.find((dimension) => dimension.objectId === sourceId)
    const inputPopulation = inputDimension?.definition.population
    const originalSource =
      inputPopulation?.operation === 'source' ? inputPopulation.sourceId : sourceId
    const originalColumn =
      inputDimension?.definition.grain.columns.find((column) => column.grainColumnId === columnId)
        ?.populationRef.columnId ?? columnId
    const population = savedDimension.definition.population
    return savedDimension.definition.grain.columns.find((column) => {
      const source =
        population.operation === 'source'
          ? population.sourceId
          : population.operation === 'cartesian_product'
            ? population.factors.find((factor) => factor.factorId === column.populationRef.factorId)
                ?.sourceId
            : undefined
      return (
        (source === sourceId && column.populationRef.columnId === columnId) ||
        (source === originalSource && column.populationRef.columnId === originalColumn)
      )
    })?.grainColumnId
  }
  const cols = d.grain.columns
  const attrs = d.populationAttributes ?? []
  const keyIdsFor = (columns: GrainColumn[]) =>
    columns
      .filter(
        (c) =>
          !(d.hiddenColumnIds ?? []).includes(c.grainColumnId) &&
          (d.grain.keyIds.includes(c.grainColumnId) ||
            !cols.some((old) => old.grainColumnId === c.grainColumnId)),
      )
      .map((c) => c.grainColumnId)
  const [remapPopulation, setRemapPopulation] = useState(
    () =>
      editing &&
      initial.definition.grain.columns.some(
        (column) =>
          !column.populationRef.columnId &&
          !column.populationRef.sourceGrainColumnId &&
          !column.populationRef.sourceOutputColumnId &&
          !(column.populationRef.memberCatalogId && column.populationRef.memberColumnId),
      ),
  )
  const [freshPopulation, setFreshPopulation] = useState(
    initial.definition.grain.columns.length === 0,
  )
  const [activePopulationInput, setActivePopulationInput] = useState('')
  const [activeDimension, setActiveDimension] = useState(
    initial.definition.memberBindings[0]?.memberCatalogId ?? '',
  )
  const activeDimensionId = d.memberBindings.some((b) => b.memberCatalogId === activeDimension)
    ? activeDimension
    : d.memberBindings[0]?.memberCatalogId
  const [preview, setPreview] = useState<DimensionTableStatus | null>(null)
  const [previewError, setPreviewError] = useState('')
  const [previewBusy, setPreviewBusy] = useState(false)
  const [parentSchema, setParentSchema] = useState<DimensionTableStatus['columns']>([])
  const [parentSchemaError, setParentSchemaError] = useState('')
  const [parentSchemaLoading, setParentSchemaLoading] = useState(false)
  const setColumns = (columns: GrainColumn[]) => {
    const populationAttributes = attrs.filter(
      (attribute) =>
        !columns.some((column) => {
          const key = column.populationRef
          const ref = attribute.populationRef
          return (
            (key.columnId && key.columnId === ref.columnId && key.factorId === ref.factorId) ||
            ((key.sourceOutputColumnId || key.sourceGrainColumnId) &&
              (key.sourceOutputColumnId || key.sourceGrainColumnId) === ref.sourceOutputColumnId)
          )
        }),
    )
    update({
      grain: { columns, keyIds: keyIdsFor(columns) },
      populationAttributes,
      memberBindings:
        d.population.operation === 'distinct_projection'
          ? projectionBindings(parent, columns, d.memberBindings, data.dimensionMembers)
          : [],
    })
  }
  const populationInput = usePopulationInputColumns(
    p,
    base,
    p.operation === 'source'
      ? (data.sources.find((s) => s.objectId === p.sourceId)?.definition.columns ?? [])
      : [],
  )
  const populationSources = usePopulationSources(data, p, value.objectId, base)
  const sourceCols = (sourceId: string) =>
    p.operation === 'cartesian_product'
      ? (populationSources.items.find((s) => s.objectId === sourceId)?.definition.columns ?? [])
      : p.operation === 'source' && p.sourceId === sourceId && populationInput.configured
        ? populationInput.columns
        : (data.sources.find((s) => s.objectId === sourceId)?.definition.columns ?? [])
  const parent =
    p.operation === 'distinct_projection'
      ? dimensionMembers.levels.find((l) => l.objectId === p.sourceDimensionId)
      : undefined
  const parentSignature = parent ? JSON.stringify(inputOf(parent)) : ''
  useEffect(() => {
    setParentSchema([])
    setParentSchemaError('')
    setParentSchemaLoading(false)
    if (!base || !parentSignature) return
    const controller = new AbortController()
    setParentSchemaLoading(true)
    void metadataApi
      .request<Pick<DimensionTableStatus, 'columns'>>(
        base + '/dimensions/schema',
        'POST',
        JSON.parse(parentSignature),
        undefined,
        controller.signal,
      )
      .then((data) => {
        if (!controller.signal.aborted) setParentSchema(data.columns)
      })
      .catch((error) => {
        if (!controller.signal.aborted)
          setParentSchemaError(
            error instanceof Error ? error.message : 'Could not load parent attributes.',
          )
      })
      .finally(() => {
        if (!controller.signal.aborted) setParentSchemaLoading(false)
      })
    return () => {
      controller.abort()
    }
  }, [base, parentSignature])
  const filterColumns = useFilterColumns(
    base ? base + '/dimensions/schema' : undefined,
    { ...value, definition: { ...d, filters: null } },
    !!d.filters,
  )
  const parentAttributes = projectionAttributes(parent, parentSchema, data.dimensionMembers)
  function populationAttributes(sourceId: string, factorId?: string) {
    const selected = attrs.filter((a) => (a.populationRef.factorId ?? undefined) === factorId)
    return (
      <FieldSelector
        label={
          'Population attributes from ' +
          (populationSources.items.find((s) => s.objectId === sourceId)?.name ??
            data.sources.find((s) => s.objectId === sourceId)?.name ??
            'table')
        }
        help="Population attributes"
        allLabel="All remaining fields"
        optionPrefix=""
        options={sourceCols(sourceId)
          .filter(
            (column) =>
              !cols.some(
                (key) =>
                  (key.populationRef.factorId ?? undefined) === factorId &&
                  key.populationRef.columnId === column.columnId,
              ),
          )
          .map((column) => ({ id: column.columnId, name: column.name }))}
        selected={selected.map((a) => a.populationRef.columnId!)}
        onChange={(ids) => {
          const next = [
            ...attrs.filter((a) => (a.populationRef.factorId ?? undefined) !== factorId),
            ...ids.map(
              (id) =>
                selected.find((a) => a.populationRef.columnId === id) ?? {
                  columnId: 'pa_' + crypto.randomUUID().replaceAll('-', ''),
                  name: sourceCols(sourceId).find((c) => c.columnId === id)!.name,
                  populationRef: { columnId: id, ...(factorId ? { factorId } : {}) },
                },
            ),
          ]
          update({
            populationAttributes: next,
            ...(p.operation === 'cartesian_product'
              ? {
                  population: {
                    ...p,
                    factors: p.factors.map((f) => ({
                      ...f,
                      selectedColumnIds: [
                        ...cols
                          .filter((c) => c.populationRef.factorId === f.factorId)
                          .map((c) => c.populationRef.columnId!),
                        ...next
                          .filter((a) => a.populationRef.factorId === f.factorId)
                          .map((a) => a.populationRef.columnId!),
                      ],
                    })),
                  },
                }
              : {}),
          })
        }}
      />
    )
  }
  const activePopulationSource =
    p.operation === 'cartesian_product'
      ? (p.factors.find((factor) => factor.sourceId === activePopulationInput)?.sourceId ??
        p.factors[0]?.sourceId)
      : undefined
  function selectPopulationInputs(sourceIds: string[]) {
    if (p.operation !== 'cartesian_product') return
    const factors = sourceIds.map(
      (sourceId) =>
        p.factors.find((factor) => factor.sourceId === sourceId) ?? {
          factorId: 'f_' + crypto.randomUUID().replaceAll('-', '').slice(0, 12),
          sourceId,
          selectedColumnIds:
            populationSources.items.find((source) => source.objectId === sourceId)?.definition
              .keyColumns ?? [],
        },
    )
    const retainedFactorIds = new Set(factors.map((factor) => factor.factorId))
    const newFactors = factors.filter(
      (factor) => !p.factors.some((previous) => previous.factorId === factor.factorId),
    )
    const newColumns = newFactors.flatMap((factor) =>
      factor.selectedColumnIds.map((columnId) => ({
        grainColumnId:
          savedSourceKey(factor.sourceId, columnId) ??
          'g_' + crypto.randomUUID().replaceAll('-', '').slice(0, 12),
        name: sourceCols(factor.sourceId).find((column) => column.columnId === columnId)!.name,
        populationRef: { factorId: factor.factorId, columnId },
      })),
    )
    const columns = remapPopulation
      ? cols.map((column) =>
          column.populationRef.factorId && !retainedFactorIds.has(column.populationRef.factorId)
            ? { ...column, populationRef: {} }
            : column,
        )
      : [
          ...cols.filter((column) => retainedFactorIds.has(column.populationRef.factorId ?? '')),
          ...newColumns,
        ]
    update({
      population: { ...p, factors },
      grain: { columns, keyIds: remapPopulation ? d.grain.keyIds : keyIdsFor(columns) },
      memberBindings: remapPopulation ? d.memberBindings : [],
      populationAttributes: remapPopulation
        ? attrs.map((attribute) =>
            attribute.populationRef.factorId &&
            !retainedFactorIds.has(attribute.populationRef.factorId)
              ? { ...attribute, populationRef: {} }
              : attribute,
          )
        : attrs.filter((attribute) =>
            retainedFactorIds.has(attribute.populationRef.factorId ?? ''),
          ),
    })
    setActivePopulationInput(
      newFactors.at(-1)?.sourceId ??
        (sourceIds.includes(activePopulationInput) ? activePopulationInput : (sourceIds[0] ?? '')),
    )
  }
  function setBinding(binding: Binding) {
    update({
      memberBindings: d.memberBindings.some((b) => b.memberCatalogId === binding.memberCatalogId)
        ? d.memberBindings.map((b) => (b.memberCatalogId === binding.memberCatalogId ? binding : b))
        : [...d.memberBindings, binding],
    })
  }
  useEffect(() => {
    if (!base || !savedVersion) return
    const controller = new AbortController()
    void metadataApi
      .request<DimensionTableStatus>(
        base + '/dimensions/' + initial.objectId + '/table',
        'GET',
        undefined,
        undefined,
        controller.signal,
      )
      .then((data) => {
        if (!controller.signal.aborted) setTableStatus(data)
      })
      .catch((error) => {
        if (!controller.signal.aborted) setPreviewError(error.message)
      })
    return () => controller.abort()
  }, [base, savedVersion, initial.objectId])
  useEffect(() => {
    setPreview(null)
  }, [value])
  async function persist(previewRequested: boolean) {
    if (actionInFlight.current || !form.current?.reportValidity()) return
    if (!previewRequested) {
      await onSave(value)
      return
    }
    if (!base) return
    try {
      if (!(await saveBeforePreview(value, initial, editing, onSaveForPreview))) return
    } catch (e) {
      setPreviewError(e instanceof Error ? e.message : 'Save failed.')
      return
    }
    actionInFlight.current = true
    setPreviewBusy(true)
    setPreviewError('')
    try {
      setPreview(
        await metadataApi.request<DimensionTableStatus>(
          base + '/dimensions/' + value.objectId + '/preview',
          'GET',
        ),
      )
    } catch (error) {
      setPreviewError(error instanceof Error ? error.message : 'Dimension preview failed.')
    } finally {
      actionInFlight.current = false
      setPreviewBusy(false)
    }
  }
  function changePopulation(population: Population) {
    setRemapPopulation(false)
    setFreshPopulation(true)
    update({
      population,
      grain: { keyIds: [], columns: [] },
      populationAttributes: [],
      memberBindings: [],
      filters: null,
      hiddenColumnIds: [],
    })
  }
  const mappingOptions: PopulationMappingOption[] =
    p.operation === 'source'
      ? sourceCols(p.sourceId).map((column) => ({
          label: column.name,
          nullable: column.nullable,
          reference: { columnId: column.columnId },
        }))
      : p.operation === 'cartesian_product'
        ? p.factors.flatMap((factor) =>
            sourceCols(factor.sourceId).map((column) => ({
              label:
                (populationSources.items.find((source) => source.objectId === factor.sourceId)
                  ?.name ?? '') +
                ' · ' +
                column.name,
              nullable: column.nullable,
              reference: { factorId: factor.factorId, columnId: column.columnId },
            })),
          )
        : [
            ...(parent?.definition.grain.columns ?? [])
              .filter((c) => !parent?.definition.hiddenColumnIds?.includes(c.grainColumnId))
              .map((column) => ({
                label: column.name,
                reference: { sourceGrainColumnId: column.grainColumnId },
              })),
            ...parentAttributes.map((column) => ({
              label: column.label,
              reference: { sourceOutputColumnId: column.value },
            })),
          ]
  return (
    <form
      ref={form}
      onSubmit={(e) => {
        e.preventDefault()
        void persist(false)
      }}
    >
      <fieldset disabled={readOnly || busy || previewBusy}>
        <IdentityFields value={value} editing={editing} onChange={(v) => set({ ...value, ...v })} />
        <fieldset className="measure-type-control">
          <legend>
            Population method <FieldHelp label="Population method" />
          </legend>
          <div className="measure-type-switch">
            {(
              [
                ...(p.operation === 'source' || onSourcePopulation
                  ? [['source', 'From a Table'] as const]
                  : []),
                ['cartesian_product', 'From Multiple Tables'],
                ['distinct_projection', 'From Existing Dimension'],
              ] as const
            ).map(([operation, label]) => (
              <label className="measure-type-option" key={operation}>
                <input
                  type="radio"
                  name="population-method"
                  checked={p.operation === operation}
                  onChange={() => {
                    if (operation === 'source' && onSourcePopulation) {
                      onSourcePopulation(value)
                      return
                    }
                    changePopulation(
                      operation === 'source'
                        ? { operation, sourceId: '' }
                        : operation === 'cartesian_product'
                          ? { operation, factors: [] }
                          : { operation, sourceDimensionId: '' },
                    )
                  }}
                />
                <span>{label}</span>
              </label>
            ))}
          </div>
        </fieldset>
        {p.operation === 'source' && (
          <>
            {p.inputTransform && (
              <p className="meta-hint">
                This population applies the Pivot and Date resolution configuration captured at
                creation, then selects distinct grain keys. Choosing a different population table
                replaces that input pipeline.
              </p>
            )}
            {populationInput.error && (
              <p className="meta-error" role="alert">
                {populationInput.error}
              </p>
            )}
            <Select
              label="Population table"
              value={p.sourceId}
              items={options(data.sources.filter((s) => s.definition.inScope))}
              onChange={(sourceId) => {
                if (editing && !freshPopulation && cols.length) {
                  setRemapPopulation(true)
                  update({
                    population: { operation: 'source', sourceId },
                    grain: {
                      ...d.grain,
                      columns: cols.map((c) => ({ ...c, populationRef: { columnId: '' } })),
                    },
                    populationAttributes: attrs.map((a) => ({
                      ...a,
                      populationRef: { columnId: '' },
                    })),
                  })
                } else changePopulation({ operation: 'source', sourceId })
              }}
            />
            {!remapPopulation && (
              <div className="dimension-selection-fields">
                <FieldSelector
                  label="Grain columns"
                  help="Grain columns"
                  optionPrefix=""
                  options={sourceCols(p.sourceId).map((column) => ({
                    id: column.columnId,
                    name: column.name,
                    disabled: !populationInput.configured && column.nullable,
                  }))}
                  selected={cols.map((c) => c.populationRef.columnId!)}
                  onChange={(ids) =>
                    setColumns(
                      ids.map((id) => ({
                        grainColumnId:
                          cols.find((c) => c.populationRef.columnId === id)?.grainColumnId ??
                          savedSourceKey(p.sourceId, id) ??
                          id,
                        name: sourceCols(p.sourceId).find((c) => c.columnId === id)!.name,
                        populationRef: { columnId: id },
                      })),
                    )
                  }
                />
                {populationAttributes(p.sourceId)}
              </div>
            )}
          </>
        )}
        {p.operation === 'cartesian_product' && (
          <>
            {populationSources.loading && <p role="status">Loading Dimension output columns…</p>}
            {populationSources.error && (
              <p role="alert" className="meta-error">
                {populationSources.error}
              </p>
            )}
            <div className="dimension-population-picker">
              <FieldSelector
                label="Tables"
                help="Population method"
                optionPrefix=""
                dropdown
                placeholder="Select Dimensions or Supporting Tables"
                options={populationSources.items.map((source) => ({
                  id: source.objectId,
                  name: source.name,
                }))}
                selected={p.factors.map((factor) => factor.sourceId)}
                onChange={selectPopulationInputs}
              />
            </div>
            {p.factors.length > 0 && (
              <div className="dimension-input-workspace">
                <div
                  className="dimension-input-tabs"
                  role="tablist"
                  aria-label="Selected population tables"
                >
                  {p.factors.map((factor) => (
                    <button
                      key={factor.factorId}
                      type="button"
                      role="tab"
                      id={'input-tab-' + factor.factorId}
                      aria-controls={'input-panel-' + factor.factorId}
                      aria-selected={activePopulationSource === factor.sourceId}
                      tabIndex={activePopulationSource === factor.sourceId ? 0 : -1}
                      onClick={() => setActivePopulationInput(factor.sourceId)}
                      onKeyDown={(event) => {
                        if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
                        event.preventDefault()
                        const index = p.factors.indexOf(factor)
                        const next =
                          event.key === 'Home'
                            ? 0
                            : event.key === 'End'
                              ? p.factors.length - 1
                              : (index + (event.key === 'ArrowRight' ? 1 : p.factors.length - 1)) %
                                p.factors.length
                        setActivePopulationInput(p.factors[next].sourceId)
                        document.getElementById('input-tab-' + p.factors[next].factorId)?.focus()
                      }}
                    >
                      {populationSources.items.find((source) => source.objectId === factor.sourceId)
                        ?.name ?? 'Table'}
                      <small>
                        {
                          cols.filter((column) => column.populationRef.factorId === factor.factorId)
                            .length
                        }{' '}
                        keys
                      </small>
                    </button>
                  ))}
                </div>
                {populationSources.items
                  .filter((source) => source.objectId === activePopulationSource)
                  .map((source) => {
                    const factor = p.factors.find((factor) => factor.sourceId === source.objectId)!
                    return (
                      <div
                        className="dimension-input-panel"
                        key={source.objectId}
                        role="tabpanel"
                        id={'input-panel-' + factor.factorId}
                        aria-labelledby={'input-tab-' + factor.factorId}
                      >
                        {factor && !remapPopulation && (
                          <div className="dimension-selection-fields">
                            <FieldSelector
                              label={'Keys from ' + source.name}
                              help="Grain columns"
                              optionPrefix=""
                              options={sourceCols(source.objectId).map((column) => ({
                                id: column.columnId,
                                name: column.name,
                                disabled: column.nullable,
                              }))}
                              selected={cols
                                .filter((c) => c.populationRef.factorId === factor.factorId)
                                .map((c) => c.populationRef.columnId!)}
                              onChange={(ids) => {
                                const columns = [
                                  ...cols.filter(
                                    (c) => c.populationRef.factorId !== factor.factorId,
                                  ),
                                  ...ids.map((id) => ({
                                    grainColumnId:
                                      cols.find(
                                        (c) =>
                                          c.populationRef.factorId === factor.factorId &&
                                          c.populationRef.columnId === id,
                                      )?.grainColumnId ??
                                      savedSourceKey(source.objectId, id) ??
                                      'g_' + crypto.randomUUID().replaceAll('-', '').slice(0, 12),
                                    name: sourceCols(source.objectId).find(
                                      (c) => c.columnId === id,
                                    )!.name,
                                    populationRef: { factorId: factor.factorId, columnId: id },
                                  })),
                                ]
                                const nextAttributes = attrs.filter(
                                  (attribute) =>
                                    attribute.populationRef.factorId !== factor.factorId ||
                                    !ids.includes(attribute.populationRef.columnId!),
                                )
                                update({
                                  populationAttributes: nextAttributes,
                                  population: {
                                    ...p,
                                    factors: p.factors.map((f) =>
                                      f.factorId === factor.factorId
                                        ? {
                                            ...f,
                                            selectedColumnIds: [
                                              ...ids,
                                              ...nextAttributes
                                                .filter(
                                                  (a) => a.populationRef.factorId === f.factorId,
                                                )
                                                .map((a) => a.populationRef.columnId!),
                                            ],
                                          }
                                        : f,
                                    ),
                                  },
                                  grain: { columns, keyIds: keyIdsFor(columns) },
                                  memberBindings: [],
                                })
                              }}
                            />
                            {populationAttributes(source.objectId, factor.factorId)}
                          </div>
                        )}
                      </div>
                    )
                  })}
              </div>
            )}
          </>
        )}
        {p.operation === 'distinct_projection' && (
          <>
            <Select
              label="Parent Dimension"
              value={dimensionMembers.selection(p.sourceDimensionId)}
              items={dimensionMembers.items.filter(
                (l) => l.value !== value.objectId && l.value !== value.memberCatalogId,
              )}
              onChange={async (id) => {
                try {
                  const level = await dimensionMembers.resolve(id)
                  changePopulation({
                    operation: 'distinct_projection',
                    sourceDimensionId: level.objectId,
                  })
                } catch (error) {
                  setPreviewError(
                    error instanceof Error ? error.message : 'Could not select Dimension.',
                  )
                }
              }}
            />
            {parentSchemaLoading && (
              <p className="meta-hint" role="status">
                Loading parent attributes…
              </p>
            )}
            {parentSchemaError && (
              <p className="meta-error" role="alert">
                {parentSchemaError}
              </p>
            )}
            {!remapPopulation && (
              <div className="planning-parent-fields">
                <CompactFields
                  label="Select keys from Parent keys"
                  items={(parent?.definition.grain.columns ?? [])
                    .filter((c) => parent?.definition.grain.keyIds.includes(c.grainColumnId))
                    .map((c) => ({
                      value: c.grainColumnId,
                      label: c.name,
                    }))}
                  selected={cols
                    .filter((c) => c.populationRef.sourceGrainColumnId)
                    .map((c) => c.populationRef.sourceGrainColumnId!)}
                  onChange={(ids) =>
                    setColumns([
                      ...cols.filter((c) => c.populationRef.sourceOutputColumnId),
                      ...ids.map((id) => ({
                        grainColumnId:
                          cols.find((c) => c.populationRef.sourceGrainColumnId === id)
                            ?.grainColumnId ?? id,
                        name: parent!.definition.grain.columns.find((c) => c.grainColumnId === id)!
                          .name,
                        populationRef: { sourceGrainColumnId: id },
                      })),
                    ])
                  }
                />
                <CompactFields
                  label="Make Parent attribute as a grain key"
                  bulk
                  items={parentAttributes.map((c) => ({
                    ...c,
                  }))}
                  selected={cols
                    .filter((c) => c.populationRef.sourceOutputColumnId)
                    .map((c) => c.populationRef.sourceOutputColumnId!)}
                  onChange={(ids) =>
                    setColumns([
                      ...cols.filter((c) => c.populationRef.sourceGrainColumnId),
                      ...ids.map((id) => ({
                        grainColumnId:
                          cols.find((c) => c.populationRef.sourceOutputColumnId === id)
                            ?.grainColumnId ?? 'g_' + crypto.randomUUID().replaceAll('-', ''),
                        name: parentAttributes.find((c) => c.value === id)!.label,
                        populationRef: { sourceOutputColumnId: id },
                      })),
                    ])
                  }
                />
                <CompactFields
                  label="Select attributes from Parent"
                  bulk
                  items={parentAttributes
                    .filter(
                      (c) =>
                        !cols.some(
                          (key) =>
                            (key.populationRef.sourceGrainColumnId ??
                              key.populationRef.sourceOutputColumnId) === c.value,
                        ),
                    )
                    .map((c) => ({
                      value: c.value,
                      label: c.label,
                      disabled: cols.some(
                        (k) =>
                          (k.populationRef.sourceGrainColumnId ??
                            k.populationRef.sourceOutputColumnId) === c.value,
                      ),
                    }))}
                  selected={attrs.map((a) => a.populationRef.sourceOutputColumnId!)}
                  onChange={(ids) =>
                    update({
                      populationAttributes: ids.map(
                        (id) =>
                          attrs.find((a) => a.populationRef.sourceOutputColumnId === id) ?? {
                            columnId: 'pa_' + crypto.randomUUID().replaceAll('-', ''),
                            name: parentAttributes.find((c) => c.value === id)!.label,
                            populationRef: { sourceOutputColumnId: id },
                          },
                      ),
                    })
                  }
                />
              </div>
            )}
          </>
        )}
        {remapPopulation && (
          <PopulationRemapping
            value={value}
            options={mappingOptions}
            onChange={(definition) => set({ ...value, definition })}
          />
        )}
        {cols.length > 0 && (
          <>
            <h3>
              Dimension relationships (optional)
              <FieldHelp label="Dimension bindings (optional)" />
            </h3>
            <p className="meta-hint">
              Add a dimension only to validate member mappings or bring in dimension attributes. A
              planning table can be built without any bindings.
            </p>
            {p.operation === 'distinct_projection' && (
              <p className="meta-hint">
                Bindings are inherited when all of their mapped Dimension columns are retained.
              </p>
            )}
            <Select
              label="Add dimension"
              required={false}
              value=""
              items={options(
                data.dimensionMembers.filter(
                  (dim) => !d.memberBindings.some((b) => b.memberCatalogId === dim.objectId),
                ),
              )}
              onChange={(memberCatalogId) => {
                const dim = data.dimensionMembers.find((dim) => dim.objectId === memberCatalogId)
                if (!dim) return
                setBinding({
                  memberCatalogId,
                  lookupCardinality: 'many_to_one',
                  keyMappings: dim.definition.keyColumnIds.map((memberColumnId) => {
                    const candidates = dimensionKeyOptions(value, dim, memberColumnId, data)
                    return {
                      memberColumnId,
                      grainColumnId: candidates.length === 1 ? candidates[0].value : '',
                    }
                  }),
                  selectedAttributeColumnIds: [],
                })
                setActiveDimension(memberCatalogId)
              }}
            />
            {d.memberBindings.length === 0 && (
              <p className="meta-hint">
                Add a dimension to configure its lookup and selected attributes.
              </p>
            )}
            {d.memberBindings.length > 0 && (
              <div role="tablist" aria-label="Dimension bindings" className="meta-toolbar">
                {d.memberBindings.map((binding) => (
                  <button
                    type="button"
                    role="tab"
                    key={binding.memberCatalogId}
                    aria-selected={activeDimensionId === binding.memberCatalogId}
                    tabIndex={activeDimensionId === binding.memberCatalogId ? 0 : -1}
                    className={
                      activeDimensionId === binding.memberCatalogId
                        ? 'primary-button'
                        : 'secondary-button'
                    }
                    onClick={() => setActiveDimension(binding.memberCatalogId)}
                    onKeyDown={(event) => {
                      if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
                      event.preventDefault()
                      const tabs = Array.from(
                        event.currentTarget.parentElement!.querySelectorAll<HTMLButtonElement>(
                          '[role="tab"]',
                        ),
                      )
                      const current = tabs.indexOf(event.currentTarget)
                      tabs[
                        event.key === 'Home'
                          ? 0
                          : event.key === 'End'
                            ? tabs.length - 1
                            : (current + (event.key === 'ArrowRight' ? 1 : tabs.length - 1)) %
                              tabs.length
                      ].click()
                      tabs[
                        event.key === 'Home'
                          ? 0
                          : event.key === 'End'
                            ? tabs.length - 1
                            : (current + (event.key === 'ArrowRight' ? 1 : tabs.length - 1)) %
                              tabs.length
                      ].focus()
                    }}
                  >
                    {data.dimensionMembers.find((dim) => dim.objectId === binding.memberCatalogId)
                      ?.name ?? 'Dimension'}
                  </button>
                ))}
              </div>
            )}
            {data.dimensionMembers
              .filter((dim) => dim.objectId === activeDimensionId)
              .map((dim) => {
                const b = d.memberBindings.find((b) => b.memberCatalogId === dim.objectId)
                return (
                  <div
                    className="meta-subsection"
                    role="tabpanel"
                    aria-label={dim.name + ' binding'}
                    key={dim.objectId}
                  >
                    {b && (
                      <>
                        <div className="planning-binding-fields">
                          <div>
                            <div className="dimension-join-mappings">
                              {b.keyMappings.map((m, i) => (
                                <div className="dimension-join-row" key={i}>
                                  <Select
                                    label={`${dim.name} Dimension column ${i + 1}`}
                                    value={m.grainColumnId ?? m.populationColumnId ?? ''}
                                    items={[
                                      ...cols.map((c) => ({
                                        value: c.grainColumnId,
                                        label: c.name,
                                      })),
                                      ...attrs.map((a) => ({
                                        value: a.columnId,
                                        label: a.name + ' (attribute)',
                                      })),
                                    ]}
                                    onChange={(grainColumnId) =>
                                      setBinding({
                                        ...b,
                                        keyMappings: b.keyMappings.map((row, j) =>
                                          j === i
                                            ? {
                                                memberColumnId: row.memberColumnId,
                                                ...(cols.some(
                                                  (c) => c.grainColumnId === grainColumnId,
                                                )
                                                  ? { grainColumnId }
                                                  : { populationColumnId: grainColumnId }),
                                              }
                                            : row,
                                        ),
                                      })
                                    }
                                  />
                                  <Select
                                    label={`${dim.name} dimension column ${i + 1}`}
                                    value={m.memberColumnId}
                                    items={dim.definition.columns.map((c) => ({
                                      value: c.columnId,
                                      label: c.displayName,
                                    }))}
                                    onChange={(memberColumnId) =>
                                      setBinding({
                                        ...b,
                                        keyMappings: b.keyMappings.map((row, j) =>
                                          j === i ? { ...row, memberColumnId } : row,
                                        ),
                                      })
                                    }
                                  />
                                  {b.keyMappings.length > 1 && (
                                    <button
                                      type="button"
                                      className="meta-danger"
                                      aria-label={`Remove ${dim.name} mapping ${i + 1}`}
                                      onClick={() =>
                                        setBinding({
                                          ...b,
                                          keyMappings: b.keyMappings.filter((_, j) => j !== i),
                                        })
                                      }
                                    >
                                      Remove
                                    </button>
                                  )}
                                </div>
                              ))}
                            </div>
                            <div className="meta-toolbar">
                              <button
                                type="button"
                                className="text-button"
                                disabled={b.keyMappings.length >= 32}
                                onClick={() =>
                                  setBinding({
                                    ...b,
                                    keyMappings: [
                                      ...b.keyMappings,
                                      { grainColumnId: '', memberColumnId: '' },
                                    ],
                                  })
                                }
                              >
                                Add {dim.name} mapping
                              </button>
                            </div>
                            <p className="meta-hint">
                              Without selected attributes, the mapping only checks that the values
                              exist. Multiple dimension members may match. Selected attributes must
                              have one distinct combination for each mapped value; they do not
                              change the grain.
                            </p>
                          </div>
                          <CompactFields
                            dropdown
                            label={'Attributes from ' + dim.name}
                            bulk
                            items={withoutJoinFields(
                              dim.definition.columns
                                .filter((c) =>
                                  dim.definition.attributeColumnIds.includes(c.columnId),
                                )
                                .map((c) => ({ value: c.columnId, label: c.displayName })),
                              b.keyMappings.map((mapping) => mapping.memberColumnId),
                            )}
                            selected={b.selectedAttributeColumnIds.filter(
                              (id) =>
                                !b.keyMappings.some((mapping) => mapping.memberColumnId === id),
                            )}
                            onChange={(selectedAttributeColumnIds) =>
                              setBinding({
                                ...b,
                                selectedAttributeColumnIds: retainMappedAttributes(
                                  b.selectedAttributeColumnIds,
                                  selectedAttributeColumnIds,
                                  b.keyMappings.map((mapping) => mapping.memberColumnId),
                                ),
                              })
                            }
                          />{' '}
                        </div>
                      </>
                    )}
                    <div className="meta-actions" style={{ justifyContent: 'flex-end' }}>
                      <button
                        type="button"
                        className="meta-danger"
                        onClick={() =>
                          update({
                            memberBindings: d.memberBindings.filter(
                              (binding) => binding.memberCatalogId !== dim.objectId,
                            ),
                          })
                        }
                      >
                        Remove {dim.name} binding
                      </button>
                    </div>
                  </div>
                )
              })}
          </>
        )}
        {(d.memberBindings.some((b) => b.selectedAttributeColumnIds.length > 0) ||
          !!d.hiddenColumnIds?.length) && (
          <DimensionOutputEditor
            value={value}
            base={base}
            onChange={(definition) => set({ ...value, definition })}
          />
        )}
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
                  {...filterColumns}
                />
              ),
            },
          ]}
        />
      </fieldset>
      {base && (
        <div className="meta-subsection" aria-label={'Dimension population ' + value.name}>
          <p role="status">
            Table:{' '}
            {previewBusy
              ? 'loading preview…'
              : (tableStatus?.state.replaceAll('_', ' ') ??
                (savedVersion ? 'loading…' : 'not built'))}
            {tableStatus?.rowCount != null
              ? ' · ' + tableStatus.rowCount.toLocaleString() + ' rows'
              : ''}
          </p>
        </div>
      )}
      {previewError && (
        <p className="meta-error" role="alert">
          {previewError}
        </p>
      )}
      {preview && (
        <>
          <p className="meta-hint">
            Saved view: {preview.rowCount?.toLocaleString()} rows. Showing up to 50 records.
          </p>
          <PlanningResult
            data={preview}
            name={value.name || 'Dimension preview'}
            showRefresh={false}
          />
        </>
      )}
      <div className="meta-actions" aria-label="Dimension actions">
        <button
          type="button"
          className="secondary-button"
          disabled={busy || previewBusy}
          onClick={onCancel}
        >
          Cancel
        </button>
        <button
          type="button"
          className="secondary-button"
          disabled={busy || previewBusy || !base || !d.grain.keyIds.length}
          onClick={() => void persist(true)}
        >
          Preview
        </button>
        <ViewSqlButton
          disabled={busy || previewBusy || !base || !d.grain.keyIds.length}
          loadSql={(signal) => {
            if (!form.current?.reportValidity())
              throw new Error('Complete the required fields first.')
            return metadataApi.request(
              base + '/dimensions/' + value.objectId + '/preview?sql_only=true',
              'GET',
              undefined,
              undefined,
              signal,
            )
          }}
        />
        <button
          type="submit"
          className="primary-button"
          disabled={busy || previewBusy || readOnly || !d.grain.keyIds.length}
        >
          Save
        </button>
      </div>
    </form>
  )
}
